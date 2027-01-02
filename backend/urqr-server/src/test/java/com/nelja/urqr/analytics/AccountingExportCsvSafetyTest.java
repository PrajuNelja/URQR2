package com.nelja.urqr.analytics;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class AccountingExportCsvSafetyTest {
    @Test
    void neutralizesFormulaTextAfterLeadingWhitespaceAndControlCharacters() {
        assertEquals("'=1+1", AccountingExportService.text("=1+1"));
        assertEquals("'\t=SUM(A1:A2)", AccountingExportService.text("\t=SUM(A1:A2)"));
        assertEquals("'+SUM(A1:A2)", AccountingExportService.text("+SUM(A1:A2)"));
        assertEquals("'-SUM(A1:A2)", AccountingExportService.text("-SUM(A1:A2)"));
        assertEquals("'@SUM(A1:A2)", AccountingExportService.text("@SUM(A1:A2)"));
        assertEquals("\u0027\uFEFF@SUM(A1:A2)", AccountingExportService.text("\uFEFF@SUM(A1:A2)"));
    }

    @Test
    void keepsSignedDecimalAmountsNumeric() {
        assertEquals("-123.45", AccountingExportService.number(new BigDecimal("-123.45")));
        assertEquals("0.00", AccountingExportService.number(new BigDecimal("0.00")));
    }
}
