import asyncio
import httpx
import os

BASE_URL = "http://127.0.0.1:8000/api/v1"

async def test_api():
    async with httpx.AsyncClient(timeout=30.0) as client:
        print(f"Checking {BASE_URL}/health...")
        try:
            r = await client.get(f"{BASE_URL}/health")
            print(f"Health Status: {r.status_code}, Body: {r.text}")
        except Exception as e:
            print(f"Current server unreachable: {e}")
            return

        # 1. Login
        print("\nLogging in...")
        username = os.getenv("DKZ_USERNAME", "CHANGE_ME")
        password = os.getenv("DKZ_PASSWORD", "CHANGE_ME")
        if "CHANGE_ME" in (username, password):
            print("Set DKZ_USERNAME and DKZ_PASSWORD env vars before running this script.")
            return
        payload = {
            "username": username,
            "password": password
        }
        r = await client.post(f"{BASE_URL}/auth/login", json=payload)
        if r.status_code != 200:
            print(f"Login failed: {r.status_code} {r.text}")
            return
        
        token = r.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}
        print("Login success.")

        # 2. Upload File
        print("\nUploading dummy file...")
        files = {'file': ('test_api_delete.txt', b'DELETE ME PLEASE', 'text/plain')}
        r = await client.post(f"{BASE_URL}/files/upload", files=files, headers=headers)
        if r.status_code != 200:
             print(f"Upload failed: {r.status_code} {r.text}")
             return
        
        file_id = r.json()["id"]
        print(f"File created: {file_id}")

        # 3. Move to Trash
        print(f"\nMoving {file_id} to trash...")
        r = await client.delete(f"{BASE_URL}/files/{file_id}", headers=headers)
        if r.status_code != 200:
            print(f"Delete failed: {r.status_code} {r.text}")
            return
        print("Moved to trash.")

        # 4. Permanent Delete
        print(f"\nPermanently deleting {file_id}...")
        r = await client.delete(f"{BASE_URL}/files/trash/{file_id}", headers=headers)
        print(f"Status: {r.status_code}")
        print(f"Response: {r.text}")
        
        if r.status_code == 200:
            print("SUCCESS: Single file permanent delete worked.")
        elif r.status_code == 409:
            print("SUCCESS (Expected Error): File locked.")
        else:
            print("FAILURE: Unexpected status code.")

        # 5. Bulk Purge Test
        print("\nTesting Bulk Purge...")
        # Create another file
        files2 = {'file': ('test_bulk_purge.txt', b'BULK DELETE ME', 'text/plain')}
        r2 = await client.post(f"{BASE_URL}/files/upload", files=files2, headers=headers)
        fid2 = r2.json()["id"]
        # Trash it
        await client.delete(f"{BASE_URL}/files/{fid2}", headers=headers)
        
        # Purge
        payload = {
            "files": [fid2],
            "folders": []
        }
        print(f"Purging {fid2}...")
        r3 = await client.request("DELETE", f"{BASE_URL}/bulk/purge", json=payload, headers=headers)
        print(f"Bulk Status: {r3.status_code}")
        print(f"Bulk Response: {r3.text}")

        if r3.status_code == 200:
             print("SUCCESS: Bulk purge worked.")
        else:
             print("FAILURE: Bulk purge failed.")

if __name__ == "__main__":
    asyncio.run(test_api())
