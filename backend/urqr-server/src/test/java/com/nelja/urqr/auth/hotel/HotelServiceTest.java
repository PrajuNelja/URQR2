package com.nelja.urqr.auth.hotel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.nelja.urqr.auth.hotel.dto.HotelResponse;
import com.nelja.urqr.auth.hotel.dto.PlatformHotelDtos.HotelSettings;
import com.nelja.urqr.auth.hotel.dto.PlatformHotelDtos.HotelSettingsPatch;
import com.nelja.urqr.common.realtime.HotelCatalogInvalidatedEvent;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalTime;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

class HotelServiceTest {

    @Test
    void getCurrentHotelFallsBackToConfiguredDefaultUpiId() {
        HotelRepository repo = mock(HotelRepository.class);
        Hotel hotel = mock(Hotel.class);
        when(hotel.getId()).thenReturn("HTLGRA0001");
        when(hotel.getName()).thenReturn("Grand Horizon");
        when(hotel.getCurrencyCode()).thenReturn("INR");
        when(hotel.getTimezone()).thenReturn("Asia/Kolkata");
        when(hotel.getDayCutoff()).thenReturn(LocalTime.of(4, 0));
        when(hotel.getReceiptDetails()).thenReturn(Map.of());
        when(hotel.getStatus()).thenReturn("ACTIVE");
        when(hotel.getCreatedAt()).thenReturn(Instant.now());
        when(repo.findByIdAndStatus("HTLGRA0001", "ACTIVE")).thenReturn(Optional.of(hotel));

        HotelService service = new HotelService(repo, "grandhorizon@okicici");
        HotelResponse response = service.getCurrentHotel("HTLGRA0001");

        assertEquals("grandhorizon@okicici", response.upiId());
    }

    @Test
    void getCurrentHotelPrefersHotelReceiptDetailsUpiIdWhenPresent() {
        HotelRepository repo = mock(HotelRepository.class);
        Hotel hotel = mock(Hotel.class);
        when(hotel.getId()).thenReturn("HTLGRA0001");
        when(hotel.getName()).thenReturn("Grand Horizon");
        when(hotel.getCurrencyCode()).thenReturn("INR");
        when(hotel.getTimezone()).thenReturn("Asia/Kolkata");
        when(hotel.getDayCutoff()).thenReturn(LocalTime.of(4, 0));
        when(hotel.getReceiptDetails()).thenReturn(Map.of("upiId", "custom@upi"));
        when(hotel.getStatus()).thenReturn("ACTIVE");
        when(hotel.getCreatedAt()).thenReturn(Instant.now());
        when(repo.findByIdAndStatus("HTLGRA0001", "ACTIVE")).thenReturn(Optional.of(hotel));

        HotelService service = new HotelService(repo, "grandhorizon@okicici");
        HotelResponse response = service.getCurrentHotel("HTLGRA0001");

        assertEquals("custom@upi", response.upiId());
    }

    @Test
    void managerSettingsAreStoredInHotelReceiptDetails() {
        HotelRepository repo = mock(HotelRepository.class);
        Hotel hotel = Hotel.create("HTLGRA0002", "Grand Horizon Two", "INR", "Asia/Kolkata",
                LocalTime.of(4, 0), Map.of());
        when(repo.findByIdAndStatus("HTLGRA0002", "ACTIVE")).thenReturn(Optional.of(hotel));

        HotelService service = new HotelService(repo);
        HotelSettings updated = service.updateSettings("HTLGRA0002", new HotelSettingsPatch(
                new BigDecimal("2.50"), new BigDecimal("2.50"), BigDecimal.ZERO,
                "Grand Horizon", "Visit again", true, false));

        assertEquals(new BigDecimal("2.50"), updated.cgstRate());
        assertEquals("Grand Horizon", updated.receiptHeader());
        assertTrue(updated.selfCheckoutEnabled());
        assertEquals(false, updated.payAtCounterEnabled());
        assertEquals(updated, service.getSettings("HTLGRA0002"));
    }

