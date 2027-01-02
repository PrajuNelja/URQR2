package com.nelja.urqr.billing.order;

import com.nelja.urqr.auth.security.CurrentHotel;
import com.nelja.urqr.auth.security.HotelRlsContext;
import com.nelja.urqr.common.access.LoyaltyAndWhatsAppService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.util.Map;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Staff Feature 5 endpoints (POS Billing, Waiter Floor & Order Details WhatsApp tracking/resend).
 */
@RestController
@RequestMapping("/api/v1/loyalty")
@SecurityRequirement(name = "bearerAuth")
@PreAuthorize("hasAnyRole('MANAGER','CASHIER','WAITER','PROPERTY_ADMIN','PLATFORM_ADMIN')")
public class LoyaltyStaffController {

    private final LoyaltyAndWhatsAppService loyalty;
    private final CurrentHotel tenant;
    private final HotelRlsContext rls;

    public LoyaltyStaffController(
            LoyaltyAndWhatsAppService loyalty,
            CurrentHotel tenant,
            HotelRlsContext rls) {
        this.loyalty = loyalty;
        this.tenant = tenant;
        this.rls = rls;
    }

    @GetMapping("/policy")
    @Transactional(readOnly = true)
    @Operation(summary = "Read-only view of Platform Admin loyalty & WhatsApp policy for this hotel")
    public LoyaltyAndWhatsAppService.Feature5Policy policy(@AuthenticationPrincipal Jwt jwt) {
        String hotelId = tenant.hotelId(jwt);
        rls.bindHotel(hotelId);
        return loyalty.resolvePolicy(hotelId);
    }

    @GetMapping("/lookup")
    @Transactional(readOnly = true)
    @Operation(summary = "POS/Waiter lookup of loyalty wallet by mobile or reward key")
    public Map<String, Object> lookup(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(required = false) String phone,
            @RequestParam(required = false) String rewardKey) {
        String hotelId = tenant.hotelId(jwt);
        rls.bindHotel(hotelId);
        var view = loyalty.lookupWallet(hotelId, phone, rewardKey);
        return view == null ? Map.of("found", false) : Map.of("found", true, "wallet", view);
    }

    @PostMapping("/claim-code")
    @Transactional
    @Operation(summary = "Claim a 1-time receipt reward QR code on POS/Waiter")
    public LoyaltyAndWhatsAppService.ClaimRedeemResult claim(
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody StaffClaimRequest request) {
        String hotelId = tenant.hotelId(jwt);
        rls.bindHotel(hotelId);
        return loyalty.claimReceiptRewardCode(hotelId, request.claimCode(),
                request.walletId(), request.phone(), null);
    }

    @GetMapping("/orders/{orderId}/whatsapp")
    @Transactional(readOnly = true)
    @Operation(summary = "Inspect WhatsApp digital receipt delivery status inside POS Order Details")
    public Map<String, Object> orderWhatsAppStatus(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable String orderId) {
        String hotelId = tenant.hotelId(jwt);
        rls.bindHotel(hotelId);
        var status = loyalty.getWhatsAppStatus(hotelId, orderId, null);
        return status == null ? Map.of("queued", false) : Map.of("queued", true, "delivery", status);
    }

    @PostMapping("/orders/{orderId}/whatsapp/resend")
    @Transactional
    @Operation(summary = "Send or resend WhatsApp digital receipt from POS Order Details (60s cooldown)")
    public LoyaltyAndWhatsAppService.WhatsAppStatusView resendOrderWhatsApp(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable String orderId,
            @RequestBody(required = false) StaffResendRequest request) {
        String hotelId = tenant.hotelId(jwt);
        rls.bindHotel(hotelId);
        String phone = request == null ? null : request.phone();
        return loyalty.resendWhatsAppReceipt(hotelId, orderId, null, phone);
    }

    public record StaffClaimRequest(@NotBlank String claimCode, String walletId, String phone) { }
    public record StaffResendRequest(String phone) { }
}
