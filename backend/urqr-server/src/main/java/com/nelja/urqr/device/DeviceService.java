package com.nelja.urqr.device;

import com.nelja.urqr.auth.security.HotelRlsContext;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class DeviceService {

    private final JdbcTemplate jdbc;
    private final HotelRlsContext rls;

    public DeviceService(JdbcTemplate jdbc, HotelRlsContext rls) {
        this.jdbc = jdbc;
        this.rls = rls;
    }

    @Transactional
    public DeviceHeartbeat heartbeat(String hotelId, HeartbeatInput input) {
        rls.bindHotel(hotelId);
        return jdbc.queryForObject("""
                INSERT INTO device_heartbeat
                    (id, hotel_id, device_type, label, bridge_online, app_version, last_seen_at,
                     bridge_status, printer_status, latency_ms, pending_jobs, oldest_pending_age_seconds)
                VALUES (gen_random_uuid()::text, ?, ?, ?, ?, ?, now(), ?, ?, ?, ?, ?)
                ON CONFLICT (hotel_id, device_type, label) DO UPDATE
                    SET bridge_online = EXCLUDED.bridge_online,
                        app_version = EXCLUDED.app_version,
                        last_seen_at = now(),
                        bridge_status = EXCLUDED.bridge_status,
                        printer_status = EXCLUDED.printer_status,
                        latency_ms = EXCLUDED.latency_ms,
                        pending_jobs = EXCLUDED.pending_jobs,
                        oldest_pending_age_seconds = EXCLUDED.oldest_pending_age_seconds
                RETURNING id, hotel_id, device_type, label, bridge_online, app_version, last_seen_at,
                          bridge_status, printer_status, latency_ms, pending_jobs, oldest_pending_age_seconds
                """, DeviceService::mapHeartbeat, hotelId, input.deviceType(), input.label(),
                input.bridgeOnline(), input.appVersion(), input.bridgeStatus(), input.printerStatus(),
                input.latencyMs(), input.pendingJobs(), input.oldestPendingAgeSeconds());
    }

    @Transactional(readOnly = true)
    public List<DeviceHeartbeat> listForHotel(String hotelId) {
        rls.bindHotel(hotelId);
        return jdbc.query("""
                SELECT id, hotel_id, device_type, label, bridge_online, app_version, last_seen_at,
                       bridge_status, printer_status, latency_ms, pending_jobs, oldest_pending_age_seconds
                  FROM device_heartbeat
                 WHERE hotel_id = ?
                 ORDER BY device_type, label
                """, DeviceService::mapHeartbeat, hotelId);
    }

    @Transactional(readOnly = true)
    public List<DeviceHeartbeat> listForPlatform() {
        rls.allowPlatformAdministration();
        return jdbc.query("""
                SELECT id, hotel_id, device_type, label, bridge_online, app_version, last_seen_at,
                       bridge_status, printer_status, latency_ms, pending_jobs, oldest_pending_age_seconds
                  FROM device_heartbeat
                 ORDER BY hotel_id, device_type, label
                """, DeviceService::mapHeartbeat);
    }

    private static DeviceHeartbeat mapHeartbeat(ResultSet rs, int rowNum) throws SQLException {
        Timestamp lastSeen = rs.getTimestamp("last_seen_at");
        return new DeviceHeartbeat(rs.getString("id"), rs.getString("hotel_id"),
                rs.getString("device_type"), rs.getString("label"), rs.getBoolean("bridge_online"),
                rs.getString("app_version"), lastSeen == null ? null : lastSeen.toInstant(),
                rs.getString("bridge_status"), rs.getString("printer_status"),
                (Integer) rs.getObject("latency_ms"), (Integer) rs.getObject("pending_jobs"),
                (Integer) rs.getObject("oldest_pending_age_seconds"));
    }

    public record HeartbeatInput(String deviceType, String label, boolean bridgeOnline, String appVersion,
            String bridgeStatus, String printerStatus, Integer latencyMs, Integer pendingJobs,
            Integer oldestPendingAgeSeconds) { }

    public record DeviceHeartbeat(String id, String hotelId, String deviceType, String label,
            boolean bridgeOnline, String appVersion, Instant lastSeenAt, String bridgeStatus, String printerStatus,
            Integer latencyMs, Integer pendingJobs, Integer oldestPendingAgeSeconds) { }
}
