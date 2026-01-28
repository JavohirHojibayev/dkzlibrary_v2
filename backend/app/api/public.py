from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from datetime import datetime, timezone
from fastapi.responses import FileResponse, StreamingResponse
from ..core.database import get_db
from ..models.models import ShareLink, File
import os
import urllib.parse

router = APIRouter()

@router.get("/{token}")
async def access_shared_file(
    token: str,
    db: AsyncSession = Depends(get_db)
):
    # 1. Lookup token
    result = await db.execute(
        select(ShareLink).where(
            ShareLink.token == token,
            ShareLink.revoked_at == None
        )
    )
    share = result.scalar_one_or_none()
    
    if not share:
        raise HTTPException(status_code=404, detail="Link invalid or expired")
        
    # 2. Check expiration
    if share.expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=404, detail="Link expired")

    # 3. Get file info
    f_result = await db.execute(select(File).where(File.id == share.file_id))
    db_file = f_result.scalar_one_or_none()
    
    if not db_file or db_file.deleted_at:
        raise HTTPException(status_code=404, detail="File not found")

    # 4. Stream file
    file_path = db_file.storage_path
    if not os.path.exists(file_path):
         raise HTTPException(status_code=404, detail="File on disk not found")

    # Use existing file streaming logic or simpler FileResponse for now
    # Ensure filename is properly encoded
    filename = db_file.name
    if db_file.extension and not filename.endswith(f".{db_file.extension}"):
        filename = f"{filename}.{db_file.extension}"
        
    encoded_filename = urllib.parse.quote(filename)
    
    return FileResponse(
        path=file_path,
        filename=filename,
        media_type=db_file.mime_type or "application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_filename}"
        }
    )
