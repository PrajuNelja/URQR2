package com.nelja.urqr.billing.receipt;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;

/** Tax documents use the hotel's local calendar date, independent of report-period time cutoffs. */
public final class TaxDocumentDates {
    private TaxDocumentDates() { }

    public static LocalDate atHotelDate(Clock clock, String hotelTimezone) {
        return atHotelDate(clock.instant(), hotelTimezone);
    }

    public static LocalDate atHotelDate(Instant instant, String hotelTimezone) {
        return LocalDate.ofInstant(instant, ZoneId.of(hotelTimezone));
    }
}
