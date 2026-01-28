import asyncio
import os
import sys
from sqlalchemy import select
from app.core.database import AsyncSessionLocal
from app.models.models import Folder, User
from app.api.folders import create_folder
from app.schemas.schemas import FolderCreate
from fastapi import Request

# Mock request
class MockRequest:
    client = type('obj', (object,), {'host': '127.0.0.1'})

async def test_create_folder():
    async with AsyncSessionLocal() as db:
        print("Testing Folder Creation...")
        
        # Get a user
        res = await db.execute(select(User).limit(1))
        user = res.scalar_one_or_none()
        if not user:
            print("No user found to test with.")
            return

        folder_data = FolderCreate(name="Test Folder Created via Script")
        try:
            new_folder = await create_folder(
                folder=folder_data,
                request=MockRequest(),
                db=db,
                current_user=user
            )
            print(f"SUCCESS: Created folder '{new_folder.name}' with ID: {new_folder.id}")
            
            # Clean up
            await db.delete(new_folder)
            await db.commit()
            print("Cleaned up test folder.")
            
        except Exception as e:
            print(f"FAILED: {e}")

if __name__ == "__main__":
    sys.path.append(os.path.dirname(os.path.abspath(__file__)))
    asyncio.run(test_create_folder())
