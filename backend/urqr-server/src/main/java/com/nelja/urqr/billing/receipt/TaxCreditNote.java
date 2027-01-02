package com.nelja.urqr.billing.receipt;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.JoinColumns;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(name = "tax_credit_note", uniqueConstraints = {
        @UniqueConstraint(name = "uk_tax_credit_note_hotel_number", columnNames = {"hotel_id", "note_number"}),
        @UniqueConstraint(name = "uk_tax_credit_note_hotel_key", columnNames = {"hotel_id", "credit_note_key"})
}, indexes = @Index(name = "ix_tax_credit_note_hotel_date", columnList = "hotel_id,credit_note_date,note_number"))
public class TaxCreditNote {
    @Id
    @Column(length = 96)
    private String id;
    @Column(name = "hotel_id", nullable = false, length = 64)
    private String hotelId;
    @Column(name = "order_id", nullable = false, length = 96)
    private String orderId;
    @Column(name = "receipt_id", nullable = false, length = 96)
    private String receiptId;
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumns({
            @JoinColumn(name = "hotel_id", referencedColumnName = "hotel_id", insertable = false, updatable = false),
            @JoinColumn(name = "receipt_id", referencedColumnName = "id", insertable = false, updatable = false)
    })
    private Receipt receipt;
    @Column(name = "note_number", nullable = false, length = 64)
    private String noteNumber;
    @Column(name = "credit_note_key", nullable = false, length = 160)
    private String creditNoteKey;
    @Column(name = "credit_note_date", nullable = false)
    private LocalDate creditNoteDate;
    @Column(name = "refund_amount", nullable = false, precision = 12, scale = 2)
    private BigDecimal refundAmount;
    @Column(name = "taxable_reversal", precision = 12, scale = 2)
    private BigDecimal taxableReversal;
    @Column(name = "cgst_reversal", precision = 12, scale = 2)
    private BigDecimal cgstReversal;
    @Column(name = "sgst_reversal", precision = 12, scale = 2)
    private BigDecimal sgstReversal;
    @Column(name = "igst_reversal", precision = 12, scale = 2)
    private BigDecimal igstReversal;
    @Column(name = "vat_reversal", precision = 12, scale = 2)
    private BigDecimal vatReversal;
    @Column(name = "tax_data_status", nullable = false, length = 16)
    private String taxDataStatus;
    @Column(nullable = false, length = 500)
    private String reason;
    @Column(name = "created_by", nullable = false, length = 96)
    private String createdBy;
    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected TaxCreditNote() { }

    public TaxCreditNote(String id, String hotelId, String orderId, String receiptId, String noteNumber,
            String creditNoteKey, LocalDate creditNoteDate, BigDecimal refundAmount,
            BigDecimal taxableReversal, BigDecimal cgstReversal, BigDecimal sgstReversal,
            BigDecimal igstReversal, BigDecimal vatReversal, String taxDataStatus,
            String reason, String createdBy, Instant createdAt) {
        this.id = id;
        this.hotelId = hotelId;
        this.orderId = orderId;
        this.receiptId = receiptId;
        this.noteNumber = noteNumber;
        this.creditNoteKey = creditNoteKey;
        this.creditNoteDate = creditNoteDate;
        this.refundAmount = refundAmount;
        this.taxableReversal = taxableReversal;
        this.cgstReversal = cgstReversal;
        this.sgstReversal = sgstReversal;
        this.igstReversal = igstReversal;
        this.vatReversal = vatReversal;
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
    public String getCreditNoteKey() { return creditNoteKey; }
    public LocalDate getCreditNoteDate() { return creditNoteDate; }
    public BigDecimal getRefundAmount() { return refundAmount; }
    public BigDecimal getTaxableReversal() { return taxableReversal; }
    public BigDecimal getCgstReversal() { return cgstReversal; }
    public BigDecimal getSgstReversal() { return sgstReversal; }
    public BigDecimal getIgstReversal() { return igstReversal; }
    public BigDecimal getVatReversal() { return vatReversal; }
    public String getTaxDataStatus() { return taxDataStatus; }
    public String getReason() { return reason; }
    public String getCreatedBy() { return createdBy; }
    public Instant getCreatedAt() { return createdAt; }
}
