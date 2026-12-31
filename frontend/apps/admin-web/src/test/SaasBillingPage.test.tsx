// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { SaasBillingPage } from "../pages/SaasBillingPage";
import { useAdminAuthStore } from "../stores/adminAuthStore";

const publishedPlan = {
  planCode: "STARTER",
  displayName: "Starter",
  description: "One outlet",
  monthlyPricePaise: 123400,
  annualPricePaise: 1200000,
  maxHotels: 3,
  maxActiveChairsPerHotel: 15,
  maxActiveStationsPerHotel: 6,
  trialDays: 14,
  enabledModules: ["CUSTOMER_QR", "MANAGER_POS"],
  razorpayMonthlyPlanId: null,
  razorpayAnnualPlanId: null,
  published: true,
  razorpayConfigured: false,
  manualPlanActivationEnabled: true,
};

const emptyBilling = {
  hotelGroupId: "HG-1",
  groupName: "Grand Horizon",
  billingProfile: null,
  subscription: null,
  hotelQuotas: [{
    hotelId: "HOTEL-1",
    hotelName: "Grand Horizon Main",
    hotelStatus: "ACTIVE",
    activeChairs: 8,
    chairAllowance: null,
    softLockedChairs: 0,
    quotaMultiplier: 1,
  }],
  invoices: [],
  dueNotices: [],
  totalActiveChairs: 8,
  gstRateBasisPoints: 1800,
  sacCode: "998314",
};

const server = setupServer();

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SaasBillingPage />
    </QueryClientProvider>,
  );
}

