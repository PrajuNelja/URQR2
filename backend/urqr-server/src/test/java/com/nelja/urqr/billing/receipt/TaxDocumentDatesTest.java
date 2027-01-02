package com.nelja.urqr.billing.receipt;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class TaxDocumentDatesTest {
    @Test
    void invoiceAndAdjustmentDatesFollowEachHotelsLocalMidnight() {
        assertLocalMidnightBoundary("Asia/Kolkata", "2027-01-01T18:29:59.999Z", "2027-01-01T18:30:00Z");
        assertLocalMidnightBoundary("America/New_York", "2027-01-02T04:59:59.999Z", "2027-01-02T05:00:00Z");
    }

    private static void assertLocalMidnightBoundary(String timezone, String before, String atMidnight) {
        assertEquals(LocalDate.parse("2027-01-01"), TaxDocumentDates.atHotelDate(
                Clock.fixed(Instant.parse(before), ZoneOffset.UTC), timezone));
        assertEquals(LocalDate.parse("2027-01-02"), TaxDocumentDates.atHotelDate(
                Clock.fixed(Instant.parse(atMidnight), ZoneOffset.UTC), timezone));
    }
}
