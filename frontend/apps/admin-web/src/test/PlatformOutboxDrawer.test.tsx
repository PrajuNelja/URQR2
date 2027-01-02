// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PlatformOutboxDrawer } from "../components/platform/PlatformOutboxDrawer";

describe("platform outbox telemetry", () => {
  const server = setupServer();
  let queryClient: QueryClient;

  beforeAll(() => {
    server.listen({ onUnhandledRequest: "error" });
  });

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    server.use(
      http.get("*/api/v1/platform/telemetry", () =>
        HttpResponse.json({
          pendingOutbox: 0,
          failedOutbox: 2,
          deadLetterOutbox: 0,
          oldestPendingAgeSeconds: 91,
          hotelsOnline: 0,
          bridgesOnline: 1,
          bridgesOffline: 0,
          centrifugoStatus: "UP",
          hotelDevices: [],
        }),
      ),
    );
  });

  afterEach(() => {
    cleanup();
    server.resetHandlers();
    queryClient.clear();
  });

  afterAll(() => {
    server.close();
  });

  it("shows oldest age when retryable failed events are queued", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <PlatformOutboxDrawer onClose={() => undefined} />
      </QueryClientProvider>,
    );

    expect(await screen.findByTestId("outbox-oldest-pending-age")).toHaveTextContent(
      "91 seconds",
    );
  });
});
