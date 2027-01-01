-- Combined Feature 4 (Multilingual Menu, Allergen Matrix & Spice Customizer)
-- and Feature 5 (Loyalty Wallet with Required/Optional/Anonymous Passkey Modes & WhatsApp Digital Receipts).

-- ─────────────────────────────────────────────────────────────────────────────
-- FEATURE 4: Multilingual Menu, Allergen Matrix, Spice Tags & Order Snapshots
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE menu_category
    ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE menu_item
    ADD COLUMN IF NOT EXISTS allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS spice_level VARCHAR(16) NOT NULL DEFAULT 'NONE',
    ADD COLUMN IF NOT EXISTS spice_required BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
DECLARE
    constraint_row RECORD;
BEGIN
    FOR constraint_row IN
        SELECT conname
          FROM pg_constraint
         WHERE conrelid = 'menu_item'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) ~ 'dietary_type|spice_level'
    LOOP
        EXECUTE format('ALTER TABLE menu_item DROP CONSTRAINT IF EXISTS %I', constraint_row.conname);
    END LOOP;
END;
$$;

ALTER TABLE menu_item
    ADD CONSTRAINT ck_menu_item_dietary_type
        CHECK (dietary_type IS NULL OR dietary_type IN ('ALL', 'VEG', 'EGG', 'NON_VEG', 'JAIN')),
    ADD CONSTRAINT ck_menu_item_spice_level
        CHECK (spice_level IN ('NONE', 'MILD', 'MEDIUM', 'SPICY'));

ALTER TABLE menu_item_addon
    ADD COLUMN IF NOT EXISTS allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE pos_order
    ADD COLUMN IF NOT EXISTS guest_locale VARCHAR(16) NOT NULL DEFAULT 'en',
    ADD COLUMN IF NOT EXISTS allergy_alert BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS allergy_note VARCHAR(500),
    ADD COLUMN IF NOT EXISTS loyalty_applied_paise BIGINT NOT NULL DEFAULT 0 CHECK (loyalty_applied_paise >= 0),
    ADD COLUMN IF NOT EXISTS loyalty_wallet_id VARCHAR(96);

ALTER TABLE order_item
    ADD COLUMN IF NOT EXISTS spice_level VARCHAR(16),
    ADD COLUMN IF NOT EXISTS localized_name_snapshot VARCHAR(160);

ALTER TABLE order_item
    DROP CONSTRAINT IF EXISTS ck_order_item_spice_level,
    ADD CONSTRAINT ck_order_item_spice_level
        CHECK (spice_level IS NULL OR spice_level IN ('NONE', 'MILD', 'MEDIUM', 'SPICY'));

-- ─────────────────────────────────────────────────────────────────────────────
-- FEATURE 5: Platform Admin Details Policy, Loyalty Wallet, WebAuthn Passkeys,
--            1-Time Receipt Claim QR Codes, OTP Challenges & WhatsApp Delivery
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE hotel
    ADD COLUMN IF NOT EXISTS loyalty_customer_details_mode VARCHAR(32) NOT NULL DEFAULT 'OPTIONAL_DETAILS'
        CHECK (loyalty_customer_details_mode IN ('NO_DETAILS_ANONYMOUS', 'OPTIONAL_DETAILS', 'REQUIRED_DETAILS'));

