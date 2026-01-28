from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File as FastAPIFile
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, delete, or_
from sqlalchemy.orm import selectinload, aliased
from typing import List, Optional
import os
import sys
import urllib.parse
from datetime import datetime, timezone
from ..core.database import get_db
from ..models.models import File, FileVersion, User, UserRole, Folder
from ..schemas.schemas import FileResponse, FileVersionResponse, FileUpdate
from .auth import get_current_user
import uuid
from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File as FastAPIFile, Form
from ..core.storage import save_active_file, save_active_file_stream, save_file_chunked, finalize_from_temp, move_to_trash, restore_from_trash, move_to_versions, is_quota_exceeded, permanently_delete_file
from ..core.audit import log_action
from ..core.permissions import (
    get_accessible_folder_ids,
    require_folder_read,
    require_folder_write,
    ACCESS_DENIED_DETAIL,
)
from ..core.config import settings

router = APIRouter()

@router.patch("/{file_id}", response_model=FileResponse)
async def update_file(
    file_id: str,
    file_update: FileUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(File).where(File.id == file_id))
    db_file = result.scalar_one_or_none()
    if not db_file:
        raise HTTPException(status_code=404, detail="File not found")
    
    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_write(db, current_user, db_file.folder_id)
    
    update_data = file_update.model_dump(exclude_unset=True)
    if "folder_id" in update_data:
        if update_data["folder_id"] is None:
            if current_user.role != UserRole.SUPERADMIN:
                raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)
        elif current_user.role != UserRole.SUPERADMIN:
            await require_folder_write(db, current_user, update_data["folder_id"])
    for key, value in update_data.items():
        setattr(db_file, key, value)
    
    await db.commit()
    await db.refresh(db_file)
    await log_action(db, current_user.id, "UPDATE_FILE", "FILE", file_id, request.client.host, update_data)
    return db_file

