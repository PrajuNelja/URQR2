-- Store legal tax data at the hotel and snapshot it when an invoice is issued.
ALTER TABLE hotel
    ADD COLUMN legal_name VARCHAR(160),
    ADD COLUMN gstin VARCHAR(15),
    ADD COLUMN state_code VARCHAR(2),
    ADD COLUMN tax_registration_type VARCHAR(24) NOT NULL DEFAULT 'UNREGISTERED',
    ADD COLUMN tax_profile_complete BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE hotel
    ADD CONSTRAINT ck_hotel_gstin_format
        CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
    ADD CONSTRAINT ck_hotel_state_code
        CHECK (state_code IS NULL OR state_code ~ '^[0-9]{2}$'),
    ADD CONSTRAINT ck_hotel_tax_registration_type
        CHECK (tax_registration_type IN ('REGULAR', 'COMPOSITION', 'UNREGISTERED'));

ALTER TABLE menu_item
    ADD COLUMN hsn_sac VARCHAR(8),
    ADD COLUMN tax_classification VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    ADD COLUMN tax_data_status VARCHAR(16) NOT NULL DEFAULT 'MISSING';

ALTER TABLE menu_item
    ADD CONSTRAINT ck_menu_item_hsn_sac
        CHECK (hsn_sac IS NULL OR hsn_sac ~ '^[0-9]{4,8}$'),
    ADD CONSTRAINT ck_menu_item_tax_classification
        CHECK (tax_classification IN ('GST', 'VAT', 'EXEMPT', 'UNKNOWN')),
    ADD CONSTRAINT ck_menu_item_tax_data_status
        CHECK (tax_data_status IN ('RECORDED', 'MISSING'));

-- Keep known legacy rates operative; zero-rate records remain unclassified until an owner confirms exemption.
UPDATE menu_item
   SET tax_classification = CASE
           WHEN vat_rate > 0 THEN 'VAT'
           WHEN cgst_rate > 0 OR sgst_rate > 0 THEN 'GST'
           ELSE 'UNKNOWN'
       END,
       tax_data_status = CASE
           WHEN vat_rate > 0 OR cgst_rate > 0 OR sgst_rate > 0 THEN 'RECORDED'
           ELSE 'MISSING'
       END;

ALTER TABLE pos_order
    ADD COLUMN place_of_supply_state_code VARCHAR(2),
    ADD COLUMN supplier_state_code_snapshot VARCHAR(2),
    ADD COLUMN legal_name_snapshot VARCHAR(160),
    ADD COLUMN gstin_snapshot VARCHAR(15),
    ADD COLUMN tax_profile_status VARCHAR(16) NOT NULL DEFAULT 'MISSING';

ALTER TABLE pos_order
    ADD CONSTRAINT ck_pos_order_place_of_supply
        CHECK (place_of_supply_state_code IS NULL OR place_of_supply_state_code ~ '^[0-9]{2}$'),
    ADD CONSTRAINT ck_pos_order_supplier_state
        CHECK (supplier_state_code_snapshot IS NULL OR supplier_state_code_snapshot ~ '^[0-9]{2}$'),
    ADD CONSTRAINT ck_pos_order_tax_profile_status
        CHECK (tax_profile_status IN ('RECORDED', 'MISSING'));

ALTER TABLE order_item
    ADD COLUMN hsn_sac_snapshot VARCHAR(8),
    ADD COLUMN tax_classification_snapshot VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    ADD COLUMN tax_data_status VARCHAR(16) NOT NULL DEFAULT 'MISSING',
    ADD COLUMN taxable_value NUMERIC(12,2),
    ADD COLUMN cgst_rate_snapshot NUMERIC(5,2),
    ADD COLUMN sgst_rate_snapshot NUMERIC(5,2),
    ADD COLUMN vat_rate_snapshot NUMERIC(5,2),
    ADD COLUMN igst_rate_snapshot NUMERIC(5,2),
    ADD COLUMN tax_igst NUMERIC(12,2);

