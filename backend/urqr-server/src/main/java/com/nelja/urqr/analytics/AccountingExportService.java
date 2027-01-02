package com.nelja.urqr.analytics;

import com.nelja.urqr.auth.hotel.Hotel;
import com.nelja.urqr.auth.hotel.HotelRepository;
import com.nelja.urqr.billing.order.OrderItem;
import com.nelja.urqr.billing.order.OrderItemRepository;
import com.nelja.urqr.billing.receipt.Receipt;
import com.nelja.urqr.billing.receipt.ReceiptRepository;
import com.nelja.urqr.billing.receipt.TaxCreditNote;
import com.nelja.urqr.billing.receipt.TaxCreditNoteRepository;
import com.nelja.urqr.billing.receipt.TaxDebitNote;
import com.nelja.urqr.billing.receipt.TaxDebitNoteRepository;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

@Service
public class AccountingExportService {
    private static final List<String> HEADER = List.of(
            "generation_id", "record_type", "document_key", "invoice_key", "document_number",
            "invoice_date", "credit_note_date", "debit_note_date", "hotel_id", "legal_name", "gstin",
            "supplier_state_code", "place_of_supply_state_code", "tax_profile_status", "currency",
            "hsn_sac", "tax_classification", "tax_data_status", "quantity", "unit_price",
            "discount_amount", "taxable_value", "cgst_rate", "cgst_amount", "sgst_rate",
            "sgst_amount", "igst_rate", "igst_amount", "vat_rate", "vat_amount", "line_total",
            "refund_amount", "taxable_reversal", "cgst_reversal", "sgst_reversal", "igst_reversal",
            "vat_reversal", "taxable_adjustment", "cgst_adjustment", "sgst_adjustment",
            "igst_adjustment", "vat_adjustment", "original_invoice_key", "export_period_start", "export_period_end");

    private final ReceiptRepository receipts;
    private final OrderItemRepository items;
    private final TaxCreditNoteRepository creditNotes;
    private final TaxDebitNoteRepository debitNotes;
    private final HotelRepository hotels;
    private final JdbcTemplate jdbc;
    private final Clock clock;

    public AccountingExportService(ReceiptRepository receipts, OrderItemRepository items,
            TaxCreditNoteRepository creditNotes, TaxDebitNoteRepository debitNotes,
            HotelRepository hotels, JdbcTemplate jdbc, Clock clock) {
        this.receipts = receipts;
        this.items = items;
        this.creditNotes = creditNotes;
        this.debitNotes = debitNotes;
        this.hotels = hotels;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Transactional
    public ExportFile export(String hotelId, LocalDate from, LocalDate to) {
        if (from == null || to == null || to.isBefore(from)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Export end date must not precede its start date");
        }
        if (to.toEpochDay() - from.toEpochDay() > 366) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Accounting exports are limited to 367 days");
        }
        Hotel hotel = hotels.findByIdAndStatus(hotelId, "ACTIVE")
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Hotel not found"));
        String generationId = UUID.randomUUID().toString();
        List<String> rows = new ArrayList<>();
        for (Receipt receipt : receipts.findAllByHotelIdAndInvoiceDateBetweenOrderByInvoiceDateAscReceiptNumberAsc(
                hotelId, from, to)) {
            Map<String, Object> snapshot = receipt.getSnapshot();
            List<OrderItem> invoiceItems = items.findAllByHotelIdAndOrderIdOrderById(hotelId, receipt.getOrderId());
            if (invoiceItems.isEmpty()) {
                rows.add(invoiceRow(generationId, hotel, receipt, snapshot, null, from, to));
            } else {
                for (OrderItem item : invoiceItems) {
                    rows.add(invoiceRow(generationId, hotel, receipt, snapshot, item, from, to));
                }
            }
        }
        for (TaxCreditNote note : creditNotes
                .findAllByHotelIdAndCreditNoteDateBetweenOrderByCreditNoteDateAscNoteNumberAsc(hotelId, from, to)) {
            Receipt invoice = receipts.findByHotelIdAndId(hotelId, note.getReceiptId())
                    .orElseThrow(() -> new IllegalStateException("Credit note refers to a missing invoice"));
            rows.add(creditNoteRow(generationId, hotel, note, invoice, from, to));
        }
        for (TaxDebitNote note : debitNotes
                .findAllByHotelIdAndDebitNoteDateBetweenOrderByDebitNoteDateAscNoteNumberAsc(hotelId, from, to)) {
            Receipt invoice = receipts.findByHotelIdAndId(hotelId, note.getReceiptId())
                    .orElseThrow(() -> new IllegalStateException("Debit note refers to a missing invoice"));
            rows.add(debitNoteRow(generationId, hotel, note, invoice, from, to));
        }
        String csv = String.join(",", HEADER) + "\r\n" + String.join("\r\n", rows)
                + (rows.isEmpty() ? "" : "\r\n");
        String hash = sha256(csv);
        jdbc.update("""
                INSERT INTO accounting_export_generation
                    (id, hotel_id, period_start, period_end, date_basis, row_count, content_sha256, generated_at)
                VALUES (?, ?, ?, ?, 'INVOICE_DATE', ?, ?, ?)
                """, generationId, hotelId, from, to, rows.size(), hash, java.sql.Timestamp.from(clock.instant()));
        return new ExportFile(generationId, from, to, rows.size(), hash, csv);
    }

