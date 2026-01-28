# Deployment Guide (Debian)

## 1. Prerequisites
- Python 3.12+
- PostgreSQL
- Nginx
- Certbot (for TLS)

## 2. Server Setup
```bash
# Update system
sudo apt update && sudo apt upgrade -y

# Install dependencies
sudo apt install python3 python3-venv postgresql nginx certbot python3-certbot-nginx -y

# Create service user
sudo useradd -m -r -s /bin/false dkzlibrary
```

## 3. Directory Structure
```bash
sudo mkdir -p /srv/dkzlibrary/storage/{active,versions,trash}
sudo mkdir -p /srv/dkzlibrary/frontend
sudo mkdir -p /backup/dkzlibrary
sudo chown -R dkzlibrary:dkzlibrary /srv/dkzlibrary
sudo chown -R dkzlibrary:dkzlibrary /backup/dkzlibrary
```

## 4. Database Configuration
```bash
sudo -u postgres psql
# CREATE DATABASE app_db;
# CREATE USER app_user WITH PASSWORD 'CHANGE_ME_STRONG';
# GRANT ALL PRIVILEGES ON DATABASE app_db TO app_user;
# \q
```

## 5. Backend Deployment
```bash
# Copy backend files to /srv/dkzlibrary/backend
cd /srv/dkzlibrary/backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt

# Setup .env
# Copy deploy/dkzlibrary.service to /etc/systemd/system/dkzlibrary.service
sudo systemctl daemon-reload
sudo systemctl enable dkzlibrary
sudo systemctl start dkzlibrary
```

## 6. Nginx & TLS
```bash
# Copy deploy/nginx.conf to /etc/nginx/sites-available/dkzlibrary
sudo ln -s /etc/nginx/sites-available/dkzlibrary /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl restart nginx

# SSL
sudo certbot --nginx -d your-domain.tld -d www.your-domain.tld
```

## 7. Cron Jobs
```bash
# Add to crontab
# 0 2 * * * /srv/dkzlibrary/scripts/backup.sh
# 0 3 * * * /srv/dkzlibrary/scripts/purge_trash.sh
```
