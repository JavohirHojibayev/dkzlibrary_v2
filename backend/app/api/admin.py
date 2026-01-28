from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete
from typing import List
from datetime import datetime, timedelta, timezone
import os
from ..core.database import get_db
from ..models.models import File, Folder, AuditLog, User, UserRole, FileVersion, ShareLink, UserFolderAccess
from ..schemas.schemas import (
    AuditLogResponse,
    UserCreate,
    UserResponse,
    AdminResetPasswordRequest,
    FolderAccessSetRequest,
    FolderAccessResponse,
    FolderResponse
)
from .auth import get_current_admin, get_current_superadmin
from ..core.audit import log_action
from ..core.auth import get_password_hash
from ..core.storage import permanently_delete_file
from .folders import recursively_delete_folder

router = APIRouter()

@router.get("/audit", response_model=List[AuditLogResponse])
async def get_audit_logs(
    limit: int = 100,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_admin)
):
    result = await db.execute(select(AuditLog).order_by(AuditLog.timestamp.desc()).limit(limit))
    return result.scalars().all()

@router.post("/purge")
async def purge_trash(
    request: Request,
    days: int = 90,
    db: AsyncSession = Depends(get_db),
    current_superadmin: User = Depends(get_current_superadmin)
):
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)

    # Purge Files
    file_result = await db.execute(select(File).where(File.deleted_at < cutoff))
    files_to_purge = file_result.scalars().all()

    purged_files = 0
    file_ids = []
    for f in files_to_purge:
        file_ids.append(f.id)

        # Delete file versions from disk
        v_res = await db.execute(select(FileVersion).where(FileVersion.file_id == f.id))
        for v in v_res.scalars().all():
            permanently_delete_file(v.storage_path)

        # Delete main file from disk
        permanently_delete_file(f.storage_path)
        purged_files += 1

    # Bulk delete from DB: versions, share links, files
    if file_ids:
        await db.execute(delete(FileVersion).where(FileVersion.file_id.in_(file_ids)))
        await db.execute(delete(ShareLink).where(ShareLink.file_id.in_(file_ids)))
        await db.execute(delete(File).where(File.id.in_(file_ids)))

    # Purge Folders using recursive delete
    folder_result = await db.execute(
        select(Folder).where(
            Folder.deleted_at < cutoff,
            Folder.parent_id == None  # Only root folders (children handled recursively)
        )
    )
    folders_to_purge = folder_result.scalars().all()

    purged_folders = 0
    for folder in folders_to_purge:
        await recursively_delete_folder(db, folder.id, current_superadmin.id)
        purged_folders += 1

    await db.commit()
    await log_action(db, current_superadmin.id, "PURGE_TRASH", "SYSTEM", "ALL", request.client.host, {"days": days, "files_purged": purged_files, "folders_purged": purged_folders})
    return {"status": "success", "purged_files": purged_files, "purged_folders": purged_folders}

@router.get("/users", response_model=List[UserResponse])
async def list_users(
    db: AsyncSession = Depends(get_db),
    current_superadmin: User = Depends(get_current_superadmin)
):
    result = await db.execute(select(User).order_by(User.id.asc()))
    return result.scalars().all()

@router.post("/users", response_model=UserResponse)
async def create_user(
    user_in: UserCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_superadmin: User = Depends(get_current_superadmin)
):
    existing = await db.execute(select(User).where(User.username == user_in.username))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Username already exists")

    new_user = User(
        username=user_in.username,
        hashed_password=get_password_hash(user_in.password),
        full_name=user_in.full_name,
        role=user_in.role,
        is_active=True
    )
    db.add(new_user)
    await db.commit()
    await db.refresh(new_user)
    await log_action(
        db,
        current_superadmin.id,
        "CREATE_USER",
        "USER",
        str(new_user.id),
        request.client.host,
        {"username": new_user.username, "role": new_user.role.value}
    )
    return new_user

@router.delete("/users/{user_id}")
async def deactivate_user(
    user_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_superadmin: User = Depends(get_current_superadmin)
):
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.role == UserRole.SUPERADMIN:
        raise HTTPException(status_code=400, detail="Cannot delete superadmin")
    if user.id == current_superadmin.id:
        raise HTTPException(status_code=400, detail="Cannot delete current user")

    user.is_active = False
    await db.commit()
    await log_action(
        db,
        current_superadmin.id,
        "DEACTIVATE_USER",
        "USER",
        str(user.id),
        request.client.host,
        {"username": user.username}
    )
    return {"status": "success"}

@router.post("/users/reset-password")
async def reset_user_password(
    payload: AdminResetPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_superadmin: User = Depends(get_current_superadmin)
):
    result = await db.execute(select(User).where(User.username == payload.username))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    user.hashed_password = get_password_hash(payload.new_password)
    await db.commit()
    await log_action(
        db,
        current_superadmin.id,
        "RESET_PASSWORD",
        "USER",
        str(user.id),
        request.client.host,
        {"username": user.username}
    )
    return {"status": "success"}

@router.get("/folders", response_model=List[FolderResponse])
async def list_all_folders(
    db: AsyncSession = Depends(get_db),
    current_superadmin: User = Depends(get_current_superadmin)
):
    result = await db.execute(select(Folder).where(Folder.deleted_at == None))
    return result.scalars().all()

@router.get("/folder-access/{user_id}", response_model=List[FolderAccessResponse])
async def get_folder_access(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    current_superadmin: User = Depends(get_current_superadmin)
):
    user_res = await db.execute(select(User).where(User.id == user_id))
    if not user_res.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="User not found")

    result = await db.execute(select(UserFolderAccess).where(UserFolderAccess.user_id == user_id))
    return result.scalars().all()

@router.put("/folder-access/{user_id}")
async def set_folder_access(
    user_id: int,
    payload: FolderAccessSetRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_superadmin: User = Depends(get_current_superadmin)
):
    user_res = await db.execute(select(User).where(User.id == user_id))
    if not user_res.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="User not found")

    folder_ids = [entry.folder_id for entry in payload.entries]
    if folder_ids:
        existing_folders = await db.execute(select(Folder.id).where(Folder.id.in_(folder_ids)))
        existing_ids = {row[0] for row in existing_folders.fetchall()}
        missing = [fid for fid in folder_ids if fid not in existing_ids]
        if missing:
            raise HTTPException(status_code=404, detail=f"Folders not found: {', '.join(missing)}")

    await db.execute(delete(UserFolderAccess).where(UserFolderAccess.user_id == user_id))
    for entry in payload.entries:
        can_write = bool(entry.can_write)
        can_read = bool(entry.can_read or can_write)
        db.add(UserFolderAccess(
            user_id=user_id,
            folder_id=entry.folder_id,
            can_read=can_read,
            can_write=can_write
        ))
    await db.commit()
    await log_action(
        db,
        current_superadmin.id,
        "SET_FOLDER_ACCESS",
        "USER",
        str(user_id),
        request.client.host,
        {"entries": [e.model_dump() for e in payload.entries]}
    )
    return {"status": "success"}
