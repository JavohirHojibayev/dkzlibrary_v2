import sys
import os

# Add parent dir to path to allow imports
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

print("Checking imports...")
try:
    from app.api import files
    print("Files router imported successfully.")
except Exception as e:
    print(f"FAILED to import files router: {e}")

try:
    from app.api import folders
    print("Folders router imported successfully.")
except Exception as e:
    print(f"FAILED to import folders router: {e}")

try:
    from app.api import bulk
    print("Bulk router imported successfully.")
except Exception as e:
    print(f"FAILED to import bulk router: {e}")
    
try:
    from app.models.models import ArchivedFile
    print("ArchivedFile model imported successfully.")
except Exception as e:
    print(f"FAILED to import ArchivedFile model: {e}")

print("Syntax check complete.")
