import asyncio
import os
import sys

# Add backend to path
sys.path.append(os.path.join(os.getcwd(), 'backend'))

from backend.app.core.storage import get_total_storage_usage, is_quota_exceeded
from backend.app.core.config import settings

print(f"Active Dir: {settings.ACTIVE_DIR}")
print(f"Max Quota: {settings.MAX_QUOTA_GB} GB")

usage = get_total_storage_usage()
print(f"Current Usage: {usage} bytes ({usage / (1024**3):.2f} GB)")

remaining = (settings.MAX_QUOTA_GB * (1024**3)) - usage
print(f"Remaining: {remaining} bytes ({remaining / (1024**2):.2f} MB)")

# Test large file
large_file_size = 71 * 1024 * 1024 # 71 MB
exceeds = is_quota_exceeded(large_file_size)
print(f"Would 71MB file exceed quota? {exceeds}")
