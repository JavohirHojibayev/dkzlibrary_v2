import sys
if sys.platform == "win32":
    import asyncio
    from asyncio import WindowsSelectorEventLoopPolicy
    asyncio.set_event_loop_policy(WindowsSelectorEventLoopPolicy())

from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase
from .config import settings

# Replace 'postgresql+psycopg://' with 'postgresql+asyncpg://' or use 'postgresql+psycopg' for sync
# Since the user provided 'postgresql+psycopg', we check if it is for sync or async.
# FastAPI usually uses async for better performance. 
# However, the user provided a postgresql+psycopg URL (e.g. postgresql+psycopg://user:pass@localhost:5432/db)
# which is compatible with psycopg 3. I will use async version of psycopg.

ASYNC_DATABASE_URL = settings.DATABASE_URL.replace("postgresql+psycopg://", "postgresql+psycopg://")
# Psycopg 3 supports async out of the box with +psycopg

engine = create_async_engine(settings.DATABASE_URL, echo=False)
AsyncSessionLocal = async_sessionmaker(autocommit=False, autoflush=False, bind=engine, class_=AsyncSession, expire_on_commit=False)

class Base(DeclarativeBase):
    pass

async def get_db():
    async with AsyncSessionLocal() as session:
        yield session
