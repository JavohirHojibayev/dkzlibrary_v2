
import urllib.request
import urllib.parse
import urllib.error
import json
import sys
import os

# Constants
BASE_URL = "http://127.0.0.1:8000/api/v1"
USERNAME = os.getenv("DKZ_USERNAME", "CHANGE_ME")
PASSWORD = os.getenv("DKZ_PASSWORD", "CHANGE_ME")
if "CHANGE_ME" in (USERNAME, PASSWORD):
    print("Set DKZ_USERNAME and DKZ_PASSWORD env vars before running this script.")
    sys.exit(1)

def make_request(url, method="GET", data=None, headers=None):
    if headers is None:
        headers = {}
    
    if data:
        data = urllib.parse.urlencode(data).encode('utf-8')
    
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as response:
            status = response.status
            body = response.read().decode('utf-8')
            try:
                json_body = json.loads(body)
            except:
                json_body = body
            return status, json_body
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode('utf-8')
    except Exception as e:
        return 0, str(e)

def check_endpoints():
    print(f"Logging in as {USERNAME}...")
    # 1. Login
    # Using x-www-form-urlencoded for OAuth2 password flow usually, but verify api expects json or form?
    # Schema checks: LoginRequest is pydantic model, likely JSON body or Form data.
    # auth.py typically uses OAuth2PasswordRequestForm (form data) or JSON.
    # Let's try JSON first as per typical fastapi pydantic.
    # Wait, most auth endpoints in fastapi use form data `username` and `password`.
    # Let's try standard JSON post to /auth/login.
    
    # Actually, let's verify auth.py via code if logic fails.
    # Trying JSON first.
    headers = {"Content-Type": "application/json"}
    login_data = json.dumps({"username": USERNAME, "password": PASSWORD}).encode('utf-8')
    
    # Custom request for JSON data (urllib data= expects bytes)
    req = urllib.request.Request(f"{BASE_URL}/auth/token", data=login_data, headers=headers, method="POST")
    # Wait, usually /token is form-urlencoded.
    # Let's try the previous attempt's assumption: /auth/login with JSON.
    
    status, data = make_request(f"{BASE_URL}/auth/login", "POST", {"username": USERNAME, "password": PASSWORD}) # This uses urlencode -> Form Data
    
    if status != 200:
        print(f"Login failed (Attempt 1 - Form): {status} {data}")
        # Try JSON
        req = urllib.request.Request(f"{BASE_URL}/auth/login", data=login_data, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req) as r:
                status = r.status
                data = json.load(r)
        except urllib.error.HTTPError as e:
            status = e.code
            data = e.read().decode('utf-8')

    if status != 200:
        print(f"Login failed (Attempt 2 - JSON): {status} {data}")
        return

    token = data.get("access_token")
    if not token:
        print("No token in response")
        return

    print(f"Login successful. Token: {token[:10]}...")
    headers = {"Authorization": f"Bearer {token}"}

    # 2. Check Roots
    print("\nChecking GET /folders/root...")
    status, data = make_request(f"{BASE_URL}/folders/root", headers=headers)
    print(f"Status: {status}")
    if status == 200:
        print(f"Root contains {len(data.get('subfolders', []))} folders and {len(data.get('files', []))} files.")

    # 3. Check Recent
    print("\nChecking GET /files/recent...")
    status, data = make_request(f"{BASE_URL}/files/recent", headers=headers)
    print(f"Status: {status}")

    # 4. Check Trash
    print("\nChecking GET /files/trash...")
    status, data = make_request(f"{BASE_URL}/files/trash", headers=headers)
    print(f"Status: {status}")

    # 5. Check Starred
    print("\nChecking GET /files/starred...")
    status, data = make_request(f"{BASE_URL}/files/starred", headers=headers)
    print(f"Status: {status}")

    # 6. Check Storage Usage
    print("\nChecking GET /files/storage-usage...")
    status, data = make_request(f"{BASE_URL}/files/storage-usage", headers=headers)
    print(f"Status: {status}")
    if status == 200:
        print(data)

if __name__ == "__main__":
    check_endpoints()
