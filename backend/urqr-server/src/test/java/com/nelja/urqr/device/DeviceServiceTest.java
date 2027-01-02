package com.nelja.urqr.device;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import com.nelja.urqr.auth.security.HotelRlsContext;

class DeviceServiceTest {

    @Test
    @SuppressWarnings("unchecked")
    void heartbeatPersistsBridgePrinterAndQueueTelemetry() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        HotelRlsContext rls = mock(HotelRlsContext.class);
        DeviceService.DeviceHeartbeat expected = new DeviceService.DeviceHeartbeat(
                "device-1", "hotel-1", "POS_TERMINAL", "Counter 1", true, "1.0.0",
                Instant.parse("2027-01-01T00:00:00Z"), "ONLINE", "PAPER_OUT", 18, 2, 95);
        when(jdbc.queryForObject(anyString(), any(RowMapper.class), any(Object[].class))).thenReturn(expected);

        DeviceService service = new DeviceService(jdbc, rls);
        DeviceService.DeviceHeartbeat actual = service.heartbeat("hotel-1",
                new DeviceService.HeartbeatInput("POS_TERMINAL", "Counter 1", true, "1.0.0",
                        "ONLINE", "PAPER_OUT", 18, 2, 95));

        assertEquals(expected, actual);
        verify(rls).bindHotel("hotel-1");
        verify(jdbc).queryForObject(anyString(), any(RowMapper.class), any(Object[].class));
    }
}
