
import httpx
import asyncio
import os

API_BASE = "http://127.0.0.1:8000/api/v1"

async def test_excel_flow():
    async with httpx.AsyncClient() as client:
        # 1. Login
        try:
            username = os.getenv("DKZ_USERNAME", "CHANGE_ME")
            password = os.getenv("DKZ_PASSWORD", "CHANGE_ME")
            if "CHANGE_ME" in (username, password):
                print("Set DKZ_USERNAME and DKZ_PASSWORD env vars before running this script.")
                return
            resp = await client.post(f"{API_BASE}/auth/login", json={"username": username, "password": password})
            if resp.status_code != 200:
                print(f"Login failed: {resp.text}")
                return
            token = resp.json()["access_token"]
        except Exception as e:
            print(f"Connection failed: {e}")
            return

        headers = {"Authorization": f"Bearer {token}"}
        
        # 2. Upload
        filename = "Test_Excel.xls"
        content = b"<html><body><table><tr><td>Test</td></tr></table></body></html>"
        files = {'file': (filename, content, 'application/vnd.ms-excel')}
        
        print("Uploading file...", end=" ")
        resp = await client.post(f"{API_BASE}/files/upload", headers=headers, files=files)
        if resp.status_code != 200:
            print(f"FAILED: {resp.text}")
            return
        print("OK")
        
        file_data = resp.json()
        file_id = file_data['id']
        print(f"File Created: {file_id}")
        
        # 3. Open Local
        print("Calling open-local...", end=" ")
        resp = await client.post(f"{API_BASE}/files/{file_id}/open-local", headers=headers)
        
        if resp.status_code == 200:
            print("OK - File launched!")
        else:
            print(f"FAILED: {resp.status_code} {resp.text}")

if __name__ == "__main__":
    asyncio.run(test_excel_flow())
