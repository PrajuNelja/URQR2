package com.nelja.urqr.customer;

import com.nelja.urqr.auth.security.HotelRlsContext;
import com.nelja.urqr.auth.security.PublicChairTokenService;
import com.nelja.urqr.auth.security.PublicTableTokenService;
import com.nelja.urqr.common.access.LoyaltyAndWhatsAppService;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Public Feature 5 endpoints for Customer QR:
 * Policy lookup, anonymous wallet / WebAuthn passkey cache-clear recovery, 1-time receipt claim QR,
 * redeem OTP (SMS / WhatsApp), and WhatsApp receipt status / resend.
 */
@RestController
@RequestMapping("/api/v1/public/loyalty")
@Transactional
public class LoyaltyPublicController {

    private final LoyaltyAndWhatsAppService loyalty;
    private final PublicTableTokenService tokens;
    private final PublicChairTokenService chairTokens;
    private final HotelRlsContext rls;

    @Autowired
    public LoyaltyPublicController(
            LoyaltyAndWhatsAppService loyalty,
            PublicTableTokenService tokens,
            @Autowired(required = false) PublicChairTokenService chairTokens,
            HotelRlsContext rls) {
        this.loyalty = loyalty;
        this.tokens = tokens;
        this.chairTokens = chairTokens;
        this.rls = rls;
    }

    @GetMapping("/policy")
    @Transactional(readOnly = true)
    @Operation(summary = "Get active Platform Admin Feature 5 policy and mode for a hotel/chair")
    public LoyaltyAndWhatsAppService.Feature5Policy policy(
            @RequestParam(required = false) String hotelCode,
            @RequestParam(required = false) String tableCode,
            @RequestParam(name = "qr_token", required = false) String qrToken,
            @RequestParam(required = false) String chairCode,
            @RequestParam(name = "t", required = false) String chairSecret) {
        String hotelId = resolveHotelId(hotelCode, tableCode, qrToken, chairCode, chairSecret);
        rls.bindHotel(hotelId);
        return loyalty.resolvePolicy(hotelId);
    }

    @PostMapping("/wallet/anonymous")
    @Operation(summary = "Create or restore a zero-details anonymous wallet using local token")
    public LoyaltyAndWhatsAppService.AnonymousWalletIssueResult anonymousWallet(
            @Valid @RequestBody AnonWalletRequest request) {
        String hotelId = resolveHotelId(request.hotelCode(), request.tableCode(), request.qrToken(),
                request.chairCode(), request.chairSecret());
        rls.bindHotel(hotelId);
        return loyalty.getOrCreateAnonymousWallet(hotelId, request.anonymousToken());
    }

    @PostMapping("/wallet/lookup")
    @Operation(summary = "Lookup guest wallet balance by phone or reward key")
    public Map<String, Object> lookupWallet(@Valid @RequestBody WalletLookupRequest request) {
        String hotelId = resolveHotelId(request.hotelCode(), request.tableCode(), request.qrToken(),
                request.chairCode(), request.chairSecret());
        rls.bindHotel(hotelId);
        LoyaltyAndWhatsAppService.WalletView view = loyalty.lookupWallet(hotelId, request.phone(), request.rewardKey());
        return view == null ? Map.of("found", false) : Map.of("found", true, "wallet", view);
    }

    @PostMapping("/passkey/register")
    @Operation(summary = "1-Tap Save Rewards: bind a WebAuthn device passkey so rewards survive full browser wipe")
    public LoyaltyAndWhatsAppService.PasskeyRegistrationResult registerPasskey(
            @Valid @RequestBody PasskeyRegisterRequest request) {
        String hotelId = resolveHotelId(request.hotelCode(), request.tableCode(), request.qrToken(),
                request.chairCode(), request.chairSecret());
        rls.bindHotel(hotelId);
        return loyalty.registerDevicePasskey(hotelId, request.walletId(),
                request.credentialId(), request.publicKeySpki(), request.deviceLabel());
    }

