package com.nelja.urqr.billing.receipt;

import com.nelja.urqr.auth.audit.AuditService;
import com.nelja.urqr.auth.hotel.Hotel;
import com.nelja.urqr.auth.hotel.HotelRepository;
import com.nelja.urqr.billing.order.Order;
import com.nelja.urqr.billing.order.OrderRepository;
import com.nelja.urqr.billing.order.OrderStatus;
import com.nelja.urqr.billing.order.PaymentStatus;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class TaxDebitNoteService {
    private final OrderRepository orders;
    private final ReceiptRepository receipts;
    private final TaxDebitNoteRepository notes;
    private final HotelRepository hotels;
    private final AuditService audit;
    private final Clock clock;

    public TaxDebitNoteService(OrderRepository orders, ReceiptRepository receipts, TaxDebitNoteRepository notes,
            HotelRepository hotels, AuditService audit, Clock clock) {
        this.orders = orders;
        this.receipts = receipts;
        this.notes = notes;
        this.hotels = hotels;
        this.audit = audit;
        this.clock = clock;
    }

    @Transactional
    public DebitNoteView create(String hotelId, String userId, String orderId, DebitNoteInput input) {
        Order order = orders.findForUpdate(orderId, hotelId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Order not found"));
        if (order.getStatus() != OrderStatus.COMPLETED || order.getPaymentStatus() != PaymentStatus.PAID) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "A tax debit note requires a completed, paid invoice");
        }
        Receipt invoice = receipts.findByHotelIdAndOrderId(hotelId, orderId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT, "The order has no issued invoice"));
        String correctionKey = input.correctionKey().trim().toUpperCase(java.util.Locale.ROOT);
        String reason = input.reason().trim();
        BigDecimal taxable = money(input.taxableAdjustment());
        BigDecimal cgst = money(input.cgstAdjustment());
        BigDecimal sgst = money(input.sgstAdjustment());
        BigDecimal igst = money(input.igstAdjustment());
        BigDecimal vat = money(input.vatAdjustment());
        if (taxable.signum() < 0 || cgst.signum() < 0 || sgst.signum() < 0
                || igst.signum() < 0 || vat.signum() < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Debit-note components cannot be negative");
        }
        BigDecimal total = taxable.add(cgst).add(sgst).add(igst).add(vat).setScale(2, RoundingMode.UNNECESSARY);
        if (total.signum() <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A debit note must contain a positive adjustment");
        }
        var existing = notes.findByHotelIdAndCorrectionKey(hotelId, correctionKey);
        if (existing.isPresent()) {
            TaxDebitNote previous = existing.get();
            if (!previous.getOrderId().equals(orderId) || !previous.matches(taxable, cgst, sgst, igst, vat, reason)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Correction key already exists with different debit-note content");
            }
            return view(previous, invoice, false);
        }

        Hotel hotel = hotels.findByIdAndStatus(hotelId, "ACTIVE")
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Hotel not found"));
        Instant createdAt = clock.instant();
        LocalDate noteDate = TaxDocumentDates.atHotelDate(createdAt, hotel.getTimezone());
        String noteId = UUID.randomUUID().toString();
        String noteNumber = "DN-" + correctionKey;
        String documentKey = hotelId + ":" + noteNumber;
        TaxDebitNote note = new TaxDebitNote(noteId, hotelId, orderId, invoice.getId(), noteNumber,
                correctionKey, documentKey, noteDate, taxable, cgst, sgst, igst, vat, total,
                "RECORDED", reason, userId, createdAt);
        try {
            note = notes.saveAndFlush(note);
        } catch (org.springframework.dao.DataIntegrityViolationException concurrentDuplicate) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Correction key already exists with different debit-note content", concurrentDuplicate);
        }
        audit.record(hotelId, userId, "TAX_DEBIT_NOTE_CREATED", "TaxDebitNote", note.getId(), null,
                note.getDocumentKey() + ":" + total.toPlainString());
        return view(note, invoice, true);
    }

    private static BigDecimal money(BigDecimal amount) {
        return amount.setScale(2, RoundingMode.HALF_UP);
    }

    private static DebitNoteView view(TaxDebitNote note, Receipt invoice, boolean created) {
        return new DebitNoteView(created, note.getId(), note.getNoteNumber(), note.getDocumentKey(), note.getDebitNoteDate(),
                invoice.getInvoiceKey(), note.getTaxableAdjustment(), note.getCgstAdjustment(),
                note.getSgstAdjustment(), note.getIgstAdjustment(), note.getVatAdjustment(),
                note.getTotalAdjustment(), note.getTaxDataStatus());
    }

    public record DebitNoteInput(String correctionKey, BigDecimal taxableAdjustment, BigDecimal cgstAdjustment,
            BigDecimal sgstAdjustment, BigDecimal igstAdjustment, BigDecimal vatAdjustment, String reason) { }

    public record DebitNoteView(boolean created, String id, String noteNumber, String documentKey, LocalDate debitNoteDate,
            String originalInvoiceKey, BigDecimal taxableAdjustment, BigDecimal cgstAdjustment,
            BigDecimal sgstAdjustment, BigDecimal igstAdjustment, BigDecimal vatAdjustment,
            BigDecimal totalAdjustment, String taxDataStatus) { }
}
