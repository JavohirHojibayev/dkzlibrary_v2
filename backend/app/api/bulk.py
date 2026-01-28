from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, update, delete, text
from typing import List
from datetime import datetime, timezone
import os

from ..core.database import get_db
from ..models.models import File, Folder, User, UserRole
from ..schemas.schemas import (
    BulkMoveRequest, BulkDeleteRequest, BulkStarRequest, 
    BulkRestoreRequest, BulkPurgeRequest
)
from .auth import get_current_user
from ..core.audit import log_action
from ..core.permissions import (
    get_accessible_folder_ids,
    require_folder_write,
    ACCESS_DENIED_DETAIL,
)
from ..core.storage import move_to_trash, restore_from_trash, permanently_delete_file
from .folders import recursively_delete_folder, cascade_soft_delete_folder, cascade_restore_folder

async def _is_descendant(db: AsyncSession, folder_id: str, target_id: str) -> bool:
    if not folder_id or not target_id:
        return False
    query = text("""
        WITH RECURSIVE folder_tree AS (
            SELECT id FROM folders WHERE id = :folder_id
            UNION ALL
            SELECT f.id FROM folders f
            INNER JOIN folder_tree ft ON f.parent_id = ft.id
        )
        SELECT 1 FROM folder_tree WHERE id = :target_id LIMIT 1
    """)
    res = await db.execute(query, {"folder_id": folder_id, "target_id": target_id})
    return res.scalar() is not None

router = APIRouter()

@router.post("/move")
async def bulk_move(
    request: BulkMoveRequest,
    req_obj: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    permitted_write_ids = None
    if current_user.role != UserRole.SUPERADMIN:
        permitted_write_ids = await get_accessible_folder_ids(db, current_user, require_write=True)
        if not permitted_write_ids:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)

    # Validate target folder
    if request.target_folder_id:
        res = await db.execute(select(Folder).where(Folder.id == request.target_folder_id))
        target = res.scalar_one_or_none()
        if not target:
            raise HTTPException(status_code=404, detail="Target folder not found")
        if current_user.role != UserRole.SUPERADMIN:
            await require_folder_write(db, current_user, request.target_folder_id)
        # Prevent moving folders into themselves or descendants
        invalid = []
        for fid in request.folders:
            if fid == request.target_folder_id:
                invalid.append(fid)
                continue
            if await _is_descendant(db, fid, request.target_folder_id):
                invalid.append(fid)
        if invalid:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot move folder into itself or descendant: {', '.join(invalid)}"
            )
    elif current_user.role != UserRole.SUPERADMIN:
        raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)

    # Move folders
    moved_folders = 0
    for fid in request.folders:
        res = await db.execute(select(Folder).where(Folder.id == fid))
        f = res.scalar_one_or_none()
        if not f:
            continue
        if current_user.role != UserRole.SUPERADMIN and f.id not in permitted_write_ids:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
        f.parent_id = request.target_folder_id
        moved_folders += 1

    # Move files
    moved_files = 0
    for fid in request.files:
        res = await db.execute(select(File).where(File.id == fid))
        f = res.scalar_one_or_none()
        if not f:
            continue
        if current_user.role != UserRole.SUPERADMIN:
            if not f.folder_id or f.folder_id not in permitted_write_ids:
                raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
        f.folder_id = request.target_folder_id
        moved_files += 1

    await db.commit()
    await log_action(db, current_user.id, "BULK_MOVE", "BULK", None, req_obj.client.host, request.model_dump())
    return {"status": "success", "moved_folders": moved_folders, "moved_files": moved_files}

