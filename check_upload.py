import httpx as requests
import os

# Create a dummy file
with open("test_upload_debug.txt", "wb") as f:
    f.write(b"A" * 1024 * 1024) # 1MB

# Login first (use env vars to avoid hard-coded credentials)
login_url = "http://localhost:8000/api/v1/auth/login"
username = os.getenv("DKZ_USERNAME", "CHANGE_ME")
password = os.getenv("DKZ_PASSWORD", "CHANGE_ME")
if "CHANGE_ME" in (username, password):
    print("Set DKZ_USERNAME and DKZ_PASSWORD env vars before running this script.")
    exit(1)
try:
    print("Logging in...")
    login_res = requests.post(login_url, json={"username": username, "password": password}, timeout=10)
    if login_res.status_code != 200:
        print(f"Login failed: {login_res.text}")
        exit(1)
    token = login_res.json()["access_token"]
    print(f"Got token: {token[:10]}...")
except Exception as e:
    print(f"Login error: {e}")
    exit(1)

url = "http://localhost:8000/api/v1/files/upload"
headers = {"Authorization": f"Bearer {token}"}

# Test 1: Simple File Upload
print("\n--- Test 1: Simple File Upload ---")
files = {'file': ('test_upload_debug.txt', open('test_upload_debug.txt', 'rb'), 'text/plain')}
try:
    print(f"Sending request to {url}...")
    response = requests.post(url, files=files, headers=headers, timeout=30)
    print(f"Status Code: {response.status_code}")
    print(f"Response: {response.text}")
except Exception as e:
    print(f"Failed: {e}")

# Test 2: Folder Structure Upload (Relative Path)
print("\n--- Test 2: Folder Structure Upload ---")
# Re-open file for second read
files = {'file': ('nested_file.txt', open('test_upload_debug.txt', 'rb'), 'text/plain')}
data = {'relative_path': 'TestFolder/SubFolder/nested_file.txt'}
try:
    print(f"Sending request to {url} with relative_path...")
    response = requests.post(url, files=files, data=data, headers=headers, timeout=30)
    print(f"Status Code: {response.status_code}")
    print(f"Response: {response.text}")
except Exception as e:
    print(f"Failed: {e}")
