import asyncio
import sys
import os

if sys.platform.startswith("win"):
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

# To run: python -m app.core.bootstrap <username> <password> <full_name>
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from app.core.database import AsyncSessionLocal
from app.models.models import User, UserRole
from app.core.auth import get_password_hash

async def create_or_update_superadmin(username, password, full_name):
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(User).where(User.username == username))
        existing_user = result.scalar_one_or_none()
        if existing_user:
            existing_user.hashed_password = get_password_hash(password)
            existing_user.full_name = full_name
            existing_user.role = UserRole.SUPERADMIN
            existing_user.is_active = True
            await session.commit()
            print(f"Superadmin {username} updated successfully")
            return
            
        user = User(
            username=username,
            hashed_password=get_password_hash(password),
            full_name=full_name,
            role=UserRole.SUPERADMIN,
            is_active=True
        )
        session.add(user)
        await session.commit()
        print(f"Superadmin {username} created successfully")

if __name__ == "__main__":
    if len(sys.argv) < 4:
        print("Usage: python -m app.core.bootstrap <username> <password> <full_name>")
    else:
        asyncio.run(create_or_update_superadmin(sys.argv[1], sys.argv[2], sys.argv[3]))
