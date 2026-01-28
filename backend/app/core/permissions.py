from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import text, select
from typing import List

from ..models.models import User, UserRole, Folder

ACCESS_DENIED_DETAIL = "Sizda ushbu hujjatdan foydalanish huquqi mavjud emas"


async def get_accessible_folder_ids(
    db: AsyncSession,
    user: User,
    require_write: bool = False
) -> List[str]:
    if user.role == UserRole.SUPERADMIN:
        result = await db.execute(select(Folder.id))
        return [row[0] for row in result.fetchall()]

    query = text(
        """
        WITH RECURSIVE permitted AS (
            SELECT f.id
            FROM folders f
            JOIN user_folder_access ufa ON ufa.folder_id = f.id
            WHERE ufa.user_id = :user_id
              AND (
                (:require_write = TRUE AND ufa.can_write = TRUE)
                OR (:require_write = FALSE AND (ufa.can_read = TRUE OR ufa.can_write = TRUE))
              )
            UNION ALL
            SELECT f.id
            FROM folders f
            JOIN permitted p ON f.parent_id = p.id
        )
        SELECT id FROM permitted
        """
    )
    result = await db.execute(query, {"user_id": user.id, "require_write": require_write})
    return [row[0] for row in result.fetchall()]


async def has_folder_access(
    db: AsyncSession,
    user: User,
    folder_id: str,
    require_write: bool = False
) -> bool:
    if user.role == UserRole.SUPERADMIN:
        return True
    if not folder_id:
        return False

    query = text(
        """
        WITH RECURSIVE ancestors AS (
            SELECT id, parent_id FROM folders WHERE id = :folder_id
            UNION ALL
            SELECT f.id, f.parent_id
            FROM folders f
            JOIN ancestors a ON f.id = a.parent_id
        )
        SELECT 1
        FROM user_folder_access ufa
        JOIN ancestors a ON ufa.folder_id = a.id
        WHERE ufa.user_id = :user_id
          AND (
            (:require_write = TRUE AND ufa.can_write = TRUE)
            OR (:require_write = FALSE AND (ufa.can_read = TRUE OR ufa.can_write = TRUE))
          )
        LIMIT 1
        """
    )
    result = await db.execute(
        query,
        {"folder_id": folder_id, "user_id": user.id, "require_write": require_write}
    )
    return result.scalar() is not None


async def require_folder_read(
    db: AsyncSession,
    user: User,
    folder_id: str
) -> None:
    allowed = await has_folder_access(db, user, folder_id, require_write=False)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=ACCESS_DENIED_DETAIL
        )


async def require_folder_write(
    db: AsyncSession,
    user: User,
    folder_id: str
) -> None:
    allowed = await has_folder_access(db, user, folder_id, require_write=True)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=ACCESS_DENIED_DETAIL
        )
