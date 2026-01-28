import asyncio
import sys
import os

# Add the current directory to sys.path to ensure 'app' can be imported
sys.path.append(os.getcwd())

from app.core.database import AsyncSessionLocal
from app.models.models import User, UserRole
from app.core.auth import get_password_hash
from sqlalchemy import select, update

async def debug_login():
    if os.getenv("DEBUG_LOGIN_ENABLE") != "1":
        print("DEBUG_LOGIN_ENABLE is not set. Refusing to run debug login.")
        return

    debug_password = os.getenv("DEBUG_LOGIN_PASSWORD")
    debug_username = os.getenv("DEBUG_LOGIN_USERNAME", "superadmin")

    if not debug_password:
        print("DEBUG_LOGIN_PASSWORD is not set. Refusing to run debug login.")
        return

    print("Connecting to database...")
    try:
        async with AsyncSessionLocal() as db:
            print("Connected.")
            
            # Check for superadmin
            print(f"Checking for '{debug_username}' user...")
            result = await db.execute(select(User).where(User.username == debug_username))
            user = result.scalar_one_or_none()
            
            if user:
                print(f"User '{debug_username}' found. ID: {user.id}, Role: {user.role}")
                # Reset password for debug user
                # Check if we need to update (we'll just update to be sure)
                new_hash = get_password_hash(debug_password)
                await db.execute(
                    update(User)
                    .where(User.username == debug_username)
                    .values(hashed_password=new_hash, is_active=True, role=UserRole.SUPERADMIN)
                )
                await db.commit()
                print(f"Password for '{debug_username}' reset from DEBUG_LOGIN_PASSWORD.")
            else:
                print(f"User '{debug_username}' NOT found. Creating...")
                new_user = User(
                    username=debug_username,
                    hashed_password=get_password_hash(debug_password),
                    full_name="Super Admin",
                    role=UserRole.SUPERADMIN,
                    is_active=True
                )
                db.add(new_user)
                await db.commit()
                print(f"User '{debug_username}' created with DEBUG_LOGIN_PASSWORD.")
                
    except Exception as e:
        print(f"ERROR: {e}")
        import traceback
        traceback.print_exc()

if __name__ == "__main__":
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    asyncio.run(debug_login())
