from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import field_validator, ValidationInfo, model_validator
from typing import List, Union
import os
import json

class Settings(BaseSettings):
    ENV: str = "development"
    PROJECT_NAME: str = "DKZlibrary"
    API_V1_STR: str = "/api/v1"
    SECRET_KEY: str = "change-me-in-env"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24  # 1 day
    
    DATABASE_URL: str = "postgresql+psycopg://app_user:app_pass@localhost:5432/app_db"
    
    STORAGE_ROOT: str = "./storage"
    
    @property
    def ACTIVE_DIR(self) -> str:
        return os.path.join(self.STORAGE_ROOT, "active")
    
    @property
    def VERSIONS_DIR(self) -> str:
        return os.path.join(self.STORAGE_ROOT, "versions")
    
    @property
    def TRASH_DIR(self) -> str:
        return os.path.join(self.STORAGE_ROOT, "trash")
    
    @property
    def TEMP_DIR(self) -> str:
        return os.path.join(self.STORAGE_ROOT, "temp")

    @property
    def ARCHIVE_DIR(self) -> str:
        return os.path.join(self.STORAGE_ROOT, "archive")
    
    BACKUP_ROOT: str = "./backup"
    
    MAX_QUOTA_GB: int = 15

    # Security toggles
    ALLOW_QUERY_TOKEN: bool = False
    ALLOW_LOCAL_OPEN: bool = False
    
    # Share Config
    PUBLIC_BASE_URL: str = "https://your-domain.tld"
    SHARE_TTL_DAYS: int = 7

    ALLOWED_ORIGINS: List[str] = [
        "https://your-domain.tld",
        "https://www.your-domain.tld",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5500",
        "http://127.0.0.1:5500",
    ]
    LOCAL_CORS_ORIGINS: List[str] = [
        "http://127.0.0.1:5500",
        "http://localhost:5500",
        "http://127.0.0.1:8000",
        "http://localhost:8000",
    ]

    @field_validator("ALLOWED_ORIGINS", mode="before")
    @classmethod
    def assemble_cors_origins(cls, v: Union[str, List[str]]) -> Union[List[str], str]:
        if isinstance(v, str) and not v.startswith("["):
            return [i.strip() for i in v.split(",")]
        elif isinstance(v, (list, str)):
            if isinstance(v, str):
                return json.loads(v)
            return v
        raise ValueError(v)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore"
    )

    @model_validator(mode="after")
    def validate_prod_secrets(self):
        # Enforce explicit secrets in production-like environments
        if self.ENV.lower() in {"prod", "production", "staging"}:
            if not self.SECRET_KEY or self.SECRET_KEY.startswith("change-me"):
                raise ValueError("SECRET_KEY must be set via environment for production")
            if not self.DATABASE_URL or "app_user:app_pass" in self.DATABASE_URL:
                raise ValueError("DATABASE_URL must be set via environment for production")
        return self

    @property
    def CORS_ORIGINS(self) -> List[str]:
        env = (self.ENV or "").lower()
        origins = list(self.ALLOWED_ORIGINS)
        if env in {"dev", "local", "development"}:
            for origin in self.LOCAL_CORS_ORIGINS:
                if origin not in origins:
                    origins.append(origin)
        return origins

settings = Settings()
