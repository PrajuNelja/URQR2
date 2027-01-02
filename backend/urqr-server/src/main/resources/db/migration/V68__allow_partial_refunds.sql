ALTER TABLE pos_order DROP CONSTRAINT ck_pos_order_refund_state;
ALTER TABLE pos_order
    ADD CONSTRAINT ck_pos_order_refund_state CHECK (
        refund_status IN ('NONE', 'PARTIALLY_REFUNDED', 'REFUNDED')
        AND refunded_amount >= 0
        AND (
            (refund_status = 'NONE' AND refunded_amount = 0
                AND refund_confirmed_by IS NULL AND refund_confirmed_at IS NULL)
            OR
            (refund_status = 'PARTIALLY_REFUNDED' AND refunded_amount > 0
                AND refunded_amount < grand_total
                AND refund_confirmed_by IS NOT NULL AND refund_confirmed_at IS NOT NULL)
            OR
            (refund_status = 'REFUNDED' AND refunded_amount > 0
                AND refund_confirmed_by IS NOT NULL AND refund_confirmed_at IS NOT NULL)
        )
    );

ALTER TABLE payment DROP CONSTRAINT ck_payment_refund_state;
ALTER TABLE payment
    ADD CONSTRAINT ck_payment_refund_state CHECK (
        refund_status IN ('NONE', 'PARTIALLY_REFUNDED', 'REFUNDED')
        AND refunded_amount >= 0 AND refunded_amount <= amount
        AND (
            (refund_status = 'NONE' AND refunded_amount = 0 AND refunded_at IS NULL)
            OR
            (refund_status = 'PARTIALLY_REFUNDED' AND refunded_amount > 0
                AND refunded_amount < amount AND refunded_at IS NOT NULL)
            OR
            (refund_status = 'REFUNDED' AND refunded_amount = amount AND refunded_at IS NOT NULL)
        )
    );