    private static String invoiceRow(String generationId, Hotel hotel, Receipt receipt, Map<String, Object> snapshot,
            OrderItem item, LocalDate from, LocalDate to) {
        return join(
                text(generationId), text("INVOICE"), text(receipt.getInvoiceKey()), text(receipt.getInvoiceKey()),
                text(receipt.getReceiptNumber()), text(receipt.getInvoiceDate().toString()), text(""), text(""),
                text(hotel.getId()), textValue(snapshot, "legalName"), textValue(snapshot, "gstin"),
                textValue(snapshot, "supplierStateCode"), textValue(snapshot, "placeOfSupplyStateCode"),
                textValue(snapshot, "taxProfileStatus"), textValue(snapshot, "currency"),
                text(item == null ? "" : item.getHsnSacSnapshot()),
                text(item == null ? "" : item.getTaxClassificationSnapshot()),
                text(item == null ? "MISSING" : item.getTaxDataStatus()),
                number(item == null ? null : BigDecimal.valueOf(item.getQuantity())),
                number(item == null ? null : item.getPriceSnapshot()),
                number(item == null ? null : item.getDiscountAmount()),
                number(item == null ? null : item.getTaxableValue()),
                number(item == null ? null : item.getCgstRateSnapshot()),
                number(item == null ? null : item.getTaxCgst()),
                number(item == null ? null : item.getSgstRateSnapshot()),
                number(item == null ? null : item.getTaxSgst()),
                number(item == null ? null : item.getIgstRateSnapshot()),
                number(item == null ? null : item.getTaxIgst()),
                number(item == null ? null : item.getVatRateSnapshot()),
                number(item == null ? null : item.getTaxVat()),
                number(item == null ? null : item.getLineTotal()),
                text(""), text(""), text(""), text(""), text(""), text(""),
                text(""), text(""), text(""), text(""), text(""), text(""),
                text(from.toString()), text(to.toString()));
    }

    private static String creditNoteRow(String generationId, Hotel hotel, TaxCreditNote note, Receipt invoice,
            LocalDate from, LocalDate to) {
        Map<String, Object> snapshot = invoice.getSnapshot();
        return join(
                text(generationId), text("CREDIT_NOTE"), text(note.getCreditNoteKey()), text(invoice.getInvoiceKey()),
                text(note.getNoteNumber()), text(invoice.getInvoiceDate().toString()), text(note.getCreditNoteDate().toString()), text(""),
                text(hotel.getId()), textValue(snapshot, "legalName"), textValue(snapshot, "gstin"),
                textValue(snapshot, "supplierStateCode"), textValue(snapshot, "placeOfSupplyStateCode"),
                textValue(snapshot, "taxProfileStatus"), textValue(snapshot, "currency"), text(""),
                text("CREDIT_NOTE"), text(note.getTaxDataStatus()), text(""), text(""), text(""),
                number(note.getTaxableReversal()), text(""), number(note.getCgstReversal()), text(""),
                number(note.getSgstReversal()), text(""), number(note.getIgstReversal()), text(""),
                number(note.getVatReversal()), text(""), number(note.getRefundAmount()),
                number(note.getTaxableReversal()), number(note.getCgstReversal()), number(note.getSgstReversal()),
                number(note.getIgstReversal()), number(note.getVatReversal()),
                text(""), text(""), text(""), text(""), text(""), text(invoice.getInvoiceKey()),
                text(from.toString()), text(to.toString()));
    }

    private static String debitNoteRow(String generationId, Hotel hotel, TaxDebitNote note, Receipt invoice,
            LocalDate from, LocalDate to) {
        Map<String, Object> snapshot = invoice.getSnapshot();
        return join(
                text(generationId), text("DEBIT_NOTE"), text(note.getDocumentKey()), text(invoice.getInvoiceKey()),
                text(note.getNoteNumber()), text(invoice.getInvoiceDate().toString()), text(""), text(note.getDebitNoteDate().toString()),
                text(hotel.getId()), textValue(snapshot, "legalName"), textValue(snapshot, "gstin"),
                textValue(snapshot, "supplierStateCode"), textValue(snapshot, "placeOfSupplyStateCode"),
                textValue(snapshot, "taxProfileStatus"), textValue(snapshot, "currency"), text(""),
                text("DEBIT_NOTE"), text(note.getTaxDataStatus()), text(""), text(""), text(""),
                number(note.getTaxableAdjustment()), text(""), number(note.getCgstAdjustment()),
                text(""), number(note.getSgstAdjustment()), text(""), number(note.getIgstAdjustment()),
                text(""), number(note.getVatAdjustment()), number(note.getTotalAdjustment()),
                text(""), text(""), text(""), text(""), text(""), text(""),
                number(note.getTaxableAdjustment()), number(note.getCgstAdjustment()),
                number(note.getSgstAdjustment()), number(note.getIgstAdjustment()), number(note.getVatAdjustment()),
                text(invoice.getInvoiceKey()), text(from.toString()), text(to.toString()));
    }

    private static String textValue(Map<String, Object> values, String key) {
        Object value = values.get(key);
        return text(value == null ? "" : value.toString());
    }

    static String number(BigDecimal value) {
        return value == null ? "" : value.toPlainString();
    }

    static String text(String value) {
        String actual = value == null ? "" : value;
        int first = 0;
        while (first < actual.length()) {
            char current = actual.charAt(first);
            if (!Character.isWhitespace(current) && !Character.isISOControl(current)
                    && current != '\uFEFF') break;
            first++;
        }
        if (first < actual.length() && "=+-@".indexOf(actual.charAt(first)) >= 0) actual = "'" + actual;
        if (actual.indexOf(',') >= 0 || actual.indexOf('"') >= 0
                || actual.indexOf('\n') >= 0 || actual.indexOf('\r') >= 0) {
            return '"' + actual.replace("\"", "\"\"") + '"';
        }
        return actual;
    }

    private static String join(String... values) {
        return String.join(",", values);
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    public record ExportFile(String generationId, LocalDate periodStart, LocalDate periodEnd,
            int rowCount, String sha256, String csv) { }
}
