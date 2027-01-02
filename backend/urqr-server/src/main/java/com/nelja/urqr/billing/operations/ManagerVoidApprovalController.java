package com.nelja.urqr.billing.operations;

import com.nelja.urqr.auth.security.CurrentHotel;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/manager/void-pin")
@SecurityRequirement(name = "bearerAuth")
@PreAuthorize("hasRole('MANAGER')")
public class ManagerVoidApprovalController {
    private final ManagerVoidApprovalService approvals;
    private final CurrentHotel tenant;

    public ManagerVoidApprovalController(ManagerVoidApprovalService approvals, CurrentHotel tenant) {
        this.approvals = approvals;
        this.tenant = tenant;
    }

    @PostMapping
    public ManagerVoidApprovalService.PinSetupResult setPin(@AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody PinRequest request) {
        return approvals.setPin(tenant.hotelId(jwt), tenant.userId(jwt), request.pin(), request.currentPin());
    }

    @PostMapping("/approvals")
    public ManagerVoidApprovalService.ApprovalResult issue(@AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody ApprovalRequest request) {
        return approvals.issue(tenant.hotelId(jwt), tenant.userId(jwt), request.orderId(), request.itemId(),
                request.pin(), request.reason());
    }

    public record PinRequest(@NotBlank @Pattern(regexp = "[0-9]{6}") String pin,
            @Pattern(regexp = "[0-9]{6}") String currentPin) { }

    public record ApprovalRequest(@NotBlank @Size(max = 96) String orderId,
            @NotBlank @Size(max = 96) String itemId,
            @NotBlank @Pattern(regexp = "[0-9]{6}") String pin,
            @NotBlank @Size(max = 500) String reason) { }
}
