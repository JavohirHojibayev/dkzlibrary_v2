# Restore Procedures

## 1. Stop Service
```bash
sudo systemctl stop dkzlibrary
```

## 2. Restore Database
```bash
# Assuming backup file: /backup/dkzlibrary/db_YYYYMMDD_HHMMSS.sql.gz
gunzip -c /backup/dkzlibrary/db_YYYYMMDD_HHMMSS.sql.gz | psql -U app_user -d app_db
```

## 3. Restore Storage
```bash
# Assuming backup file: /backup/dkzlibrary/storage_YYYYMMDD_HHMMSS.tar.gz
rm -rf /srv/dkzlibrary/storage/*
tar -xzf /backup/dkzlibrary/storage_YYYYMMDD_HHMMSS.tar.gz -C /srv/dkzlibrary/storage/
chown -R dkzlibrary:dkzlibrary /srv/dkzlibrary/storage
```

## 4. Start Service
```bash
sudo systemctl start dkzlibrary
```
