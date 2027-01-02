package com.nelja.urqr.billing.order;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.nelja.urqr.billing.catalog.item.MenuItem;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class OrderCalculationEngineTaxSnapshotTest {
    private final OrderCalculationEngine engine = new OrderCalculationEngine();

    @Test
    void calculatesDomesticGstComponentsFromRecordedItemRates() {
        var result = engine.calculate(item("GST", "RECORDED", "2.50", "2.50", "0.00"), 1);

        assertEquals(new BigDecimal("2.50"), result.cgst());
        assertEquals(new BigDecimal("2.50"), result.sgst());
        assertEquals(new BigDecimal("0.00"), result.igst());
        assertEquals(new BigDecimal("105.00"), result.total());
    }

    @Test
    void recordsInterStateIgstAtOrderCalculationTime() {
        var result = engine.calculate(item("GST", "RECORDED", "2.50", "2.50", "0.00"), 1,
                BigDecimal.ZERO, true);

        assertEquals(new BigDecimal("0.00"), result.cgst());
        assertEquals(new BigDecimal("0.00"), result.sgst());
        assertEquals(new BigDecimal("5.00"), result.igstRate());
        assertEquals(new BigDecimal("5.00"), result.igst());
    }

    @Test
    void appliesVatOnlyToVatClassifiedItems() {
        var result = engine.calculate(item("VAT", "RECORDED", "0.00", "0.00", "20.00"), 1);

        assertEquals(new BigDecimal("20.00"), result.vat());
        assertEquals(new BigDecimal("0.00"), result.cgst());
        assertEquals(new BigDecimal("0.00"), result.sgst());
    }

    @Test
    void neverEstimatesTaxWhenItemTaxDataIsMissing() {
        var result = engine.calculate(item("UNKNOWN", "MISSING", "2.50", "2.50", "0.00"), 1,
                BigDecimal.ZERO, true);

        assertEquals(new BigDecimal("0.00"), result.cgst());
        assertEquals(new BigDecimal("0.00"), result.sgst());
        assertEquals(new BigDecimal("0.00"), result.igst());
        assertEquals(new BigDecimal("100.00"), result.total());
    }

    private static MenuItem item(String classification, String status, String cgst, String sgst, String vat) {
        MenuItem item = new MenuItem("item-1", "hotel-1", "category-1", "Tax test item", new BigDecimal("100.00"));
        item.update("category-1", "Tax test item", new BigDecimal("100.00"),
                new BigDecimal(cgst), new BigDecimal(sgst), new BigDecimal(vat), BigDecimal.ZERO);
        item.setTaxProfile("996331", classification, status);
        return item;
    }
}
