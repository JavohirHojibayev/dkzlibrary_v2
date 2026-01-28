import asyncio
import httpx
import sys
import os

API_BASE = "http://127.0.0.1:8000/api/v1"
SECRET_USER = os.getenv("DKZ_USERNAME", "CHANGE_ME")
SECRET_PASS = os.getenv("DKZ_PASSWORD", "CHANGE_ME")
if "CHANGE_ME" in (SECRET_USER, SECRET_PASS):
    print("Set DKZ_USERNAME and DKZ_PASSWORD env vars before running this script.")
    sys.exit(1)

async def test():
    async with httpx.AsyncClient(base_url=API_BASE, timeout=30.0) as client:
        # 1. Login
        print("Logging in...")
        try:
            res = await client.post("/auth/login", json={"username": SECRET_USER, "password": SECRET_PASS})
            print(f"Login Response: {res.status_code} - {res.text}")
            if res.status_code != 200:
                print("Login failed. Check server logs.")
                return
            token = res.json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}
            print("Login success.")
        except Exception as e:
            print(f"Error connecting to server: {e}")
            return

        # 2. Test folders endpoint
        print("Testing /folders/test...")
        res = await client.get("/folders/test", headers=headers)
        print(f"Test GET Status: {res.status_code}, Body: {res.text}")

        print("Testing /folders/test-post...")
        res = await client.post("/folders/test-post", json={"hello": "world"}, headers=headers)
        print(f"Test POST Status: {res.status_code}, Body: {res.text}")

        # 3. Create Folder
        print("Creating folder...")
        res = await client.post("/folders/", json={"name": "Test Ops Folder"}, headers=headers)
        if res.status_code != 200:
            print(f"Create folder failed: {res.text}")
            return
        folder_id = res.json()["id"]
        print(f"Created folder: {folder_id}")

        # 3. Upload File
        print("Uploading file...")
        files = {"file": ("test_verify.txt", b"Verification Content", "text/plain")}
        res = await client.post(f"/files/upload?folder_id={folder_id}", files=files, headers=headers)
        if res.status_code != 200:
            print(f"Upload failed: {res.text}")
            return
        file_id = res.json()["id"]
        print(f"Uploaded file: {file_id}")

        # 4. Open File (Check Inline)
        print("Checking open endpoint...")
        res = await client.get(f"/files/{file_id}/open", headers=headers)
        disp = res.headers.get("Content-Disposition", "")
        print(f"Open Status: {res.status_code}, Disposition: {disp}")
        if "inline" in disp:
            print("SUCCESS: Open endpoint returned inline disposition.")
        else:
            print("FAILURE: Open endpoint did not return inline disposition.")

        # 5. Bulk Operation (Star)
        print("Testing bulk star...")
        res = await client.post("/bulk/star", json={"file_ids": [file_id], "starred": True}, headers=headers)
        print(f"Bulk Star Status: {res.status_code}")

        # 6. Cleanup (Soft Delete)
        print("Cleanup: Soft deleting folder...")
        res = await client.delete(f"/folders/{folder_id}", headers=headers)
        print(f"Delete Status: {res.status_code}")

if __name__ == "__main__":
    asyncio.run(test())
