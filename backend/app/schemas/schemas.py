from __future__ import annotations
from pydantic import BaseModel, ConfigDict
from typing import Optional, List, Dict, Any
from datetime import datetime
from ..models.models import UserRole

# Auth
class Token(BaseModel):
    access_token: str
    token_type: str

class TokenData(BaseModel):
    username: Optional[str] = None
    role: Optional[str] = None

class LoginRequest(BaseModel):
    username: str
    password: str

# User
class UserBase(BaseModel):
    username: str
    full_name: Optional[str] = None
    role: UserRole = UserRole.USER

class UserCreate(UserBase):
    password: str

class UserResponse(UserBase):
    id: int
    is_active: bool
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)

class AdminResetPasswordRequest(BaseModel):
    username: str
    new_password: str

class FolderAccessEntry(BaseModel):
    folder_id: str
    can_read: bool = True
    can_write: bool = False

class FolderAccessSetRequest(BaseModel):
    entries: List[FolderAccessEntry]

class FolderAccessResponse(FolderAccessEntry):
    user_id: int
    model_config = ConfigDict(from_attributes=True)

# Folder
class FolderBase(BaseModel):
    name: str
    parent_id: Optional[str] = None

class FolderCreate(FolderBase):
    pass

class FolderUpdate(BaseModel):
    name: Optional[str] = None
    parent_id: Optional[str] = None
    is_starred: Optional[bool] = None

class FolderResponse(FolderBase):
    id: str
    owner_id: int
    created_at: datetime
    deleted_at: Optional[datetime] = None
    is_starred: bool
    size_bytes: Optional[int] = 0
    model_config = ConfigDict(from_attributes=True)

# File
class FileBase(BaseModel):
    name: str
    folder_id: Optional[str] = None

class FileUpdate(BaseModel):
    name: Optional[str] = None
    folder_id: Optional[str] = None
    is_starred: Optional[bool] = None

class FileResponse(FileBase):
    id: str
    extension: Optional[str] = None
    size_bytes: int
    mime_type: Optional[str] = None
    owner_id: int
    created_at: datetime
    updated_at: datetime
    deleted_at: Optional[datetime] = None
    is_starred: bool
    model_config = ConfigDict(from_attributes=True)

class FileVersionResponse(BaseModel):
    id: str
    file_id: str
    version_no: int
    size_bytes: int
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)

# Consolidated responses
class FolderContentsResponse(BaseModel):
    id: Optional[str] = None
    name: Optional[str] = None
    parent_id: Optional[str] = None
    subfolders: List[FolderResponse]
    files: List[FileResponse]

# Audit
class AuditLogResponse(BaseModel):
    id: int
    user_id: Optional[int]
    ip_address: Optional[str]
    action: str
    target_type: Optional[str]
    target_id: Optional[str]
    details: Optional[Dict[str, Any]]
    timestamp: datetime
    model_config = ConfigDict(from_attributes=True)

class HealthResponse(BaseModel):
    status: str
    db: str

class StorageUsageResponse(BaseModel):
    total_bytes: int
    used_bytes: int
    quota_gb: int
    breakdown: Dict[str, int] = {}

# Bulk Operations
class BulkMoveRequest(BaseModel):
    files: List[str]
    folders: List[str]
    target_folder_id: Optional[str] = None

class BulkDeleteRequest(BaseModel):
    files: List[str]
    folders: List[str]

class BulkStarRequest(BaseModel):
    file_ids: List[str]
    starred: bool

class BulkRestoreRequest(BaseModel):
    files: List[str]
    folders: List[str]

class BulkPurgeRequest(BaseModel):
    files: List[str]
    folders: List[str]