CREATE TABLE IF NOT EXISTS loyalty_wallet (
    id VARCHAR(96) PRIMARY KEY,
    hotel_id VARCHAR(64) NOT NULL REFERENCES hotel (id) ON DELETE CASCADE,
    shared_group_id VARCHAR(96),
    wallet_type VARCHAR(16) NOT NULL CHECK (wallet_type IN ('PHONE', 'ANONYMOUS')),
    phone_e164 VARCHAR(32),
    customer_name VARCHAR(120),
    public_reward_key VARCHAR(48) NOT NULL,
    anonymous_token_hash VARCHAR(64),
    points_balance BIGINT NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
    locked_points BIGINT NOT NULL DEFAULT 0 CHECK (locked_points >= 0 AND locked_points <= points_balance),
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT uk_loyalty_wallet_hotel_id UNIQUE (hotel_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_wallet_phone
    ON loyalty_wallet (hotel_id, phone_e164)
    WHERE phone_e164 IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_wallet_reward_key
    ON loyalty_wallet (hotel_id, public_reward_key);

CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_wallet_anon_token
    ON loyalty_wallet (hotel_id, anonymous_token_hash)
    WHERE anonymous_token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_loyalty_wallet_group_phone
    ON loyalty_wallet (shared_group_id, phone_e164)
    WHERE shared_group_id IS NOT NULL AND phone_e164 IS NOT NULL;

DROP TRIGGER IF EXISTS trg_loyalty_wallet_updated_at ON loyalty_wallet;
CREATE TRIGGER trg_loyalty_wallet_updated_at
    BEFORE UPDATE ON loyalty_wallet FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE loyalty_wallet ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_wallet FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hotel_isolation ON loyalty_wallet;
CREATE POLICY hotel_isolation ON loyalty_wallet
    USING (
        hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
        OR (shared_group_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM hotel h
             WHERE h.id = NULLIF(current_setting('app.hotel_id', true), '')
               AND h.hotel_group_id = loyalty_wallet.shared_group_id
        ))
        OR current_setting('app.platform_admin', true) = 'true'
    )
    WITH CHECK (
        hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
        OR current_setting('app.platform_admin', true) = 'true'
    );
GRANT SELECT, INSERT, UPDATE ON loyalty_wallet TO urqr_app;

CREATE TABLE IF NOT EXISTS loyalty_device_passkey (
    id VARCHAR(96) PRIMARY KEY,
    hotel_id VARCHAR(64) NOT NULL REFERENCES hotel (id) ON DELETE CASCADE,
    wallet_id VARCHAR(96) NOT NULL,
    credential_id VARCHAR(255) NOT NULL,
    public_key_spki TEXT NOT NULL,
    sign_count BIGINT NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
    device_label VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    last_used_at TIMESTAMPTZ,
    CONSTRAINT uk_loyalty_passkey_cred UNIQUE (hotel_id, credential_id),
    CONSTRAINT fk_loyalty_passkey_wallet FOREIGN KEY (hotel_id, wallet_id)
        REFERENCES loyalty_wallet (hotel_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_loyalty_passkey_wallet
    ON loyalty_device_passkey (hotel_id, wallet_id);

ALTER TABLE loyalty_device_passkey ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_device_passkey FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hotel_isolation ON loyalty_device_passkey;
CREATE POLICY hotel_isolation ON loyalty_device_passkey
    USING (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
           OR current_setting('app.platform_admin', true) = 'true')
    WITH CHECK (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
                OR current_setting('app.platform_admin', true) = 'true');
GRANT SELECT, INSERT, UPDATE, DELETE ON loyalty_device_passkey TO urqr_app;

CREATE TABLE IF NOT EXISTS loyalty_transaction (
    id VARCHAR(96) PRIMARY KEY,
    hotel_id VARCHAR(64) NOT NULL REFERENCES hotel (id) ON DELETE CASCADE,
    wallet_id VARCHAR(96) NOT NULL,
    order_id VARCHAR(96),
    payment_group_id VARCHAR(96),
    tx_type VARCHAR(16) NOT NULL
        CHECK (tx_type IN ('EARN', 'LOCK', 'RELEASE', 'REDEEM', 'CLAWBACK', 'RETURN', 'EXPIRE', 'MERGE', 'CLAIM')),
    points_delta BIGINT NOT NULL,
    amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (amount_paise >= 0),
    status VARCHAR(16) NOT NULL DEFAULT 'APPLIED'
        CHECK (status IN ('ACTIVE', 'APPLIED', 'RELEASED', 'REVERSED')),
    note VARCHAR(240),
    idempotency_key VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT fk_loyalty_tx_wallet FOREIGN KEY (hotel_id, wallet_id)
        REFERENCES loyalty_wallet (hotel_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_tx_idem
    ON loyalty_transaction (hotel_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_loyalty_tx_wallet_created
    ON loyalty_transaction (hotel_id, wallet_id, created_at DESC);

CREATE INDEX IF NOT EXISTS ix_loyalty_tx_order
    ON loyalty_transaction (hotel_id, order_id)
    WHERE order_id IS NOT NULL;

ALTER TABLE loyalty_transaction ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_transaction FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hotel_isolation ON loyalty_transaction;
CREATE POLICY hotel_isolation ON loyalty_transaction
    USING (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
           OR current_setting('app.platform_admin', true) = 'true')
    WITH CHECK (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
                OR current_setting('app.platform_admin', true) = 'true');
GRANT SELECT, INSERT, UPDATE ON loyalty_transaction TO urqr_app;

CREATE TABLE IF NOT EXISTS loyalty_reward_claim (
    id VARCHAR(96) PRIMARY KEY,
    hotel_id VARCHAR(64) NOT NULL REFERENCES hotel(id) ON DELETE CASCADE,
    order_id VARCHAR(96) NOT NULL,
    payment_group_id VARCHAR(96),
    claim_code_hash VARCHAR(64) NOT NULL,
    claim_code_display VARCHAR(48) NOT NULL,
    reward_points BIGINT NOT NULL CHECK (reward_points > 0),
    status VARCHAR(16) NOT NULL DEFAULT 'ISSUED'
        CHECK (status IN ('ISSUED', 'CLAIMED', 'REDEEMED', 'CANCELLED', 'EXPIRED')),
    claimed_wallet_id VARCHAR(96),
    used_order_id VARCHAR(96),
    expires_at TIMESTAMPTZ NOT NULL,
    claimed_at TIMESTAMPTZ,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_claim_code
    ON loyalty_reward_claim (hotel_id, claim_code_hash);

CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_claim_order_group
    ON loyalty_reward_claim (hotel_id, order_id, COALESCE(payment_group_id, ''));

ALTER TABLE loyalty_reward_claim ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_reward_claim FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hotel_isolation ON loyalty_reward_claim;
CREATE POLICY hotel_isolation ON loyalty_reward_claim
    USING (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
           OR current_setting('app.platform_admin', true) = 'true')
    WITH CHECK (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
                OR current_setting('app.platform_admin', true) = 'true');
GRANT SELECT, INSERT, UPDATE ON loyalty_reward_claim TO urqr_app;

CREATE TABLE IF NOT EXISTS loyalty_otp_challenge (
    id VARCHAR(96) PRIMARY KEY,
    hotel_id VARCHAR(64) NOT NULL REFERENCES hotel (id) ON DELETE CASCADE,
    phone_e164 VARCHAR(32) NOT NULL,
    channel VARCHAR(16) NOT NULL CHECK (channel IN ('SMS', 'WHATSAPP')),
    otp_hash VARCHAR(64) NOT NULL,
    client_ip_hash VARCHAR(64),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    expires_at TIMESTAMPTZ NOT NULL,
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS ix_loyalty_otp_phone_created
    ON loyalty_otp_challenge (hotel_id, phone_e164, created_at DESC);

ALTER TABLE loyalty_otp_challenge ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_otp_challenge FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hotel_isolation ON loyalty_otp_challenge;
CREATE POLICY hotel_isolation ON loyalty_otp_challenge
    USING (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
           OR current_setting('app.platform_admin', true) = 'true')
    WITH CHECK (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
                OR current_setting('app.platform_admin', true) = 'true');
GRANT SELECT, INSERT, UPDATE ON loyalty_otp_challenge TO urqr_app;

CREATE TABLE IF NOT EXISTS whatsapp_receipt_delivery (
    id VARCHAR(96) PRIMARY KEY,
    hotel_id VARCHAR(64) NOT NULL REFERENCES hotel (id) ON DELETE CASCADE,
    order_id VARCHAR(96) NOT NULL,
    payment_group_id VARCHAR(96),
    receipt_number VARCHAR(60) NOT NULL,
    phone_e164 VARCHAR(32) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'QUEUED'
        CHECK (status IN ('QUEUED', 'SENT', 'DELIVERED', 'FAILED_RETRYABLE', 'UNDELIVERABLE_NO_WHATSAPP', 'OPTED_OUT')),
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    last_sent_at TIMESTAMPTZ,
    next_retry_at TIMESTAMPTZ,
    provider_message_id VARCHAR(120),
    error_code VARCHAR(80),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_delivery_order_group
    ON whatsapp_receipt_delivery (hotel_id, order_id, COALESCE(payment_group_id, ''));

CREATE INDEX IF NOT EXISTS ix_wa_delivery_retry
    ON whatsapp_receipt_delivery (status, next_retry_at)
    WHERE status IN ('QUEUED', 'FAILED_RETRYABLE');

DROP TRIGGER IF EXISTS trg_wa_delivery_updated_at ON whatsapp_receipt_delivery;
CREATE TRIGGER trg_wa_delivery_updated_at
    BEFORE UPDATE ON whatsapp_receipt_delivery FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE whatsapp_receipt_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_receipt_delivery FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hotel_isolation ON whatsapp_receipt_delivery;
CREATE POLICY hotel_isolation ON whatsapp_receipt_delivery
    USING (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
           OR current_setting('app.platform_admin', true) = 'true')
    WITH CHECK (hotel_id = NULLIF(current_setting('app.hotel_id', true), '')
                OR current_setting('app.platform_admin', true) = 'true');
GRANT SELECT, INSERT, UPDATE ON whatsapp_receipt_delivery TO urqr_app;
