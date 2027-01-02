package com.nelja.urqr.analytics;

import com.nelja.urqr.auth.security.CurrentHotel;
import com.nelja.urqr.auth.security.HotelRlsContext;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/reports/accounting-export")
@SecurityRequirement(name = "bearerAuth")
@PreAuthorize("hasAnyRole('MANAGER', 'PROPERTY_ADMIN', 'PLATFORM_ADMIN')")
public class AccountingExportController {
    private final AccountingExportService exports;
    private final CurrentHotel tenant;
    private final HotelRlsContext rls;

    public AccountingExportController(AccountingExportService exports, CurrentHotel tenant, HotelRlsContext rls) {
        this.exports = exports;
        this.tenant = tenant;
        this.rls = rls;
    }

    @GetMapping(produces = "text/csv")
    @Transactional
    public ResponseEntity<String> export(@AuthenticationPrincipal Jwt jwt,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        String hotelId = tenant.hotelId(jwt);
        rls.bindHotel(hotelId);
        AccountingExportService.ExportFile file = exports.export(hotelId, from, to);
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv", java.nio.charset.StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"urqr-accounting-" + from + "-to-" + to + "-"
                                + file.generationId() + ".csv\"")
                .header("X-Export-Generation-ID", file.generationId())
                .header("X-Export-Row-Count", Integer.toString(file.rowCount()))
                .header("X-Export-SHA256", file.sha256())
                .body(file.csv());
    }
}
