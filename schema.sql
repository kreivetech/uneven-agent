-- Cloudflare D1 SQLite schema for Uneven AI Telemetry

-- Table for active devices tracking (with upsert)
CREATE TABLE IF NOT EXISTS active_devices (
    device_id TEXT PRIMARY KEY,
    os TEXT,
    arch TEXT,
    version TEXT,
    license_tier TEXT DEFAULT 'free',
    license_status TEXT DEFAULT 'inactive',
    last_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Table for tracking downloads and updates aggregated by date
CREATE TABLE IF NOT EXISTS download_stats (
    date TEXT PRIMARY KEY, -- Date formatted as 'YYYY-MM-DD'
    installs INTEGER DEFAULT 0,
    updates INTEGER DEFAULT 0
);
