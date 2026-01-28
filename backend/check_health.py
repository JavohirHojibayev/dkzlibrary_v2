import urllib.request
import urllib.error

url = "http://127.0.0.1:8000/api/v1/health"

try:
    with urllib.request.urlopen(url) as response:
        print(f"Status: {response.getcode()}")
        print(response.read().decode())
        print("Backend is reachable.")
except urllib.error.URLError as e:
    print(f"Failed to reach backend: {e}")
    print("Backend suggests to be DOWN.")
except Exception as e:
    print(f"An error occurred: {e}")
