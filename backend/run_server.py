import asyncio
import sys
import uvicorn

def setup_windows_loop():
    if sys.platform == "win32":
        # Psycopg3 requires SelectorEventLoop on Windows for async operations
        from asyncio import WindowsSelectorEventLoopPolicy
        asyncio.set_event_loop_policy(WindowsSelectorEventLoopPolicy())
        print("INFO:     Set WindowsSelectorEventLoopPolicy for compatibility.")

if __name__ == "__main__":
    setup_windows_loop()
    
    # Run uvicorn with specified settings
    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=8000,
        reload=True,
        log_level="info",
        timeout_keep_alive=7200  # 2 hours for large uploads (up to 10GB)
    )
