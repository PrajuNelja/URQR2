package com.nelja.urqr.common.access;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Shared Feature 5 Loyalty Wallet, Anonymous Cache-Clear Recovery (WebAuthn Device Passkey + 1-Time Receipt Claim QR),
 * Redeem OTP Rate-Limiting, and Async WhatsApp Digital Receipt Queue engine.
 */
@Service
public class LoyaltyAndWhatsAppService {

    public static final String MODE_NO_DETAILS = "NO_DETAILS_ANONYMOUS";
    public static final String MODE_OPTIONAL = "OPTIONAL_DETAILS";
    public static final String MODE_REQUIRED = "REQUIRED_DETAILS";

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Pattern E164_PATTERN = Pattern.compile("^\\+[1-9][0-9]{7,14}$");
    private static final Pattern CLAIM_CODE_PATTERN = Pattern.compile("^URQR-[A-Z0-9]{2,6}-[A-Z0-9]{4,8}$");
    private static final Duration OTP_TTL = Duration.ofMinutes(5);
    private static final Duration WHATSAPP_RESEND_COOLDOWN = Duration.ofSeconds(60);

    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;
    private final boolean whatsappTransportSimulated;

    @Autowired
    public LoyaltyAndWhatsAppService(
            JdbcTemplate jdbc,
            ObjectMapper objectMapper,
            @Value("${app.whatsapp.simulate-delivery:true}") boolean whatsappTransportSimulated) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
        this.whatsappTransportSimulated = whatsappTransportSimulated;
    }

    public LoyaltyAndWhatsAppService(JdbcTemplate jdbc, ObjectMapper objectMapper) {
        this(jdbc, objectMapper, true);
    }

    // ─── Platform Policy Resolution (Controlled ONLY by Platform Admin) ──────

    @Transactional(readOnly = true)
    public Feature5Policy resolvePolicy(String hotelId) {
        List<Feature5Policy> rows = jdbc.query("""
                SELECT id, hotel_group_id, loyalty_customer_details_mode, receipt_details::text AS details
                  FROM hotel
                 WHERE id = ?
                """, (rs, rowNum) -> parsePolicyRow(
                rs.getString("id"),
                rs.getString("hotel_group_id"),
                rs.getString("loyalty_customer_details_mode"),
                rs.getString("details")), hotelId);
        return rows.isEmpty() ? Feature5Policy.defaults(hotelId) : rows.getFirst();
    }

    private Feature5Policy parsePolicyRow(String hotelId, String hotelGroupId, String dbMode, String detailsJson) {
        Map<String, Object> details = Map.of();
        if (detailsJson != null && !detailsJson.isBlank()) {
            try {
                @SuppressWarnings("unchecked")
                Map<String, Object> parsed = objectMapper.readValue(detailsJson, Map.class);
                if (parsed != null) details = parsed;
            } catch (Exception ignored) { }
        }
        boolean loyaltyEnabled = !(details.get("loyaltyEnabled") instanceof Boolean b) || b;
        boolean whatsappEnabled = !(details.get("whatsappReceiptsEnabled") instanceof Boolean b) || b;
        boolean otpSmsEnabled = !(details.get("otpSmsEnabled") instanceof Boolean b) || b;
        boolean otpWhatsappEnabled = !(details.get("otpWhatsappEnabled") instanceof Boolean b) || b;
        boolean chainShared = details.get("loyaltyChainShared") instanceof Boolean b && b;
        String mode = normalizeDetailsMode(dbMode);
        int pointsPer100Inr = intVal(details.get("loyaltyPointsPer100Inr"), 5, 1, 100);
        long redeemPaisePerPoint = longVal(details.get("loyaltyRedeemValuePaisePerPoint"), 100L, 10L, 10_000L);
        long minRedeemPoints = longVal(details.get("loyaltyMinRedeemPoints"), 10L, 1L, 100_000L);
        int maxRedeemPercent = intVal(details.get("loyaltyMaxRedeemPercent"), 100, 1, 100);
        int expiryDays = intVal(details.get("loyaltyExpiryDays"), 365, 30, 3650);
        int whatsappMonthlyLimit = intVal(details.get("whatsappMonthlyLimit"), 5000, 0, 1_000_000);
        return new Feature5Policy(
                hotelId,
                chainShared ? hotelGroupId : null,
                loyaltyEnabled,
                whatsappEnabled,
                mode,
                pointsPer100Inr,
                redeemPaisePerPoint,
                minRedeemPoints,
                maxRedeemPercent,
                expiryDays,
                whatsappMonthlyLimit,
                otpSmsEnabled,
                otpWhatsappEnabled,
                chainShared);
    }

    public static String normalizeDetailsMode(String raw) {
        if (raw == null || raw.isBlank()) return MODE_OPTIONAL;
        String upper = raw.trim().toUpperCase(Locale.ROOT);
        if (MODE_NO_DETAILS.equals(upper) || MODE_OPTIONAL.equals(upper) || MODE_REQUIRED.equals(upper)) {
            return upper;
        }
        throw new IllegalArgumentException("Unsupported loyalty customer details mode: " + raw);
    }

    // ─── Scenario 5.2 / 5.3 / 5.4 / 5.23 / 5.29: Guest Details & Phone Validation ─

    public ValidatedGuestDetails validateGuestDetails(String hotelId, String rawName, String rawPhone) {
        Feature5Policy policy = resolvePolicy(hotelId);
        String cleanName = cleanText(rawName);
        String normalizedPhone = normalizePhoneE164(rawPhone);
        if (rawPhone != null && !rawPhone.isBlank() && normalizedPhone == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Please enter a valid mobile number with country code (e.g. +919876543210)");
        }
        if (policy.loyaltyEnabled() && MODE_REQUIRED.equals(policy.detailsMode())) {
            if (cleanName == null || cleanName.length() < 2) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "GUEST_NAME_REQUIRED:Customer name is required by hotel policy");
            }
            if (normalizedPhone == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "GUEST_PHONE_REQUIRED:Mobile number with country code is required by hotel policy");
            }
        }
        if (MODE_NO_DETAILS.equals(policy.detailsMode())) {
            return new ValidatedGuestDetails(null, null, MODE_NO_DETAILS);
        }
        return new ValidatedGuestDetails(cleanName, normalizedPhone, policy.detailsMode());
    }

    public static String normalizePhoneE164(String rawPhone) {
        if (rawPhone == null || rawPhone.isBlank()) return null;
        String stripped = rawPhone.trim().replaceAll("[\\s()-]", "");
        if (stripped.matches("^[6-9][0-9]{9}$")) {
            stripped = "+91" + stripped;
        } else if (stripped.matches("^0[6-9][0-9]{9}$")) {
            stripped = "+91" + stripped.substring(1);
        } else if (!stripped.startsWith("+") && stripped.matches("^[1-9][0-9]{9,14}$")) {
            stripped = "+" + stripped;
        }
        return E164_PATTERN.matcher(stripped).matches() ? stripped : null;
    }

    public static String maskPhone(String phoneE164) {
        if (phoneE164 == null || phoneE164.length() < 6) return "";
        String prefix = phoneE164.substring(0, Math.min(3, phoneE164.length()));
        String tail = phoneE164.substring(phoneE164.length() - 4);
        return prefix + " ••••• " + tail;
    }

    // ─── Scenario 5.4 / 5.5 / 5.6 / 5.9 / 5.30: Wallets (Phone & Anonymous) ─

    @Transactional
    public WalletView getOrCreatePhoneWallet(String hotelId, String rawPhone, String rawName) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Loyalty rewards are disabled for this hotel");
        }
        String phone = normalizePhoneE164(rawPhone);
        if (phone == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Valid mobile number is required");
        }
        String cleanName = cleanText(rawName);
        WalletRow existing = findPhoneWalletForUpdate(hotelId, policy.sharedGroupId(), phone);
        if (existing != null) {
            pruneExpiredIfNeeded(existing);
            if (cleanName != null && !cleanName.equals(existing.customerName())) {
                jdbc.update("""
                        UPDATE loyalty_wallet SET customer_name = ?, updated_at = clock_timestamp()
                         WHERE id = ? AND hotel_id = ?
                        """, cleanName, existing.id(), existing.hotelId());
                existing = new WalletRow(existing.id(), existing.hotelId(), existing.sharedGroupId(),
                        existing.walletType(), existing.phoneE164(), cleanName, existing.publicRewardKey(),
                        existing.pointsBalance(), existing.lockedPoints(), existing.expiresAt());
            }
            return toWalletView(existing, policy);
        }
        String walletId = "LW-" + UUID.randomUUID().toString().replace("-", "").substring(0, 16).toUpperCase(Locale.ROOT);
        String rewardKey = generatePublicRewardKey();
        Instant expiresAt = Instant.now().plus(policy.expiryDays(), ChronoUnit.DAYS);
        jdbc.update("""
                INSERT INTO loyalty_wallet
                  (id, hotel_id, shared_group_id, wallet_type, phone_e164, customer_name,
                   public_reward_key, points_balance, locked_points, expires_at)
                VALUES (?, ?, ?, 'PHONE', ?, ?, ?, 0, 0, ?)
                ON CONFLICT (hotel_id, phone_e164) WHERE phone_e164 IS NOT NULL DO NOTHING
                """, walletId, hotelId, policy.sharedGroupId(), phone, cleanName, rewardKey, Timestamp.from(expiresAt));
        WalletRow created = findPhoneWalletForUpdate(hotelId, policy.sharedGroupId(), phone);
        return toWalletView(created, policy);
    }

    @Transactional
    public AnonymousWalletIssueResult getOrCreateAnonymousWallet(String hotelId, String existingAnonToken) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Loyalty rewards are disabled for this hotel");
        }
        if (existingAnonToken != null && !existingAnonToken.isBlank()) {
            WalletRow byToken = findAnonymousWalletByToken(hotelId, existingAnonToken.trim(), false);
            if (byToken != null) {
                pruneExpiredIfNeeded(byToken);
                return new AnonymousWalletIssueResult(toWalletView(byToken, policy), existingAnonToken.trim(),
                        hasPasskey(hotelId, byToken.id()));
            }
        }
        String rawToken = newRandomToken(32);
        String tokenHash = sha256(rawToken);
        String walletId = "LW-" + UUID.randomUUID().toString().replace("-", "").substring(0, 16).toUpperCase(Locale.ROOT);
        String rewardKey = generatePublicRewardKey();
        Instant expiresAt = Instant.now().plus(policy.expiryDays(), ChronoUnit.DAYS);
        jdbc.update("""
                INSERT INTO loyalty_wallet
                  (id, hotel_id, shared_group_id, wallet_type, phone_e164, customer_name,
                   public_reward_key, anonymous_token_hash, points_balance, locked_points, expires_at)
                VALUES (?, ?, ?, 'ANONYMOUS', NULL, NULL, ?, ?, 0, 0, ?)
                """, walletId, hotelId, policy.sharedGroupId(), rewardKey, tokenHash, Timestamp.from(expiresAt));
        WalletRow created = findWalletById(hotelId, walletId, false);
        return new AnonymousWalletIssueResult(toWalletView(created, policy), rawToken, false);
    }

    @Transactional(readOnly = true)
    public WalletView lookupWallet(String hotelId, String rawPhone, String rewardKeyOrAnonToken) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled()) return null;
        if (rawPhone != null && !rawPhone.isBlank()) {
            String phone = normalizePhoneE164(rawPhone);
            if (phone == null) return null;
            WalletRow row = findPhoneWallet(hotelId, policy.sharedGroupId(), phone, false);
            return row == null ? null : toWalletView(row, policy);
        }
        if (rewardKeyOrAnonToken != null && !rewardKeyOrAnonToken.isBlank()) {
            String trimmed = rewardKeyOrAnonToken.trim();
            WalletRow byKey = findWalletByPublicKey(hotelId, trimmed.toUpperCase(Locale.ROOT));
            if (byKey != null) return toWalletView(byKey, policy);
            WalletRow byAnon = findAnonymousWalletByToken(hotelId, trimmed, false);
            if (byAnon != null) return toWalletView(byAnon, policy);
        }
        return null;
    }

    // ─── Scenario 5.5 / 5.6: 1-Tap Save Rewards via WebAuthn Device Passkey ──

    @Transactional
    public PasskeyRegistrationResult registerDevicePasskey(String hotelId, String walletId,
            String credentialId, String publicKeySpkiB64, String deviceLabel) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Loyalty is disabled");
        }
        WalletRow wallet = findWalletById(hotelId, walletId, true);
        if (wallet == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Loyalty wallet not found");
        }
        String cleanCred = cleanText(credentialId);
        String cleanPub = cleanText(publicKeySpkiB64);
        if (cleanCred == null || cleanPub == null || cleanCred.length() > 255) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Valid device passkey credential is required");
        }
        // Validate SPKI parses cleanly before saving (Scenario 5.6 cryptographic guarantee).
        try {
            byte[] spkiBytes = Base64.getDecoder().decode(cleanPub);
            KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(spkiBytes));
        } catch (Exception invalidKey) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid EC P-256 passkey public key", invalidKey);
        }
        String id = "LPK-" + UUID.randomUUID().toString().replace("-", "").substring(0, 14).toUpperCase(Locale.ROOT);
        jdbc.update("""
                INSERT INTO loyalty_device_passkey
                  (id, hotel_id, wallet_id, credential_id, public_key_spki, sign_count, device_label, last_used_at)
                VALUES (?, ?, ?, ?, ?, 0, ?, clock_timestamp())
                ON CONFLICT (hotel_id, credential_id)
                DO UPDATE SET wallet_id = EXCLUDED.wallet_id,
                              public_key_spki = EXCLUDED.public_key_spki,
                              device_label = EXCLUDED.device_label,
                              last_used_at = clock_timestamp()
                """, id, hotelId, wallet.id(), cleanCred, cleanPub, cleanText(deviceLabel));
        return new PasskeyRegistrationResult(wallet.id(), wallet.publicRewardKey(), cleanCred, true);
    }

    @Transactional
    public AnonymousWalletIssueResult verifyAndRestorePasskey(String hotelId, String credentialId,
            String challenge, String authenticatorDataB64, String clientDataJsonB64, String signatureB64) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Loyalty is disabled");
        }
        List<PasskeyRecord> passkeys = jdbc.query("""
                SELECT id, wallet_id, public_key_spki, sign_count
                  FROM loyalty_device_passkey
                 WHERE hotel_id = ? AND credential_id = ?
                 FOR UPDATE
                """, (rs, rowNum) -> new PasskeyRecord(
                rs.getString("id"), rs.getString("wallet_id"),
                rs.getString("public_key_spki"), rs.getLong("sign_count")),
                hotelId, credentialId == null ? "" : credentialId.trim());
        if (passkeys.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No saved device passkey found for this hotel");
        }
        PasskeyRecord rec = passkeys.getFirst();
        if (!verifyWebAuthnSignature(rec.publicKeySpki(), challenge, authenticatorDataB64, clientDataJsonB64, signatureB64)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Device passkey signature verification failed");
        }
        // Issue a fresh local browser token bound to the restored wallet so post-wipe sessions stay instant.
        String freshToken = newRandomToken(32);
        String freshHash = sha256(freshToken);
        jdbc.update("""
                UPDATE loyalty_wallet
                   SET anonymous_token_hash = ?, updated_at = clock_timestamp()
                 WHERE hotel_id = ? AND id = ?
                """, freshHash, hotelId, rec.walletId());
        jdbc.update("""
                UPDATE loyalty_device_passkey
                   SET sign_count = sign_count + 1, last_used_at = clock_timestamp()
                 WHERE hotel_id = ? AND id = ?
                """, hotelId, rec.id());
        WalletRow wallet = findWalletById(hotelId, rec.walletId(), false);
        pruneExpiredIfNeeded(wallet);
        return new AnonymousWalletIssueResult(toWalletView(wallet, policy), freshToken, true);
    }

    @Transactional
    public WalletView mergeAnonymousIntoPhoneWallet(String hotelId, String sourceWalletId, String rawPhone, String rawName) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Loyalty is disabled");
        }
        WalletRow source = findWalletById(hotelId, sourceWalletId, true);
        if (source == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Source loyalty wallet not found");
        WalletView phoneWallet = getOrCreatePhoneWallet(hotelId, rawPhone, rawName);
        if (source.id().equals(phoneWallet.walletId())) {
            return phoneWallet;
        }
        WalletRow target = findWalletById(hotelId, phoneWallet.walletId(), true);
        long transferable = Math.max(0L, source.pointsBalance() - source.lockedPoints());
        if (transferable > 0) {
            jdbc.update("""
                    UPDATE loyalty_wallet
                       SET points_balance = points_balance - ?, updated_at = clock_timestamp()
                     WHERE id = ? AND hotel_id = ?
                    """, transferable, source.id(), source.hotelId());
            jdbc.update("""
                    UPDATE loyalty_wallet
                       SET points_balance = points_balance + ?, updated_at = clock_timestamp()
                     WHERE id = ? AND hotel_id = ?
                    """, transferable, target.id(), target.hotelId());
            insertLedgerTx(hotelId, source.id(), null, null, "MERGE", -transferable, 0L,
                    "Merged into " + maskPhone(target.phoneE164()), "MERGE-OUT-" + source.id() + "-" + target.id());
            insertLedgerTx(hotelId, target.id(), null, null, "MERGE", transferable, 0L,
                    "Merged from anonymous wallet", "MERGE-IN-" + source.id() + "-" + target.id());
        }
        jdbc.update("""
                UPDATE loyalty_device_passkey SET wallet_id = ? WHERE hotel_id = ? AND wallet_id = ?
                """, target.id(), hotelId, source.id());
        return toWalletView(findWalletById(hotelId, target.id(), false), policy);
    }

    // ─── Scenario 5.7 / 5.8: 1-Time Receipt Reward Claim QR Code ─────────────

    @Transactional
    public ReceiptClaimCodeView issueReceiptRewardClaimOnPaid(String hotelId, String orderId, String paymentGroupId,
            long netPaidPaise, WalletRow existingWallet) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled() || netPaidPaise <= 0) return null;
        long pointsEarned = computeEarnPoints(netPaidPaise, policy);
        if (pointsEarned <= 0) return null;
        // Scenario 5.7: if guest did NOT attach a phone or anonymous wallet yet (or guest skipped details),
        // mint a single-use 1-time Receipt Claim Code + QR (`URQR-XX-XXXX`) printed on receipt & PDF!
        if (existingWallet != null) {
            return null;
        }
        String groupKey = paymentGroupId == null ? "" : paymentGroupId;
        List<ReceiptClaimCodeView> existing = jdbc.query("""
                SELECT claim_code_display, reward_points, status, expires_at
                  FROM loyalty_reward_claim
                 WHERE hotel_id = ? AND order_id = ? AND COALESCE(payment_group_id, '') = ?
                """, (rs, rowNum) -> new ReceiptClaimCodeView(
                rs.getString("claim_code_display"),
                rs.getLong("reward_points"),
                rs.getLong("reward_points") * policy.redeemValuePaisePerPoint(),
                rs.getString("status"),
                rs.getTimestamp("expires_at").toInstant()),
                hotelId, orderId, groupKey);
        if (!existing.isEmpty()) return existing.getFirst();

        String displayCode = generateReceiptClaimCode(pointsEarned);
        String codeHash = sha256(displayCode);
        String id = "LRC-" + UUID.randomUUID().toString().replace("-", "").substring(0, 14).toUpperCase(Locale.ROOT);
        Instant expiresAt = Instant.now().plus(policy.expiryDays(), ChronoUnit.DAYS);
        jdbc.update("""
                INSERT INTO loyalty_reward_claim
                  (id, hotel_id, order_id, payment_group_id, claim_code_hash, claim_code_display,
                   reward_points, status, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?)
                ON CONFLICT DO NOTHING
                """, id, hotelId, orderId, paymentGroupId, codeHash, displayCode, pointsEarned,
                Timestamp.from(expiresAt));
        return new ReceiptClaimCodeView(displayCode, pointsEarned,
                pointsEarned * policy.redeemValuePaisePerPoint(), "ISSUED", expiresAt);
    }

    @Transactional
    public ClaimRedeemResult claimReceiptRewardCode(String hotelId, String rawClaimCode,
            String walletId, String rawPhone, String anonToken) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Loyalty is disabled");
        }
        String code = rawClaimCode == null ? "" : rawClaimCode.trim().toUpperCase(Locale.ROOT);
        if (!CLAIM_CODE_PATTERN.matcher(code).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid receipt reward code format");
        }
        String hash = sha256(code);
        List<ClaimRow> claims = jdbc.query("""
                SELECT id, order_id, reward_points, status, expires_at
                  FROM loyalty_reward_claim
                 WHERE hotel_id = ? AND claim_code_hash = ?
                 FOR UPDATE
                """, (rs, rowNum) -> new ClaimRow(
                rs.getString("id"), rs.getString("order_id"), rs.getLong("reward_points"),
                rs.getString("status"), rs.getTimestamp("expires_at").toInstant()),
                hotelId, hash);
        if (claims.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Reward code not found for this hotel");
        }
        ClaimRow claim = claims.getFirst();
        if (!"ISSUED".equals(claim.status())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "This receipt reward code has already been claimed or cancelled");
        }
        if (claim.expiresAt().isBefore(Instant.now())) {
            jdbc.update("UPDATE loyalty_reward_claim SET status = 'EXPIRED' WHERE hotel_id = ? AND id = ?",
                    hotelId, claim.id());
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This receipt reward code has expired");
        }

        WalletRow targetWallet;
        String returnedAnonToken = null;
        if (walletId != null && !walletId.isBlank()) {
            targetWallet = findWalletById(hotelId, walletId.trim(), true);
        } else if (rawPhone != null && !rawPhone.isBlank()) {
            WalletView w = getOrCreatePhoneWallet(hotelId, rawPhone, null);
            targetWallet = findWalletById(hotelId, w.walletId(), true);
        } else {
            AnonymousWalletIssueResult res = getOrCreateAnonymousWallet(hotelId, anonToken);
            returnedAnonToken = res.anonymousToken();
            targetWallet = findWalletById(hotelId, res.wallet().walletId(), true);
        }
        if (targetWallet == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Destination loyalty wallet not found");
        }
        long pts = claim.rewardPoints();
        Instant nextExpiry = Instant.now().plus(policy.expiryDays(), ChronoUnit.DAYS);
        jdbc.update("""
                UPDATE loyalty_wallet
                   SET points_balance = points_balance + ?,
                       expires_at = GREATEST(COALESCE(expires_at, ?), ?),
                       updated_at = clock_timestamp()
                 WHERE hotel_id = ? AND id = ?
                """, pts, Timestamp.from(nextExpiry), Timestamp.from(nextExpiry),
                targetWallet.hotelId(), targetWallet.id());
        insertLedgerTx(hotelId, targetWallet.id(), claim.orderId(), null, "CLAIM", pts,
                pts * policy.redeemValuePaisePerPoint(), "Claimed receipt code " + code, "CLAIM-" + claim.id());
        jdbc.update("""
                UPDATE loyalty_reward_claim
                   SET status = 'CLAIMED', claimed_wallet_id = ?, claimed_at = clock_timestamp()
                 WHERE hotel_id = ? AND id = ?
                """, targetWallet.id(), hotelId, claim.id());
        WalletRow updated = findWalletById(hotelId, targetWallet.id(), false);
        return new ClaimRedeemResult(toWalletView(updated, policy), pts,
                pts * policy.redeemValuePaisePerPoint(), returnedAnonToken);
    }

    // ─── Scenario 5.11 / 5.12 / 5.13 / 5.14 / 5.32: Reserve, Settle PAID, Refund Clawback ─

    @Transactional
    public RedemptionLockResult reservePointsForCheckout(String hotelId, String walletId,
            long postTaxBillPaise, long requestedDiscountPaise, String otpChallengeId,
            String orderId, String paymentGroupId, String idempotencyKey) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Loyalty is disabled for this hotel");
        }
        if (requestedDiscountPaise <= 0) {
            return new RedemptionLockResult(walletId, 0L, 0L, null);
        }
        if (postTaxBillPaise <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot redeem points on a zero bill");
        }
        WalletRow wallet = findWalletById(hotelId, walletId, true);
        if (wallet == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Loyalty wallet not found");
        }
        pruneExpiredIfNeeded(wallet);
        wallet = findWalletById(hotelId, walletId, true);

        if ("PHONE".equals(wallet.walletType())) {
            assertVerifiedRedeemOtp(hotelId, wallet.phoneE164(), otpChallengeId);
        }

        if (idempotencyKey != null && !idempotencyKey.isBlank()) {
            String idemLockKey = "LOCK-" + idempotencyKey.trim();
            List<ExistingLockRow> prev = jdbc.query("""
                    SELECT id, points_delta, amount_paise, status
                      FROM loyalty_transaction
                     WHERE hotel_id = ? AND idempotency_key = ?
                    """, (rs, r) -> new ExistingLockRow(rs.getString("id"), rs.getLong("points_delta"),
                    rs.getLong("amount_paise"), rs.getString("status")), hotelId, idemLockKey);
            if (!prev.isEmpty()) {
                ExistingLockRow row = prev.getFirst();
                return new RedemptionLockResult(wallet.id(), Math.abs(row.pointsDelta()), row.amountPaise(), row.id());
            }
        }

        long availablePoints = Math.max(0L, wallet.pointsBalance() - wallet.lockedPoints());
        if (availablePoints < policy.minRedeemPoints()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Minimum " + policy.minRedeemPoints() + " points required to redeem");
        }
        long maxBillCapPaise = (postTaxBillPaise * policy.maxRedeemPercent()) / 100L;
        long effectiveDiscountPaise = Math.min(requestedDiscountPaise, maxBillCapPaise);
        long pointsNeeded = (effectiveDiscountPaise + policy.redeemValuePaisePerPoint() - 1)
                / policy.redeemValuePaisePerPoint();
        if (pointsNeeded < policy.minRedeemPoints()) {
            pointsNeeded = policy.minRedeemPoints();
        }
        if (pointsNeeded > availablePoints) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Insufficient available loyalty points (some points may be locked in another checkout)");
        }
        long actualDiscountPaise = Math.min(postTaxBillPaise, pointsNeeded * policy.redeemValuePaisePerPoint());
        int updated = jdbc.update("""
                UPDATE loyalty_wallet
                   SET locked_points = locked_points + ?, updated_at = clock_timestamp()
                 WHERE hotel_id = ? AND id = ? AND (points_balance - locked_points) >= ?
                """, pointsNeeded, wallet.hotelId(), wallet.id(), pointsNeeded);
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Loyalty wallet balance changed; retry checkout");
        }
        String txId = insertLedgerTx(hotelId, wallet.id(), orderId, paymentGroupId, "LOCK",
                -pointsNeeded, actualDiscountPaise, "Locked for checkout",
                idempotencyKey == null || idempotencyKey.isBlank() ? null : "LOCK-" + idempotencyKey.trim(),
                "ACTIVE");
        return new RedemptionLockResult(wallet.id(), pointsNeeded, actualDiscountPaise, txId);
    }

    private List<ExistingLockRow> findActiveLockRowsForUpdate(
            String hotelId, String walletId, String orderId, String paymentGroupId) {
        boolean hasGroup = paymentGroupId != null && !paymentGroupId.isBlank();
        boolean hasOrder = orderId != null && !orderId.isBlank();
        if (!hasGroup && !hasOrder) return List.of();
        List<Object> params = new java.util.ArrayList<>(4);
        params.add(hotelId);
        params.add(walletId);
        String scopeClause;
        if (hasGroup && hasOrder) {
            scopeClause = "(payment_group_id = ? OR order_id = ?)";
            params.add(paymentGroupId);
            params.add(orderId);
        } else if (hasGroup) {
            scopeClause = "payment_group_id = ?";
            params.add(paymentGroupId);
        } else {
            scopeClause = "order_id = ?";
            params.add(orderId);
        }
        String sql = """
                SELECT id, points_delta, amount_paise, status
                  FROM loyalty_transaction
                 WHERE hotel_id = ? AND wallet_id = ? AND tx_type = 'LOCK' AND status = 'ACTIVE'
                """ + "   AND " + scopeClause + "\n FOR UPDATE\n";
        return jdbc.query(sql, (rs, r) -> new ExistingLockRow(rs.getString("id"), rs.getLong("points_delta"),
                rs.getLong("amount_paise"), rs.getString("status")), params.toArray());
    }

    @Transactional
    public void confirmLockedRedemptionOnPaid(String hotelId, String walletId, String orderId, String paymentGroupId) {
        if (walletId == null || walletId.isBlank()) return;
        List<ExistingLockRow> locks = findActiveLockRowsForUpdate(hotelId, walletId, orderId, paymentGroupId);
        for (ExistingLockRow lock : locks) {
            long pts = Math.abs(lock.pointsDelta());
            jdbc.update("""
                    UPDATE loyalty_wallet
                       SET points_balance = GREATEST(0, points_balance - ?),
                           locked_points = GREATEST(0, locked_points - ?),
                           updated_at = clock_timestamp()
                     WHERE id = ? AND hotel_id = ?
                    """, pts, pts, walletId, hotelId);
            jdbc.update("UPDATE loyalty_transaction SET status = 'APPLIED' WHERE id = ? AND hotel_id = ?",
                    lock.id(), hotelId);
            insertLedgerTx(hotelId, walletId, orderId, paymentGroupId, "REDEEM", -pts, lock.amountPaise(),
                    "Redeemed on PAID order", "REDEEM-" + lock.id(), "APPLIED");
        }
    }

    @Transactional
    public void releaseLockedRedemption(String hotelId, String walletId, String orderId, String paymentGroupId) {
        if (walletId == null || walletId.isBlank()) return;
        List<ExistingLockRow> locks = findActiveLockRowsForUpdate(hotelId, walletId, orderId, paymentGroupId);
        for (ExistingLockRow lock : locks) {
            long pts = Math.abs(lock.pointsDelta());
            jdbc.update("""
                    UPDATE loyalty_wallet
                       SET locked_points = GREATEST(0, locked_points - ?), updated_at = clock_timestamp()
                     WHERE id = ? AND hotel_id = ?
                    """, pts, walletId, hotelId);
            jdbc.update("UPDATE loyalty_transaction SET status = 'RELEASED' WHERE id = ? AND hotel_id = ?",
                    lock.id(), hotelId);
            insertLedgerTx(hotelId, walletId, orderId, paymentGroupId, "RELEASE", pts, 0L,
                    "Released expired/failed checkout lock", "REL-" + lock.id(), "APPLIED");
        }
    }

    @Transactional
    public PaidSettlementResult onOrderSettledPaid(String hotelId, String orderId, String paymentGroupId,
            String walletId, String rawPhone, String customerName, long netPaidPaise, String anonToken) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled()) {
            return new PaidSettlementResult(null, 0L, null);
        }
        confirmLockedRedemptionOnPaid(hotelId, walletId, orderId, paymentGroupId);

        WalletRow resolvedWallet = null;
        if (walletId != null && !walletId.isBlank()) {
            resolvedWallet = findWalletById(hotelId, walletId.trim(), true);
        } else if (rawPhone != null && !rawPhone.isBlank() && !MODE_NO_DETAILS.equals(policy.detailsMode())) {
            WalletView v = getOrCreatePhoneWallet(hotelId, rawPhone, customerName);
            resolvedWallet = findWalletById(hotelId, v.walletId(), true);
        } else if (anonToken != null && !anonToken.isBlank()) {
            resolvedWallet = findAnonymousWalletByToken(hotelId, anonToken.trim(), true);
        }

        long earned = computeEarnPoints(netPaidPaise, policy);
        ReceiptClaimCodeView claimCode = null;
        if (resolvedWallet != null && earned > 0) {
            String idem = "EARN-" + hotelId + "-" + orderId + "-" + (paymentGroupId == null ? "" : paymentGroupId);
            List<String> already = jdbc.queryForList("""
                    SELECT id FROM loyalty_transaction WHERE hotel_id = ? AND idempotency_key = ?
                    """, String.class, hotelId, idem);
            if (already.isEmpty()) {
                Instant nextExp = Instant.now().plus(policy.expiryDays(), ChronoUnit.DAYS);
                jdbc.update("""
                        UPDATE loyalty_wallet
                           SET points_balance = points_balance + ?,
                               expires_at = GREATEST(COALESCE(expires_at, ?), ?),
                               updated_at = clock_timestamp()
                         WHERE id = ? AND hotel_id = ?
                        """, earned, Timestamp.from(nextExp), Timestamp.from(nextExp),
                        resolvedWallet.id(), resolvedWallet.hotelId());
                insertLedgerTx(hotelId, resolvedWallet.id(), orderId, paymentGroupId, "EARN", earned,
                        netPaidPaise, "Earned on PAID settlement", idem, "APPLIED");
            }
        } else if (earned > 0) {
            claimCode = issueReceiptRewardClaimOnPaid(hotelId, orderId, paymentGroupId, netPaidPaise, null);
        }
        return new PaidSettlementResult(
                resolvedWallet == null ? null : toWalletView(findWalletById(hotelId, resolvedWallet.id(), false), policy),
                earned, claimCode);
    }

    @Transactional
    public void onOrderRefundedOrCancelled(String hotelId, String orderId) {
        // Release any active locks on this order.
        List<String> lockedWallets = jdbc.queryForList("""
                SELECT DISTINCT wallet_id FROM loyalty_transaction
                 WHERE hotel_id = ? AND order_id = ? AND tx_type = 'LOCK' AND status = 'ACTIVE'
                """, String.class, hotelId, orderId);
        for (String wId : lockedWallets) {
            releaseLockedRedemption(hotelId, wId, orderId, null);
        }

        // Reverse earned points & restore redeemed points (Scenario 5.11).
        List<ExistingTxRow> txRows = jdbc.query("""
                SELECT id, wallet_id, tx_type, points_delta, amount_paise, status
                  FROM loyalty_transaction
                 WHERE hotel_id = ? AND order_id = ?
                   AND tx_type IN ('EARN', 'REDEEM', 'CLAIM')
                   AND status = 'APPLIED'
                 FOR UPDATE
                """, (rs, r) -> new ExistingTxRow(rs.getString("id"), rs.getString("wallet_id"),
                rs.getString("tx_type"), rs.getLong("points_delta"), rs.getLong("amount_paise"), rs.getString("status")),
                hotelId, orderId);
        for (ExistingTxRow tx : txRows) {
            jdbc.update("UPDATE loyalty_transaction SET status = 'REVERSED' WHERE hotel_id = ? AND id = ?",
                    hotelId, tx.id());
            if ("EARN".equals(tx.txType()) || "CLAIM".equals(tx.txType())) {
                long deduct = Math.abs(tx.pointsDelta());
                jdbc.update("""
                        UPDATE loyalty_wallet
                           SET points_balance = GREATEST(0, points_balance - ?), updated_at = clock_timestamp()
                         WHERE id = ? AND hotel_id = ?
                        """, deduct, tx.walletId(), hotelId);
                insertLedgerTx(hotelId, tx.walletId(), orderId, null, "CLAWBACK", -deduct, 0L,
                        "Reversed due to refund/cancellation", "CLAW-" + tx.id(), "APPLIED");
            } else if ("REDEEM".equals(tx.txType())) {
                long restore = Math.abs(tx.pointsDelta());
                jdbc.update("""
                        UPDATE loyalty_wallet
                           SET points_balance = points_balance + ?, updated_at = clock_timestamp()
                         WHERE id = ? AND hotel_id = ?
                        """, restore, tx.walletId(), hotelId);
                insertLedgerTx(hotelId, tx.walletId(), orderId, null, "RETURN", restore, tx.amountPaise(),
                        "Returned redeemed points on refund/cancel", "RET-" + tx.id(), "APPLIED");
            }
        }
        jdbc.update("""
                UPDATE loyalty_reward_claim SET status = 'CANCELLED'
                 WHERE hotel_id = ? AND order_id = ? AND status = 'ISSUED'
                """, hotelId, orderId);
    }

    // ─── Scenario 5.19 / 5.33: OTP Only For Redeem + Anti-Bot Rate Limits ─────

    @Transactional
    public OtpChallengeResponse sendRedeemOtp(String hotelId, String rawPhone, String channel, String clientIp) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.loyaltyEnabled()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Loyalty is disabled for this hotel");
        }
        String phone = normalizePhoneE164(rawPhone);
        if (phone == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Valid mobile number with country code required");
        }
        String normalizedChannel = (channel == null || channel.isBlank())
                ? (policy.otpWhatsappEnabled() ? "WHATSAPP" : "SMS")
                : channel.trim().toUpperCase(Locale.ROOT);
        if ("SMS".equals(normalizedChannel) && !policy.otpSmsEnabled()) {
            normalizedChannel = policy.otpWhatsappEnabled() ? "WHATSAPP" : "SMS";
        }
        if ("WHATSAPP".equals(normalizedChannel) && !policy.otpWhatsappEnabled()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "WhatsApp OTP is disabled for this hotel");
        }
        if (!"SMS".equals(normalizedChannel) && !"WHATSAPP".equals(normalizedChannel)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported OTP channel");
        }
        Instant tenMinutesAgo = Instant.now().minus(10, ChronoUnit.MINUTES);
        Integer phoneCount = jdbc.queryForObject("""
                SELECT COUNT(*) FROM loyalty_otp_challenge
                 WHERE hotel_id = ? AND phone_e164 = ? AND created_at >= ?
                """, Integer.class, hotelId, phone, Timestamp.from(tenMinutesAgo));
        if (phoneCount != null && phoneCount >= 3) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "Too many OTP requests for this mobile number. Try again in 10 minutes.");
        }
        String ipHash = clientIp == null || clientIp.isBlank() ? null : sha256(clientIp.trim());
        if (ipHash != null) {
            Integer ipCount = jdbc.queryForObject("""
                    SELECT COUNT(*) FROM loyalty_otp_challenge
                     WHERE hotel_id = ? AND client_ip_hash = ? AND created_at >= ?
                    """, Integer.class, hotelId, ipHash, Timestamp.from(tenMinutesAgo));
            if (ipCount != null && ipCount >= 10) {
                throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                        "Too many OTP attempts from this network. Please wait before retrying.");
            }
        }
        String code = String.format(Locale.ROOT, "%06d", RANDOM.nextInt(1_000_000));
        String id = "LOTP-" + UUID.randomUUID().toString().replace("-", "").substring(0, 14).toUpperCase(Locale.ROOT);
        Instant expiresAt = Instant.now().plus(OTP_TTL);
        jdbc.update("""
                INSERT INTO loyalty_otp_challenge
                  (id, hotel_id, phone_e164, channel, otp_hash, client_ip_hash, attempts, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?)
                """, id, hotelId, phone, normalizedChannel, sha256(code), ipHash, Timestamp.from(expiresAt));
        return new OtpChallengeResponse(id, maskPhone(phone), normalizedChannel, expiresAt,
                whatsappTransportSimulated ? code : null);
    }

    @Transactional
    public OtpVerifyResponse verifyRedeemOtp(String hotelId, String challengeId, String rawPhone, String otpCode) {
        String phone = normalizePhoneE164(rawPhone);
        if (phone == null || otpCode == null || otpCode.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Phone and 6-digit OTP are required");
        }
        List<OtpRow> rows = jdbc.query("""
                SELECT id, phone_e164, otp_hash, attempts, expires_at, verified_at
                  FROM loyalty_otp_challenge
                 WHERE hotel_id = ? AND id = ?
                 FOR UPDATE
                """, (rs, r) -> new OtpRow(rs.getString("id"), rs.getString("phone_e164"),
                rs.getString("otp_hash"), rs.getInt("attempts"),
                rs.getTimestamp("expires_at").toInstant(),
                rs.getTimestamp("verified_at") == null ? null : rs.getTimestamp("verified_at").toInstant()),
                hotelId, challengeId == null ? "" : challengeId.trim());
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "OTP challenge not found");
        }
        OtpRow row = rows.getFirst();
        if (!phone.equals(row.phoneE164())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "OTP does not match phone number");
        }
        if (row.verifiedAt() != null) {
            return new OtpVerifyResponse(row.id(), true);
        }
        if (row.attempts() >= 5) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Maximum OTP verification attempts exceeded");
        }
        if (row.expiresAt().isBefore(Instant.now())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "OTP expired; request a new code");
        }
        jdbc.update("UPDATE loyalty_otp_challenge SET attempts = attempts + 1 WHERE hotel_id = ? AND id = ?",
                hotelId, row.id());
        if (!MessageDigest.isEqual(sha256(otpCode.trim()).getBytes(StandardCharsets.US_ASCII),
                row.otpHash().getBytes(StandardCharsets.US_ASCII))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Incorrect OTP code");
        }
        jdbc.update("UPDATE loyalty_otp_challenge SET verified_at = clock_timestamp() WHERE hotel_id = ? AND id = ?",
                hotelId, row.id());
        return new OtpVerifyResponse(row.id(), true);
    }

    private void assertVerifiedRedeemOtp(String hotelId, String phoneE164, String challengeId) {
        if (challengeId == null || challengeId.isBlank()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                    "OTP_REQUIRED_FOR_REDEEM:Verify OTP before redeeming saved points");
        }
        List<Instant> verified = jdbc.query("""
                SELECT verified_at FROM loyalty_otp_challenge
                 WHERE hotel_id = ? AND id = ? AND phone_e164 = ? AND expires_at >= ?
                """, (rs, r) -> rs.getTimestamp("verified_at") == null ? null : rs.getTimestamp("verified_at").toInstant(),
                hotelId, challengeId.trim(), phoneE164, Timestamp.from(Instant.now().minus(15, ChronoUnit.MINUTES)));
        if (verified.isEmpty() || verified.getFirst() == null) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                    "OTP_REQUIRED_FOR_REDEEM:OTP is not verified or has expired");
        }
    }

    // ─── Scenario 5.21 – 5.25: Background WhatsApp Receipt Queue & Cooldown ─

    @Transactional
    public WhatsAppStatusView enqueueWhatsAppReceipt(String hotelId, String orderId, String paymentGroupId,
            String receiptNumber, String rawPhone) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.whatsappReceiptsEnabled() || MODE_NO_DETAILS.equals(policy.detailsMode())) {
            return null;
        }
        String phone = normalizePhoneE164(rawPhone);
        if (phone == null) {
            return null;
        }
        if (policy.whatsappMonthlyLimit() > 0 && countMonthlySent(hotelId) >= policy.whatsappMonthlyLimit()) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "Monthly WhatsApp receipt quota reached for this hotel");
        }
        String groupKey = paymentGroupId == null ? "" : paymentGroupId;
        List<WhatsAppStatusView> existing = jdbc.query("""
                SELECT id, phone_e164, receipt_number, status, attempt_count, last_sent_at, error_code
                  FROM whatsapp_receipt_delivery
                 WHERE hotel_id = ? AND order_id = ? AND COALESCE(payment_group_id, '') = ?
                """, (rs, r) -> mapWaRow(rs), hotelId, orderId, groupKey);
        if (!existing.isEmpty()) {
            return existing.getFirst();
        }
        String id = "WAD-" + UUID.randomUUID().toString().replace("-", "").substring(0, 14).toUpperCase(Locale.ROOT);
        String initialStatus = isLikelyLandlineOrUnreachable(phone) ? "UNDELIVERABLE_NO_WHATSAPP" : "QUEUED";
        String initialError = "UNDELIVERABLE_NO_WHATSAPP".equals(initialStatus) ? "NOT_ON_WHATSAPP" : null;
        jdbc.update("""
                INSERT INTO whatsapp_receipt_delivery
                  (id, hotel_id, order_id, payment_group_id, receipt_number, phone_e164, status,
                   attempt_count, next_retry_at, error_code)
                VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
                ON CONFLICT DO NOTHING
                """, id, hotelId, orderId, paymentGroupId, receiptNumber, phone, initialStatus,
                "QUEUED".equals(initialStatus) ? Timestamp.from(Instant.now()) : null, initialError);
        return getWhatsAppStatus(hotelId, orderId, paymentGroupId);
    }

    @Transactional
    public WhatsAppStatusView resendWhatsAppReceipt(String hotelId, String orderId, String paymentGroupId,
            String updatedPhoneRaw) {
        Feature5Policy policy = resolvePolicy(hotelId);
        if (!policy.whatsappReceiptsEnabled()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "WhatsApp receipts are disabled");
        }
        String groupKey = paymentGroupId == null ? "" : paymentGroupId;
        String newPhone = updatedPhoneRaw != null && !updatedPhoneRaw.isBlank()
                ? normalizePhoneE164(updatedPhoneRaw) : null;
        if (updatedPhoneRaw != null && !updatedPhoneRaw.isBlank() && newPhone == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a valid mobile number with country code");
        }
        List<WhatsAppStatusView> existing = jdbc.query("""
                SELECT id, phone_e164, receipt_number, status, attempt_count, last_sent_at, error_code
                  FROM whatsapp_receipt_delivery
                 WHERE hotel_id = ? AND order_id = ? AND COALESCE(payment_group_id, '') = ?
                 FOR UPDATE
                """, (rs, r) -> mapWaRow(rs), hotelId, orderId, groupKey);
        if (existing.isEmpty()) {
            String recNo = resolveReceiptNumberForOrder(hotelId, orderId);
            if (newPhone == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Phone number required to send receipt");
            }
            return enqueueWhatsAppReceipt(hotelId, orderId, paymentGroupId, recNo, newPhone);
        }
        WhatsAppStatusView row = existing.getFirst();
        if (row.lastSentAt() != null && row.lastSentAt().plus(WHATSAPP_RESEND_COOLDOWN).isAfter(Instant.now())
                && newPhone == null) {
            long waitSecs = Math.max(1L, Duration.between(Instant.now(), row.lastSentAt().plus(WHATSAPP_RESEND_COOLDOWN)).getSeconds());
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "Please wait " + waitSecs + "s before resending WhatsApp receipt");
        }
        if ("UNDELIVERABLE_NO_WHATSAPP".equals(row.status()) && newPhone == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Number is not reachable on WhatsApp. Edit number or Download PDF instead.");
        }
        String targetPhone = newPhone != null ? newPhone : row.phoneE164();
        String nextStatus = isLikelyLandlineOrUnreachable(targetPhone) ? "UNDELIVERABLE_NO_WHATSAPP" : "QUEUED";
        String nextErr = "UNDELIVERABLE_NO_WHATSAPP".equals(nextStatus) ? "NOT_ON_WHATSAPP" : null;
        jdbc.update("""
                UPDATE whatsapp_receipt_delivery
                   SET phone_e164 = ?, status = ?, next_retry_at = ?, error_code = ?, updated_at = clock_timestamp()
                 WHERE hotel_id = ? AND id = ?
                """, targetPhone, nextStatus,
                "QUEUED".equals(nextStatus) ? Timestamp.from(Instant.now()) : null,
                nextErr, hotelId, row.id());
        if (newPhone != null && orderId != null) {
            jdbc.update("""
                    UPDATE pos_order SET customer_phone = ?, updated_at = clock_timestamp()
                     WHERE hotel_id = ? AND id = ?
                    """, newPhone, hotelId, orderId);
        }
        return getWhatsAppStatus(hotelId, orderId, paymentGroupId);
    }

    @Transactional(readOnly = true)
    public WhatsAppStatusView getWhatsAppStatus(String hotelId, String orderId, String paymentGroupId) {
        String groupKey = paymentGroupId == null ? "" : paymentGroupId;
        List<WhatsAppStatusView> rows = jdbc.query("""
                SELECT id, phone_e164, receipt_number, status, attempt_count, last_sent_at, error_code
                  FROM whatsapp_receipt_delivery
                 WHERE hotel_id = ? AND order_id = ? AND COALESCE(payment_group_id, '') = ?
                """, (rs, r) -> mapWaRow(rs), hotelId, orderId, groupKey);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    @Scheduled(fixedDelayString = "${app.whatsapp.poll-delay-ms:3000}")
    @Transactional
    public void processPendingWhatsAppQueue() {
        List<Map<String, Object>> due = jdbc.queryForList("""
                SELECT id, hotel_id, phone_e164, receipt_number, attempt_count
                  FROM whatsapp_receipt_delivery
                 WHERE status IN ('QUEUED', 'FAILED_RETRYABLE')
                   AND (next_retry_at IS NULL OR next_retry_at <= clock_timestamp())
                 ORDER BY created_at ASC
                 LIMIT 25
                 FOR UPDATE SKIP LOCKED
                """);
        for (Map<String, Object> row : due) {
            String id = (String) row.get("id");
            String phone = (String) row.get("phone_e164");
            int attempts = ((Number) row.get("attempt_count")).intValue() + 1;
            if (isLikelyLandlineOrUnreachable(phone)) {
                jdbc.update("""
                        UPDATE whatsapp_receipt_delivery
                           SET status = 'UNDELIVERABLE_NO_WHATSAPP', attempt_count = ?,
                               error_code = 'NOT_ON_WHATSAPP', next_retry_at = NULL, updated_at = clock_timestamp()
                         WHERE id = ?
                        """, attempts, id);
                continue;
            }
            if (whatsappTransportSimulated) {
                jdbc.update("""
                        UPDATE whatsapp_receipt_delivery
                           SET status = 'DELIVERED', attempt_count = ?, last_sent_at = clock_timestamp(),
                               next_retry_at = NULL, error_code = NULL,
                               provider_message_id = ?, updated_at = clock_timestamp()
                         WHERE id = ?
                        """, attempts, "WA-SIM-" + id, id);
            }
        }
    }

    // ─── Scenario 5.1 / 5.2 / 5.13 / 5.21: Full-Bill Guest Context & Post-Tax Redeem ─

    @Transactional
    public AttachOrderResult attachGuestAndRedeemToOrders(
            String hotelId,
            List<String> orderIds,
            String rawName,
            String rawPhone,
            String requestedWalletId,
            String anonymousToken,
            long redeemDiscountPaise,
            String otpChallengeId) {
        if (orderIds == null || orderIds.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "At least one order ID is required");
        }
        Feature5Policy policy = resolvePolicy(hotelId);
        String primaryOrderId = orderIds.getFirst();
        List<Map<String, Object>> primaryRows = jdbc.queryForList("""
                SELECT id, grand_total, loyalty_applied_paise, loyalty_wallet_id, status, payment_status,
                       customer_name, customer_phone
                  FROM pos_order
                 WHERE hotel_id = ? AND id = ?
                 FOR UPDATE
                """, hotelId, primaryOrderId);
        if (primaryRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Order not found");
        }
        Map<String, Object> primaryRow = primaryRows.getFirst();
        if (!"OPEN".equals(primaryRow.get("status")) || "PAID".equals(primaryRow.get("payment_status"))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Order is already settled or closed");
        }

        String effectiveRawName = (rawName == null || rawName.isBlank())
                ? (String) primaryRow.get("customer_name") : rawName;
        String effectiveRawPhone = (rawPhone == null || rawPhone.isBlank())
                ? (String) primaryRow.get("customer_phone") : rawPhone;
        ValidatedGuestDetails guestDetails = validateGuestDetails(hotelId, effectiveRawName, effectiveRawPhone);
        if (!policy.loyaltyEnabled()) {
            for (String oid : orderIds) {
                jdbc.update("""
                        UPDATE pos_order
                           SET customer_name = COALESCE(?, customer_name),
                               customer_phone = COALESCE(?, customer_phone),
                               updated_at = clock_timestamp()
                         WHERE hotel_id = ? AND id = ? AND status = 'OPEN' AND payment_status <> 'PAID'
                        """, guestDetails.customerName(), guestDetails.phoneE164(), hotelId, oid);
            }
            return new AttachOrderResult(guestDetails.customerName(), maskPhone(guestDetails.phoneE164()),
                    null, 0L, computeBatchGrandTotalPaise(hotelId, orderIds));
        }

        String resolvedWalletId = cleanText(requestedWalletId);
        if (resolvedWalletId == null && guestDetails.phoneE164() != null) {
            resolvedWalletId = getOrCreatePhoneWallet(hotelId, guestDetails.phoneE164(), guestDetails.customerName())
                    .walletId();
        } else if (resolvedWalletId == null && anonymousToken != null && !anonymousToken.isBlank()) {
            resolvedWalletId = getOrCreateAnonymousWallet(hotelId, anonymousToken.trim()).wallet().walletId();
        } else if (resolvedWalletId == null) {
            resolvedWalletId = cleanText((String) primaryRow.get("loyalty_wallet_id"));
        }

        long totalBillPaise = computeBatchGrandTotalPaise(hotelId, orderIds);
        long primaryGrandTotalPaise = ((java.math.BigDecimal) primaryRow.get("grand_total")).movePointRight(2).longValue();
        long currentApplied = primaryRow.get("loyalty_applied_paise") instanceof Number n ? n.longValue() : 0L;
        String prevWalletId = (String) primaryRow.get("loyalty_wallet_id");
        long finalAppliedPaise = currentApplied;

        if (redeemDiscountPaise > 0) {
            if (resolvedWalletId == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Loyalty wallet is required to redeem points");
            }
            if (currentApplied != redeemDiscountPaise) {
                if (currentApplied > 0 && prevWalletId != null) {
                    releaseLockedRedemption(hotelId, prevWalletId, primaryOrderId, null);
                }
                // Cap full-bill online/counter redemption so net bill stays >= 0 (max primary order balance)
                long capForPrimary = Math.min(totalBillPaise, primaryGrandTotalPaise);
                RedemptionLockResult lock = reservePointsForCheckout(
                        hotelId,
                        resolvedWalletId,
                        capForPrimary,
                        redeemDiscountPaise,
                        otpChallengeId,
                        primaryOrderId,
                        null,
                        "FULL-" + primaryOrderId + "-" + redeemDiscountPaise);
                finalAppliedPaise = lock.discountPaise();
            }
        }

        for (String oid : orderIds) {
            boolean isPrimary = oid.equals(primaryOrderId);
            jdbc.update("""
                    UPDATE pos_order
                       SET customer_name = COALESCE(?, customer_name),
                           customer_phone = COALESCE(?, customer_phone),
                           loyalty_wallet_id = COALESCE(?, loyalty_wallet_id),
                           loyalty_applied_paise = CASE WHEN ? THEN ? ELSE loyalty_applied_paise END,
                           updated_at = clock_timestamp()
                     WHERE hotel_id = ? AND id = ? AND status = 'OPEN' AND payment_status <> 'PAID'
                    """,
                    guestDetails.customerName(),
                    guestDetails.phoneE164(),
                    resolvedWalletId,
                    isPrimary,
                    finalAppliedPaise,
                    hotelId,
                    oid);
        }
        return new AttachOrderResult(
                guestDetails.customerName(),
                maskPhone(guestDetails.phoneE164()),
                resolvedWalletId,
                finalAppliedPaise,
                Math.max(0L, totalBillPaise - finalAppliedPaise));
    }

    private long computeBatchGrandTotalPaise(String hotelId, List<String> orderIds) {
        long sum = 0L;
        for (String oid : orderIds) {
            List<java.math.BigDecimal> totals = jdbc.queryForList("""
                    SELECT grand_total FROM pos_order WHERE hotel_id = ? AND id = ?
                    """, java.math.BigDecimal.class, hotelId, oid);
            if (!totals.isEmpty() && totals.getFirst() != null) {
                sum += totals.getFirst().movePointRight(2).longValue();
            }
        }
        return sum;
    }

    // ─── Chair Vacate Cleanup (Scenario 5.30) ────────────────────────────────

    @Transactional
    public void clearTemporaryChairPiiOnVacate(String hotelId, String chairId) {
        if (chairId == null || chairId.isBlank()) return;
        jdbc.update("""
                UPDATE pos_order
                   SET customer_name = CASE WHEN payment_status = 'PAID' THEN customer_name ELSE NULL END,
                       customer_phone = NULL
                 WHERE hotel_id = ? AND chair_id = ? AND vacated_at IS NOT NULL AND payment_status <> 'PAID'
                """, hotelId, chairId);
    }

    // ─── Internal helpers ────────────────────────────────────────────────────

    private boolean verifyWebAuthnSignature(String spkiB64, String challenge,
            String authDataB64, String clientDataB64, String signatureB64) {
        try {
            if (authDataB64 == null || clientDataB64 == null || signatureB64 == null) return false;
            byte[] clientBytes = Base64.getUrlDecoder().decode(padB64Url(clientDataB64));
            String clientJson = new String(clientBytes, StandardCharsets.UTF_8);
            if (challenge != null && !challenge.isBlank() && !clientJson.contains(challenge)) {
                return false;
            }
            byte[] authBytes = Base64.getUrlDecoder().decode(padB64Url(authDataB64));
            byte[] clientHash = MessageDigest.getInstance("SHA-256").digest(clientBytes);
            byte[] signedPayload = new byte[authBytes.length + clientHash.length];
            System.arraycopy(authBytes, 0, signedPayload, 0, authBytes.length);
            System.arraycopy(clientHash, 0, signedPayload, authBytes.length, clientHash.length);
            byte[] sigBytes = Base64.getUrlDecoder().decode(padB64Url(signatureB64));
            PublicKey pub = KeyFactory.getInstance("EC")
                    .generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(spkiB64)));
            Signature sig = Signature.getInstance("SHA256withECDSA");
            sig.initVerify(pub);
            sig.update(signedPayload);
            return sig.verify(sigBytes);
        } catch (Exception ignored) {
            return false;
        }
    }

    private static String padB64Url(String raw) {
        String clean = raw.trim().replace('+', '-').replace('/', '_');
        int mod = clean.length() % 4;
        if (mod == 2) return clean + "==";
        if (mod == 3) return clean + "=";
        return clean;
    }

    private static boolean isLikelyLandlineOrUnreachable(String phoneE164) {
        if (phoneE164 == null) return true;
        return phoneE164.startsWith("+9111") || phoneE164.startsWith("+9122")
                || phoneE164.startsWith("+9180") || phoneE164.startsWith("+9144")
                || phoneE164.endsWith("00000");
    }

    private int countMonthlySent(String hotelId) {
        Instant monthStart = Instant.now().minus(30, ChronoUnit.DAYS);
        Integer count = jdbc.queryForObject("""
                SELECT COUNT(*) FROM whatsapp_receipt_delivery
                 WHERE hotel_id = ? AND created_at >= ?
                """, Integer.class, hotelId, Timestamp.from(monthStart));
        return count == null ? 0 : count;
    }

    private String resolveReceiptNumberForOrder(String hotelId, String orderId) {
        List<String> rows = jdbc.queryForList("""
                SELECT receipt_number FROM receipt WHERE hotel_id = ? AND order_id = ?
                """, String.class, hotelId, orderId);
        return rows.isEmpty() ? ("BILL-" + orderId) : rows.getFirst();
    }

    private void pruneExpiredIfNeeded(WalletRow wallet) {
        if (wallet == null || wallet.expiresAt() == null || wallet.pointsBalance() <= 0) return;
        if (wallet.expiresAt().isBefore(Instant.now())) {
            long expiredPts = Math.max(0L, wallet.pointsBalance() - wallet.lockedPoints());
            if (expiredPts > 0) {
                jdbc.update("""
                        UPDATE loyalty_wallet SET points_balance = locked_points, updated_at = clock_timestamp()
                         WHERE id = ? AND hotel_id = ?
                        """, wallet.id(), wallet.hotelId());
                insertLedgerTx(wallet.hotelId(), wallet.id(), null, null, "EXPIRE", -expiredPts, 0L,
                        "Points expired after validity period", "EXP-" + wallet.id() + "-" + wallet.expiresAt().getEpochSecond());
            }
        }
    }

    private long computeEarnPoints(long netPaidPaise, Feature5Policy policy) {
        if (netPaidPaise <= 0 || policy.pointsPer100Inr() <= 0) return 0L;
        return (netPaidPaise * policy.pointsPer100Inr()) / 10_000L;
    }

    private boolean hasPasskey(String hotelId, String walletId) {
        Integer count = jdbc.queryForObject("""
                SELECT COUNT(*) FROM loyalty_device_passkey WHERE hotel_id = ? AND wallet_id = ?
                """, Integer.class, hotelId, walletId);
        return count != null && count > 0;
    }

    private WalletRow findPhoneWalletForUpdate(String hotelId, String sharedGroupId, String phone) {
        return findPhoneWallet(hotelId, sharedGroupId, phone, true);
    }

    private WalletRow findPhoneWallet(String hotelId, String sharedGroupId, String phone, boolean forUpdate) {
        String lockClause = forUpdate ? " FOR UPDATE" : "";
        List<WalletRow> rows;
        if (sharedGroupId != null && !sharedGroupId.isBlank()) {
            String sql = """
                    SELECT id, hotel_id, shared_group_id, wallet_type, phone_e164, customer_name,
                           public_reward_key, points_balance, locked_points, expires_at
                      FROM loyalty_wallet
                     WHERE (hotel_id = ? OR shared_group_id = ?)
                       AND phone_e164 = ?
                     ORDER BY CASE WHEN hotel_id = ? THEN 0 ELSE 1 END
                     LIMIT 1
                    """ + lockClause;
            rows = jdbc.query(sql, (rs, r) -> mapWallet(rs),
                    hotelId, sharedGroupId, phone, hotelId);
        } else {
            String sql = """
                    SELECT id, hotel_id, shared_group_id, wallet_type, phone_e164, customer_name,
                           public_reward_key, points_balance, locked_points, expires_at
                      FROM loyalty_wallet
                     WHERE hotel_id = ?
                       AND phone_e164 = ?
                     LIMIT 1
                    """ + lockClause;
            rows = jdbc.query(sql, (rs, r) -> mapWallet(rs), hotelId, phone);
        }
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private WalletRow findAnonymousWalletByToken(String hotelId, String token, boolean forUpdate) {
        String sql = """
                SELECT id, hotel_id, shared_group_id, wallet_type, phone_e164, customer_name,
                       public_reward_key, points_balance, locked_points, expires_at
                  FROM loyalty_wallet
                 WHERE hotel_id = ? AND anonymous_token_hash = ?
                """ + (forUpdate ? " FOR UPDATE" : "");
        List<WalletRow> rows = jdbc.query(sql, (rs, r) -> mapWallet(rs), hotelId, sha256(token));
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private WalletRow findWalletByPublicKey(String hotelId, String rewardKey) {
        List<WalletRow> rows = jdbc.query("""
                SELECT id, hotel_id, shared_group_id, wallet_type, phone_e164, customer_name,
                       public_reward_key, points_balance, locked_points, expires_at
                  FROM loyalty_wallet
                 WHERE hotel_id = ? AND public_reward_key = ?
                """, (rs, r) -> mapWallet(rs), hotelId, rewardKey);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private WalletRow findWalletById(String hotelId, String walletId, boolean forUpdate) {
        String sql = """
                SELECT id, hotel_id, shared_group_id, wallet_type, phone_e164, customer_name,
                       public_reward_key, points_balance, locked_points, expires_at
                  FROM loyalty_wallet
                 WHERE hotel_id = ? AND id = ?
                """ + (forUpdate ? " FOR UPDATE" : "");
        List<WalletRow> rows = jdbc.query(sql, (rs, r) -> mapWallet(rs), hotelId, walletId);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private static WalletRow mapWallet(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new WalletRow(
                rs.getString("id"), rs.getString("hotel_id"), rs.getString("shared_group_id"),
                rs.getString("wallet_type"), rs.getString("phone_e164"), rs.getString("customer_name"),
                rs.getString("public_reward_key"), rs.getLong("points_balance"), rs.getLong("locked_points"),
                rs.getTimestamp("expires_at") == null ? null : rs.getTimestamp("expires_at").toInstant());
    }

    private static WhatsAppStatusView mapWaRow(java.sql.ResultSet rs) throws java.sql.SQLException {
        String phone = rs.getString("phone_e164");
        return new WhatsAppStatusView(
                rs.getString("id"), phone, maskPhone(phone), rs.getString("receipt_number"),
                rs.getString("status"), rs.getInt("attempt_count"),
                rs.getTimestamp("last_sent_at") == null ? null : rs.getTimestamp("last_sent_at").toInstant(),
                rs.getString("error_code"));
    }

    private WalletView toWalletView(WalletRow row, Feature5Policy policy) {
        long available = Math.max(0L, row.pointsBalance() - row.lockedPoints());
        return new WalletView(
                row.id(),
                row.walletType(),
                maskPhone(row.phoneE164()),
                row.customerName(),
                row.publicRewardKey(),
                row.pointsBalance(),
                row.lockedPoints(),
                available,
                available * policy.redeemValuePaisePerPoint(),
                row.expiresAt());
    }

    private String insertLedgerTx(String hotelId, String walletId, String orderId, String paymentGroupId,
            String txType, long pointsDelta, long amountPaise, String note, String idempotencyKey) {
        return insertLedgerTx(hotelId, walletId, orderId, paymentGroupId, txType, pointsDelta,
                amountPaise, note, idempotencyKey, "APPLIED");
    }

    private String insertLedgerTx(String hotelId, String walletId, String orderId, String paymentGroupId,
            String txType, long pointsDelta, long amountPaise, String note, String idempotencyKey, String status) {
        String txId = "LT-" + UUID.randomUUID().toString().replace("-", "").substring(0, 14).toUpperCase(Locale.ROOT);
        jdbc.update("""
                INSERT INTO loyalty_transaction
                  (id, hotel_id, wallet_id, order_id, payment_group_id, tx_type, points_delta,
                   amount_paise, status, note, idempotency_key)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, txId, hotelId, walletId, orderId, paymentGroupId, txType, pointsDelta,
                amountPaise, status, note, idempotencyKey);
        return txId;
    }

    private static String generatePublicRewardKey() {
        String suffix = Integer.toString(100000 + RANDOM.nextInt(900000));
        return "URQR-RWD-" + suffix;
    }

    private static String generateReceiptClaimCode(long points) {
        String chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
        StringBuilder code = new StringBuilder();
        for (int i = 0; i < 4; i++) {
            code.append(chars.charAt(RANDOM.nextInt(chars.length())));
        }
        return "URQR-" + Math.max(1L, points) + "-" + code;
    }

    private static String newRandomToken(int bytesLen) {
        byte[] b = new byte[bytesLen];
        RANDOM.nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    private static String sha256(String input) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private static String cleanText(String val) {
        return val == null || val.isBlank() ? null : val.trim();
    }

    private static int intVal(Object raw, int def, int min, int max) {
        if (raw instanceof Number n) {
            return Math.max(min, Math.min(max, n.intValue()));
        }
        return def;
    }

    private static long longVal(Object raw, long def, long min, long max) {
        if (raw instanceof Number n) {
            return Math.max(min, Math.min(max, n.longValue()));
        }
        return def;
    }

    // ─── Records & DTOs ──────────────────────────────────────────────────────

    private record WalletRow(String id, String hotelId, String sharedGroupId, String walletType,
            String phoneE164, String customerName, String publicRewardKey,
            long pointsBalance, long lockedPoints, Instant expiresAt) { }
    private record PasskeyRecord(String id, String walletId, String publicKeySpki, long signCount) { }
    private record ExistingLockRow(String id, long pointsDelta, long amountPaise, String status) { }
    private record ExistingTxRow(String id, String walletId, String txType, long pointsDelta, long amountPaise, String status) { }
    private record ClaimRow(String id, String orderId, long rewardPoints, String status, Instant expiresAt) { }
    private record OtpRow(String id, String phoneE164, String otpHash, int attempts, Instant expiresAt, Instant verifiedAt) { }

    public record Feature5Policy(
            String hotelId,
            String sharedGroupId,
            boolean loyaltyEnabled,
            boolean whatsappReceiptsEnabled,
            String detailsMode,
            int pointsPer100Inr,
            long redeemValuePaisePerPoint,
            long minRedeemPoints,
            int maxRedeemPercent,
            int expiryDays,
            int whatsappMonthlyLimit,
            boolean otpSmsEnabled,
            boolean otpWhatsappEnabled,
            boolean chainShared) {
        public static Feature5Policy defaults(String hotelId) {
            return new Feature5Policy(hotelId, null, true, true, MODE_OPTIONAL, 5, 100L, 10L, 100,
                    365, 5000, true, true, false);
        }
    }

    public record ValidatedGuestDetails(String customerName, String phoneE164, String appliedMode) { }

    public record WalletView(String walletId, String walletType, String maskedPhone, String customerName,
            String publicRewardKey, long pointsBalance, long lockedPoints, long availablePoints,
            long availableValuePaise, Instant expiresAt) { }

    public record AnonymousWalletIssueResult(WalletView wallet, String anonymousToken, boolean passkeyBound) { }
    public record PasskeyRegistrationResult(String walletId, String publicRewardKey, String credentialId, boolean saved) { }
    public record ReceiptClaimCodeView(String claimCode, long rewardPoints, long rewardValuePaise,
            String status, Instant expiresAt) { }
    public record ClaimRedeemResult(WalletView wallet, long creditedPoints, long creditedValuePaise, String anonymousToken) { }
    public record RedemptionLockResult(String walletId, long lockedPoints, long discountPaise, String lockTxId) { }
    public record PaidSettlementResult(WalletView wallet, long pointsEarned, ReceiptClaimCodeView receiptClaimCode) { }
    public record OtpChallengeResponse(String challengeId, String maskedPhone, String channel,
            Instant expiresAt, String devOtpCode) { }
    public record OtpVerifyResponse(String challengeId, boolean verified) { }
    public record AttachOrderResult(String customerName, String maskedPhone, String walletId,
            long loyaltyAppliedPaise, long netPayablePaise) { }
    public record WhatsAppStatusView(String id, String phoneE164, String maskedPhone, String receiptNumber,
            String status, int attemptCount, Instant lastSentAt, String errorCode) { }
}
