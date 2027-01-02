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
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "receipt",
        uniqueConstraints = {
                @UniqueConstraint(name = "uk_receipt_hotel_number", columnNames = {"hotel_id", "receipt_number"}),
                @UniqueConstraint(name = "uk_receipt_hotel_invoice_key", columnNames = {"hotel_id", "invoice_key"})
        },
        indexes = @Index(name = "ix_receipt_hotel_order", columnList = "hotel_id,order_id"))
public class Receipt {
    @Id
    @Column(length = 96)
    private String id;

    @Column(name = "hotel_id", nullable = false, length = 64)
    private String hotelId;

    @Column(name = "order_id", nullable = false, unique = true, length = 96)
    private String orderId;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumns({
            @JoinColumn(name = "hotel_id", referencedColumnName = "hotel_id", insertable = false, updatable = false),
            @JoinColumn(name = "order_id", referencedColumnName = "id", insertable = false, updatable = false)
    })
    private com.nelja.urqr.billing.order.Order order;

    @Column(name = "receipt_number", nullable = false, length = 60)
    private String receiptNumber;

    @Column(name = "invoice_date", nullable = false)
    private LocalDate invoiceDate;

    @Column(name = "invoice_key", nullable = false, length = 160)
    private String invoiceKey;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private Map<String, Object> snapshot;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected Receipt() { }

    public Receipt(String id, String hotelId, String orderId, String receiptNumber, Map<String, Object> snapshot) {
        this(id, hotelId, orderId, receiptNumber, snapshot,
                LocalDate.now(java.time.ZoneOffset.UTC), Instant.now());
    }

    public Receipt(String id, String hotelId, String orderId, String receiptNumber, Map<String, Object> snapshot,
            LocalDate invoiceDate, Instant createdAt) {
        this.id = id;
        this.hotelId = hotelId;
        this.orderId = orderId;
        this.receiptNumber = receiptNumber;
        this.invoiceKey = hotelId + ":" + receiptNumber;
        this.snapshot = Map.copyOf(snapshot);
        this.invoiceDate = invoiceDate;
        this.createdAt = createdAt;
    }

    public String getId() { return id; }
    public String getHotelId() { return hotelId; }
    public String getOrderId() { return orderId; }
    public String getReceiptNumber() { return receiptNumber; }
    public String getInvoiceKey() { return invoiceKey; }
    public LocalDate getInvoiceDate() { return invoiceDate; }
    public Map<String, Object> getSnapshot() { return snapshot; }
    public Instant getCreatedAt() { return createdAt; }
}
