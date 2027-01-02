package com.nelja.urqr.billing.receipt;

import com.nelja.urqr.auth.security.CurrentHotel;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/orders/{orderId}/debit-notes")
@SecurityRequirement(name = "bearerAuth")
@PreAuthorize("hasRole('MANAGER')")
public class TaxDebitNoteController {
    private final TaxDebitNoteService debitNotes;
    private final CurrentHotel tenant;

    public TaxDebitNoteController(TaxDebitNoteService debitNotes, CurrentHotel tenant) {
        this.debitNotes = debitNotes;
        this.tenant = tenant;
    }

    @PostMapping
    public ResponseEntity<TaxDebitNoteService.DebitNoteView> create(@AuthenticationPrincipal Jwt jwt,
            @PathVariable String orderId, @Valid @RequestBody DebitNoteRequest request) {
        TaxDebitNoteService.DebitNoteView note = debitNotes.create(tenant.hotelId(jwt), tenant.userId(jwt), orderId,
                new TaxDebitNoteService.DebitNoteInput(request.correctionKey(), request.taxableAdjustment(),
                        request.cgstAdjustment(), request.sgstAdjustment(), request.igstAdjustment(),
                        request.vatAdjustment(), request.reason()));
        return ResponseEntity.status(note.created() ? HttpStatus.CREATED : HttpStatus.OK).body(note);
    }

    public record DebitNoteRequest(
            @NotBlank @Size(max = 40) @Pattern(regexp = "[A-Za-z0-9_-]{1,40}") String correctionKey,
            @NotNull @DecimalMin("0.00") @Digits(integer = 10, fraction = 2) BigDecimal taxableAdjustment,
            @NotNull @DecimalMin("0.00") @Digits(integer = 10, fraction = 2) BigDecimal cgstAdjustment,
            @NotNull @DecimalMin("0.00") @Digits(integer = 10, fraction = 2) BigDecimal sgstAdjustment,
            @NotNull @DecimalMin("0.00") @Digits(integer = 10, fraction = 2) BigDecimal igstAdjustment,
            @NotNull @DecimalMin("0.00") @Digits(integer = 10, fraction = 2) BigDecimal vatAdjustment,
            @NotBlank @Size(max = 500) String reason) { }
}
