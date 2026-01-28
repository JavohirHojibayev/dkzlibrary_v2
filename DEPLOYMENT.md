# Deployment Configuration

To ensure reliable large file uploads (up to the 15GB quota), please configure your web server / proxy as follows.

## Nginx Configuration

If you are running the backend behind Nginx, you must disable the client body size limit (default is 1MB).

Add `client_max_body_size 0;` to your `http`, `server`, or `location` block.

```nginx
server {
    listen 80;
    server_name example.com;

    location / {
        proxy_pass http://localhost:8000;
        # Disable body size limit
        client_max_body_size 0; 
        
        # Increase timeouts for large files
        proxy_read_timeout 3600;
        proxy_send_timeout 3600;
    }
}
```

## IIS / Windows Configuration

If hosting on IIS or using Windows request filtering, you must increase the `maxAllowedContentLength`.

**web.config**:
```xml
<configuration>
  <system.webServer>
    <security>
      <requestFiltering>
        <!-- 15GB in bytes = 16106127360 -->
        <requestLimits maxAllowedContentLength="16106127360" />
      </requestFiltering>
    </security>
  </system.webServer>
</configuration>
```

Also verify `uploadReadAheadSize` if you encounter buffering issues.

## Apache

```apache
LimitRequestBody 16106127360
TimeOut 3600
```
