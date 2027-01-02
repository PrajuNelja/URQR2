package qa;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.Map;
import org.flywaydb.core.Flyway;

/** Private stdin/stdout helper for tenant-scoped observations in the disposable database. */
public final class FixtureDb {
    private static final String URL = System.getenv("DB_URL");
    private static final String PASSWORD = System.getenv("APP_DB_PASSWORD");
    private static final ObjectMapper JSON = new ObjectMapper();

    public static void main(String[] args) throws Exception {
        String project = System.getenv("QA_PROJECT");
        if (URL == null || !URL.matches("jdbc:postgresql://127[.]0[.]0[.]1:[123]5434/urqr") || project == null
                || !project.matches("urqrphase[a-z0-9]+[0-9a-f]{10}")) {
            throw new IllegalStateException("Expected isolated QA database");
        }
        if (args.length > 0 && args[0].equals("upgrade")) {
            migrateLegacyHotels();
            return;
        }
        try (Connection db = DriverManager.getConnection(URL, "urqr_app", PASSWORD);
             var reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            db.setAutoCommit(false);
            for (String line; (line = reader.readLine()) != null;) {
                try {
                    JsonNode q = JSON.readTree(line);
                    String scope = q.get("scope").asText();
                    String id = q.get("id").asText();
                    bind(db, scope, id);
                    String result;
                    if (q.has("advanceMillis")) {
                        if (!"group".equals(scope)) throw new IllegalArgumentException("Expected group");
                        advanceTimeline(db, id, q.get("advanceMillis").asLong());
                        result = "[]";
                    } else {
                        String sql = q.get("sql").asText();
                        if (!sql.stripLeading().regionMatches(true, 0, "select ", 0, 7) || sql.contains(";")) {
                            throw new IllegalArgumentException("Read only");
                        }
                        try (var ps = db.prepareStatement("select coalesce(json_agg(t),'[]'::json) from (" + sql + ") t")) {
                            int index = 1;
                            for (JsonNode value : q.get("params")) ps.setString(index++, value.asText());
                            try (var rows = ps.executeQuery()) {
                                rows.next();
                                result = rows.getString(1);
                            }
                        }
                    }
                    db.commit();
                    // Keep the private stdin/stdout protocol to one compact JSON response per line,
                    // even if PostgreSQL formats a JSON column across multiple lines.
                    System.out.println(JSON.writeValueAsString(JSON.readTree(result)));
                } catch (Exception failure) {
                    db.rollback();
                    System.out.println(JSON.writeValueAsString(Map.of("error", failure.toString())));
                }
            }
        }
    }

    private static void bind(Connection db, String scope, String id) throws SQLException {
        String field = switch (scope) {
            case "hotel" -> "app.hotel_id";
            case "group" -> "app.hotel_group_id";
            case "platform" -> "app.platform_admin";
            default -> throw new IllegalArgumentException("Scope required");
        };
        try (var set = db.prepareStatement("select set_config(?, ?, true)")) {
            set.setString(1, field);
            set.setString(2, "platform".equals(scope) ? "true" : id);
            set.execute();
        }
    }

    // Translate the entire input timeline, keeping the service-generated relative deadlines.
    // No status, delivery, lock, order, or entitlement result is set here.
    private static void advanceTimeline(Connection db, String group, long millis) throws SQLException {
        for (String sql : new String[] {
            "update saas_subscription set trial_started_at = trial_started_at - (? * interval '1 millisecond'), "
                + "trial_ends_at = trial_ends_at - (? * interval '1 millisecond') where hotel_group_id = ?",
            "update saas_dunning_notice set due_at = due_at - (? * interval '1 millisecond') where hotel_group_id = ?"
        }) {
            try (PreparedStatement ps = db.prepareStatement(sql)) {
                ps.setLong(1, millis);
                int last = sql.contains("trial_started_at") ? 3 : 2;
                if (last == 3) ps.setLong(2, millis);
                ps.setString(last, group);
                if (ps.executeUpdate() == 0) throw new IllegalStateException("Missing trial fixture");
            }
        }
    }

    private static void migrateLegacyHotels() throws SQLException {
        var flyway = Flyway.configure().dataSource(URL, "urqr", System.getenv("DB_PASSWORD"))
                .placeholders(Map.of("appDbPassword", PASSWORD)).target("58").load();
        var current = flyway.info().current();
        if (current != null && Integer.parseInt(current.getVersion().toString()) > 58) return;
        flyway.migrate();
        try (Connection db = DriverManager.getConnection(URL, "urqr_app", PASSWORD)) {
            db.setAutoCommit(false);
            for (String h : new String[] { "LEG01", "LEG02" }) {
                bind(db, "hotel", h);
                try (var insert = db.prepareStatement("""
                        insert into hotel(id, name, currency_code, timezone, day_cutoff, status, created_at)
                        values (?, ?, 'INR', 'Asia/Kolkata', '03:00', 'ACTIVE', clock_timestamp())
                        on conflict (id) do nothing
                        """)) {
                    insert.setString(1, h);
                    insert.setString(2, "Legacy Hotel " + h);
                    insert.executeUpdate();
                }
                for (String role : new String[] { "MANAGER", "CASHIER", "COOK", "WAITER" }) {
                    if (h.equals("LEG01") && role.equals("WAITER")) continue;
                    try (var insert = db.prepareStatement("insert into hotel_role(id, hotel_id, name) values (?, ?, ?) on conflict do nothing")) {
                        insert.setString(1, h + role);
                        insert.setString(2, h);
                        insert.setString(3, role);
                        insert.executeUpdate();
                    }
                }
            }
            db.commit();
        }
        System.out.println("V58 preconditions: LEG01 has three roles, LEG02 already has all four");
    }
}