@router.get("/", response_model=List[FileResponse])
async def list_files(
    folder_id: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    query = select(File).where(File.deleted_at == None)
    if folder_id:
        query = query.where(File.folder_id == folder_id)
    else:
        query = query.where(File.folder_id == None)
        
    if current_user.role != UserRole.SUPERADMIN:
        if folder_id:
            await require_folder_read(db, current_user, folder_id)
        permitted_ids = await get_accessible_folder_ids(db, current_user, require_write=False)
        if not permitted_ids:
            return []
        query = query.where(File.folder_id.in_(permitted_ids))
    
    result = await db.execute(query)
    return result.scalars().all()

@router.post("/{file_id}/share")
async def share_file(
    file_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # 1. Verify file exists and ownership
    result = await db.execute(select(File).where(File.id == file_id))
    db_file = result.scalar_one_or_none()
    if not db_file:
         raise HTTPException(status_code=404, detail="File not found")
         
    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_read(db, current_user, db_file.folder_id)

    from ..models.models import ShareLink
    import secrets
    from datetime import timedelta
    
    # 2. Check for existing active share
    active_share = await db.execute(
        select(ShareLink).where(
            ShareLink.file_id == file_id,
            ShareLink.expires_at > datetime.now(timezone.utc),
            ShareLink.revoked_at == None
        )
    )
    existing = active_share.scalars().first()
    
    # Construct absolute URL using PUBLIC_BASE_URL
    base_url = settings.PUBLIC_BASE_URL.rstrip('/')
    try:
        req_base = str(request.base_url).rstrip('/')
        if req_base:
            base_url = req_base
    except Exception:
        pass
    
    if existing:
        return {
            "share_url": f"{base_url}/s/{existing.token}",
            "expires_at": existing.expires_at,
            "permission": "view"
        }

    # 3. Create new share
    token = secrets.token_urlsafe(32)
    ttl_days = getattr(settings, 'SHARE_TTL_DAYS', 7)
    expires_at = datetime.now(timezone.utc) + timedelta(days=ttl_days)
    
    new_share = ShareLink(
        file_id=file_id,
        token=token,
        expires_at=expires_at,
        created_by=current_user.id
    )
    db.add(new_share)
    await db.commit()
    
    return {
        "share_url": f"{base_url}/s/{token}",
        "expires_at": expires_at,
        "permission": "view"
    }

async def ensure_folder_structure(
    db: AsyncSession, 
    user_id: int, 
    parent_id: Optional[str], 
    relative_path: str
) -> Optional[str]:
    """
    Ensures that the folder structure for 'Path/To/File' exists starting from parent_id.
    Returns the folder_id where the file should be placed.
    """
    if not relative_path:
        return parent_id

    # relative_path comes as "Parent/Child/filename.txt" from webkitRelativePath (always uses forward slashes)
    # We split by "/" and take everything except the last part (filename)
    parts = relative_path.split("/")[:-1]
    
    if not parts:
        return parent_id
    
    current_parent = parent_id

    for part in parts:
        if not part: continue
        
        # Check if folder exists under current_parent
        query = select(Folder).where(
            Folder.name == part, 
            Folder.deleted_at == None
        )
        if current_parent:
            query = query.where(Folder.parent_id == current_parent)
        else:
            query = query.where(Folder.parent_id == None)
            
        result = await db.execute(query.order_by(Folder.created_at.asc()))
        existing_folder = result.scalars().first()
        
        if existing_folder:
            current_parent = existing_folder.id
        else:
            # Create it
            new_folder = Folder(
                name=part,
                parent_id=current_parent,
                owner_id=user_id,
                created_at=datetime.now(timezone.utc)
            )
            db.add(new_folder)
            await db.flush() # flush to get id
            current_parent = new_folder.id
            
    return current_parent

@router.post("/upload", response_model=FileResponse)
async def upload_file(
    request: Request,
    folder_id: Optional[str] = None,
    relative_path: Optional[str] = Form(None),
    file: UploadFile = FastAPIFile(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    if current_user.role != UserRole.SUPERADMIN:
        if folder_id:
            await require_folder_write(db, current_user, folder_id)
        else:
            raise HTTPException(status_code=403, detail=ACCESS_DENIED_DETAIL)

    # If relative path is provided, ensure folder structure exists
    target_folder_id = folder_id
    if relative_path:
        target_folder_id = await ensure_folder_structure(db, current_user.id, folder_id, relative_path)

    # 1. Save to temp location using async chunked upload (supports large files up to 10GB)
    try:
        u_name, temp_path, size = await save_file_chunked(file, file.filename)
    except Exception as e:
        print(f"Upload error: {e}")
        raise HTTPException(status_code=500, detail=f"Upload failed: {str(e)}")

    # 2. Check quota with actual size BEFORE finalizing
    if is_quota_exceeded(size):
        if os.path.exists(temp_path):
            os.remove(temp_path)
        raise HTTPException(status_code=400, detail="System quota exceeded (15GB limit)")

    # 3. Finalize: move from temp to active
    active_path = finalize_from_temp(temp_path, u_name)

    # 4. Check for existing file (Versioning)
    result = await db.execute(
        select(File)
        .where(File.name == file.filename, File.folder_id == target_folder_id, File.deleted_at == None)
        .options(selectinload(File.versions))
    )
    existing_file = result.scalar_one_or_none()
    
    if existing_file:
        # Move current active file to versions
        version_no = len(existing_file.versions) + 1
        ver_path = move_to_versions(existing_file.storage_path, existing_file.id, version_no)
        
        new_ver = FileVersion(
            file_id=existing_file.id,
            version_no=version_no,
            size_bytes=existing_file.size_bytes,
            storage_path=existing_file.storage_path
        )
        db.add(new_ver)
        
        # Clean up old file on disk (already copied to versions)
        if os.path.exists(existing_file.storage_path):
            os.remove(existing_file.storage_path)

        # Update metadata for the new version
        existing_file.storage_path = active_path
        existing_file.size_bytes = size
        existing_file.updated_at = datetime.now(timezone.utc)
        
        await db.commit()
        await db.refresh(existing_file)
        await log_action(db, current_user.id, "UPLOAD_VERSION", "FILE", existing_file.id, request.client.host)
        return existing_file
    else:
        # Create new file record
        ext = os.path.splitext(file.filename)[1]
        db_file = File(
            name=file.filename,
            extension=ext,
            size_bytes=size,
            mime_type=file.content_type,
            folder_id=target_folder_id,
            owner_id=current_user.id,
            storage_path=active_path
        )
        db.add(db_file)
        await db.commit()
        await db.refresh(db_file)
        await log_action(db, current_user.id, "UPLOAD_FILE", "FILE", db_file.id, request.client.host)
        return db_file

@router.get("/{file_id}/download")
async def download_file(
    file_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(File).where(File.id == file_id))
    db_file = result.scalar_one_or_none()
    if not db_file:
        raise HTTPException(status_code=404, detail="File not found")

    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_read(db, current_user, db_file.folder_id)

    if not os.path.exists(db_file.storage_path):
        raise HTTPException(status_code=404, detail="File data missing on server")

    # Use 1MB chunks for faster downloads
    DOWNLOAD_CHUNK_SIZE = 1024 * 1024  # 1MB

    def iterfile():
        with open(db_file.storage_path, "rb") as f:
            while chunk := f.read(DOWNLOAD_CHUNK_SIZE):
                yield chunk

    file_size = os.path.getsize(db_file.storage_path)
    filename = urllib.parse.quote(db_file.name)

    await log_action(db, current_user.id, "DOWNLOAD_FILE", "FILE", file_id, request.client.host)
    return StreamingResponse(
        iterfile(),
        media_type=db_file.mime_type or "application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{filename}",
            "Content-Length": str(file_size),
            "Accept-Ranges": "bytes"
        }
    )

@router.get("/{file_id}/open")
async def open_file(
    file_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(File).where(File.id == file_id))
    db_file = result.scalar_one_or_none()
    if not db_file:
        raise HTTPException(status_code=404, detail="File not found")

    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_read(db, current_user, db_file.folder_id)

    if not os.path.exists(db_file.storage_path):
        raise HTTPException(status_code=404, detail="File data missing on server")

    # Use 1MB chunks for faster streaming
    CHUNK_SIZE = 1024 * 1024

    def iterfile():
        with open(db_file.storage_path, "rb") as f:
            while chunk := f.read(CHUNK_SIZE):
                yield chunk

    file_size = os.path.getsize(db_file.storage_path)
    filename = urllib.parse.quote(db_file.name)
    mime = db_file.mime_type or "application/octet-stream"

    await log_action(db, current_user.id, "OPEN_FILE", "FILE", file_id, request.client.host)
    return StreamingResponse(
        iterfile(),
        media_type=mime,
        headers={
            "Content-Disposition": f"inline; filename*=UTF-8''{filename}",
            "Content-Length": str(file_size)
        }
    )

@router.delete("/{file_id}")
async def delete_file(
    file_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(File).where(File.id == file_id))
    db_file = result.scalar_one_or_none()
    if not db_file:
        raise HTTPException(status_code=404, detail="File not found")
    
    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_write(db, current_user, db_file.folder_id)
    
    new_path = move_to_trash(db_file.storage_path)
    db_file.storage_path = new_path
    db_file.deleted_at = datetime.now(timezone.utc)
    await db.commit()
    await log_action(db, current_user.id, "DELETE_FILE_SOFT", "FILE", file_id, request.client.host)
    return {"status": "success", "message": "File moved to trash"}

@router.post("/trash/{file_id}/restore")
async def restore_file(
    file_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(File).where(File.id == file_id))
    db_file = result.scalar_one_or_none()
    if not db_file or not db_file.deleted_at:
        raise HTTPException(status_code=404, detail="File not found in trash")
    
    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_write(db, current_user, db_file.folder_id)
    
    new_path = restore_from_trash(db_file.storage_path)
    db_file.storage_path = new_path
    db_file.deleted_at = None
    await db.commit()
    await log_action(db, current_user.id, "RESTORE_FILE", "FILE", file_id, request.client.host)
    return {"status": "success", "message": "File restored"}

@router.delete("/trash/{file_id}")
async def permanent_delete_file(
    file_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(File).where(File.id == file_id))
    db_file = result.scalar_one_or_none()
    if not db_file or not db_file.deleted_at:
        raise HTTPException(status_code=404, detail="File not found in trash")
    
    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_write(db, current_user, db_file.folder_id)
    
    # Delete physical versions permanently
    from ..models.models import FileVersion

    v_query = select(FileVersion).where(FileVersion.file_id == file_id)
    v_res = await db.execute(v_query)
    versions = v_res.scalars().all()
    for v in versions:
        permanently_delete_file(v.storage_path)

    # Actually delete from disk permanently (frees storage space)
    permanently_delete_file(db_file.storage_path)
    
    # Explicitly delete share links
    from ..models.models import ShareLink
    await db.execute(delete(ShareLink).where(ShareLink.file_id == file_id))

    await db.delete(db_file)
    await db.commit()
    await log_action(db, current_user.id, "PERMANENT_DELETE_FILE", "FILE", file_id, request.client.host)
    return {"status": "success", "message": "File permanently deleted"}

@router.get("/{file_id}/versions", response_model=List[FileVersionResponse])
async def list_versions(
    file_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # Ensure ownership or admin
    f_result = await db.execute(select(File).where(File.id == file_id))
    db_file = f_result.scalar_one_or_none()
    if not db_file:
        raise HTTPException(status_code=404, detail="File not found")
    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_read(db, current_user, db_file.folder_id)

    result = await db.execute(select(FileVersion).where(FileVersion.file_id == file_id).order_by(FileVersion.version_no.desc()))
    return result.scalars().all()
@router.get("/starred", response_model=List[FileResponse])
async def list_starred_files(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    query = select(File).where(File.is_starred == True, File.deleted_at == None)
    if current_user.role != UserRole.SUPERADMIN:
        permitted_ids = await get_accessible_folder_ids(db, current_user, require_write=False)
        if not permitted_ids:
            return []
        query = query.where(File.folder_id.in_(permitted_ids))
    result = await db.execute(query)
    return result.scalars().all()

@router.post("/{file_id}/star")
async def toggle_star(
    file_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await db.execute(select(File).where(File.id == file_id))
    db_file = result.scalar_one_or_none()
    if not db_file:
        raise HTTPException(status_code=404, detail="File not found")
    if current_user.role != UserRole.SUPERADMIN:
        await require_folder_write(db, current_user, db_file.folder_id)
    
    db_file.is_starred = not db_file.is_starred
    await db.commit()
    return {"is_starred": db_file.is_starred}

@router.get("/recent", response_model=List[FileResponse])
async def list_recent_files(
    limit: int = 50,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    query = select(File).where(File.deleted_at == None).order_by(File.updated_at.desc()).limit(limit)
    if current_user.role != UserRole.SUPERADMIN:
        permitted_ids = await get_accessible_folder_ids(db, current_user, require_write=False)
        if not permitted_ids:
            return []
        query = query.where(File.folder_id.in_(permitted_ids))
    result = await db.execute(query)
    return result.scalars().all()

@router.get("/trash")
async def list_trash(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    from ..models.models import Folder
    from .folders import calculate_folder_size
    
    # Return both files and folders that are soft-deleted
    f_query = select(File).where(File.deleted_at != None)
    fold_query = select(Folder).where(Folder.deleted_at != None)
    
    if current_user.role != UserRole.SUPERADMIN:
        permitted_write_ids = await get_accessible_folder_ids(db, current_user, require_write=True)
        if permitted_write_ids:
            f_query = f_query.where(
                or_(
                    File.owner_id == current_user.id,
                    File.folder_id.in_(permitted_write_ids)
                )
            )
            fold_query = fold_query.where(
                or_(
                    Folder.owner_id == current_user.id,
                    Folder.id.in_(permitted_write_ids)
                )
            )
        else:
            f_query = f_query.where(File.owner_id == current_user.id)
            fold_query = fold_query.where(Folder.owner_id == current_user.id)
        
    f_res = await db.execute(f_query)
    fold_res = await db.execute(fold_query)
    
    files = f_res.scalars().all()
    folders = fold_res.scalars().all()
    
    # Combine into a flat list for the frontend
    items = []
    for f in folders:
        # Calculate size for trash folder
        size = await calculate_folder_size(db, f.id, current_user.id)
        items.append({
            "id": f.id,
            "name": f.name,
            "type": "folder",
            "size_bytes": size,
            "owner_id": f.owner_id,
            "created_at": f.created_at,
            "deleted_at": f.deleted_at,
            "is_starred": f.is_starred
        })
    for f in files:
        items.append({
            "id": f.id,
            "name": f.name,
            "type": f.extension or "file",
            "size_bytes": f.size_bytes,
            "owner_id": f.owner_id,
            "created_at": f.created_at,
            "deleted_at": f.deleted_at,
            "is_starred": f.is_starred
        })
    return items

@router.get("/storage-usage")
async def get_storage_usage(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # Only count active files (not in trash)
    query = select(func.sum(File.size_bytes)).where(File.deleted_at == None)
    permitted_ids = None
    if current_user.role != UserRole.SUPERADMIN:
        permitted_ids = await get_accessible_folder_ids(db, current_user, require_write=False)
        if not permitted_ids:
            return {
                "total_bytes": 0,
                "used_bytes": 0,
                "quota_gb": int(settings.MAX_QUOTA_GB),
                "breakdown": {}
            }
        query = query.where(File.folder_id.in_(permitted_ids))

    result = await db.execute(query)
    used_bytes = result.scalar() or 0

    # Breakdown by extension (only active files)
    breakdown_query = select(File.extension, func.sum(File.size_bytes)).where(File.deleted_at == None)
    if current_user.role != UserRole.SUPERADMIN:
        breakdown_query = breakdown_query.where(File.folder_id.in_(permitted_ids))
    breakdown_query = breakdown_query.group_by(File.extension)
    
    bd_result = await db.execute(breakdown_query)
    raw_breakdown = bd_result.all()
    
    # Map extensions to categories
    categories = {
        "documents": 0,
        "images": 0,
        "videos": 0,
        "archives": 0,
        "other": 0
    }
    
    type_map = {
        "doc": "documents", "docx": "documents", "txt": "documents", "pdf": "documents",
        "xls": "documents", "xlsx": "documents", "ppt": "documents", "pptx": "documents",
        "jpg": "images", "jpeg": "images", "png": "images", "gif": "images", "svg": "images", "webp": "images",
        "mp4": "videos", "mov": "videos", "avi": "videos", "mkv": "videos",
        "zip": "archives", "rar": "archives", "7z": "archives", "tar": "archives", "gz": "archives"
    }

    for ext, size in raw_breakdown:
        if not ext:
            categories["other"] += (size or 0)
            continue
            
        ext_clean = ext.lower().replace('.', '')
        cat = type_map.get(ext_clean, "other")
        categories[cat] += (size or 0)
    
    return {
        "total_bytes": used_bytes,
        "used_bytes": used_bytes,
        "quota_gb": int(settings.MAX_QUOTA_GB),
        "breakdown": categories
    }

@router.delete("/trash")
async def empty_trash(
    request: Request,
    force: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Permanently deletes all files and folders in the trash for the current user.
    """
    from ..models.models import FileVersion, ShareLink

    # 1. Get all deleted files the user can permanently delete
    permitted_write_ids = []
    if current_user.role != UserRole.SUPERADMIN:
        permitted_write_ids = await get_accessible_folder_ids(db, current_user, require_write=True)

    file_query = select(File).where(File.deleted_at != None)
    if force and current_user.role in {UserRole.SUPERADMIN, UserRole.ADMIN}:
        pass
    elif force:
        file_query = file_query.where(File.owner_id == current_user.id)
    elif current_user.role != UserRole.SUPERADMIN:
        if permitted_write_ids:
            file_query = file_query.where(
                or_(
                    File.owner_id == current_user.id,
                    File.folder_id.in_(permitted_write_ids)
                )
            )
        else:
            file_query = file_query.where(File.owner_id == current_user.id)
    result_files = await db.execute(file_query)
    files = result_files.scalars().all()

    deleted_files_count = 0
    file_ids = []

    for f in files:
        file_ids.append(f.id)

        # Delete file versions from disk
        v_res = await db.execute(select(FileVersion).where(FileVersion.file_id == f.id))
        for v in v_res.scalars().all():
            permanently_delete_file(v.storage_path)

        # Permanently delete main file from disk
        permanently_delete_file(f.storage_path)
        deleted_files_count += 1

    # Bulk delete from DB: versions, share links, files
    if file_ids:
        await db.execute(delete(FileVersion).where(FileVersion.file_id.in_(file_ids)))
        await db.execute(delete(ShareLink).where(ShareLink.file_id.in_(file_ids)))
        await db.execute(delete(File).where(File.id.in_(file_ids)))

    # 2. Get all deleted folders and use recursive delete
    from .folders import recursively_delete_folder
    parent_folder = aliased(Folder)
    folder_query = select(Folder).outerjoin(
        parent_folder, Folder.parent_id == parent_folder.id
    ).where(
        Folder.deleted_at != None,
        or_(Folder.parent_id == None, parent_folder.deleted_at == None)
    )
    if force and current_user.role in {UserRole.SUPERADMIN, UserRole.ADMIN}:
        pass
    elif force:
        folder_query = folder_query.where(Folder.owner_id == current_user.id)
    elif current_user.role != UserRole.SUPERADMIN:
        if permitted_write_ids:
            folder_query = folder_query.where(
                or_(Folder.owner_id == current_user.id, Folder.id.in_(permitted_write_ids))
            )
        else:
            folder_query = folder_query.where(Folder.owner_id == current_user.id)
    result_folders = await db.execute(folder_query)
    folders = result_folders.scalars().all()

    deleted_folders_count = 0
    for folder in folders:
        await recursively_delete_folder(db, folder.id, current_user.id)
        deleted_folders_count += 1

    await db.commit()
    await log_action(db, current_user.id, "EMPTY_TRASH", "BULK", None, request.client.host)

    return {
        "status": "success",
        "message": f"Trash emptied. Permanently deleted {deleted_files_count} files and {deleted_folders_count} folders."
    }

@router.post("/{file_id}/open-local")
async def open_file_local(
    file_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    if not settings.ALLOW_LOCAL_OPEN:
        raise HTTPException(status_code=403, detail="Local open disabled")
    if request.client.host not in {"127.0.0.1", "::1"}:
        raise HTTPException(status_code=403, detail="Local open only available on localhost")
    result = await db.execute(select(File).where(File.id == file_id))
    db_file = result.scalar_one_or_none()
    if not db_file:
         raise HTTPException(status_code=404, detail="File not found")
         
    if current_user.role != UserRole.SUPERADMIN:
         await require_folder_read(db, current_user, db_file.folder_id)
         
    if not os.path.exists(db_file.storage_path):
         raise HTTPException(status_code=404, detail="Physical file missing")

    try:
        # Use os.startfile to launch the file with the default associated application (Excel)
        # This only works if the backend is running on the same machine as the user (Localhost)
        if os.name == 'nt': # Windows
            os.startfile(db_file.storage_path)
        else:
            # Fallback for non-Windows (Mac/Linux) - using 'open' or 'xdg-open'
            import subprocess
            if sys.platform == 'darwin':
                subprocess.call(('open', db_file.storage_path))
            else:
                subprocess.call(('xdg-open', db_file.storage_path))
                
    except Exception as e:
        print(f"Failed to launch: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to launch file locally: {str(e)}")
        
    await log_action(db, current_user.id, "OPEN_FILE_LOCAL", "FILE", file_id, "localhost")
    return {"status": "success", "message": "File launched locally"}
