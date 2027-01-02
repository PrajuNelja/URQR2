package com.nelja.urqr.billing.saas;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.UUID;
import org.springframework.context.annotation.Primary;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Only the external provider boundary is synthetic. No network calls or real payment keys. */
@Component
@Primary
@Profile("phase-a")
public final class LocalGateway implements SaasBillingGateway {
    @Override public boolean isConfigured() { return !Files.exists(Path.of("no-provider")); }

    @Override public ProviderPlan createPlan(String name, String interval, long amountPaise) {
        return new ProviderPlan("plan_" + UUID.randomUUID());
    }

    @Override public ProviderCustomer createCustomer(String name, String email, String phone, String groupId) {
        return new ProviderCustomer("cust_" + UUID.randomUUID());
    }

    @Override public ProviderSubscription createSubscription(String planId, String customerId, String groupId,
            String operationId, Instant startAt, String interval) {
        if (Files.exists(Path.of("provider-offline"))) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Test provider unavailable");
        }
        return new ProviderSubscription("sub_" + operationId, "https://127.0.0.1:18443/test/" + operationId);
    }

    @Override public void updateSubscription(String subscriptionId, String planId, boolean atCycleEnd) {
        throw new UnsupportedOperationException("Use a signed provider notification in this test");
    }

    @Override public void cancelSubscription(String subscriptionId, boolean atCycleEnd) {
        throw new UnsupportedOperationException("Use a signed provider notification in this test");
    }
}
