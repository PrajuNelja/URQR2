package com.nelja.urqr.customer;

import com.nelja.urqr.auth.security.CurrentHotel;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/payments/{paymentId}/refund")
@SecurityRequirement(name = "bearerAuth")
@PreAuthorize("hasRole('MANAGER')")
public class PaymentRefundController {
    private final PaymentRefundService refunds;
    private final CurrentHotel tenant;

    public PaymentRefundController(PaymentRefundService refunds, CurrentHotel tenant) {
        this.refunds = refunds;
        this.tenant = tenant;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public PaymentRefundService.RefundView refund(@AuthenticationPrincipal Jwt jwt,
            @PathVariable String paymentId,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(max = 96) String idempotencyKey,
            @Valid @RequestBody RefundRequest request) {
        String hotelId = tenant.hotelId(jwt);
        PaymentRefundService.RefundView created = refunds.createRequest(hotelId, tenant.userId(jwt), paymentId,
                request.amount(), request.reason(), idempotencyKey);
        return refunds.dispatch(hotelId, created.id());
    }

    public record RefundRequest(@NotNull @DecimalMin("0.01") @Digits(integer = 10, fraction = 2) BigDecimal amount,
            @NotBlank @Size(max = 500) String reason) { }
}