    @PostMapping("/passkey/restore")
    @Operation(summary = "Restore an anonymous wallet via WebAuthn device passkey signature after cache wipe")
    public LoyaltyAndWhatsAppService.AnonymousWalletIssueResult restorePasskey(
            @Valid @RequestBody PasskeyRestoreRequest request) {
        String hotelId = resolveHotelId(request.hotelCode(), request.tableCode(), request.qrToken(),
                request.chairCode(), request.chairSecret());
        rls.bindHotel(hotelId);
        return loyalty.verifyAndRestorePasskey(hotelId, request.credentialId(),
                request.challenge(), request.authenticatorData(), request.clientDataJson(), request.signature());
    }

    @PostMapping("/claim-code")
    @Operation(summary = "Claim a printed or PDF 1-time receipt reward QR code")
    public LoyaltyAndWhatsAppService.ClaimRedeemResult claimReceiptCode(
            @Valid @RequestBody ClaimCodeRequest request) {
        String hotelId = resolveHotelId(request.hotelCode(), request.tableCode(), request.qrToken(),
                request.chairCode(), request.chairSecret());
        rls.bindHotel(hotelId);
        return loyalty.claimReceiptRewardCode(hotelId, request.claimCode(),
                request.walletId(), request.phone(), request.anonymousToken());
    }

    @PostMapping("/wallet/merge-phone")
    @Operation(summary = "Upgrade an anonymous wallet into a phone-backed wallet")
    public LoyaltyAndWhatsAppService.WalletView mergePhone(@Valid @RequestBody MergePhoneRequest request) {
        String hotelId = resolveHotelId(request.hotelCode(), request.tableCode(), request.qrToken(),
                request.chairCode(), request.chairSecret());
        rls.bindHotel(hotelId);
        return loyalty.mergeAnonymousIntoPhoneWallet(hotelId, request.walletId(), request.phone(), request.customerName());
    }

    @PostMapping("/otp/send")
    @Operation(summary = "Send OTP (SMS or WhatsApp over Wi-Fi) required strictly for phone point redemption")
    public LoyaltyAndWhatsAppService.OtpChallengeResponse sendOtp(
            @Valid @RequestBody OtpSendRequest request,
            HttpServletRequest httpRequest) {
        String hotelId = resolveHotelId(request.hotelCode(), request.tableCode(), request.qrToken(),
                request.chairCode(), request.chairSecret());
        rls.bindHotel(hotelId);
        String clientIp = httpRequest == null ? null : httpRequest.getRemoteAddr();
        return loyalty.sendRedeemOtp(hotelId, request.phone(), request.channel(), clientIp);
    }

    @PostMapping("/otp/verify")
    @Operation(summary = "Verify 6-digit OTP before redeeming saved phone loyalty points")
    public LoyaltyAndWhatsAppService.OtpVerifyResponse verifyOtp(@Valid @RequestBody OtpVerifyRequest request) {
        String hotelId = resolveHotelId(request.hotelCode(), request.tableCode(), request.qrToken(),
                request.chairCode(), request.chairSecret());
        rls.bindHotel(hotelId);
        return loyalty.verifyRedeemOtp(hotelId, request.challengeId(), request.phone(), request.otpCode());
    }

    @GetMapping("/whatsapp/status")
    @Transactional(readOnly = true)
    @Operation(summary = "Get WhatsApp digital receipt delivery status for a tracked order")
    public Map<String, Object> whatsappStatus(
            @RequestParam String orderId,
            @RequestParam("token") String trackingToken,
            @RequestParam(required = false) String paymentGroupId) {
        String hotelId = tokens.verifyOrderTrackingToken(orderId, trackingToken);
        rls.bindHotel(hotelId);
        var view = loyalty.getWhatsAppStatus(hotelId, orderId, paymentGroupId);
        return view == null ? Map.of("queued", false) : Map.of("queued", true, "delivery", view);
    }

    @PostMapping("/whatsapp/resend")
    @Operation(summary = "Resend WhatsApp receipt (enforces 60s cooldown) or correct typo phone number")
    public LoyaltyAndWhatsAppService.WhatsAppStatusView resendWhatsApp(
            @RequestParam String orderId,
            @RequestParam("token") String trackingToken,
            @Valid @RequestBody ResendWhatsAppRequest request) {
        String hotelId = tokens.verifyOrderTrackingToken(orderId, trackingToken);
        rls.bindHotel(hotelId);
        return loyalty.resendWhatsAppReceipt(hotelId, orderId, request.paymentGroupId(), request.phone());
    }

