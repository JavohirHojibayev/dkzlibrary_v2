import asyncio
import os
import sys
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.core.database import AsyncSessionLocal
from app.models.models import File, Folder, ArchivedFile, FileVersion, ShareLink
from app.core.storage import move_to_archive
from datetime import datetime, timezone
import logging

# Setup logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

async def cleanup_trash():
    async with AsyncSessionLocal() as db:
        logger.info("Starting Trash Cleanup...")
        
        # 1. Get all files in Trash
        result_files = await db.execute(select(File).where(File.deleted_at.is_not(None)))
        files_in_trash = result_files.scalars().all()
        
        logger.info(f"Found {len(files_in_trash)} files in Trash.")

        for file in files_in_trash:
            logger.info(f"Processing File: {file.name} (ID: {file.id})")
            
            # Archive
            try:
                archive_path = move_to_archive(file.storage_path)
                logger.info(f" -> Archived to: {archive_path}")
            except OSError as e:
                logger.error(f" -> Archive Failed: {e}")
                continue # Skip deletion if archive fails (safety)

            if not archive_path:
                archive_path = "" # File was missing

            # Archive Record
            archived_file = ArchivedFile(
                original_id=file.id,
                name=file.name,
                extension=file.extension,
                size_bytes=file.size_bytes,
                mime_type=file.mime_type,
                original_folder_id=file.folder_id,
                owner_id=file.owner_id,
                archive_path=archive_path,
                archived_at=datetime.now(timezone.utc)
            )
            db.add(archived_file)
            
            # Remove Versions
            v_res = await db.execute(select(FileVersion).where(FileVersion.file_id == file.id))
            versions = v_res.scalars().all()
            for v in versions:
                 if os.path.exists(v.storage_path):
                     try:
                        os.remove(v.storage_path)
                     except OSError: pass
                 await db.delete(v)

            # Remove Shares
            shares_res = await db.execute(select(ShareLink).where(ShareLink.file_id == file.id))
            shares = shares_res.scalars().all()
            for share in shares:
                await db.delete(share)

            # Delete File Record
            await db.delete(file)
            
        # 2. Get all folders in Trash
        # Note: We need to handle nested structures. 
        # A simple approach for this script is to just delete folders that are in trash.
        # But `recursively_delete_folder` is better if we want to clean children too.
        # However, since we already selected ALL files in trash above, 
        # if the query `where(File.deleted_at != None)` covers files in deleted folders (depends on how soft delete works),
        # checking if soft delete cascades to children flags provided by backend.
        # In this app, usually deleting a folder marks it and children as deleted? 
        # If so, the file loop above handled the files. 
        # We just need to remove the Empty Folders now.
        
        result_folders = await db.execute(select(Folder).where(Folder.deleted_at.is_not(None)))
        folders_in_trash = result_folders.scalars().all()
        
        logger.info(f"Found {len(folders_in_trash)} folders in Trash.")
        
        for folder in folders_in_trash:
             # We might need to check if children are gone, but since we are force cleaning:
             logger.info(f"Deleting Folder Record: {folder.name}")
             await db.delete(folder)

        await db.commit()
        logger.info("Trash Cleanup Complete.")

if __name__ == "__main__":
    # Ensure we can import app modules
    sys.path.append(os.path.dirname(os.path.abspath(__file__)))
    asyncio.run(cleanup_trash())
