package com.nelja.urqr.analytics;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

public interface DailySalesRepository extends Repository<com.nelja.urqr.billing.payment.Payment, String> {

    @Query(value = """
            WITH paid_payments AS MATERIALIZED (
                SELECT p.hotel_id, p.order_id, p.method, p.amount AS settled_amount,
                       o.tax_total, o.grand_total
                FROM payment p
                JOIN pos_order o ON o.id = p.order_id AND o.hotel_id = p.hotel_id
                WHERE p.hotel_id = :hotel
                  AND p.created_at >= :startAt AND p.created_at < :endAt
                  AND p.amount > 0
                  AND o.status = 'COMPLETED' AND o.payment_status = 'PAID'
            ),
            paid_summary AS (
                SELECT COALESCE(SUM(settled_amount), 0) AS total_payments,
                       COUNT(DISTINCT order_id) AS paid_order_count
                FROM paid_payments
            ),
            method_summary AS (
                SELECT method, SUM(settled_amount) AS amount, COUNT(DISTINCT order_id) AS order_count
                FROM paid_payments
                GROUP BY method
            ),
            paid_orders AS (
                SELECT DISTINCT hotel_id, order_id
                FROM paid_payments
            ),
            tax_components AS (
                SELECT i.hotel_id, i.order_id,
                       SUM(i.tax_cgst) AS cgst,
                       SUM(i.tax_sgst) AS sgst,
                       SUM(i.tax_igst) AS igst,
                       SUM(i.tax_vat) AS vat
                FROM order_item i
                JOIN paid_orders po ON po.hotel_id = i.hotel_id AND po.order_id = i.order_id
                GROUP BY i.hotel_id, i.order_id
            ),
            tax_summary AS (
                 SELECT COALESCE(ROUND(SUM(p.tax_total * p.settled_amount / NULLIF(p.grand_total, 0)), 2), 0)
                           AS total_tax_collected,
                        COALESCE(ROUND(SUM(COALESCE(tc.cgst, 0) * p.settled_amount / NULLIF(p.grand_total, 0)), 2), 0)
                           AS cgst,
                        COALESCE(ROUND(SUM(COALESCE(tc.sgst, 0) * p.settled_amount / NULLIF(p.grand_total, 0)), 2), 0)
                           AS sgst,
                       COALESCE(ROUND(SUM(COALESCE(tc.igst, 0) * p.settled_amount / NULLIF(p.grand_total, 0)), 2), 0)
                           AS igst,
                        COALESCE(ROUND(SUM(COALESCE(tc.vat, 0) * p.settled_amount / NULLIF(p.grand_total, 0)), 2), 0)
                           AS vat
                FROM paid_payments p
                LEFT JOIN tax_components tc ON tc.hotel_id = p.hotel_id AND tc.order_id = p.order_id
            ),
            missing_tax_summary AS (
                SELECT COUNT(*) AS missing_tax_items
                FROM order_item i
                JOIN paid_orders po ON po.hotel_id = i.hotel_id AND po.order_id = i.order_id
                WHERE i.tax_data_status = 'MISSING'
            ),
            cancelled_summary AS (
                SELECT COUNT(*) AS cancelled_orders
                FROM pos_order o
                WHERE o.hotel_id = :hotel AND o.status = 'CANCELLED'
                  AND ((o.cancelled_at >= :startAt AND o.cancelled_at < :endAt)
                    OR (o.cancelled_at IS NULL AND o.updated_at >= :startAt AND o.updated_at < :endAt))
            ),
            refund_summary AS (
                SELECT COALESCE(SUM(refund.amount), 0) AS refunded_amount
                FROM payment_refund refund
                WHERE refund.hotel_id = :hotel
                  AND refund.refunded_at >= :startAt AND refund.refunded_at < :endAt
            ),
            summary AS (
                SELECT ps.total_payments, ps.paid_order_count,
                       ts.total_tax_collected, ts.cgst, ts.sgst, ts.vat,
                       ts.igst, mts.missing_tax_items,
                       cs.cancelled_orders, rs.refunded_amount
                FROM paid_summary ps
                CROSS JOIN tax_summary ts
                CROSS JOIN missing_tax_summary mts
                CROSS JOIN cancelled_summary cs
                CROSS JOIN refund_summary rs
            )
            SELECT s.total_payments AS "totalPayments",
                   s.paid_order_count AS "ordersWithPayments",
                   s.total_tax_collected AS "totalTaxCollected",
                   s.cgst AS "cgst",
                   s.sgst AS "sgst",
                   s.igst AS "igst",
                   s.vat AS "vat",
                   s.missing_tax_items AS "missingTaxItems",
                   s.cancelled_orders AS "cancelledOrders",
                   s.refunded_amount AS "refundedAmount",
                   ms.method AS "method",
                   COALESCE(ms.amount, 0) AS "methodAmount",
                   COALESCE(ms.order_count, 0) AS "methodOrderCount"
            FROM summary s
            LEFT JOIN method_summary ms ON TRUE
            """, nativeQuery = true)
    List<ReportTotalsRow> reportTotals(
            @Param("hotel") String hotelId,
            @Param("startAt") Instant from,
            @Param("endAt") Instant to);

    interface ReportTotalsRow {
        BigDecimal getTotalPayments();
        long getOrdersWithPayments();
        BigDecimal getTotalTaxCollected();
        BigDecimal getCgst();
        BigDecimal getSgst();
        default BigDecimal getIgst() { return BigDecimal.ZERO; }
        BigDecimal getVat();
        default long getMissingTaxItems() { return 0L; }
        long getCancelledOrders();
        BigDecimal getRefundedAmount();
        String getMethod();
        BigDecimal getMethodAmount();
        long getMethodOrderCount();
    }
}