    @PostMapping("/attach-order")
    @Operation(summary = "Attach verified guest Name/Phone/Loyalty Wallet and optional post-tax point redemption onto open full-bill order(s)")
    public LoyaltyAndWhatsAppService.AttachOrderResult attachOrder(
            @Valid @RequestBody AttachOrderRequest request) {
        String hotelId = null;
        java.util.List<String> orderIds = new java.util.ArrayList<>(request.orders().size());
        for (AttachOrderRef ref : request.orders()) {
            String verifiedHotel = tokens.verifyOrderTrackingToken(ref.orderId(), ref.trackingToken());
            if (hotelId == null) {
                hotelId = verifiedHotel;
            } else if (!hotelId.equals(verifiedHotel)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "All selected orders must belong to the same hotel");
            }
            orderIds.add(ref.orderId());
        }
        rls.bindHotel(hotelId);
        return loyalty.attachGuestAndRedeemToOrders(
                hotelId,
                orderIds,
                request.customerName(),
                request.customerPhone(),
                request.walletId(),
                request.anonymousToken(),
                request.redeemDiscountPaise() == null ? 0L : request.redeemDiscountPaise(),
                request.otpChallengeId());
    }

    private String resolveHotelId(String hotelCode, String tableCode, String qrToken,
            String chairCode, String chairSecret) {
        if (chairCode != null && !chairCode.isBlank()) {
            if (chairTokens == null) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Chair QR tokens unavailable");
            }
            return chairTokens.resolveChair(chairCode, chairSecret).hotelId();
        }
        if (hotelCode != null && !hotelCode.isBlank() && tableCode != null && !tableCode.isBlank()) {
            return tokens.resolveTable(hotelCode, tableCode, qrToken).hotelId();
        }
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Chair or table QR scope is required");
    }

    public record AnonWalletRequest(String hotelCode, String tableCode, String qrToken,
            String chairCode, String chairSecret, String anonymousToken) { }
    public record WalletLookupRequest(String hotelCode, String tableCode, String qrToken,
            String chairCode, String chairSecret, String phone, String rewardKey) { }
    public record PasskeyRegisterRequest(String hotelCode, String tableCode, String qrToken,
            String chairCode, String chairSecret, @NotBlank String walletId,
            @NotBlank String credentialId, @NotBlank String publicKeySpki, @Size(max = 120) String deviceLabel) { }
    public record PasskeyRestoreRequest(String hotelCode, String tableCode, String qrToken,
            String chairCode, String chairSecret, @NotBlank String credentialId,
            String challenge, @NotBlank String authenticatorData, @NotBlank String clientDataJson,
            @NotBlank String signature) { }
    public record ClaimCodeRequest(String hotelCode, String tableCode, String qrToken,
            String chairCode, String chairSecret, @NotBlank String claimCode,
            String walletId, String phone, String anonymousToken) { }
    public record MergePhoneRequest(String hotelCode, String tableCode, String qrToken,
            String chairCode, String chairSecret, @NotBlank String walletId,
            @NotBlank String phone, @Size(max = 120) String customerName) { }
    public record OtpSendRequest(String hotelCode, String tableCode, String qrToken,
            String chairCode, String chairSecret, @NotBlank String phone, String channel) { }
    public record OtpVerifyRequest(String hotelCode, String tableCode, String qrToken,
            String chairCode, String chairSecret, @NotBlank String challengeId,
            @NotBlank String phone, @NotBlank String otpCode) { }
    public record AttachOrderRef(@NotBlank String orderId, @NotBlank String trackingToken) { }
    public record AttachOrderRequest(
            @jakarta.validation.constraints.NotEmpty @jakarta.validation.constraints.Size(max = 20)
            java.util.List<@Valid AttachOrderRef> orders,
            @Size(max = 120) String customerName,
            @Size(max = 32) String customerPhone,
            String walletId,
            String anonymousToken,
            Long redeemDiscountPaise,
            String otpChallengeId) { }
    public record ResendWhatsAppRequest(String paymentGroupId, String phone) { }
}
