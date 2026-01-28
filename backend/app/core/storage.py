import os
import shutil
import uuid
import aiofiles
from typing import Tuple
from datetime import datetime
from .config import settings

# Chunk size for streaming large files (1MB)
CHUNK_SIZE = 1024 * 1024

def ensure_dirs():
    os.makedirs(settings.ACTIVE_DIR, exist_ok=True)
    os.makedirs(settings.VERSIONS_DIR, exist_ok=True)
    os.makedirs(settings.TRASH_DIR, exist_ok=True)
    os.makedirs(settings.TEMP_DIR, exist_ok=True)
    os.makedirs(settings.ARCHIVE_DIR, exist_ok=True)

def save_active_file(file_content: bytes, original_name: str) -> Tuple[str, str]:
    """Saves file to active storage, returns (uuid_filename, storage_path)"""
    ensure_dirs()
    ext = os.path.splitext(original_name)[1]
    u_name = f"{uuid.uuid4()}{ext}"
    path = os.path.join(settings.ACTIVE_DIR, u_name)
    with open(path, "wb") as f:
        f.write(file_content)
    return u_name, path

def save_active_file_stream(file_obj, original_name: str) -> Tuple[str, str, int]:
    """Saves file to TEMP storage from stream, returns (uuid_name, temp_path, size)"""
    ensure_dirs()
    ext = os.path.splitext(original_name)[1]
    u_name = f"{uuid.uuid4()}{ext}"
    temp_path = os.path.join(settings.TEMP_DIR, u_name)
    with open(temp_path, "wb") as f:
        shutil.copyfileobj(file_obj, f)
    size = os.path.getsize(temp_path)
    return u_name, temp_path, size

async def save_file_chunked(upload_file, original_name: str) -> Tuple[str, str, int]:
    """
    Async chunked file save for large files (up to 10GB).
    Reads and writes in 1MB chunks to avoid memory issues.
    """
    ensure_dirs()
    ext = os.path.splitext(original_name)[1]
    u_name = f"{uuid.uuid4()}{ext}"
    temp_path = os.path.join(settings.TEMP_DIR, u_name)

    size = 0
    async with aiofiles.open(temp_path, 'wb') as out_file:
        while True:
            chunk = await upload_file.read(CHUNK_SIZE)
            if not chunk:
                break
            await out_file.write(chunk)
            size += len(chunk)

    return u_name, temp_path, size

def finalize_from_temp(temp_path: str, u_name: str) -> str:
    """Moves file from TEMP to ACTIVE storage"""
    ensure_dirs()
    active_path = os.path.join(settings.ACTIVE_DIR, u_name)
    shutil.move(temp_path, active_path)
    return active_path

def move_to_trash(current_path: str) -> str:
    """Moves file to trash, returns new path"""
    ensure_dirs()
    filename = os.path.basename(current_path)
    trash_path = os.path.join(settings.TRASH_DIR, filename)
    if os.path.exists(current_path):
        shutil.move(current_path, trash_path)
    return trash_path

def restore_from_trash(trash_path: str) -> str:
    """Restores file from trash to active"""
    ensure_dirs()
    filename = os.path.basename(trash_path)
    active_path = os.path.join(settings.ACTIVE_DIR, filename)
    if os.path.exists(trash_path):
        shutil.move(trash_path, active_path)
    return active_path

def move_to_archive(current_path: str) -> str:
    """Moves file to archive, returns new path"""
    ensure_dirs()
    filename = os.path.basename(current_path)
    archive_path = os.path.join(settings.ARCHIVE_DIR, filename)
    if os.path.exists(current_path):
        # Overwrite if exists in archive (unlikely with UUIDs but safe)
        if os.path.exists(archive_path):
            os.remove(archive_path)
        shutil.move(current_path, archive_path)
    return archive_path

def permanently_delete_file(file_path: str) -> bool:
    """Permanently deletes file from disk, freeing up storage space. Returns True if deleted."""
    if file_path and os.path.exists(file_path):
        try:
            os.remove(file_path)
            return True
        except OSError as e:
            print(f"Error deleting file {file_path}: {e}")
            return False
    return False

def move_to_versions(current_path: str, file_id: str, version_no: int) -> str:
    """Moves old version to version storage"""
    ensure_dirs()
    ver_dir = os.path.join(settings.VERSIONS_DIR, file_id)
    os.makedirs(ver_dir, exist_ok=True)
    
    ext = os.path.splitext(current_path)[1]
    ver_filename = f"v{version_no}_{datetime.now().strftime('%Y%m%d%H%M%S')}{ext}"
    ver_path = os.path.join(ver_dir, ver_filename)
    if os.path.exists(current_path):
        shutil.copy2(current_path, ver_path)
    return ver_path

def get_total_storage_usage() -> int:
    """Calculates total size of all files in active storage in bytes"""
    if not os.path.exists(settings.ACTIVE_DIR):
        return 0
    total_size = 0
    for dirpath, dirnames, filenames in os.walk(settings.ACTIVE_DIR):
        for f in filenames:
            fp = os.path.join(dirpath, f)
            try:
                total_size += os.path.getsize(fp)
            except OSError:
                continue
    return total_size

def is_quota_exceeded(additional_bytes: int) -> bool:
    """Checks if current usage + additional_bytes exceeds limit"""
    current_usage = get_total_storage_usage()
    limit_bytes = int(settings.MAX_QUOTA_GB) * (1024 ** 3)
    return (current_usage + additional_bytes) > limit_bytes