ALTER TABLE order_item
    ADD CONSTRAINT ck_order_item_tax_data_status
        CHECK (tax_data_status IN ('RECORDED', 'MISSING')),
    ADD CONSTRAINT ck_order_item_tax_classification
        CHECK (tax_classification_snapshot IN ('GST', 'VAT', 'EXEMPT', 'UNKNOWN')),
    ADD CONSTRAINT ck_order_item_hsn_sac
        CHECK (hsn_sac_snapshot IS NULL OR hsn_sac_snapshot ~ '^[0-9]{4,8}$');

ALTER TABLE receipt
    ADD COLUMN invoice_date DATE,
    ADD COLUMN invoice_key VARCHAR(160);

UPDATE receipt r
   SET invoice_date = (r.created_at AT TIME ZONE h.timezone)::date,
       invoice_key = h.id || ':' || r.receipt_number
  FROM hotel h
 WHERE h.id = r.hotel_id;

ALTER TABLE receipt
    ALTER COLUMN invoice_date SET NOT NULL,
    ALTER COLUMN invoice_key SET NOT NULL,
    ADD CONSTRAINT uk_receipt_hotel_id UNIQUE (hotel_id, id),
    ADD CONSTRAINT uk_receipt_hotel_invoice_key UNIQUE (hotel_id, invoice_key);

CREATE INDEX ix_receipt_hotel_invoice_date ON receipt (hotel_id, invoice_date, receipt_number);

ALTER TABLE payment
    ADD COLUMN refunded_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD CONSTRAINT ck_payment_refunded_amount
        CHECK (refunded_amount >= 0 AND refunded_amount <= amount);
UPDATE payment
   SET refunded_amount = amount
 WHERE refund_status = 'REFUNDED';

CREATE TABLE payment_refund (
    id VARCHAR(96) PRIMARY KEY,
    hotel_id VARCHAR(64) NOT NULL,
    order_id VARCHAR(96) NOT NULL,
    payment_id VARCHAR(96) NOT NULL,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    reason VARCHAR(500) NOT NULL,
    refunded_by VARCHAR(96) NOT NULL,
    refunded_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT fk_payment_refund_order FOREIGN KEY (hotel_id, order_id)
        REFERENCES pos_order (hotel_id, id),
    CONSTRAINT fk_payment_refund_payment FOREIGN KEY (hotel_id, payment_id)
        REFERENCES payment (hotel_id, id)
);
CREATE INDEX ix_payment_refund_hotel_date ON payment_refund (hotel_id, refunded_at, order_id);
ALTER TABLE payment_refund ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_refund FORCE ROW LEVEL SECURITY;
CREATE POLICY hotel_isolation ON payment_refund
    USING (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
        OR current_setting('app.platform_admin', true) = 'true')
    WITH CHECK (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
        OR current_setting('app.platform_admin', true) = 'true');
GRANT SELECT, INSERT ON payment_refund TO urqr_app;

INSERT INTO payment_refund
    (id, hotel_id, order_id, payment_id, amount, reason, refunded_by, refunded_at)
SELECT 'LEGACY-' || md5(p.id), p.hotel_id, p.order_id, p.id, p.amount,
       'Legacy full refund', COALESCE(o.refund_confirmed_by, 'legacy'),
       COALESCE(p.refunded_at, p.created_at)
  FROM payment p
  JOIN pos_order o ON o.hotel_id = p.hotel_id AND o.id = p.order_id
 WHERE p.refund_status = 'REFUNDED' AND p.refunded_at IS NOT NULL;