    @Test
    void updateSettingsRejectsSimultaneousGstAndVat() {
        HotelRepository repo = mock(HotelRepository.class);
        Hotel hotel = Hotel.create("HTLGRA0003", "Grand Horizon Three", "INR", "Asia/Kolkata",
                LocalTime.of(4, 0), Map.of());
        when(repo.findByIdAndStatus("HTLGRA0003", "ACTIVE")).thenReturn(Optional.of(hotel));

        HotelService service = new HotelService(repo);
        ResponseStatusException ex = assertThrows(ResponseStatusException.class,
                () -> service.updateSettings("HTLGRA0003", new HotelSettingsPatch(
                        new BigDecimal("2.50"), new BigDecimal("2.50"), new BigDecimal("5.00"),
                        null, null, null, null, false)));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
    }

    @Test
    void updateSettingsAppliesTaxRatesToAllMenuItemsAndEvictsCachesWhenRequested() {
        HotelRepository repo = mock(HotelRepository.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
        Hotel hotel = Hotel.create("HTLGRA0004", "Grand Horizon Four", "INR", "Asia/Kolkata",
                LocalTime.of(4, 0), Map.of());
        when(repo.findByIdAndStatus("HTLGRA0004", "ACTIVE")).thenReturn(Optional.of(hotel));

        HotelService service = new HotelService(repo, "", jdbc, events);
        HotelSettings updated = service.updateSettings("HTLGRA0004", new HotelSettingsPatch(
                new BigDecimal("9.00"), new BigDecimal("9.00"), BigDecimal.ZERO,
                null, null, null, null, true));

        assertEquals(new BigDecimal("9.00"), updated.cgstRate());
        assertEquals(new BigDecimal("9.00"), updated.sgstRate());
        verify(jdbc).update(anyString(), eq(new BigDecimal("9.00")), eq(new BigDecimal("9.00")),
                eq(BigDecimal.ZERO), eq("HTLGRA0004"));
        verify(events).publishEvent(new HotelCatalogInvalidatedEvent("HTLGRA0004"));
    }

    @Test
    void etaServiceSupportsStationWiseVsItemWiseAndReturnsExactSingleMinute() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        com.fasterxml.jackson.databind.ObjectMapper mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        String stationWiseJson = """
                {
                  "liveEtaEnabled": true,
                  "etaTimingMode": "STATION_WISE",
                  "etaStationDefaults": {
                    "BEVERAGES": { "defaultPrepMinutes": 10, "concurrency": 2 },
                    "GRILL": { "defaultPrepMinutes": 30, "concurrency": 2 }
                  },
                  "etaItemPrepMinutes": {
                    "ITEM_COFFEE": 4,
                    "ITEM_KEBAB": 22
                  }
                }
                """;
        when(jdbc.queryForList(anyString(), eq(String.class), eq("HTL01")))
                .thenReturn(java.util.List.of(stationWiseJson));

        com.nelja.urqr.common.access.LiveOrderEtaService eta =
                new com.nelja.urqr.common.access.LiveOrderEtaService(jdbc, mapper, null, null);
        var stationPreviews = eta.previewMenuItems("HTL01", java.util.List.of(
                new com.nelja.urqr.common.access.LiveOrderEtaService.MenuItemPreviewRequest("ITEM_COFFEE", "BEVERAGES"),
                new com.nelja.urqr.common.access.LiveOrderEtaService.MenuItemPreviewRequest("ITEM_KEBAB", "GRILL")));

        // In STATION_WISE mode, per-item overrides are ignored and exact single minute equals station timing
        assertEquals(10, stationPreviews.get("ITEM_COFFEE").etaMinMinutes());
        assertEquals(10, stationPreviews.get("ITEM_COFFEE").etaMaxMinutes());
        assertEquals(30, stationPreviews.get("ITEM_KEBAB").etaMinMinutes());
        assertEquals(30, stationPreviews.get("ITEM_KEBAB").etaMaxMinutes());

        String itemWiseJson = stationWiseJson.replace("\"STATION_WISE\"", "\"ITEM_WISE\"");
        when(jdbc.queryForList(anyString(), eq(String.class), eq("HTL02")))
                .thenReturn(java.util.List.of(itemWiseJson));
        var itemPreviews = eta.previewMenuItems("HTL02", java.util.List.of(
                new com.nelja.urqr.common.access.LiveOrderEtaService.MenuItemPreviewRequest("ITEM_COFFEE", "BEVERAGES"),
                new com.nelja.urqr.common.access.LiveOrderEtaService.MenuItemPreviewRequest("ITEM_KEBAB", "GRILL")));

        // In ITEM_WISE mode, exact item timings apply with single-minute min == max
        assertEquals(4, itemPreviews.get("ITEM_COFFEE").etaMinMinutes());
        assertEquals(4, itemPreviews.get("ITEM_COFFEE").etaMaxMinutes());
        assertEquals(22, itemPreviews.get("ITEM_KEBAB").etaMinMinutes());
        assertEquals(22, itemPreviews.get("ITEM_KEBAB").etaMaxMinutes());

        // Regression test: READY/SERVED items must not cause ternary unboxing NPE in computeKitchenTicketEta
        var readySummary = eta.computeKitchenTicketEta(
                "HTL01",
                "ORD01",
                "DINE_IN",
                Instant.now().minusSeconds(120),
                Instant.now(),
                java.util.List.of(new com.nelja.urqr.common.access.LiveOrderEtaService.OrderItemEtaInput(
                        "OI1", "ITEM_COFFEE", "BEVERAGES", "READY", 1, Instant.now())));
        assertEquals(null, readySummary.etaMinMinutes());
        assertEquals(null, readySummary.etaMaxMinutes());
        assertEquals(false, readySummary.overdue());
    }

