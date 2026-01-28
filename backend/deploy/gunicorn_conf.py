import multiprocessing

# Bind to localhost
bind = "127.0.0.1:8000"

# Workers
workers = multiprocessing.cpu_count() * 2 + 1
worker_class = "uvicorn.workers.UvicornWorker"

# Logs
loglevel = "info"
accesslog = "-"
errorlog = "-"

# Timeouts
timeout = 120
keepalive = 5
