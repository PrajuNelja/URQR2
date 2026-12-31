package com.nelja.urqr.common.access;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.nelja.urqr.auth.hotel.Hotel;
import com.nelja.urqr.auth.hotel.HotelRepository;
import com.nelja.urqr.common.access.PromoSchedulePricingService.CatalogItemInput;
import com.nelja.urqr.common.access.PromoSchedulePricingService.ComboBundleRule;
import com.nelja.urqr.common.access.PromoSchedulePricingService.ComboChoiceGroup;
import com.nelja.urqr.common.access.PromoSchedulePricingService.ComboChoiceOption;
import com.nelja.urqr.common.access.PromoSchedulePricingService.CouponRule;
import com.nelja.urqr.common.access.PromoSchedulePricingService.HappyHourRule;
import com.nelja.urqr.common.access.PromoSchedulePricingService.ItemPromoEvaluation;
import com.nelja.urqr.common.access.PromoSchedulePricingService.OrderLinePricingRequest;
import com.nelja.urqr.common.access.PromoSchedulePricingService.OrderPricingResult;
import com.nelja.urqr.common.access.PromoSchedulePricingService.PriceChangedConflictException;
import com.nelja.urqr.common.access.PromoSchedulePricingService.PromoScheduleConfigPatch;
import com.nelja.urqr.common.access.PromoSchedulePricingService.ScheduledMenuRule;
import java.math.BigDecimal;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

class PromoSchedulePricingServiceTest {

    private static final String HOTEL_ID = "hotel-feature3";
    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final DateTimeFormatter HH_MM = DateTimeFormatter.ofPattern("HH:mm");

    private HotelRepository hotels;
    private PromoSchedulePricingService service;
    private Map<String, Object> receiptDetails;

    private final CatalogItemInput dosa = item("item-dosa", "cat-bf", "Masala Dosa", "100.00", true,
            "10", "2.5", "2.5", "0", "HOT_KITCHEN");
    private final CatalogItemInput drink = item("item-coke", "cat-bev", "Craft Cola", "100.00", true,
            "0", "9", "9", "0", "BEVERAGES");
    private final CatalogItemInput upgradeDrink = item("item-mango", "cat-bev", "Mango Shake", "130.00", true,
            "0", "9", "9", "0", "BEVERAGES");
    private final CatalogItemInput combo = item("item-combo", "cat-combo", "Biryani Combo", "250.00", true,
            "10", "2.5", "2.5", "0", "HOT_KITCHEN");

    @BeforeEach
    void setUp() {
        hotels = mock(HotelRepository.class);
        service = new PromoSchedulePricingService(hotels, mock(JdbcTemplate.class), null);
        receiptDetails = new LinkedHashMap<>();
        Hotel hotel = mock(Hotel.class);
        when(hotel.getId()).thenReturn(HOTEL_ID);
        when(hotel.getTimezone()).thenReturn("Asia/Kolkata");
        when(hotel.getReceiptDetails()).thenAnswer(inv -> receiptDetails);
        when(hotels.findById(HOTEL_ID)).thenReturn(Optional.of(hotel));
    }

    @Test
    void enforcesHappyHourWindowOvernightWrapAndPerOrderMaxQtyAcrossSplitLines() {
        ZonedDateTime now = ZonedDateTime.now(IST);
        String activeStart = now.toLocalTime().minusMinutes(15).format(HH_MM);
        String activeEnd = now.toLocalTime().plusMinutes(45).format(HH_MM);

        setRules(true, new PromoScheduleConfigPatch(
                List.of(new HappyHourRule("hh-1", "Evening Sip", "PERCENT", new BigDecimal("25"),
                        activeStart, activeEnd, List.of(), "CATEGORY", List.of("cat-bev"), 1, true)),
                List.of(), List.of(), List.of()));

        Map<String, ItemPromoEvaluation> evals = service.evaluateCatalog(HOTEL_ID, List.of(drink, dosa));
        ItemPromoEvaluation drinkEval = evals.get("item-coke");
        assertTrue(drinkEval.promoApplied());
        assertEquals("HAPPY_HOUR", drinkEval.promoSource());
        assertEquals(7500L, drinkEval.effectiveUnitPricePaise());
        assertEquals(2500L, drinkEval.promoSavingsPaise());
        assertNotNull(drinkEval.happyHourEndsAt());

        // Splitting 2 units across 2 lines with different notes must STILL honor maxQtyPerOrder = 1
        OrderPricingResult priced = service.priceOrder(
                HOTEL_ID,
                List.of(
                        new OrderLinePricingRequest("item-coke", 1, 0L, List.of(), "No ice", null, 7500L),
                        new OrderLinePricingRequest("item-coke", 1, 0L, List.of(), "With lemon", null, 7500L)),
                List.of(drink, dosa), null, true);

        assertEquals(new BigDecimal("200.00"), priced.grossSubtotal());
        assertEquals(new BigDecimal("25.00"), priced.totalDiscount()); // Only 1 unit gets ₹25 off

        // Overnight window check (22:00 -> 02:00)
        ZonedDateTime lateNight = ZonedDateTime.of(2026, 12, 30, 1, 15, 0, 0, IST);
        assertTrue(PromoSchedulePricingService.isWindowActive(lateNight, "22:00", "02:00", List.of("TUE")));
        assertFalse(PromoSchedulePricingService.isWindowActive(lateNight, "22:00", "02:00", List.of("WED")));
    }

