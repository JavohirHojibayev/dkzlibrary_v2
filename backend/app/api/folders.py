from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from typing import List, Optional
from datetime import datetime, timezone
import os
import zipfile
import io
import urllib.parse
from ..core.database import get_db
from ..models.models import Folder, File, User, UserRole
from ..schemas.schemas import FolderCreate, FolderResponse, FolderUpdate, FolderContentsResponse, FileResponse
from .auth import get_current_user
from ..core.audit import log_action
from ..core.permissions import (
    get_accessible_folder_ids,
    require_folder_read,
    require_folder_write,
    ACCESS_DENIED_DETAIL,
)
from ..core.storage import permanently_delete_file, move_to_trash, restore_from_trash

from .auth import get_current_user
from ..core.audit import log_action
from sqlalchemy import func, text, delete

# Helper for calculating folder size using single recursive CTE query (fast)
async def calculate_folder_size(db: AsyncSession, folder_id: str, user_id: int) -> int:
    from sqlalchemy import text

    # Use recursive CTE to get all subfolder IDs in one query
    query = text("""
        WITH RECURSIVE folder_tree AS (
            SELECT id FROM folders WHERE id = :folder_id AND deleted_at IS NULL
            UNION ALL
            SELECT f.id FROM folders f
            INNER JOIN folder_tree ft ON f.parent_id = ft.id
            WHERE f.deleted_at IS NULL
        )
        SELECT COALESCE(SUM(files.size_bytes), 0)
        FROM files
        WHERE files.folder_id IN (SELECT id FROM folder_tree)
        AND files.deleted_at IS NULL
    """)

    result = await db.execute(query, {"folder_id": folder_id})
    return result.scalar() or 0

async def recursively_delete_folder(db: AsyncSession, folder_id: str, user_id: int):
    """Optimized recursive folder deletion using CTE"""
    from sqlalchemy import text, delete
    from ..models.models import FileVersion

    # 1. Get all folder IDs in the tree using CTE (no deleted_at filter - we're deleting from trash)
    folder_tree_query = text("""
        WITH RECURSIVE folder_tree AS (
            SELECT id FROM folders WHERE id = :folder_id
            UNION ALL
            SELECT f.id FROM folders f
            INNER JOIN folder_tree ft ON f.parent_id = ft.id
        )
        SELECT id FROM folder_tree
    """)
    result = await db.execute(folder_tree_query, {"folder_id": folder_id})
    folder_ids = [row[0] for row in result.fetchall()]

    if not folder_ids:
        return

    # 2. Get file info for physical deletion (using raw query to avoid ORM tracking)
    files_info_query = text("""
        SELECT id, storage_path FROM files WHERE folder_id = ANY(:folder_ids)
    """)
    files_result = await db.execute(files_info_query, {"folder_ids": folder_ids})
    files_info = files_result.fetchall()

    # 3. Delete physical files and collect IDs
    file_ids = []
    for file_id, storage_path in files_info:
        file_ids.append(file_id)
        permanently_delete_file(storage_path)

    # 4. Get and delete file versions physical files
    if file_ids:
        versions_query = text("SELECT storage_path FROM file_versions WHERE file_id = ANY(:file_ids)")
        versions_result = await db.execute(versions_query, {"file_ids": file_ids})
        for (storage_path,) in versions_result.fetchall():
            permanently_delete_file(storage_path)

        # Delete from DB using SQLAlchemy delete() to properly sync with session
        await db.execute(delete(FileVersion).where(FileVersion.file_id.in_(file_ids)))
        await db.execute(delete(File).where(File.id.in_(file_ids)))

    # 5. Delete folders using SQLAlchemy delete()
    if folder_ids:
        await db.execute(delete(Folder).where(Folder.id.in_(folder_ids)))


