import asyncio
import os
import shutil
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker
from sqlalchemy import select
from app.models.models import File, User, ArchivedFile
from app.core.config import settings
from app.core.database import get_db

# Mock DB setup (using the actual dev db)
DATABASE_URL = settings.DATABASE_URL
engine = create_async_engine(DATABASE_URL, echo=False)
AsyncSessionLocal = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

async def simulate_safe_deletion():
    async with AsyncSessionLocal() as db:
        print("--- Starting Simulation ---")
        
        # 1. Get a File to setup (assuming we have one, or create one)
        # We need a user first
        result = await db.execute(select(User).limit(1))
        user = result.scalar_one_or_none()
        if not user:
            print("No user found, cannot simulate.")
            return

        # Create a dummy physical file
        filename = "test_delete_verify.txt"
        storage_path = os.path.join(settings.STORAGE_ROOT, filename)
        with open(storage_path, "w") as f:
            f.write("This is a test file for safe deletion.")
            
        print(f"Created dummy file at {storage_path}")

        # Create DB record (in Trash)
        from datetime import datetime
        db_file = File(
            name=filename,
            extension=".txt",
            size_bytes=34,
            mime_type="text/plain",
            folder_id=None,
            owner_id=user.id,
            storage_path=storage_path,
            deleted_at=datetime.now() # Already in trash
        )
        db.add(db_file)
        await db.commit()
        await db.refresh(db_file)
        file_id = db_file.id
        print(f"Created DB record {file_id} (In Trash)")

        # 2. Simulate Permanent Delete (Logic from files.py)
        # Re-fetch
        res = await db.execute(select(File).where(File.id == file_id))
        target_file = res.scalar_one_or_none()
        
        if not target_file:
            print("Error: File not saved?")
            return

        print("Executing Archive Logic...")
        
        # Archive dir
        archive_dir = os.path.join(settings.STORAGE_ROOT, "archive")
        os.makedirs(archive_dir, exist_ok=True)
        
        archive_filename = f"ARCHIVED_{filename}"
        archive_path = os.path.join(archive_dir, archive_filename)
        
        # Move
        if os.path.exists(target_file.storage_path):
            try:
                shutil.move(target_file.storage_path, archive_path)
                print(f"File moved to {archive_path}")
            except OSError as e:
                print(f"Move failed: {e}")
                
        # Create Archive Record
        archive_record = ArchivedFile(
            original_id=target_file.id,
            name=target_file.name,
            extension=target_file.extension,
            size_bytes=target_file.size_bytes,
            owner_id=target_file.owner_id,
            archive_path=archive_path
        )
        db.add(archive_record)
        
        # Delete Original
        await db.delete(target_file)
        await db.commit()
        
        print("--- Verification ---")
        
        # Check DB
        res_old = await db.execute(select(File).where(File.id == file_id))
        old_file = res_old.scalar_one_or_none()
        if not old_file:
            print("SUCCESS: Original File record deleted from DB.")
        else:
            print("FAILURE: Original File record STILL EXISTS.")
            
        res_arch = await db.execute(select(ArchivedFile).where(ArchivedFile.original_id == file_id))
        arch_file = res_arch.scalar_one_or_none()
        if arch_file:
            print(f"SUCCESS: ArchivedFile record created. Path: {arch_file.archive_path}")
        else:
            print("FAILURE: ArchivedFile record NOT found.")
            
        # Check Physical
        if os.path.exists(archive_path):
             print("SUCCESS: Physical file exists in archive.")
        else:
             print("FAILURE: Physical file MISSING from archive.")
             
        if not os.path.exists(storage_path):
             print("SUCCESS: Physical file removed from active storage.")
        else:
             print("FAILURE: Physical file STILL EXISTS in active storage.")

if __name__ == "__main__":
    asyncio.run(simulate_safe_deletion())
