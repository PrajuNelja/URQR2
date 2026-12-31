// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "../../../../lib/authStore";
import * as hotelSettingsApi from "../../../../lib/hotelSettingsApi";
import * as catalogApi from "../Billing/catalogApi";
import HotelSettingsPage from "../Settings/HotelSettingsPage";
import OffersManagementPage from "./OffersManagementPage";

describe("OffersManagementPage (/pos/offer) & HotelSettingsPage separation", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    useAuthStore.setState({
      accessToken: "mgr-token",
      refreshToken: "mgr-refresh",
      tenantId: "hotel-uuid-1",
      user: { id: "u-mgr", name: "pos_manager_1", role: "MANAGER" },
    });
    vi.spyOn(hotelSettingsApi, "getHotelSettings").mockResolvedValue({
      hotelId: "hotel-uuid-1",
      cgstRate: 2.5,
      sgstRate: 2.5,
      vatRate: 0,
      receiptHeader: "Welcome",
      receiptFooter: "Thank you",
      selfCheckoutEnabled: true,
      payAtCounterEnabled: true,
      splitBillEnabled: true,
      liveEtaEnabled: true,
      etaTimingMode: "STATION_WISE",
      etaStationDefaults: {},
      combosHappyHourEnabled: true,
      promoRules: {
        happyHours: [
          {
            id: "hh-1",
            name: "Sunset Drinks",
            discountType: "PERCENT",
            discountValue: 20,
            startTime: "16:00",
            endTime: "19:00",
            daysOfWeek: ["MON", "FRI"],
            targetType: "ALL",
            targetIds: [],
            maxQtyPerOrder: null,
            active: true,
          },
        ],
        scheduledMenus: [],
        combos: [],
        coupons: [],
      },
    });
    vi.spyOn(catalogApi, "fetchCategories").mockResolvedValue([
      {
        id: "cat-1",
        name: "Beverages",
        sortOrder: 1,
        active: true,
      },
    ] as never);
    vi.spyOn(catalogApi, "fetchAllItems").mockResolvedValue([
      {
        id: "item-1",
        name: "Fresh Lime Soda",
        price: 50,
        category: "Beverages",
        categoryId: "cat-1",
        available: true,
      },
    ] as never);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    queryClient.clear();
    useAuthStore.getState().clearAuth();
  });

  it("does not render Feature 3 promos inside HotelSettingsPage", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <HotelSettingsPage />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Hotel Taxation/i)).toBeInTheDocument();
    });
    expect(screen.queryByTestId("promo-schedule-settings")).toBeNull();
    expect(screen.queryByTestId("toggle-combos-happy-hour")).toBeNull();
  });

  it("renders dedicated /pos/offer workspace, supports filtering & adding rules, and saves only promo fields", async () => {
    const updateSpy = vi
      .spyOn(hotelSettingsApi, "updateHotelSettings")
      .mockResolvedValue({
        hotelId: "hotel-uuid-1",
        cgstRate: 2.5,
        sgstRate: 2.5,
        vatRate: 0,
        receiptHeader: "Welcome",
        receiptFooter: "Thank you",
        selfCheckoutEnabled: true,
        payAtCounterEnabled: true,
        splitBillEnabled: true,
        liveEtaEnabled: true,
        etaTimingMode: "STATION_WISE",
        etaStationDefaults: {},
        combosHappyHourEnabled: true,
        promoRules: {
          happyHours: [],
          scheduledMenus: [],
          combos: [],
          coupons: [],
        },
      });

    render(
      <QueryClientProvider client={queryClient}>
        <OffersManagementPage />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("pos-offers-management-page")).toBeInTheDocument();
      expect(screen.getByDisplayValue("Sunset Drinks")).toBeInTheDocument();
    });

    // Verify reusable AvailabilityToggle switch & SearchInput
    const masterToggle = screen.getByTestId("toggle-combos-happy-hour");
    expect(masterToggle).toHaveAttribute("role", "switch");
    expect(masterToggle).toHaveAttribute("aria-checked", "true");

    const searchBox = screen.getByLabelText("Search offers, names, codes...");
    fireEvent.change(searchBox, { target: { value: "NoSuchOffer" } });
    expect(screen.getByText(/No matching offers found/i)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Clear search"));
    expect(screen.getByText("Sunset Drinks")).toBeInTheDocument();

    // Verify All tab headers
    expect(screen.getByRole("columnheader", { name: "Offer" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Offer Type" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Discount / Rule" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Window / Pricing" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();

    // Verify Happy Hours tab headers
    fireEvent.click(screen.getByRole("tab", { name: /Happy Hours \(1\)/i }));
    expect(screen.getByRole("columnheader", { name: "Happy Hour Name" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Discount" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Time" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Days" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Applies To" })).toBeInTheDocument();

    // Switch filter pill to Coupons and add a coupon, verifying Coupon headers
    fireEvent.click(screen.getByRole("tab", { name: /Coupons \(0\)/i }));
    expect(screen.queryByTestId("offers-section-happy-hours")).toBeNull();
    expect(screen.getByTestId("offers-section-coupons")).toBeInTheDocument();

    const addCouponBtn = screen.getByTestId("add-coupon-btn");
    expect(addCouponBtn).toHaveTextContent("Add");
    fireEvent.click(addCouponBtn);
    expect(screen.getByTestId("offer-editor-drawer")).toBeInTheDocument();
    expect(screen.getByText(/Customer Cart Promo Preview/i)).toBeInTheDocument();
    expect(screen.getByDisplayValue("SAVE10")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Coupon Code" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Discount" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Min Bill (₹)" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Max Cap (₹)" })).toBeInTheDocument();

    // Save Offers -> sends only combosHappyHourEnabled + promoRules
    fireEvent.click(screen.getByTestId("save-offers-btn"));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });
    const [savedHotelId, savedPatch] = updateSpy.mock.calls[0];
    expect(savedHotelId).toBe("hotel-uuid-1");
    expect(savedPatch.combosHappyHourEnabled).toBe(true);
    expect(savedPatch.promoRules?.happyHours).toHaveLength(1);
    expect(savedPatch.promoRules?.coupons).toHaveLength(1);
    expect(savedPatch.cgstRate).toBeUndefined();
    expect(screen.getByTestId("offers-feedback-banner")).toHaveTextContent(/saved/i);

    // Verify Combo Meals headers when adding a combo
    fireEvent.click(screen.getByRole("tab", { name: /Combo Meals \(0\)/i }));
    fireEvent.click(screen.getByTestId("add-combo-btn"));
    expect(screen.getByRole("columnheader", { name: "Combo Name" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Included Items" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Pricing Rule" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Price (₹)" })).toBeInTheDocument();

    // Verify Dashboard-style pagination renders Previous / page 1 / Next
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    const pageOneBtn = screen.getByRole("button", { name: "1" });
    expect(pageOneBtn).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();

    // Verify Scheduled Menus headers when adding a schedule + drawer AvailabilityToggle
    fireEvent.click(screen.getByRole("tab", { name: /Scheduled Menus \(0\)/i }));
    fireEvent.click(screen.getByTestId("add-schedule-btn"));
    expect(screen.getByRole("columnheader", { name: "Menu Name" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Time" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Days" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Applies To" })).toBeInTheDocument();

    const drawerToggle = screen.getByTestId("drawer-active-toggle");
    expect(drawerToggle).toHaveAttribute("role", "switch");
    expect(drawerToggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(drawerToggle);
    expect(drawerToggle).toHaveAttribute("aria-checked", "false");

    // Verify master toggle persists immediately and displays paused notice when switched off
    fireEvent.click(masterToggle);
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(2);
    });
    expect(masterToggle).toHaveAttribute("aria-checked", "false");
    expect(updateSpy.mock.calls[1][1].combosHappyHourEnabled).toBe(false);
    expect(screen.getByTestId("offers-paused-notice")).toBeInTheDocument();
  });
});