    @Test
    void enforcesScheduledMenusOnDishesAndRequiredComboChildren() {
        ZonedDateTime now = ZonedDateTime.now(IST);
        LocalTime futureStart = LocalTime.of(23, 50);
        if (!now.toLocalTime().isBefore(futureStart)) {
            futureStart = now.toLocalTime().minusMinutes(5);
        }
        String winStart = futureStart.format(HH_MM);
        String winEnd = "23:55";
        if (now.toLocalTime().isAfter(LocalTime.of(23, 40))) {
            // Ensure closed window strictly outside current time
            winStart = "00:05";
            winEnd = "00:10";
        }

        setRules(true, new PromoScheduleConfigPatch(
                List.of(),
                List.of(new ScheduledMenuRule("sch-bf", "Breakfast Menu", winStart, winEnd,
                        List.of(), "CATEGORY", List.of("cat-bf"), true)),
                List.of(new ComboBundleRule("item-combo", List.of("item-dosa"), List.of(),
                        "FIXED_PRICE", new BigDecimal("200.00"), null, true)),
                List.of()));

        Map<String, ItemPromoEvaluation> evals = service.evaluateCatalog(HOTEL_ID, List.of(dosa, combo));
        assertFalse(evals.get("item-dosa").orderable());
        assertFalse(evals.get("item-combo").orderable());

        ResponseStatusException err = assertThrows(ResponseStatusException.class, () -> service.priceOrder(
                HOTEL_ID,
                List.of(new OrderLinePricingRequest("item-combo", 1, 0L, List.of(), null, Map.of(), null)),
                List.of(dosa, combo), null, false));
        assertEquals(HttpStatus.CONFLICT, err.getStatusCode());
    }

