# Production process manager: gunicorn supervises uvicorn workers.
#   gunicorn -c gunicorn.conf.py app.main:app
import multiprocessing
import os

bind = os.getenv("GUNICORN_BIND", "127.0.0.1:8000")  # Nginx is the only thing in front of it
worker_class = "uvicorn_worker.UvicornWorker"
workers = int(os.getenv("GUNICORN_WORKERS", min(multiprocessing.cpu_count() * 2 + 1, 5)))
timeout = 60
graceful_timeout = 30
keepalive = 5
max_requests = 2000          # recycle workers now and then
max_requests_jitter = 200
accesslog = "-"
errorlog = "-"
loglevel = os.getenv("LOG_LEVEL", "info")
forwarded_allow_ips = "127.0.0.1"  # trust X-Forwarded-* only from the local Nginx
