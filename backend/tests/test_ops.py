import pytest
from httpx import AsyncClient, ASGITransport
from app.main import app
from app.models.models import User, UserRole
from app.core.auth import get_password_hash
from app.core.database import AsyncSessionLocal

async def get_test_token():
    # Ensure test user exists
    async with AsyncSessionLocal() as session:
        from sqlalchemy import select
        res = await session.execute(select(User).where(User.username == "test_ops_user"))
        user = res.scalar_one_or_none()
        if not user:
            user = User(
                username="test_ops_user",
                hashed_password=get_password_hash("testpass"),
                full_name="Test Ops User",
                role=UserRole.USER,
                is_active=True
            )
            session.add(user)
            await session.commit()
    
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        response = await ac.post("/api/v1/auth/login", json={
            "username": "test_ops_user",
            "password": "testpass"
        })
        return response.json()["access_token"]

@pytest.mark.asyncio
async def test_folder_ops():
    token = await get_test_token()
    headers = {"Authorization": f"Bearer {token}"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # 1. Create Folder
        res = await ac.post("/api/v1/folders/", json={"name": "Test Folder"}, headers=headers)
        assert res.status_code == 200
        folder_id = res.json()["id"]

        # 2. Rename Folder
        res = await ac.patch(f"/api/v1/folders/{folder_id}", json={"name": "Renamed Folder"}, headers=headers)
        assert res.status_code == 200
        assert res.json()["name"] == "Renamed Folder"

        # 3. Create Subfolder
        res = await ac.post("/api/v1/folders/", json={"name": "Subfolder", "parent_id": folder_id}, headers=headers)
        assert res.status_code == 200
        sub_id = res.json()["id"]

        # 4. Test Cycle Prevention (Move parent into sub)
        res = await ac.patch(f"/api/v1/folders/{folder_id}", json={"parent_id": sub_id}, headers=headers)
        assert res.status_code == 400
        assert "descendant" in res.json()["detail"]

@pytest.mark.asyncio
async def test_file_ops():
    token = await get_test_token()
    headers = {"Authorization": f"Bearer {token}"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # 1. Upload File
        content = b"hello world"
        files = {"file": ("test.txt", content, "text/plain")}
        res = await ac.post("/api/v1/files/upload", files=files, headers=headers)
        assert res.status_code == 200
        file_id = res.json()["id"]

        # 2. Open File (Inline)
        res = await ac.get(f"/api/v1/files/{file_id}/open", headers=headers)
        assert res.status_code == 200
        assert "inline" in res.headers["content-disposition"]
        assert (await res.aread()) == b"hello world"

        # 3. Star File
        res = await ac.post(f"/api/v1/files/{file_id}/star", headers=headers)
        assert res.status_code == 200
        assert res.json()["is_starred"] is True

@pytest.mark.asyncio
async def test_bulk_ops():
    token = await get_test_token()
    headers = {"Authorization": f"Bearer {token}"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # Setup: Create some items
        f1 = (await ac.post("/api/v1/folders/", json={"name": "B1"}, headers=headers)).json()["id"]
        content = b"c1"
        fi1 = (await ac.post(
            "/api/v1/files/upload",
            files={"file": ("f1.txt", content)},
            headers=headers
        )).json()["id"]
        
        target = (await ac.post("/api/v1/folders/", json={"name": "Target"}, headers=headers)).json()["id"]

        # 1. Bulk Move
        res = await ac.post("/api/v1/bulk/move", json={
            "files": [fi1],
            "folders": [f1],
            "target_folder_id": target
        }, headers=headers)
        assert res.status_code == 200
        assert res.json()["moved_files"] == 1

        # 2. Bulk Delete
        res = await ac.post("/api/v1/bulk/delete", json={
            "files": [fi1],
            "folders": [f1]
        }, headers=headers)
        assert res.status_code == 200

        # 3. Trash List
        res = await ac.get("/api/v1/files/trash", headers=headers)
        assert res.status_code == 200
        trash_ids = [item["id"] for item in res.json()]
        assert f1 in trash_ids
        assert fi1 in trash_ids