    @Test
    void pricesCombosExcludesAddonsFromDiscountsAppliesPostPromoCouponsAndMultiSlabTax() {
        ZonedDateTime now = ZonedDateTime.now(IST);
        setRules(true, new PromoScheduleConfigPatch(
                List.of(new HappyHourRule("hh-combo-conflict", "All Day 10%", "PERCENT", new BigDecimal("10"),
                        now.toLocalTime().minusHours(1).format(HH_MM),
                        now.toLocalTime().plusHours(1).format(HH_MM),
                        List.of(), "ITEM", List.of("item-combo"), null, true)),
                List.of(),
                List.of(new ComboBundleRule("item-combo",
                        List.of("item-dosa"),
                        List.of(new ComboChoiceGroup("grp-drink", "Choose Drink", true, List.of(
                                new ComboChoiceOption("item-coke", "Craft Cola", 0L),
                                new ComboChoiceOption("item-mango", "Mango Shake", 3000L)))),
                        "FIXED_PRICE", new BigDecimal("200.00"), null, true)),
                List.of(new CouponRule("SAVE20", "PERCENT", new BigDecimal("20"),
                        new BigDecimal("100.00"), new BigDecimal("50.00"), true))));

        // Combo priority > Happy Hour (saves ₹50, not ₹25); upgrade +₹30 added cleanly; add-on +₹20 on drink
        OrderPricingResult res = service.priceOrder(
                HOTEL_ID,
                List.of(
                        new OrderLinePricingRequest("item-combo", 1, 0L, List.of(), null,
                                Map.of("grp-drink", "item-mango"), 20000L),
                        new OrderLinePricingRequest("item-dosa", 1, 2000L, List.of("Extra Ghee"), null,
                                null, 9000L)),
                List.of(combo, dosa, drink, upgradeDrink), "SAVE20", true);

        // Line 1 (combo): gross = 250 + 30 = 280.00; combo savings = 50.00; no coupon on combo -> net = 230.00; tax 5% = 11.50
        // Line 2 (dosa): base 100.00 (10% off = 10.00 -> 90.00) + addon 20.00 -> gross 120.00
        // Coupon SAVE20 (20% on coupon-eligible base 90.00 = 18.00) -> line2 discount 28.00 -> taxable 92.00; tax 5% = 4.60
        assertEquals(new BigDecimal("400.00"), res.grossSubtotal());
        assertEquals(new BigDecimal("78.00"), res.totalDiscount());
        assertEquals(new BigDecimal("16.10"), res.totalTax());
        assertEquals(new BigDecimal("338.10"), res.grandTotal());
        assertEquals("SAVE20", res.appliedCouponCode());
        assertEquals(new BigDecimal("18.00"), res.couponDiscount());

        List<String> comboAddons = res.lines().getFirst().buildStoredAddons();
        assertTrue(comboAddons.stream().anyMatch(s -> s.contains("Combo: Masala Dosa [HOT_KITCHEN]")));
        assertTrue(comboAddons.stream().anyMatch(s -> s.contains("Combo: Mango Shake (+₹30) [BEVERAGES]")));
    }

    @Test
    void rejectsStaleExpectedPriceWithPriceChangedConflictAndHonorsFeatureToggleOff() {
        ZonedDateTime now = ZonedDateTime.now(IST);
        setRules(true, new PromoScheduleConfigPatch(
                List.of(new HappyHourRule("hh-1", "Drink Hour", "FLAT_AMOUNT", new BigDecimal("20"),
                        now.toLocalTime().minusMinutes(10).format(HH_MM),
                        now.toLocalTime().plusMinutes(50).format(HH_MM),
                        List.of(), "ITEM", List.of("item-coke"), null, true)),
                List.of(), List.of(),
                List.of(new CouponRule("FLAT10", "FLAT_AMOUNT", new BigDecimal("10"),
                        BigDecimal.ZERO, null, true))));

        PriceChangedConflictException mismatch = assertThrows(PriceChangedConflictException.class,
                () -> service.priceOrder(
                        HOTEL_ID,
                        List.of(new OrderLinePricingRequest("item-coke", 1, 0L, List.of(), null, null, 10000L)),
                        List.of(drink), null, true));
        assertEquals(HttpStatus.CONFLICT, mismatch.getStatusCode());
        assertEquals(1, mismatch.priceChanges().size());
        assertEquals(8000L, mismatch.priceChanges().getFirst().currentUnitPricePaise());

        // Turn toggle OFF -> Happy Hour & Coupon disabled, base item 10% discount remains intact
        setRules(false, null);
        Map<String, ItemPromoEvaluation> offEvals = service.evaluateCatalog(HOTEL_ID, List.of(drink, dosa));
        assertFalse(offEvals.get("item-coke").promoApplied());
        assertEquals(10000L, offEvals.get("item-coke").effectiveUnitPricePaise());
        assertEquals("ITEM_DISCOUNT", offEvals.get("item-dosa").promoSource());
        assertEquals(9000L, offEvals.get("item-dosa").effectiveUnitPricePaise());
        assertTrue(service.listActiveCoupons(HOTEL_ID).isEmpty());
    }

    private void setRules(boolean enabled, PromoScheduleConfigPatch patch) {
        Map<String, Object> details = new LinkedHashMap<>(receiptDetails);
        service.writeConfigIntoDetails(details, enabled, patch);
        receiptDetails = details;
        service.evictHotelConfig(HOTEL_ID);
    }

    private static CatalogItemInput item(String id, String catId, String name, String price, boolean avail,
            String discPct, String cgst, String sgst, String vat, String station) {
        return new CatalogItemInput(id, catId, name, new BigDecimal(price), avail,
                new BigDecimal(discPct), new BigDecimal(cgst), new BigDecimal(sgst), new BigDecimal(vat), station);
    }
}