@router.post("/delete")
async def bulk_delete(
    request: BulkDeleteRequest,
    req_obj: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    delete_time = datetime.now(timezone.utc)
    permitted_write_ids = None
    if current_user.role != UserRole.SUPERADMIN:
        permitted_write_ids = await get_accessible_folder_ids(db, current_user, require_write=True)
        if not permitted_write_ids:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
    # Soft delete folders (cascade)
    for fid in request.folders:
        res = await db.execute(select(Folder).where(Folder.id == fid))
        f = res.scalar_one_or_none()
        if not f:
            continue
        if current_user.role != UserRole.SUPERADMIN and f.id not in permitted_write_ids:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
        await cascade_soft_delete_folder(db, fid, delete_time)

    # Soft delete files
    deleted_files = 0
    for fid in request.files:
        res = await db.execute(select(File).where(File.id == fid))
        f = res.scalar_one_or_none()
        if not f:
            continue
        if current_user.role != UserRole.SUPERADMIN:
            if not f.folder_id or f.folder_id not in permitted_write_ids:
                raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
        # For files, we also move them on disk
        try:
            new_path = move_to_trash(f.storage_path)
            f.storage_path = new_path
        except Exception as e:
            print(f"Warning: Could not move file {fid} to trash: {e}")
        f.deleted_at = delete_time
        deleted_files += 1

    await db.commit()
    await log_action(db, current_user.id, "BULK_DELETE", "BULK", None, req_obj.client.host, request.model_dump())
    return {"status": "success", "deleted_files": deleted_files}

@router.post("/star")
async def bulk_star(
    request: BulkStarRequest,
    req_obj: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    permitted_write_ids = None
    if current_user.role != UserRole.SUPERADMIN:
        permitted_write_ids = await get_accessible_folder_ids(db, current_user, require_write=True)
        if not permitted_write_ids:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
    for fid in request.file_ids:
        res = await db.execute(select(File).where(File.id == fid))
        f = res.scalar_one_or_none()
        if not f:
            continue
        if current_user.role != UserRole.SUPERADMIN:
            if not f.folder_id or f.folder_id not in permitted_write_ids:
                raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
        f.is_starred = request.starred

    await db.commit()
    await log_action(db, current_user.id, "BULK_STAR", "BULK", None, req_obj.client.host, request.model_dump())
    return {"status": "success"}

@router.post("/restore")
async def bulk_restore(
    request: BulkRestoreRequest,
    req_obj: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    permitted_write_ids = None
    if current_user.role != UserRole.SUPERADMIN:
        permitted_write_ids = await get_accessible_folder_ids(db, current_user, require_write=True)
        if not permitted_write_ids:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
    for fid in request.folders:
        res = await db.execute(select(Folder).where(Folder.id == fid))
        f = res.scalar_one_or_none()
        if not f:
            continue
        if current_user.role != UserRole.SUPERADMIN and f.id not in permitted_write_ids:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
        await cascade_restore_folder(db, fid)

    restored_files = 0
    for fid in request.files:
        res = await db.execute(select(File).where(File.id == fid))
        f = res.scalar_one_or_none()
        if not f or not f.deleted_at:
            continue
        if current_user.role != UserRole.SUPERADMIN:
            if not f.folder_id or f.folder_id not in permitted_write_ids:
                raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
        try:
            new_path = restore_from_trash(f.storage_path)
            f.storage_path = new_path
        except Exception as e:
            print(f"Warning: Could not restore file {fid} from trash: {e}")
        f.deleted_at = None
        restored_files += 1

    await db.commit()
    await log_action(db, current_user.id, "BULK_RESTORE", "BULK", None, req_obj.client.host, request.model_dump())
    return {"status": "success", "restored_files": restored_files}

@router.post("/purge")
async def bulk_purge(
    request: BulkPurgeRequest,
    req_obj: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    from ..models.models import ShareLink, FileVersion

    permitted_write_ids = None
    if current_user.role != UserRole.SUPERADMIN:
        permitted_write_ids = await get_accessible_folder_ids(db, current_user, require_write=True)
        if not permitted_write_ids:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)

    purged_folders = 0
    for fid in request.folders:
        res = await db.execute(select(Folder).where(Folder.id == fid))
        f = res.scalar_one_or_none()
        if not f or not f.deleted_at:
            continue
        if current_user.role != UserRole.SUPERADMIN and f.id not in permitted_write_ids:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
        await recursively_delete_folder(db, fid, current_user.id)
        purged_folders += 1

    purged_files = 0
    for fid in request.files:
        res = await db.execute(select(File).where(File.id == fid))
        f = res.scalar_one_or_none()
        if not f or not f.deleted_at:
            continue
        if current_user.role != UserRole.SUPERADMIN:
            if not f.folder_id or f.folder_id not in permitted_write_ids:
                raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
        # Delete file versions from disk and DB
        v_res = await db.execute(select(FileVersion).where(FileVersion.file_id == fid))
        for v in v_res.scalars().all():
            permanently_delete_file(v.storage_path)
        await db.execute(delete(FileVersion).where(FileVersion.file_id == fid))

        # Permanently delete main file (frees storage space)
        permanently_delete_file(f.storage_path)

        # Delete share links and file record
        await db.execute(delete(ShareLink).where(ShareLink.file_id == fid))
        await db.delete(f)
        purged_files += 1

    await db.commit()
    await log_action(db, current_user.id, "BULK_PURGE", "BULK", None, req_obj.client.host, request.model_dump())
    return {"status": "success", "purged_folders": purged_folders, "purged_files": purged_files}
