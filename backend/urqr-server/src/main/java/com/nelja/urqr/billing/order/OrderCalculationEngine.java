package com.nelja.urqr.billing.order;

import com.nelja.urqr.billing.catalog.item.MenuItem;
import java.math.BigDecimal;
import java.math.RoundingMode;

/** Applies discounts first and rounds each tax component to cents per line. */
public class OrderCalculationEngine {

    private static final BigDecimal ONE_HUNDRED = new BigDecimal("100");

    public LineCalculation calculate(MenuItem item, int quantity) {
        return calculate(item, quantity, BigDecimal.ZERO);
    }

    public LineCalculation calculate(MenuItem item, int quantity, BigDecimal addonUnitDelta) {
        return calculate(item, quantity, addonUnitDelta, false);
    }

    public LineCalculation calculate(MenuItem item, int quantity, BigDecimal addonUnitDelta, boolean interState) {
        BigDecimal unitPrice = item.getPrice().add(addonUnitDelta == null ? BigDecimal.ZERO : addonUnitDelta);
        BigDecimal gross = money(unitPrice.multiply(BigDecimal.valueOf(quantity)));
        BigDecimal discount = percent(gross, item.getDiscountPercent());
        BigDecimal taxable = gross.subtract(discount);
        BigDecimal cgst = BigDecimal.ZERO.setScale(2);
        BigDecimal sgst = BigDecimal.ZERO.setScale(2);
        BigDecimal vat = BigDecimal.ZERO.setScale(2);
        BigDecimal igst = BigDecimal.ZERO.setScale(2);
        BigDecimal igstRate = BigDecimal.ZERO.setScale(2);
        String classification = item.getTaxClassification();
        boolean hasRecordedRates = "RECORDED".equals(item.getTaxDataStatus());
        if (!hasRecordedRates) {
            // Missing values remain explicitly marked as missing on the order snapshot; never estimate them.
        } else if ("VAT".equals(classification)) {
            vat = percent(taxable, item.getVatRate());
        } else if ("GST".equals(classification)
                || ("UNKNOWN".equals(classification)
                && (item.getCgstRate().signum() > 0 || item.getSgstRate().signum() > 0))) {
            if (interState) {
                igstRate = item.getCgstRate().add(item.getSgstRate()).setScale(2, RoundingMode.HALF_UP);
                igst = percent(taxable, igstRate);
                cgst = BigDecimal.ZERO.setScale(2);
                sgst = BigDecimal.ZERO.setScale(2);
            } else {
                cgst = percent(taxable, item.getCgstRate());
                sgst = percent(taxable, item.getSgstRate());
            }
        }
        BigDecimal total = money(taxable.add(cgst).add(sgst).add(vat).add(igst));
        return new LineCalculation(gross, discount, taxable, cgst, sgst, vat, igst,
                item.getCgstRate(), item.getSgstRate(), item.getVatRate(), igstRate, total);
    }

    private static BigDecimal percent(BigDecimal amount, BigDecimal rate) {
        return amount.multiply(rate).divide(ONE_HUNDRED, 2, RoundingMode.HALF_UP);
    }

    private static BigDecimal money(BigDecimal amount) {
        return amount.setScale(2, RoundingMode.HALF_UP);
    }

    public record LineCalculation(BigDecimal gross, BigDecimal discount, BigDecimal taxable,
            BigDecimal cgst, BigDecimal sgst, BigDecimal vat, BigDecimal igst,
            BigDecimal cgstRate, BigDecimal sgstRate, BigDecimal vatRate, BigDecimal igstRate,
            BigDecimal total) {
        public LineCalculation(BigDecimal gross, BigDecimal discount, BigDecimal cgst,
                BigDecimal sgst, BigDecimal vat, BigDecimal total) {
            this(gross, discount, gross.subtract(discount), cgst, sgst, vat, BigDecimal.ZERO,
                    BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, total);
        }
    }
}
