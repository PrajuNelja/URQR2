ALTER TABLE device_heartbeat
    ADD COLUMN bridge_status VARCHAR(16),
    ADD COLUMN printer_status VARCHAR(24),
    ADD COLUMN latency_ms INTEGER,
    ADD COLUMN pending_jobs INTEGER,
    ADD COLUMN oldest_pending_age_seconds INTEGER,
    ADD CONSTRAINT ck_device_heartbeat_bridge_status
        CHECK (bridge_status IS NULL OR bridge_status IN ('ONLINE', 'OFFLINE', 'DEGRADED', 'UNKNOWN')),
    ADD CONSTRAINT ck_device_heartbeat_printer_status
        CHECK (printer_status IS NULL OR printer_status IN (
            'PRINTER_READY', 'PAPER_OUT', 'PRINTER_OFFLINE', 'PRINTING', 'PRINT_ERROR', 'UNKNOWN')),
    ADD CONSTRAINT ck_device_heartbeat_latency
        CHECK (latency_ms IS NULL OR latency_ms BETWEEN 0 AND 120000),
    ADD CONSTRAINT ck_device_heartbeat_pending_jobs
        CHECK (pending_jobs IS NULL OR pending_jobs BETWEEN 0 AND 1000),
    ADD CONSTRAINT ck_device_heartbeat_oldest_pending_age
        CHECK (oldest_pending_age_seconds IS NULL OR oldest_pending_age_seconds >= 0);
