package com.nelja.urqr.common.access;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nelja.urqr.common.access.LoyaltyAndWhatsAppService.Feature5Policy;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.web.server.ResponseStatusException;

class LoyaltyAndWhatsAppServiceTest {

    private static final String HOTEL_ID = "hotel-f5";
    private JdbcTemplate jdbc;
    private LoyaltyAndWhatsAppService service;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        service = new LoyaltyAndWhatsAppService(jdbc, new ObjectMapper(), true);
    }

    @Test
    void enforcesPlatformDetailsModesAndPhoneNormalization() {
        assertEquals("+919876543210", LoyaltyAndWhatsAppService.normalizePhoneE164("98765-43210"));
        assertEquals("+919876543210", LoyaltyAndWhatsAppService.normalizePhoneE164("09876543210"));
        assertNull(LoyaltyAndWhatsAppService.normalizePhoneE164("12345"));
        assertEquals("+91 ••••• 3210", LoyaltyAndWhatsAppService.maskPhone("+919876543210"));

        // REQUIRED_DETAILS rejects missing name or phone
        mockPolicy(LoyaltyAndWhatsAppService.MODE_REQUIRED, true, true);
        ResponseStatusException missingName = assertThrows(ResponseStatusException.class,
                () -> service.validateGuestDetails(HOTEL_ID, "", "+919876543210"));
        assertEquals(HttpStatus.BAD_REQUEST, missingName.getStatusCode());
        assertTrue(missingName.getReason().contains("GUEST_NAME_REQUIRED"));

        ResponseStatusException missingPhone = assertThrows(ResponseStatusException.class,
                () -> service.validateGuestDetails(HOTEL_ID, "Aarav", ""));
        assertEquals(HttpStatus.BAD_REQUEST, missingPhone.getStatusCode());
        assertTrue(missingPhone.getReason().contains("GUEST_PHONE_REQUIRED"));

        // OPTIONAL_DETAILS allows skip when both blank, validates malformed phone
        mockPolicy(LoyaltyAndWhatsAppService.MODE_OPTIONAL, true, true);
        var skipped = service.validateGuestDetails(HOTEL_ID, null, null);
        assertEquals(LoyaltyAndWhatsAppService.MODE_OPTIONAL, skipped.appliedMode());
        assertNull(skipped.phoneE164());
        assertThrows(ResponseStatusException.class,
                () -> service.validateGuestDetails(HOTEL_ID, "Aarav", "abc"));

        // NO_DETAILS_ANONYMOUS strips any accidental name/phone fields cleanly
        mockPolicy(LoyaltyAndWhatsAppService.MODE_NO_DETAILS, true, true);
        var anon = service.validateGuestDetails(HOTEL_ID, "Aarav", "+919876543210");
        assertEquals(LoyaltyAndWhatsAppService.MODE_NO_DETAILS, anon.appliedMode());
        assertNull(anon.customerName());
        assertNull(anon.phoneE164());
    }

    @Test
    @SuppressWarnings("unchecked")
    void verifiesWebAuthnDevicePasskeySignatureForCacheWipeRecovery() throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair pair = kpg.generateKeyPair();
        String spkiB64 = Base64.getEncoder().encodeToString(pair.getPublic().getEncoded());

        String challenge = "chal-restore-12345";
        String clientJson = "{\"type\":\"webauthn.get\",\"challenge\":\"" + challenge + "\",\"origin\":\"http://localhost:5174\"}";
        byte[] clientDataBytes = clientJson.getBytes(StandardCharsets.UTF_8);
        byte[] authData = new byte[37];
        authData[32] = 0x05; // UP + UV flags

        byte[] clientHash = MessageDigest.getInstance("SHA-256").digest(clientDataBytes);
        byte[] signedPayload = new byte[authData.length + clientHash.length];
        System.arraycopy(authData, 0, signedPayload, 0, authData.length);
        System.arraycopy(clientHash, 0, signedPayload, authData.length, clientHash.length);

        Signature sig = Signature.getInstance("SHA256withECDSA");
        sig.initSign(pair.getPrivate());
        sig.update(signedPayload);
        byte[] derSig = sig.sign();

        mockPolicy(LoyaltyAndWhatsAppService.MODE_NO_DETAILS, true, true);
        when(jdbc.query(contains("FROM loyalty_device_passkey"), any(RowMapper.class), any(), any()))
                .thenAnswer(inv -> {
                    RowMapper<?> rm = inv.getArgument(1);
                    java.sql.ResultSet rs = mock(java.sql.ResultSet.class);
                    when(rs.getString("id")).thenReturn("LPK-1");
                    when(rs.getString("wallet_id")).thenReturn("LW-ANON1");
                    when(rs.getString("public_key_spki")).thenReturn(spkiB64);
                    when(rs.getLong("sign_count")).thenReturn(1L);
                    return List.of(rm.mapRow(rs, 0));
                });
        mockWalletLookup("LW-ANON1", "ANONYMOUS", null, 120L, 0L);

        var restored = service.verifyAndRestorePasskey(
                HOTEL_ID,
                "cred-1",
                challenge,
                Base64.getEncoder().encodeToString(authData),
                Base64.getEncoder().encodeToString(clientDataBytes),
                Base64.getEncoder().encodeToString(derSig));
        assertTrue(restored.passkeyBound());
        assertEquals("LW-ANON1", restored.wallet().walletId());
        assertEquals(120L, restored.wallet().pointsBalance());

        // Tampered challenge must fail 401
        ResponseStatusException badSig = assertThrows(ResponseStatusException.class,
                () -> service.verifyAndRestorePasskey(
                        HOTEL_ID,
                        "cred-1",
                        "tampered-challenge",
                        Base64.getEncoder().encodeToString(authData),
                        Base64.getEncoder().encodeToString(clientDataBytes),
                        Base64.getEncoder().encodeToString(derSig)));
        assertEquals(HttpStatus.UNAUTHORIZED, badSig.getStatusCode());
    }

    @Test
    @SuppressWarnings("unchecked")
    void enforcesRedeemOtpRateLimitAndWhatsAppResendCooldown() {
        mockPolicy(LoyaltyAndWhatsAppService.MODE_OPTIONAL, true, true);
        when(jdbc.queryForObject(contains("phone_e164 = ? AND created_at >="), any(Class.class), any(), any(), any()))
                .thenReturn(3);
        ResponseStatusException rateLimited = assertThrows(ResponseStatusException.class,
                () -> service.sendRedeemOtp(HOTEL_ID, "+919876543210", "WHATSAPP", "127.0.0.1"));
        assertEquals(HttpStatus.TOO_MANY_REQUESTS, rateLimited.getStatusCode());

        // Cooldown guard on WhatsApp resend (within 60s)
        when(jdbc.query(contains("FROM whatsapp_receipt_delivery"), any(RowMapper.class), any(), any(), any()))
                .thenAnswer(inv -> {
                    RowMapper<?> rm = inv.getArgument(1);
                    java.sql.ResultSet rs = mock(java.sql.ResultSet.class);
                    when(rs.getString("id")).thenReturn("WAD-1");
                    when(rs.getString("phone_e164")).thenReturn("+919876543210");
                    when(rs.getString("receipt_number")).thenReturn("RCP-101");
                    when(rs.getString("status")).thenReturn("SENT");
                    when(rs.getInt("attempt_count")).thenReturn(1);
                    when(rs.getTimestamp("last_sent_at")).thenReturn(Timestamp.from(Instant.now().minusSeconds(15)));
                    when(rs.getString("error_code")).thenReturn(null);
                    return List.of(rm.mapRow(rs, 0));
                });
        ResponseStatusException cooldown = assertThrows(ResponseStatusException.class,
                () -> service.resendWhatsAppReceipt(HOTEL_ID, "ORD-1", null, null));
        assertEquals(HttpStatus.TOO_MANY_REQUESTS, cooldown.getStatusCode());
    }

    @Test
    @SuppressWarnings("unchecked")
    void attachesGuestDetailsAndLocksPostTaxFullBillPointsAtomically() {
        mockPolicy(LoyaltyAndWhatsAppService.MODE_OPTIONAL, true, true);
        mockWalletLookup("LW-ANON-9", "ANONYMOUS", null, 80L, 0L);

        Map<String, Object> primaryOrder = new java.util.HashMap<>();
        primaryOrder.put("id", "ORD-FULL-1");
        primaryOrder.put("grand_total", new java.math.BigDecimal("250.00"));
        primaryOrder.put("loyalty_applied_paise", 0L);
        primaryOrder.put("loyalty_wallet_id", null);
        primaryOrder.put("status", "OPEN");
        primaryOrder.put("payment_status", "UNPAID");
        primaryOrder.put("customer_name", null);
        primaryOrder.put("customer_phone", null);
        when(jdbc.queryForList(contains("FROM pos_order"), anyString(), anyString()))
                .thenReturn(List.of(primaryOrder));
        when(jdbc.queryForList(contains("SELECT grand_total FROM pos_order"), eq(java.math.BigDecimal.class),
                anyString(), anyString()))
                .thenReturn(List.of(new java.math.BigDecimal("250.00")));
        when(jdbc.query(contains("FROM loyalty_transaction"), any(RowMapper.class), anyString(), anyString()))
                .thenReturn(List.of());
        when(jdbc.update(contains("UPDATE loyalty_wallet"), any(), anyString(), anyString(), any()))
                .thenReturn(1);

        var res = service.attachGuestAndRedeemToOrders(
                HOTEL_ID,
                List.of("ORD-FULL-1"),
                "Shiva",
                null,
                "LW-ANON-9",
                null,
                5000L,
                null);
        assertEquals("LW-ANON-9", res.walletId());
        assertEquals(5000L, res.loyaltyAppliedPaise());
        assertEquals(20000L, res.netPayablePaise());
    }

    @SuppressWarnings("unchecked")
    private void mockPolicy(String mode, boolean loyaltyEnabled, boolean waEnabled) {
        String json = String.format("{\"loyaltyEnabled\":%s,\"whatsappReceiptsEnabled\":%s}", loyaltyEnabled, waEnabled);
        when(jdbc.query(contains("FROM hotel"), any(RowMapper.class), anyString()))
                .thenAnswer(inv -> {
                    RowMapper<Feature5Policy> rm = inv.getArgument(1);
                    java.sql.ResultSet rs = mock(java.sql.ResultSet.class);
                    when(rs.getString("id")).thenReturn(HOTEL_ID);
                    when(rs.getString("hotel_group_id")).thenReturn(null);
                    when(rs.getString("loyalty_customer_details_mode")).thenReturn(mode);
                    when(rs.getString("details")).thenReturn(json);
                    return List.of(rm.mapRow(rs, 0));
                });
    }

    @SuppressWarnings("unchecked")
    private void mockWalletLookup(String walletId, String walletType, String phone, long balance, long locked) {
        when(jdbc.query(contains("FROM loyalty_wallet"), any(RowMapper.class), any(), any()))
                .thenAnswer(inv -> {
                    RowMapper<?> rm = inv.getArgument(1);
                    java.sql.ResultSet rs = mock(java.sql.ResultSet.class);
                    when(rs.getString("id")).thenReturn(walletId);
                    when(rs.getString("hotel_id")).thenReturn(HOTEL_ID);
                    when(rs.getString("shared_group_id")).thenReturn(null);
                    when(rs.getString("wallet_type")).thenReturn(walletType);
                    when(rs.getString("phone_e164")).thenReturn(phone);
                    when(rs.getString("customer_name")).thenReturn(null);
                    when(rs.getString("public_reward_key")).thenReturn("URQR-RWD-123456");
                    when(rs.getLong("points_balance")).thenReturn(balance);
                    when(rs.getLong("locked_points")).thenReturn(locked);
                    when(rs.getTimestamp("expires_at")).thenReturn(Timestamp.from(Instant.now().plusSeconds(86400)));
                    return List.of(rm.mapRow(rs, 0));
                });
    }
}