    @Test
    void onlyPlatformAdminCanChangeLiveEtaPermissionOrTimingMode() {
        HotelRepository repo = mock(HotelRepository.class);
        Hotel hotel = Hotel.create("HTLPERM1", "Perm Hotel", "INR", "Asia/Kolkata",
                LocalTime.of(4, 0), Map.of("liveEtaEnabled", true, "etaTimingMode", "STATION_WISE"));
        when(repo.findByIdAndStatus("HTLPERM1", "ACTIVE")).thenReturn(Optional.of(hotel));

        HotelService service = new HotelService(repo);
        com.nelja.urqr.auth.security.CurrentHotel tenant = mock(com.nelja.urqr.auth.security.CurrentHotel.class);
        com.nelja.urqr.auth.audit.AuditService audit = mock(com.nelja.urqr.auth.audit.AuditService.class);
        HotelController controller = new HotelController(service, tenant, audit);

        org.springframework.security.oauth2.jwt.Jwt managerJwt =
                org.springframework.security.oauth2.jwt.Jwt.withTokenValue("tok")
                        .header("alg", "none")
                        .claim("hotel_id", "HTLPERM1")
                        .claim("uid", "MGR01")
                        .claim("roles", java.util.List.of("MANAGER"))
                        .build();
        when(tenant.hotelId(managerJwt)).thenReturn("HTLPERM1");
        when(tenant.userId(managerJwt)).thenReturn("MGR01");

        HotelSettingsPatch modeAttempt = new HotelSettingsPatch(
                null, null, null, null, null, null, null, false, null, null, "ITEM_WISE", null, null, null);
        ResponseStatusException modeEx = assertThrows(ResponseStatusException.class,
                () -> controller.updateSettings(managerJwt, "HTLPERM1", modeAttempt));
        assertEquals(HttpStatus.FORBIDDEN, modeEx.getStatusCode());

        HotelSettingsPatch toggleAttempt = new HotelSettingsPatch(
                null, null, null, null, null, null, null, false, null, false, null, null, null, null);
        ResponseStatusException toggleEx = assertThrows(ResponseStatusException.class,
                () -> controller.updateSettings(managerJwt, "HTLPERM1", toggleAttempt));
        assertEquals(HttpStatus.FORBIDDEN, toggleEx.getStatusCode());
    }
}
