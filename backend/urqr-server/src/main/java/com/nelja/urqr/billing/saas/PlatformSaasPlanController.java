package com.nelja.urqr.billing.saas;

import com.nelja.urqr.auth.security.CurrentHotel;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Platform-only SaaS price, entitlement, and outlet multiplier administration. */
@RestController
@RequestMapping("/api/v1/platform/saas-plans")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
@SecurityRequirement(name = "bearerAuth")
public class PlatformSaasPlanController {

    private final SaasSubscriptionService billing;
    private final CurrentHotel tenant;

    public PlatformSaasPlanController(SaasSubscriptionService billing, CurrentHotel tenant) {
        this.billing = billing;
        this.tenant = tenant;
    }

    @GetMapping
    @Operation(summary = "List configured SaaS plans, including unpublished drafts")
    public List<SaasSubscriptionService.PlanView> plans() { return billing.platformPlans(); }

    @GetMapping("/{planCode}/impacts")
    @Operation(summary = "List hotels newly over quota after the latest published plan edit")
    public List<SaasSubscriptionService.PlanLimitImpactView> planImpacts(@PathVariable String planCode) {
        return billing.newlyOverLimitHotels(planCode);
    }

    @GetMapping("/activation-requests")
    @Operation(summary = "List pending no-Razorpay plan activation requests")
    public List<SaasSubscriptionService.PlanActivationRequestView> activationRequests() {
        return billing.pendingPlanActivationRequests();
    }

    @GetMapping("/webhook-events/failed")
    @Operation(summary = "List failed Razorpay webhook events for platform administrators")
    public List<SaasSubscriptionService.FailedWebhookEventView> failedWebhookEvents() {
        return billing.failedWebhookEvents();
    }

    @GetMapping("/hotels/{hotelId}/assignment-context")
    @Operation(summary = "Read a hotel's group, subscription, hotels, and active kitchen stations for SaaS plan assignment")
    public SaasSubscriptionService.PlatformPlanAssignmentContext assignmentContext(@PathVariable String hotelId) {
        return billing.platformPlanAssignmentContext(hotelId);
    }

    @PutMapping("/hotels/{hotelId}/assignment")
    @Operation(summary = "Assign a published manual SaaS plan to the inspected hotel's group and selected outlets")
    public SaasSubscriptionService.PlanActivationRequestView assignPlan(@PathVariable String hotelId,
            @Valid @RequestBody PlatformPlanAssignmentRequest request, @AuthenticationPrincipal Jwt jwt) {
        return billing.assignPlanByPlatform(hotelId, tenant.userId(jwt),
                new SaasSubscriptionService.PlanActivationRequestSubmission(request.planCode(),
                        request.billingInterval(), request.hotelSelections()));
    }

    @PutMapping("/activation-requests/{requestId}/approve")
    @Operation(summary = "Approve a test plan request for its selected hotels and stations")
    public SaasSubscriptionService.PlanActivationRequestView approveActivationRequest(
            @PathVariable UUID requestId, @AuthenticationPrincipal Jwt jwt) {
        return billing.approvePlanActivationRequest(requestId, tenant.userId(jwt));
    }

    @PutMapping("/activation-requests/{requestId}/reject")
    @Operation(summary = "Reject a test plan request with a reason")
    public SaasSubscriptionService.PlanActivationRequestView rejectActivationRequest(
            @PathVariable UUID requestId, @Valid @RequestBody PlanActivationRejectionRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        return billing.rejectPlanActivationRequest(requestId, tenant.userId(jwt), request.note());
    }

    @PutMapping("/{planCode}")
    @Operation(summary = "Configure or publish a SaaS plan and its Razorpay billing intervals")
    public SaasSubscriptionService.PlanView configure(@PathVariable String planCode,
            @Valid @RequestBody SaasSubscriptionService.PlanConfigRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        return billing.configurePlan(planCode, request, tenant.userId(jwt));
    }

    @PutMapping("/hotels/{hotelId}/chair-quota")
    @Operation(summary = "Set an outlet-specific multiplier for its plan chair allowance")
    public void setChairQuota(@PathVariable String hotelId,
            @Valid @RequestBody HotelQuotaRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        billing.setHotelQuota(hotelId, request.chairQuotaMultiplier(), tenant.userId(jwt));
    }

    @GetMapping("/hotels/{hotelId}/chair-quota")
    @Operation(summary = "Read an outlet-specific chair quota multiplier")
    public HotelQuotaView chairQuota(@PathVariable String hotelId) {
        return new HotelQuotaView(hotelId, billing.hotelQuotaMultiplier(hotelId));
    }

    public record HotelQuotaRequest(BigDecimal chairQuotaMultiplier) { }
    public record HotelQuotaView(String hotelId, BigDecimal chairQuotaMultiplier) { }
    public record PlatformPlanAssignmentRequest(@NotBlank String planCode, @NotBlank String billingInterval,
            @NotNull List<SaasSubscriptionService.PlanHotelSelectionRequest> hotelSelections) { }
    public record PlanActivationRejectionRequest(@NotBlank String note) { }
}