async def cascade_soft_delete_folder(db: AsyncSession, folder_id: str, delete_time: datetime):
    """Cascade soft delete: mark folder and all contents as deleted, move files to trash"""

    # Get all folder IDs in the tree
    folder_tree_query = text("""
        WITH RECURSIVE folder_tree AS (
            SELECT id FROM folders WHERE id = :folder_id AND deleted_at IS NULL
            UNION ALL
            SELECT f.id FROM folders f
            INNER JOIN folder_tree ft ON f.parent_id = ft.id
            WHERE f.deleted_at IS NULL
        )
        SELECT id FROM folder_tree
    """)
    result = await db.execute(folder_tree_query, {"folder_id": folder_id})
    folder_ids = [row[0] for row in result.fetchall()]

    if not folder_ids:
        return

    # Get all files in these folders
    files_query = text("SELECT id, storage_path FROM files WHERE folder_id = ANY(:folder_ids) AND deleted_at IS NULL")
    files_result = await db.execute(files_query, {"folder_ids": folder_ids})
    files_info = files_result.fetchall()

    # Move files to trash on disk and update DB
    for file_id, storage_path in files_info:
        try:
            new_path = move_to_trash(storage_path)
            await db.execute(
                text("UPDATE files SET storage_path = :new_path, deleted_at = :deleted_at WHERE id = :id"),
                {"new_path": new_path, "deleted_at": delete_time, "id": file_id}
            )
        except Exception as e:
            print(f"Warning: Could not move file {file_id} to trash: {e}")
            # Still mark as deleted even if move failed
            await db.execute(
                text("UPDATE files SET deleted_at = :deleted_at WHERE id = :id"),
                {"deleted_at": delete_time, "id": file_id}
            )

    # Mark all folders as deleted
    await db.execute(
        text("UPDATE folders SET deleted_at = :deleted_at WHERE id = ANY(:ids)"),
        {"deleted_at": delete_time, "ids": folder_ids}
    )


async def cascade_restore_folder(db: AsyncSession, folder_id: str):
    """Cascade restore: unmark folder and all contents as deleted, restore files from trash"""

    # Get all folder IDs in the tree (including deleted ones)
    folder_tree_query = text("""
        WITH RECURSIVE folder_tree AS (
            SELECT id FROM folders WHERE id = :folder_id
            UNION ALL
            SELECT f.id FROM folders f
            INNER JOIN folder_tree ft ON f.parent_id = ft.id
        )
        SELECT id FROM folder_tree
    """)
    result = await db.execute(folder_tree_query, {"folder_id": folder_id})
    folder_ids = [row[0] for row in result.fetchall()]

    if not folder_ids:
        return

    # Get all deleted files in these folders
    files_query = text("SELECT id, storage_path FROM files WHERE folder_id = ANY(:folder_ids) AND deleted_at IS NOT NULL")
    files_result = await db.execute(files_query, {"folder_ids": folder_ids})
    files_info = files_result.fetchall()

    # Restore files from trash on disk and update DB
    for file_id, storage_path in files_info:
        try:
            new_path = restore_from_trash(storage_path)
            await db.execute(
                text("UPDATE files SET storage_path = :new_path, deleted_at = NULL WHERE id = :id"),
                {"new_path": new_path, "id": file_id}
            )
        except Exception as e:
            print(f"Warning: Could not restore file {file_id} from trash: {e}")
            # Still mark as restored even if move failed
            await db.execute(
                text("UPDATE files SET deleted_at = NULL WHERE id = :id"),
                {"id": file_id}
            )

    # Mark all folders as restored
    await db.execute(
        text("UPDATE folders SET deleted_at = NULL WHERE id = ANY(:ids)"),
        {"ids": folder_ids}
    )


router = APIRouter()

