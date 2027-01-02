package com.nelja.urqr.billing.receipt;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(name = "tax_debit_note", uniqueConstraints = {
        @UniqueConstraint(name = "uk_tax_debit_note_hotel_number", columnNames = {"hotel_id", "note_number"}),
        @UniqueConstraint(name = "uk_tax_debit_note_hotel_correction", columnNames = {"hotel_id", "correction_key"}),
        @UniqueConstraint(name = "uk_tax_debit_note_hotel_document", columnNames = {"hotel_id", "document_key"})
}, indexes = @Index(name = "ix_tax_debit_note_hotel_date", columnList = "hotel_id,debit_note_date,note_number"))
public class TaxDebitNote {
    @Id
    @Column(length = 96)
    private String id;
    @Column(name = "hotel_id", nullable = false, length = 64)
    private String hotelId;
    @Column(name = "order_id", nullable = false, length = 96)
    private String orderId;
    @Column(name = "receipt_id", nullable = false, length = 96)
    private String receiptId;
    @Column(name = "note_number", nullable = false, length = 64)
    private String noteNumber;
    @Column(name = "correction_key", nullable = false, length = 40)
    private String correctionKey;
    @Column(name = "document_key", nullable = false, length = 160)
    private String documentKey;
    @Column(name = "debit_note_date", nullable = false)
    private LocalDate debitNoteDate;
    @Column(name = "taxable_adjustment", nullable = false, precision = 12, scale = 2)
    private BigDecimal taxableAdjustment;
    @Column(name = "cgst_adjustment", nullable = false, precision = 12, scale = 2)
    private BigDecimal cgstAdjustment;
    @Column(name = "sgst_adjustment", nullable = false, precision = 12, scale = 2)
    private BigDecimal sgstAdjustment;
    @Column(name = "igst_adjustment", nullable = false, precision = 12, scale = 2)
    private BigDecimal igstAdjustment;
    @Column(name = "vat_adjustment", nullable = false, precision = 12, scale = 2)
    private BigDecimal vatAdjustment;
    @Column(name = "total_adjustment", nullable = false, precision = 12, scale = 2)
    private BigDecimal totalAdjustment;
    @Column(name = "tax_data_status", nullable = false, length = 16)
    private String taxDataStatus;
    @Column(nullable = false, length = 500)
    private String reason;
    @Column(name = "created_by", nullable = false, length = 96)
    private String createdBy;
    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected TaxDebitNote() { }

    public TaxDebitNote(String id, String hotelId, String orderId, String receiptId, String noteNumber,
            String correctionKey, String documentKey, LocalDate debitNoteDate, BigDecimal taxableAdjustment,
            BigDecimal cgstAdjustment, BigDecimal sgstAdjustment, BigDecimal igstAdjustment,
            BigDecimal vatAdjustment, BigDecimal totalAdjustment, String taxDataStatus,
            String reason, String createdBy, Instant createdAt) {
        this.id = id;
        this.hotelId = hotelId;
        this.orderId = orderId;
        this.receiptId = receiptId;
        this.noteNumber = noteNumber;
        this.correctionKey = correctionKey;
        this.documentKey = documentKey;
        this.debitNoteDate = debitNoteDate;
        this.taxableAdjustment = taxableAdjustment;
        this.cgstAdjustment = cgstAdjustment;
        this.sgstAdjustment = sgstAdjustment;
        this.igstAdjustment = igstAdjustment;
        this.vatAdjustment = vatAdjustment;
        this.totalAdjustment = totalAdjustment;
        this.taxDataStatus = taxDataStatus;
        this.reason = reason;
        this.createdBy = createdBy;
        this.createdAt = createdAt;
    }

    public String getId() { return id; }
    public String getHotelId() { return hotelId; }
    public String getOrderId() { return orderId; }
    public String getReceiptId() { return receiptId; }
    public String getNoteNumber() { return noteNumber; }
    public String getCorrectionKey() { return correctionKey; }
    public String getDocumentKey() { return documentKey; }
    public LocalDate getDebitNoteDate() { return debitNoteDate; }
    public BigDecimal getTaxableAdjustment() { return taxableAdjustment; }
    public BigDecimal getCgstAdjustment() { return cgstAdjustment; }
    public BigDecimal getSgstAdjustment() { return sgstAdjustment; }
    public BigDecimal getIgstAdjustment() { return igstAdjustment; }
    public BigDecimal getVatAdjustment() { return vatAdjustment; }
    public BigDecimal getTotalAdjustment() { return totalAdjustment; }
    public String getTaxDataStatus() { return taxDataStatus; }
    public String getReason() { return reason; }
    public String getCreatedBy() { return createdBy; }
    public Instant getCreatedAt() { return createdAt; }

    public boolean matches(BigDecimal taxable, BigDecimal cgst, BigDecimal sgst, BigDecimal igst,
            BigDecimal vat, String noteReason) {
        return taxableAdjustment.compareTo(taxable) == 0 && cgstAdjustment.compareTo(cgst) == 0
                && sgstAdjustment.compareTo(sgst) == 0 && igstAdjustment.compareTo(igst) == 0
                && vatAdjustment.compareTo(vat) == 0 && reason.equals(noteReason);
    }
}
