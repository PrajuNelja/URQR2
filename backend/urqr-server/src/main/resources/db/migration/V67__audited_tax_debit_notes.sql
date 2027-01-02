CREATE TABLE tax_debit_note (
    id VARCHAR(96) PRIMARY KEY,
    hotel_id VARCHAR(64) NOT NULL REFERENCES hotel (id) ON DELETE CASCADE,
    order_id VARCHAR(96) NOT NULL,
    receipt_id VARCHAR(96) NOT NULL,
    note_number VARCHAR(64) NOT NULL,
    correction_key VARCHAR(40) NOT NULL,
    document_key VARCHAR(160) NOT NULL,
    debit_note_date DATE NOT NULL,
    taxable_adjustment NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (taxable_adjustment >= 0),
    cgst_adjustment NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cgst_adjustment >= 0),
    sgst_adjustment NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (sgst_adjustment >= 0),
    igst_adjustment NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (igst_adjustment >= 0),
    vat_adjustment NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (vat_adjustment >= 0),
    total_adjustment NUMERIC(12,2) NOT NULL CHECK (total_adjustment > 0),
    tax_data_status VARCHAR(16) NOT NULL CHECK (tax_data_status IN ('RECORDED', 'MISSING')),
    reason VARCHAR(500) NOT NULL,
    created_by VARCHAR(96) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT ck_tax_debit_note_total CHECK (total_adjustment = taxable_adjustment
        + cgst_adjustment + sgst_adjustment + igst_adjustment + vat_adjustment),
    CONSTRAINT fk_tax_debit_note_order FOREIGN KEY (hotel_id, order_id)
        REFERENCES pos_order (hotel_id, id),
    CONSTRAINT fk_tax_debit_note_receipt FOREIGN KEY (hotel_id, receipt_id)
        REFERENCES receipt (hotel_id, id),
    CONSTRAINT uk_tax_debit_note_hotel_number UNIQUE (hotel_id, note_number),
    CONSTRAINT uk_tax_debit_note_hotel_correction UNIQUE (hotel_id, correction_key),
    CONSTRAINT uk_tax_debit_note_hotel_document UNIQUE (hotel_id, document_key)
);
CREATE INDEX ix_tax_debit_note_hotel_date ON tax_debit_note (hotel_id, debit_note_date, note_number);
ALTER TABLE tax_debit_note ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_debit_note FORCE ROW LEVEL SECURITY;
CREATE POLICY hotel_isolation ON tax_debit_note
    USING (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
        OR current_setting('app.platform_admin', true) = 'true')
    WITH CHECK (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
        OR current_setting('app.platform_admin', true) = 'true');
GRANT SELECT, INSERT ON tax_debit_note TO urqr_app;
