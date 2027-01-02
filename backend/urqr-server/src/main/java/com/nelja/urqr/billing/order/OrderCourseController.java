package com.nelja.urqr.billing.order;

import com.nelja.urqr.auth.security.CurrentHotel;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.util.List;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/orders/{orderId}/courses")
@SecurityRequirement(name = "bearerAuth")
@PreAuthorize("hasAnyRole('MANAGER','WAITER')")
public class OrderCourseController {
    private final OrderCourseService courses;
    private final CurrentHotel tenant;

    public OrderCourseController(OrderCourseService courses, CurrentHotel tenant) {
        this.courses = courses;
        this.tenant = tenant;
    }

    @GetMapping
    public List<OrderCourseService.CourseView> list(@AuthenticationPrincipal Jwt jwt,
            @PathVariable String orderId) {
        return courses.list(tenant.hotelId(jwt), tenant.userId(jwt), tenant.role(jwt), orderId);
    }

    @PostMapping("/{courseNumber}/fire")
    public OrderCourseService.CourseView fire(@AuthenticationPrincipal Jwt jwt,
            @PathVariable String orderId, @PathVariable @Min(1) @Max(20) int courseNumber) {
        return courses.fire(tenant.hotelId(jwt), tenant.userId(jwt), tenant.role(jwt), orderId, courseNumber);
    }
}
