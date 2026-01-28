from sqlalchemy.ext.asyncio import AsyncSession
from ..models.models import AuditLog
from typing import Optional, Any, Dict

async def log_action(
    db: AsyncSession,
    user_id: Optional[int],
    action: str,
    target_type: str,
    target_id: str,
    ip_address: str,
    details: Optional[Dict[str, Any]] = None
):
    audit_log = AuditLog(
        user_id=user_id,
        action=action,
        target_type=target_type,
        target_id=target_id,
        ip_address=ip_address,
        details=details
    )
    db.add(audit_log)
    await db.commit()