@router.get("/root", response_model=FolderContentsResponse)
async def list_root_contents(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # Root folders
    f_query = select(Folder).where(Folder.parent_id == None, Folder.deleted_at == None)
    # Root files
    file_query = select(File).where(File.folder_id == None, File.deleted_at == None)
    
    if current_user.role != UserRole.SUPERADMIN:
        permitted_ids = await get_accessible_folder_ids(db, current_user, require_write=False)
        if not permitted_ids:
            return {
                "id": None,
                "name": "My Drive",
                "subfolders": [],
                "files": []
            }
        f_query = f_query.where(Folder.id.in_(permitted_ids))
        file_query = file_query.where(File.folder_id.in_(permitted_ids))
        
    f_result = await db.execute(f_query)
    file_result = await db.execute(file_query)
    
    subfolders = f_result.scalars().all()
    files = file_result.scalars().all()
    
    # Calculate size for each subfolder
    for folder in subfolders:
        folder.size_bytes = await calculate_folder_size(db, folder.id, current_user.id)
    
    return {
        "id": None,
        "name": "My Drive",
        "subfolders": subfolders,
        "files": files
    }

@router.get("/{folder_id}", response_model=FolderContentsResponse)
async def get_folder_contents(
    folder_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(Folder).where(Folder.id == folder_id))
    db_folder = result.scalar_one_or_none()
    if not db_folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    
    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_read(db, current_user, folder_id)

    # Subfolders
    f_query = select(Folder).where(Folder.parent_id == folder_id, Folder.deleted_at == None)
    # Files
    file_query = select(File).where(File.folder_id == folder_id, File.deleted_at == None)
    
    f_result = await db.execute(f_query)
    file_result = await db.execute(file_query)
    
    subfolders = f_result.scalars().all()
    files = file_result.scalars().all()
    
    # Calculate size for each subfolder
    for folder in subfolders:
        folder.size_bytes = await calculate_folder_size(db, folder.id, current_user.id)
    
    return {
        "id": db_folder.id,
        "name": db_folder.name,
        "parent_id": db_folder.parent_id,
        "subfolders": subfolders,
        "files": files
    }

@router.get("/", response_model=List[FolderResponse])
async def list_folders(
    parent_id: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    query = select(Folder).where(Folder.deleted_at == None)
    if parent_id:
        query = query.where(Folder.parent_id == parent_id)
    else:
        query = query.where(Folder.parent_id == None)
    
    if current_user.role != UserRole.SUPERADMIN:
        if parent_id:
            await require_folder_read(db, current_user, parent_id)
        else:
            permitted_ids = await get_accessible_folder_ids(db, current_user, require_write=False)
            if not permitted_ids:
                return []
            query = query.where(Folder.id.in_(permitted_ids))
        
    result = await db.execute(query)
    return result.scalars().all()

@router.get("/test")
async def test_folders():
    return {"status": "ok"}

@router.post("/", response_model=FolderResponse)
async def create_folder(
    folder: FolderCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    if current_user.role != UserRole.SUPERADMIN:
        if folder.parent_id:
            await require_folder_write(db, current_user, folder.parent_id)
        else:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)

    db_folder = Folder(
        name=folder.name,
        # Treat empty string as None (Root)
        parent_id=folder.parent_id if folder.parent_id else None,
        owner_id=current_user.id
    )
    db.add(db_folder)
    await db.commit()
    await db.refresh(db_folder)
    await log_action(db, current_user.id, "CREATE_FOLDER", "FOLDER", db_folder.id, request.client.host, {"name": folder.name})
    return db_folder

@router.patch("/{folder_id}", response_model=FolderResponse)
async def update_folder(
    folder_id: str,
    folder_update: FolderUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(Folder).where(Folder.id == folder_id))
    db_folder = result.scalar_one_or_none()
    if not db_folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    
    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_write(db, current_user, folder_id)
    
    update_data = folder_update.model_dump(exclude_unset=True)
    
    # Cycle prevention
    if "parent_id" in update_data and update_data["parent_id"] is not None:
        if current_user.role != UserRole.SUPERADMIN:
            await require_folder_write(db, current_user, update_data["parent_id"])
        target_id = update_data["parent_id"]
        if target_id == folder_id:
            raise HTTPException(status_code=400, detail="Cannot move folder into itself")
        
        # Check if target is a descendant of current folder
        curr = target_id
        while curr:
            res = await db.execute(select(Folder).where(Folder.id == curr))
            f = res.scalar_one_or_none()
            if not f:
                break
            if f.parent_id == folder_id:
                raise HTTPException(status_code=400, detail="Cannot move folder into its own descendant")
            curr = f.parent_id
    elif "parent_id" in update_data and update_data["parent_id"] is None:
        if current_user.role != UserRole.SUPERADMIN:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)

    for key, value in update_data.items():
        setattr(db_folder, key, value)
    
    await db.commit()
    await db.refresh(db_folder)
    await log_action(db, current_user.id, "UPDATE_FOLDER", "FOLDER", folder_id, request.client.host, update_data)
    return db_folder

@router.delete("/{folder_id}")
async def soft_delete_folder(
    folder_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(Folder).where(Folder.id == folder_id))
    db_folder = result.scalar_one_or_none()
    if not db_folder:
        raise HTTPException(status_code=404, detail="Folder not found")

    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_write(db, current_user, folder_id)

    # Cascade soft delete: folder + all subfolders + all files
    delete_time = datetime.now(timezone.utc)
    await cascade_soft_delete_folder(db, folder_id, delete_time)
    await db.commit()
    await log_action(db, current_user.id, "DELETE_FOLDER_SOFT", "FOLDER", folder_id, request.client.host)
    return {"status": "success", "message": "Folder and contents moved to trash"}

@router.delete("/trash/{folder_id}")
async def permanent_delete_folder(
    folder_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(Folder).where(Folder.id == folder_id))
    db_folder = result.scalar_one_or_none()
    if not db_folder or not db_folder.deleted_at:
        raise HTTPException(status_code=404, detail="Folder not found in trash")
    
    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_write(db, current_user, folder_id)
    
    # Use recursive delete to clean up files and subfolders
    await recursively_delete_folder(db, folder_id, current_user.id)
    # await db.delete(db_folder) # Handled by recursive function
    await db.commit()
    await log_action(db, current_user.id, "PERMANENT_DELETE_FOLDER", "FOLDER", folder_id, request.client.host)
    return {"status": "success", "message": "Folder permanently deleted"}

@router.post("/trash/{folder_id}/restore")
async def restore_folder(
    folder_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(Folder).where(Folder.id == folder_id))
    db_folder = result.scalar_one_or_none()
    if not db_folder or not db_folder.deleted_at:
        raise HTTPException(status_code=404, detail="Folder not found in trash")

    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_write(db, current_user, folder_id)

    # Cascade restore: folder + all subfolders + all files
    await cascade_restore_folder(db, folder_id)
    await db.commit()
    await log_action(db, current_user.id, "RESTORE_FOLDER", "FOLDER", folder_id, request.client.host)
    return {"status": "success", "message": "Folder and contents restored"}

@router.get("/{folder_id}/download")
async def download_folder(
    folder_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # 1. Fetch Folder
    result = await db.execute(select(Folder).where(Folder.id == folder_id))
    root_folder = result.scalar_one_or_none()
    if not root_folder:
        raise HTTPException(status_code=404, detail="Folder not found")

    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_read(db, current_user, folder_id)

    # 2. Recursive Collector Helper
    async def collect_files(f_id, path_prefix):
        f_res = await db.execute(select(File).where(File.folder_id == f_id, File.deleted_at == None))
        files = f_res.scalars().all()
        collected = []
        for file in files:
            if os.path.exists(file.storage_path):
                collected.append({
                    "storage_path": file.storage_path,
                    "archive_name": os.path.join(path_prefix, file.name)
                })

        s_res = await db.execute(select(Folder).where(Folder.parent_id == f_id, Folder.deleted_at == None))
        subs = s_res.scalars().all()
        for sub in subs:
            sub_collected = await collect_files(sub.id, os.path.join(path_prefix, sub.name))
            collected.extend(sub_collected)

        return collected

    # 3. Collect all files
    all_files = await collect_files(folder_id, root_folder.name)

    # 4. Streaming ZIP generator for large folders
    import tempfile

    # Create temp file for ZIP (better for large folders)
    temp_zip = tempfile.NamedTemporaryFile(delete=False, suffix='.zip')
    temp_zip_path = temp_zip.name
    temp_zip.close()

    try:
        with zipfile.ZipFile(temp_zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:
            for item in all_files:
                zf.write(item["storage_path"], item["archive_name"])

        # Stream the file in chunks
        def iter_file():
            CHUNK_SIZE = 1024 * 1024  # 1MB chunks
            try:
                with open(temp_zip_path, 'rb') as f:
                    while chunk := f.read(CHUNK_SIZE):
                        yield chunk
            finally:
                # Clean up temp file even if client disconnects early
                if os.path.exists(temp_zip_path):
                    os.unlink(temp_zip_path)

        zip_size = os.path.getsize(temp_zip_path)
        filename = urllib.parse.quote(f"{root_folder.name}.zip")

        await log_action(db, current_user.id, "DOWNLOAD_FOLDER", "FOLDER", folder_id, request.client.host)

        return StreamingResponse(
            iter_file(),
            media_type="application/zip",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{filename}",
                "Content-Length": str(zip_size)
            }
        )
    except Exception as e:
        # Clean up on error
        if os.path.exists(temp_zip_path):
            os.unlink(temp_zip_path)
        raise HTTPException(status_code=500, detail=f"Failed to create ZIP: {str(e)}")