describe("SaaS owner plan activation flow", () => {
  beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
  beforeEach(() => {
    localStorage.clear();
    useAdminAuthStore.getState().clearAuth();
    useAdminAuthStore.getState().setAuth({
      accessToken: "owner-test-token",
      role: "PROPERTY_ADMIN",
      username: "owner@grandhorizon.example",
      hotelGroupId: "HG-1",
    });
  });
  afterEach(() => {
    cleanup();
    server.resetHandlers();
    useAdminAuthStore.getState().clearAuth();
    localStorage.clear();
  });
  afterAll(() => server.close());

  it("lists published plans and submits the selected interval for platform approval", async () => {
    let requested = false;
    let activationBody: unknown;
    server.use(
      http.get("*/api/v1/property-admin/billing", () => HttpResponse.json(requested ? {
        ...emptyBilling,
        latestPlanActivationRequest: {
          requestId: "request-1", hotelGroupId: "HG-1", groupName: "Grand Horizon",
          requestedBy: "owner-user-1", createdAt: "2026-12-31T12:00:00Z", planCode: "STARTER",
          planName: "Starter", billingInterval: "ANNUAL", status: "PENDING_ADMIN_APPROVAL",
          decisionNote: null,
          selectedHotels: [{ hotelId: "HOTEL-1", hotelName: "Grand Horizon Main", stations: [] }],
        },
      } : emptyBilling)),
      http.get("*/api/v1/property-admin/billing/plans", () => HttpResponse.json([publishedPlan])),
      http.post("*/api/v1/property-admin/billing/activation-requests", async ({ request }) => {
        activationBody = await request.json();
        requested = true;
        return HttpResponse.json({
          requestId: "request-1", hotelGroupId: "HG-1", groupName: "Grand Horizon",
          requestedBy: "owner-user-1", createdAt: "2026-12-31T12:00:00Z",
          planCode: "STARTER",
          planName: "Starter",
          billingInterval: "ANNUAL",
          status: "PENDING_ADMIN_APPROVAL",
          decisionNote: null,
          selectedHotels: [{ hotelId: "HOTEL-1", hotelName: "Grand Horizon Main", stations: [] }],
        });
      }),
    );

    renderPage();
    expect(await screen.findByText("Starter")).toBeTruthy();
    expect(screen.getByText(/does not collect payment or activate a plan/i)).toBeTruthy();
    expect(screen.getByText(/Razorpay checkout is unavailable/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Annual" }));
    fireEvent.change(screen.getByLabelText("Confirm with property owner password"), {
      target: { value: "owner-test-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Request test activation" }));

    await waitFor(() => {
      expect(activationBody).toEqual({
        password: "owner-test-password",
        planCode: "STARTER",
        billingInterval: "ANNUAL",
        hotelSelections: [{ hotelId: "HOTEL-1", stationCodes: [] }],
      });
      expect(screen.getByText(/Starter request sent to the platform administrator/i)).toBeTruthy();
      expect(screen.getByText("PENDING ADMIN APPROVAL")).toBeTruthy();
    });
  });

  it("saves billing details, shows a pre-expiry reminder, and opens the paid checkout link", async () => {
    let profile: Record<string, unknown> | null = null;
    let checkoutBody: Record<string, unknown> | null = null;
    const checkoutPlan = {
      ...publishedPlan,
      razorpayMonthlyPlanId: "plan_monthly_test",
      razorpayConfigured: true,
    };
    server.use(
      http.get("*/api/v1/property-admin/billing", () => HttpResponse.json({
        ...emptyBilling,
        billingProfile: profile ? { ...profile, providerCustomerId: "cust_test" } : null,
        dueNotices: [{
          id: "notice-trial-1", stage: "T1D", dueAt: "2026-12-31T12:00:00Z",
          displayedAt: null, deliveryStatus: "QUEUED",
        }],
      })),
      http.get("*/api/v1/property-admin/billing/plans", () => HttpResponse.json([checkoutPlan])),
      http.put("*/api/v1/property-admin/billing/profile", async ({ request }) => {
        profile = await request.json() as Record<string, unknown>;
        return HttpResponse.json({ ...profile, providerCustomerId: "cust_test" });
      }),
      http.post("*/api/v1/property-admin/billing/checkout", async ({ request }) => {
        checkoutBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          checkoutUrl: "https://checkout.razorpay.com/test/subscription",
          status: "TRIALING",
          planCode: "STARTER",
          billingInterval: "MONTHLY",
          trialEndsAt: "2027-01-14T12:00:00Z",
        });
      }),
      http.post("*/api/v1/property-admin/billing/notices/notice-trial-1/read", () => HttpResponse.json({})),
    );

    renderPage();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Your trial ends tomorrow"));
    fireEvent.change(screen.getByLabelText("Legal name"), { target: { value: "Grand Horizon Pvt Ltd" } });
    fireEvent.change(screen.getByLabelText("Billing email"), { target: { value: "billing@grandhorizon.example" } });
    fireEvent.change(screen.getByLabelText("Phone (E.164)"), { target: { value: "+919876543210" } });
    fireEvent.click(screen.getByRole("button", { name: "Save billing details" }));
    await waitFor(() => expect(profile).toMatchObject({
      legalName: "Grand Horizon Pvt Ltd",
      billingEmail: "billing@grandhorizon.example",
      phoneE164: "+919876543210",
    }));
    fireEvent.change(screen.getByLabelText("Confirm with property owner password"), {
      target: { value: "owner-test-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue to paid activation" }));
    await waitFor(() => {
      expect(checkoutBody).toEqual({
        password: "owner-test-password",
        planCode: "STARTER",
        billingInterval: "MONTHLY",
        startTrial: true,
      });
      expect(screen.getByRole("link", { name: "Continue to Razorpay" }).getAttribute("href"))
        .toBe("https://checkout.razorpay.com/test/subscription");
      expect(screen.getByText(/Trial started/)).toBeTruthy();
      expect(screen.getByText(/6 active kitchen stations per hotel/)).toBeTruthy();
    });
  });

  it("keeps activation disabled when local testing mode is off", async () => {
    server.use(
      http.get("*/api/v1/property-admin/billing", () => HttpResponse.json(emptyBilling)),
      http.get("*/api/v1/property-admin/billing/plans", () => HttpResponse.json([{
        ...publishedPlan,
        manualPlanActivationEnabled: false,
      }])),
    );

    renderPage();
    const button = await screen.findByRole("button", { name: "Request test activation" });
    expect(button).toBeDisabled();
    expect(screen.getByText("Plan activation is not enabled in this environment.")).toBeTruthy();
  });

  it("shows the published hotel package catalog without an unavailable annual interval", async () => {
    const packageNames = [
      "Customer QR, Menu Display, Rating",
      "Custom",
      "Waiter",
      "Manager",
      "Customer and Kitchen",
      "Kitchen and Manager",
      "Customer + Manager",
      "Waiter Mobile and Tablet, Kitchen",
      "Waiter Mobile and Tablet, Manager",
      "Kitchen, Waiter Tablet & Mobile, Manager",
      "Customer, Waiter Mobile & Tablet, Manager",
      "All-In-One Flagship Suite",
    ];
    server.use(
      http.get("*/api/v1/property-admin/billing", () => HttpResponse.json(emptyBilling)),
      http.get("*/api/v1/property-admin/billing/plans", () => HttpResponse.json(
        packageNames.map((displayName, index) => ({
          ...publishedPlan,
          planCode: `PACKAGE_${index + 1}`,
          displayName,
          description: `${displayName} package`,
          monthlyPricePaise: (index + 1) * 100_00,
          annualPricePaise: null,
        })),
      )),
    );

    renderPage();
    for (const name of packageNames) {
      expect(await screen.findByText(name)).toBeTruthy();
    }
    expect(screen.queryByRole("button", { name: "Annual" })).toBeNull();
    expect(screen.getByText(/does not collect payment or activate a plan/i)).toBeTruthy();
    expect(screen.getByText(/Razorpay checkout is unavailable/i)).toBeTruthy();
  });
});