CREATE TABLE tax_credit_note (
    id VARCHAR(96) PRIMARY KEY,
    hotel_id VARCHAR(64) NOT NULL REFERENCES hotel (id) ON DELETE CASCADE,
    order_id VARCHAR(96) NOT NULL,
    receipt_id VARCHAR(96) NOT NULL,
    note_number VARCHAR(64) NOT NULL,
    credit_note_key VARCHAR(160) NOT NULL,
    credit_note_date DATE NOT NULL,
    refund_amount NUMERIC(12,2) NOT NULL CHECK (refund_amount > 0),
    taxable_reversal NUMERIC(12,2),
    cgst_reversal NUMERIC(12,2),
    sgst_reversal NUMERIC(12,2),
    igst_reversal NUMERIC(12,2),
    vat_reversal NUMERIC(12,2),
    tax_data_status VARCHAR(16) NOT NULL CHECK (tax_data_status IN ('RECORDED', 'MISSING')),
    reason VARCHAR(500) NOT NULL,
    created_by VARCHAR(96) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT fk_tax_credit_note_order FOREIGN KEY (hotel_id, order_id)
        REFERENCES pos_order (hotel_id, id),
    CONSTRAINT fk_tax_credit_note_receipt FOREIGN KEY (hotel_id, receipt_id)
        REFERENCES receipt (hotel_id, id),
    CONSTRAINT uk_tax_credit_note_hotel_number UNIQUE (hotel_id, note_number),
    CONSTRAINT uk_tax_credit_note_hotel_key UNIQUE (hotel_id, credit_note_key)
);
CREATE INDEX ix_tax_credit_note_hotel_date ON tax_credit_note (hotel_id, credit_note_date, note_number);
ALTER TABLE tax_credit_note ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_credit_note FORCE ROW LEVEL SECURITY;
CREATE POLICY hotel_isolation ON tax_credit_note
    USING (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
        OR current_setting('app.platform_admin', true) = 'true')
    WITH CHECK (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
        OR current_setting('app.platform_admin', true) = 'true');
GRANT SELECT, INSERT ON tax_credit_note TO urqr_app;

INSERT INTO tax_credit_note
    (id, hotel_id, order_id, receipt_id, note_number, credit_note_key, credit_note_date,
     refund_amount, tax_data_status, reason, created_by, created_at)
SELECT 'LEGACY-CN-' || md5(o.id), o.hotel_id, o.id, r.id,
       'CN-LEGACY-' || upper(left(md5(o.id), 16)),
       o.hotel_id || ':CN-LEGACY-' || upper(left(md5(o.id), 16)),
       (COALESCE(o.refund_confirmed_at, o.updated_at) AT TIME ZONE h.timezone)::date,
       o.refunded_amount, 'MISSING',
       COALESCE(o.cancel_reason, 'Legacy refund before tax credit-note tracking'),
       COALESCE(o.refund_confirmed_by, 'legacy'), COALESCE(o.refund_confirmed_at, o.updated_at)
  FROM pos_order o
  JOIN receipt r ON r.hotel_id = o.hotel_id AND r.order_id = o.id
  JOIN hotel h ON h.id = o.hotel_id
 WHERE o.refund_status = 'REFUNDED' AND o.refunded_amount > 0;

CREATE TABLE accounting_export_generation (
    id VARCHAR(36) PRIMARY KEY,
    hotel_id VARCHAR(64) NOT NULL REFERENCES hotel (id) ON DELETE CASCADE,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    date_basis VARCHAR(16) NOT NULL CHECK (date_basis = 'INVOICE_DATE'),
    row_count INTEGER NOT NULL CHECK (row_count >= 0),
    content_sha256 CHAR(64) NOT NULL,
    generated_at TIMESTAMPTZ NOT NULL,
    CHECK (period_end >= period_start)
);
CREATE INDEX ix_accounting_export_hotel_created
    ON accounting_export_generation (hotel_id, generated_at DESC);
ALTER TABLE accounting_export_generation ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounting_export_generation FORCE ROW LEVEL SECURITY;
CREATE POLICY hotel_isolation ON accounting_export_generation
    USING (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
        OR current_setting('app.platform_admin', true) = 'true')
    WITH CHECK (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
        OR current_setting('app.platform_admin', true) = 'true');
GRANT SELECT, INSERT ON accounting_export_generation TO urqr_app;
