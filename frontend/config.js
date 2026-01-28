// config.js
(function () {
    // Force 127.0.0.1 for local development to avoid file:// protocol issues
    const isLocal =
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1' ||
        window.location.protocol === 'file:' ||
        !window.location.hostname ||
        window.location.origin === "null";

    if (isLocal) {
        window.API_BASE = "http://127.0.0.1:8000/api/v1";
        console.warn("DKZlibrary: Using local API_BASE fallback ->", window.API_BASE);
    } else {
        window.API_BASE = window.location.origin + "/api/v1";
    }
})();
