package com.nelja.urqr.common.access;

import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Manages per-hotel kitchen stations while preserving the built-in defaults
 * ("ALL", "HOT_KITCHEN", "GRILL", "BEVERAGES", "DESSERTS") for existing and newly
 * onboarded properties.
 */
@Service
public class HotelKitchenStationService {

    public static final Pattern STATION_CODE_PATTERN = Pattern.compile("^[A-Z0-9_]{2,32}$");
    public static final Set<String> DEFAULT_CODES =
            Set.of("HOT_KITCHEN", "GRILL", "BEVERAGES", "DESSERTS");

    private static final List<StationDto> DEFAULT_STATIONS = List.of(
            new StationDto("HOT_KITCHEN", "Hot Kitchen", true, 10),
            new StationDto("GRILL", "Grill", true, 20),
            new StationDto("BEVERAGES", "Beverages", true, 30),
            new StationDto("DESSERTS", "Desserts", true, 40)
    );

    private final JdbcTemplate jdbc;
    private final SaasCapacityGuard saasCapacity;

    public HotelKitchenStationService(JdbcTemplate jdbc) {
        this(jdbc, null);
    }

    @Autowired
    public HotelKitchenStationService(JdbcTemplate jdbc, SaasCapacityGuard saasCapacity) {
        this.jdbc = jdbc;
        this.saasCapacity = saasCapacity;
    }

    @Transactional(readOnly = true)
    public List<StationDto> listStations(String hotelId, boolean includeInactive) {
        String sql = includeInactive
                ? """
                    SELECT code, label, active, sort_order
                      FROM hotel_kitchen_station
                     WHERE hotel_id = ?
                     ORDER BY sort_order ASC, code ASC
                  """
                : """
                    SELECT code, label, active, sort_order
                      FROM hotel_kitchen_station
                     WHERE hotel_id = ? AND active = TRUE
                     ORDER BY sort_order ASC, code ASC
                  """;
        List<StationDto> rows = jdbc.query(sql, (rs, rowNum) -> new StationDto(
                rs.getString("code"),
                rs.getString("label"),
                rs.getBoolean("active"),
                rs.getInt("sort_order")
        ), hotelId);
        if (!rows.isEmpty()) {
            return withPlanSelection(hotelId, rows);
        }
        Integer anyConfigured = jdbc.queryForObject(
                "SELECT count(*) FROM hotel_kitchen_station WHERE hotel_id = ?",
                Integer.class, hotelId);
        if (anyConfigured != null && anyConfigured > 0) {
            return List.of();
        }
        return withPlanSelection(hotelId, DEFAULT_STATIONS);
    }

    private List<StationDto> withPlanSelection(String hotelId, List<StationDto> stations) {
        if (saasCapacity == null || stations.isEmpty()) return stations;
        Set<String> configuredCodes = stations.stream().map(StationDto::code)
                .collect(java.util.stream.Collectors.toSet());
        Set<String> includedCodes = saasCapacity.includedKitchenStationCodes(hotelId, configuredCodes);
        return stations.stream()
                .map(station -> new StationDto(station.code(), station.label(), station.active(),
                        station.sortOrder(), includedCodes.contains(station.code())))
                .toList();
    }

    @Transactional
    public StationDto createStation(String hotelId, String rawCode, String rawLabel) {
        ensureDefaults(hotelId);
        String code = normalizeCode(rawCode);
        if ("ALL".equals(code) || !STATION_CODE_PATTERN.matcher(code).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Station code must be 2-32 uppercase letters, digits, or underscores and cannot be ALL");
        }
        String label = rawLabel == null ? "" : rawLabel.trim();
        if (label.isEmpty() || label.length() > 80) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Station label must be between 1 and 80 characters");
        }
        if (saasCapacity != null) saasCapacity.assertCanUseKitchenStation(hotelId, code);
        if (saasCapacity != null) saasCapacity.assertCanAddKitchenStations(hotelId, 1);
        Integer maxOrder = jdbc.queryForObject(
                "SELECT coalesce(max(sort_order), 0) FROM hotel_kitchen_station WHERE hotel_id = ?",
                Integer.class, hotelId);
        int nextOrder = (maxOrder == null ? 0 : maxOrder) + 10;
        try {
            jdbc.update("""
                    INSERT INTO hotel_kitchen_station (hotel_id, code, label, active, sort_order)
                    VALUES (?, ?, ?, TRUE, ?)
                    """, hotelId, code, label, nextOrder);
        } catch (DuplicateKeyException duplicate) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Kitchen station code already exists in this hotel", duplicate);
        }
        return new StationDto(code, label, true, nextOrder);
    }

    @Transactional
    public StationDto updateStation(String hotelId, String rawCode, String rawLabel, Boolean active) {
        ensureDefaults(hotelId);
        String code = normalizeCode(rawCode);
        if ("ALL".equals(code) || !STATION_CODE_PATTERN.matcher(code).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported kitchen station");
        }
        List<StationDto> existing = jdbc.query("""
                SELECT code, label, active, sort_order
                  FROM hotel_kitchen_station
                 WHERE hotel_id = ? AND code = ?
                """, (rs, rowNum) -> new StationDto(
                rs.getString("code"),
                rs.getString("label"),
                rs.getBoolean("active"),
                rs.getInt("sort_order")
        ), hotelId, code);
        if (existing.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Kitchen station not found");
        }
        StationDto current = existing.get(0);
        String nextLabel = rawLabel == null ? current.label() : rawLabel.trim();
        if (nextLabel.isEmpty() || nextLabel.length() > 80) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Station label must be between 1 and 80 characters");
        }
        boolean nextActive = active == null ? current.active() : active;
        if (!current.active() && nextActive && saasCapacity != null) {
            saasCapacity.assertCanUseKitchenStation(hotelId, code);
            saasCapacity.assertCanAddKitchenStations(hotelId, 1);
        }
        if (current.active() && !nextActive) assertStationCanBeDisabled(hotelId, code);
        jdbc.update("""
                UPDATE hotel_kitchen_station
                   SET label = ?, active = ?, updated_at = clock_timestamp()
                 WHERE hotel_id = ? AND code = ?
                """, nextLabel, nextActive, hotelId, code);

        boolean includedInPlan = saasCapacity == null
                || saasCapacity.includedKitchenStationCodes(hotelId, Set.of(code)).contains(code);
        return new StationDto(code, nextLabel, nextActive, current.sortOrder(), includedInPlan);
    }

    private void assertStationCanBeDisabled(String hotelId, String code) {
        Boolean assignedCook = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM staff_user
                                WHERE hotel_id = ? AND kitchen_station = ?
                                  AND status = 'ACTIVE')
                """, Boolean.class, hotelId, code);
        Boolean assignedMenuItems = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM menu_item
                                WHERE hotel_id = ? AND kitchen_station = ? AND active = TRUE)
                """, Boolean.class, hotelId, code);
        Boolean activeWork = jdbc.queryForObject("""
                SELECT EXISTS (
                    SELECT 1
                      FROM order_item item
                      JOIN pos_order order_row ON order_row.hotel_id = item.hotel_id AND order_row.id = item.order_id
                      JOIN menu_item menu ON menu.hotel_id = item.hotel_id AND menu.id = item.menu_item_id
                     WHERE item.hotel_id = ? AND menu.kitchen_station = ?
                       AND item.kitchen_status IN ('QUEUED', 'PREPARING', 'READY')
                       AND order_row.status <> 'CANCELLED')
                """, Boolean.class, hotelId, code);
        if (Boolean.TRUE.equals(assignedCook) || Boolean.TRUE.equals(assignedMenuItems)
                || Boolean.TRUE.equals(activeWork)) {
            throw new org.springframework.web.server.ResponseStatusException(HttpStatus.CONFLICT,
                    "Reassign active cooks and menu items, and finish station work, before disabling this station");
        }
    }

    @Transactional(readOnly = true)
    public String requireValidStation(String hotelId, String requestedStation, boolean allowInactive) {
        if (requestedStation == null || requestedStation.isBlank()) {
            return "ALL";
        }
        String normalized = normalizeCode(requestedStation);
        if ("ALL".equals(normalized)) {
            return "ALL";
        }
        if (!STATION_CODE_PATTERN.matcher(normalized).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported kitchen station");
        }
        Integer configuredCount = jdbc.queryForObject(
                "SELECT count(*) FROM hotel_kitchen_station WHERE hotel_id = ?",
                Integer.class, hotelId);
        if (configuredCount == null || configuredCount == 0) {
            if (DEFAULT_CODES.contains(normalized)) {
                if (saasCapacity != null) {
                    saasCapacity.assertCanUseKitchenStation(hotelId, normalized);
                }
                return normalized;
            }
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported kitchen station");
        }
        String sql = allowInactive
                ? "SELECT count(*) FROM hotel_kitchen_station WHERE hotel_id = ? AND code = ?"
                : "SELECT count(*) FROM hotel_kitchen_station WHERE hotel_id = ? AND code = ? AND active = TRUE";
        Integer match = jdbc.queryForObject(sql, Integer.class, hotelId, normalized);
        if (match == null || match == 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported kitchen station");
        }
        if (saasCapacity != null) {
            saasCapacity.assertCanUseKitchenStation(hotelId, normalized);
        }
        return normalized;
    }

    private void ensureDefaults(String hotelId) {
        Integer count = jdbc.queryForObject(
                "SELECT count(*) FROM hotel_kitchen_station WHERE hotel_id = ?",
                Integer.class, hotelId);
        if (count != null && count > 0) {
            return;
        }
        for (StationDto station : DEFAULT_STATIONS) {
            jdbc.update("""
                    INSERT INTO hotel_kitchen_station (hotel_id, code, label, active, sort_order)
                    VALUES (?, ?, ?, TRUE, ?)
                    ON CONFLICT (hotel_id, code) DO NOTHING
                    """, hotelId, station.code(), station.label(), station.sortOrder());
        }
    }

    public static String normalizeCode(String rawCode) {
        if (rawCode == null) return "";
        return rawCode.trim()
                .replace('-', '_')
                .replace(' ', '_')
                .toUpperCase(Locale.ROOT);
    }

    public record StationDto(String code, String label, boolean active, int sortOrder, boolean includedInPlan) {
        public StationDto(String code, String label, boolean active, int sortOrder) {
            this(code, label, active, sortOrder, true);
        }
    }
}
