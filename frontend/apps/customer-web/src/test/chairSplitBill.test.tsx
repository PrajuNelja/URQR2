// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import axios from "axios";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppRouter } from "../AppRouter";
import * as customerApi from "../lib/customerApi";
import {
  advanceMockOrderStatus,
  createChairSplitShare,
  createPublicOrder,
  CustomerApiError,
  fetchChairSplitAccess,
  fetchPublicMenu,
  fetchPublicOrder,
  resetMockCustomerStore,
  setMockApiModeForTests,
} from "../lib/customerApi";
import { resolveSettledSplitNavigationTarget } from "../lib/selfPayContext";
import { createCustomerQueryClient } from "../lib/queryClient";
import { createCustomerMemoryRouter } from "../lib/router";
import { CHAIR_ROUTE_SENTINEL, useSessionStore } from "../stores/sessionStore";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setMockApiModeForTests(null);
});

function renderAt(initialEntries: string[]) {
  const queryClient = createCustomerQueryClient();
  const router = createCustomerMemoryRouter(initialEntries);
  return render(
    <QueryClientProvider client={queryClient}>
      <AppRouter router={router} />
    </QueryClientProvider>,
  );
}

describe("Chair-Level Split Bill UI & Pay-Only Flow (1.1–1.27)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetMockCustomerStore();
    setMockApiModeForTests(true);
    useSessionStore.getState().clearSession();
  });

  it("keeps Full Bill default on PaymentPage, supports Equal & Item-Unit split UI, and locks claimed units on 409", async () => {
    const menu = await fetchPublicMenu(CHAIR_ROUTE_SENTINEL, "GRHA1", {
      qrToken: "qr-tok-a1",
    });
    const firstItem = menu.items[0];
    const orderRes = await createPublicOrder(
      CHAIR_ROUTE_SENTINEL,
      "GRHA1",
      {
        items: [{ menuItemId: firstItem.id, quantity: 3 }],
      },
      "idem-split-order-1",
      { qrToken: "qr-tok-a1" },
    );
    advanceMockOrderStatus(orderRes.orderId, "SERVED");

    useSessionStore.getState().setChairSession({
      chairCode: "GRHA1",
      qrToken: "qr-tok-a1",
    });
    if (orderRes.chairSessionToken) {
      useSessionStore.getState().setChairSessionToken("GRHA1", orderRes.chairSessionToken);
    }
    useSessionStore.getState().setActiveOrder({
      orderId: orderRes.orderId,
      orderNumber: orderRes.orderNumber,
      trackingToken: orderRes.trackingToken,
      hotelCode: CHAIR_ROUTE_SENTINEL,
      tableCode: "GRHA1",
      createdAt: orderRes.createdAt,
    });

    renderAt([`/order/${orderRes.orderId}/payment?token=${orderRes.trackingToken}`]);

    // Full Bill stays default (preserving existing checkout layout)
    await waitFor(() => {
      expect(screen.getByTestId("payment-bill-mode-toggle")).toBeInTheDocument();
    });
    expect(screen.getByTestId("confirm-payment-btn")).toBeInTheDocument();

    // Switch to Split Bill
    fireEvent.click(screen.getByTestId("payment-mode-split-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("chair-split-bill-panel")).toBeInTheDocument();
    });

    // Equal mode + increment friends 2 -> 3
    fireEvent.click(screen.getByLabelText("Increase split count"));
    await waitFor(() => {
      expect(screen.getByTestId("split-friends-count")).toHaveTextContent("3");
    });

    // Switch to By Items -> 3 expanded units for quantity=3 (Scenario 1.9)
    fireEvent.click(screen.getByTestId("split-mode-tab-item_unit"));
    let firstUnitTestId = "";
    await waitFor(() => {
      const unitLabel = screen.getAllByText(/#1 of 3/)[0];
      const btn = unitLabel.closest("button");
      expect(btn).toBeTruthy();
      firstUnitTestId = btn?.getAttribute("data-testid") ?? "";
      expect(firstUnitTestId).toMatch(/^split-unit-.+-1$/);
    });
    const firstOrderItemId = firstUnitTestId.replace(/^split-unit-/, "").replace(/-1$/, "");

    // Simulate friend claiming unit #1 while UI is open -> should block duplicate claim (1.1)
    await createChairSplitShare({
      chairCode: "GRHA1",
      orderId: orderRes.orderId,
      trackingToken: orderRes.trackingToken,
      idempotencyKey: "friend-claim-u1",
      payload: {
        splitMode: "ITEM_UNIT",
        method: "UPI",
        units: [{ orderItemId: firstOrderItemId, unitIndex: 1 }],
      },
    });

    const unit1Btn = screen.getByTestId(firstUnitTestId);
    fireEvent.click(unit1Btn);
    fireEvent.click(screen.getByTestId("split-pay-share-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("chair-split-action-error")).toHaveTextContent(/already claimed/i);
    });
  });

  it("opens Pay-Only /c/:chairCode/split flow, settles share via UPI dev outcome, and allows Release", async () => {
    const menu = await fetchPublicMenu(CHAIR_ROUTE_SENTINEL, "GRHA2", {
      qrToken: "qr-tok-a2",
    });
    const orderRes = await createPublicOrder(
      CHAIR_ROUTE_SENTINEL,
      "GRHA2",
      {
        items: [{ menuItemId: menu.items[0].id, quantity: 2 }],
      },
      "idem-split-order-2",
      { qrToken: "qr-tok-a2" },
    );
    advanceMockOrderStatus(orderRes.orderId, "SERVED");

    const access = await fetchChairSplitAccess("GRHA2", "qr-tok-a2");
    expect(access.splitAvailable).toBe(true);
    expect(access.splitJoinToken).toBeTruthy();

    renderAt([`/c/GRHA2/split?t=qr-tok-a2&st=${access.splitJoinToken}`]);

    await waitFor(() => {
      expect(screen.getByTestId("chair-split-bill-panel")).toBeInTheDocument();
    });
    expect(screen.getByText(/Pay-Only Pass/i)).toBeInTheDocument();

    // Custom > remaining shows inline guard
    fireEvent.click(screen.getByTestId("split-mode-tab-custom"));
    const customInput = await screen.findByTestId("split-custom-amount-input");
    fireEvent.change(customInput, { target: { value: "99999" } });
    expect(screen.getByText(/cannot exceed remaining chair balance/i)).toBeInTheDocument();

    // Create Equal split share via UPI -> navigates cleanly to /payment/upi with Cancel & Release option
    fireEvent.click(screen.getByTestId("split-mode-tab-equal"));
    await waitFor(() => {
      expect(screen.getByTestId("split-friends-count")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("split-pay-share-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("self-pay-upi-qr-card")).toBeInTheDocument();
      expect(screen.getByTestId("cancel-split-share-upi-btn")).toBeInTheDocument();
    });

    // Complete UPI payment -> navigates back to Pay-Only split board showing Remaining Balance reduced & Paid ✓
    fireEvent.click(screen.getByTestId("complete-upi-payment-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("chair-split-bill-panel")).toBeInTheDocument();
      expect(screen.getByText(/Paid ✓/i)).toBeInTheDocument();
    });

    // While balance remains > ₹0, official Bill button must stay locked (complete-payment gate)
    expect(screen.getByTestId("split-bill-locked-pill")).toBeInTheDocument();
    expect(screen.getByTestId("open-share-thermal-1")).toBeDisabled();

    // Pay remaining share WITHOUT scanner using Pay Remaining Balance button -> completes full bill!
    fireEvent.click(screen.getByTestId("split-pay-remaining-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("self-pay-upi-qr-card")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("complete-upi-payment-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("chair-split-bill-panel")).toBeInTheDocument();
      expect(screen.getByTestId("open-share-thermal-1")).toBeEnabled();
    });

    // Opening per-share thermal bill once fully paid displays only that share's paid amount
    fireEvent.click(screen.getByTestId("open-share-thermal-1"));
    await waitFor(() => {
      expect(screen.getByTestId("split-share-thermal-modal")).toBeInTheDocument();
      expect(screen.getByTestId("receipt-share-label")).toHaveTextContent("SPLIT SHARE #1");
    });
  });

  it("blocks /receipt while PARTIAL/UNPAID, enables only when complete bill paid, and supports WelcomePage Scenario 1.4", async () => {
    const menu = await fetchPublicMenu(CHAIR_ROUTE_SENTINEL, "GRHA3", {
      qrToken: "qr-tok-a3",
    });
    const orderRes = await createPublicOrder(
      CHAIR_ROUTE_SENTINEL,
      "GRHA3",
      {
        items: [{ menuItemId: menu.items[0].id, quantity: 2 }],
      },
      "idem-split-order-3",
      { qrToken: "qr-tok-a3" },
    );
    advanceMockOrderStatus(orderRes.orderId, "SERVED");

    useSessionStore.getState().setChairSession({
      chairCode: "GRHA3",
      qrToken: "qr-tok-a3",
    });
    useSessionStore.getState().setActiveOrder({
      orderId: orderRes.orderId,
      orderNumber: orderRes.orderNumber,
      trackingToken: orderRes.trackingToken,
      hotelCode: CHAIR_ROUTE_SENTINEL,
      tableCode: "GRHA3",
      createdAt: orderRes.createdAt,
    });

    // Visiting /receipt while UNPAID blocks official bill
    const { unmount } = renderAt([`/order/${orderRes.orderId}/receipt?token=${orderRes.trackingToken}`]);
    await waitFor(() => {
      expect(screen.getByTestId("receipt-unpaid-locked-card")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Download/i })).not.toBeInTheDocument();
    unmount();

    // Friend 2 scans physical chair QR -> WelcomePage offers Pay-Only Join & Pay Split Share (Scenario 1.4)
    const access = await fetchChairSplitAccess("GRHA3", "qr-tok-a3");
    expect(access.splitAvailable).toBe(true);
    cleanup();
    useSessionStore.getState().clearSession();
    useSessionStore.getState().setChairSession({
      chairCode: "GRHA3",
      qrToken: "qr-tok-a3",
    });
    vi.spyOn(customerApi, "fetchPublicMenu").mockRejectedValueOnce(
      new CustomerApiError({
        code: "CONFLICT",
        status: 409,
        message: "Chair is occupied, please move to another chair.",
      }),
    );
    renderAt([`/c/GRHA3/welcome?t=qr-tok-a3`]);
    await waitFor(() => {
      expect(screen.getByTestId("customer-chair-occupied-dialog")).toBeInTheDocument();
      expect(screen.getByTestId("join-split-pay-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("join-split-pay-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("chair-split-bill-panel")).toBeInTheDocument();
    });
  });

  it("resolves settled split navigation target across multi-round orders and normalizes blank/null public order receipt fields", async () => {
    const resolvedWithOwnRoundToken = resolveSettledSplitNavigationTarget({
      preferredOrderId: "ord-2",
      preferredTrackingToken: "tok-2",
      allowPreferredToken: false,
      rounds: [
        { orderId: "ord-1", trackingToken: "tok-1" },
        { orderId: "ord-2", trackingToken: "tok-2-new" },
      ],
      settledTrackingToken: "tok-settled-1",
    });
    expect(resolvedWithOwnRoundToken).toEqual({
      orderId: "ord-2",
      trackingToken: "tok-2-new",
    });

    const fallbackToFirstSettledRound = resolveSettledSplitNavigationTarget({
      preferredOrderId: "ord-2",
      preferredTrackingToken: "tok-2",
      allowPreferredToken: false,
      rounds: [{ orderId: "ord-1" }, { orderId: "ord-2" }],
      settledTrackingToken: "tok-settled-1",
    });
    expect(fallbackToFirstSettledRound).toEqual({
      orderId: "ord-1",
      trackingToken: "tok-settled-1",
    });

    const preferredValid = resolveSettledSplitNavigationTarget({
      preferredOrderId: "ord-2",
      preferredTrackingToken: "tok-2",
      allowPreferredToken: true,
      rounds: [
        { orderId: "ord-1", trackingToken: "tok-1" },
        { orderId: "ord-2", trackingToken: "tok-2-new" },
      ],
      settledTrackingToken: "tok-settled-1",
    });
    expect(preferredValid).toEqual({
      orderId: "ord-2",
      trackingToken: "tok-2",
    });

    // Multi-round chair (Order 1 + Order 2): starting split from Order 2 must still open Receipt cleanly
    const menu = await fetchPublicMenu(CHAIR_ROUTE_SENTINEL, "GRHA2", {
      qrToken: "qr-tok-a2",
    });
    const order1 = await createPublicOrder(
      CHAIR_ROUTE_SENTINEL,
      "GRHA2",
      { items: [{ menuItemId: menu.items[0].id, quantity: 1 }] },
      "idem-multi-round-1",
      { qrToken: "qr-tok-a2" },
    );
    useSessionStore.getState().setChairSession({
      chairCode: "GRHA2",
      qrToken: "qr-tok-a2",
    });
    if (order1.chairSessionToken) {
      useSessionStore.getState().setChairSessionToken("GRHA2", order1.chairSessionToken);
    }
    const order2 = await createPublicOrder(
      CHAIR_ROUTE_SENTINEL,
      "GRHA2",
      { items: [{ menuItemId: menu.items[0].id, quantity: 1 }] },
      "idem-multi-round-2",
      { qrToken: "qr-tok-a2" },
    );
    advanceMockOrderStatus(order1.orderId, "SERVED");
    advanceMockOrderStatus(order2.orderId, "SERVED");
    useSessionStore.getState().setActiveOrder({
      orderId: order1.orderId,
      orderNumber: order1.orderNumber,
      trackingToken: order1.trackingToken,
      hotelCode: CHAIR_ROUTE_SENTINEL,
      tableCode: "GRHA2",
      createdAt: order1.createdAt,
    });
    useSessionStore.getState().setActiveOrder({
      orderId: order2.orderId,
      orderNumber: order2.orderNumber,
      trackingToken: order2.trackingToken,
      hotelCode: CHAIR_ROUTE_SENTINEL,
      tableCode: "GRHA2",
      createdAt: order2.createdAt,
    });

    renderAt([`/order/${order2.orderId}/payment?token=${order2.trackingToken}`]);
    await waitFor(() => {
      expect(screen.getByTestId("payment-mode-split-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("payment-mode-split-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("chair-split-bill-panel")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("split-mode-tab-item_unit"));
    await waitFor(() => {
      expect(screen.getAllByTestId(/split-unit-/)).toHaveLength(2);
    });
    const units = screen.getAllByTestId(/split-unit-/);
    fireEvent.click(units[0]);
    fireEvent.click(screen.getByTestId("split-pay-share-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("self-pay-upi-qr-card")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("complete-upi-payment-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("split-pay-remaining-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("split-pay-remaining-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("self-pay-upi-qr-card")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("complete-upi-payment-btn"));
    await waitFor(() => {
      expect(screen.getByRole("link", { name: /View Receipt/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("link", { name: /View Receipt/i }));
    await waitFor(() => {
      expect(screen.getByTestId("receipt-paid-badge")).toBeInTheDocument();
      expect(screen.getByTestId("receipt-split-switcher")).toHaveTextContent(/Share #1 Paid/i);
      expect(screen.getByTestId("receipt-split-switcher")).toHaveTextContent(/Share #2 Paid/i);
      expect(screen.getByRole("button", { name: /Download/i })).toBeInTheDocument();
      expect(screen.queryByText(/Could not load receipt/i)).not.toBeInTheDocument();
    });

    // Blank / null metadata from public order API must normalize without throwing ZodError
    setMockApiModeForTests(false);
    vi.spyOn(axios.Axios.prototype, "request").mockResolvedValueOnce({
      data: {
        orderId: "00000000-0000-4000-8000-000000000999",
        orderNumber: "ORD-GRA202612300999",
        kitchenStatus: "SERVED",
        paymentStatus: "PAID",
        paymentMethod: "UPI",
        subtotalPaise: 10000,
        taxPaise: 500,
        totalPaise: 10500,
        hotelName: "",
        chairCode: "GRHA1",
        tableCode: "",
        tableLabel: null,
        createdAt: "2026-12-30T10:00:00Z",
        items: [
          {
            id: "00000000-0000-4000-8000-000000000998",
            menuItemId: "00000000-0000-4000-8000-000000000997",
            name: "Masala Chai",
            quantity: 1,
            unitPricePaise: 10000,
            lineTotalPaise: 10000,
            kitchenStatus: null,
            basePrepMinutes: 0,
          },
        ],
      },
      status: 200,
      statusText: "OK",
      headers: {},
      config: {} as never,
    });
    const normalized = await fetchPublicOrder("00000000-0000-4000-8000-000000000999", "tok-live-1");
    expect(normalized.tableCode).toBe("GRHA1");
    expect(normalized.tableLabel).toBe("Chair GRHA1");
    expect(normalized.hotelName).toBeUndefined();
    expect(normalized.items[0]?.kitchenStatus).toBeUndefined();
    expect(normalized.items[0]?.basePrepMinutes).toBeNull();
  });

  it("auto-recovers PaymentConfirmedPage when opened with a stale split tracking token (401)", async () => {
    useSessionStore.getState().setChairSession({
      chairCode: "GRHA4",
      qrToken: "qr-tok-a4",
    });

    vi.spyOn(customerApi, "fetchPublicOrder").mockImplementation(
      async (orderId, token) => {
        if (token === "stale-tok") {
          throw new CustomerApiError({
            code: "API_ERROR",
            status: 401,
            message: "Invalid or expired order tracking token",
          });
        }
        return {
          orderId,
          orderNumber: "ORD-GRA202612300014",
          status: "COMPLETED",
          kitchenStatus: "SERVED",
          paymentStatus: "PAID",
          paymentMethod: "CASH",
          subtotalPaise: 21000,
          discountPaise: 2000,
          taxPaise: 950,
          totalPaise: 19950,
          hotelName: "Grand Horizon Hotel & Restaurant",
          chairCode: "GRHA4",
          tableCode: "GRHA4",
          tableLabel: "Chair GRHA4",
          createdAt: "2026-12-30T10:17:41Z",
          updatedAt: "2026-12-30T13:29:35Z",
          items: [],
        };
      },
    );

    vi.spyOn(customerApi, "fetchChairSplitState").mockResolvedValue({
      splitSessionId: "split-recover-1",
      chairCode: "GRHA4",
      splitEnabled: true,
      payOnly: false,
      splitMode: "EQUAL",
      modeLocked: true,
      totalShares: 2,
      paidSharesCount: 2,
      grandTotalPaise: 19950,
      paidPaise: 19950,
      writeOffPaise: 0,
      remainingDuePaise: 0,
      availableToReservePaise: 0,
      pendingOnlinePaise: 0,
      pendingCashPaise: 0,
      suggestedEqualSharePaise: 0,
      overpaidCreditPaise: 0,
      heldItemCount: 0,
      orders: [
        {
          orderId: "GRA202612300014",
          orderNumber: "ORD-GRA202612300014",
          kitchenStatus: "SERVED",
          paymentStatus: "PAID",
          grandTotalPaise: 19950,
          paidPaise: 19950,
          writeOffPaise: 0,
          trackingToken: "fresh-settled-tok",
        },
      ],
      units: [],
      shares: [],
      settledTrackingToken: "fresh-settled-tok",
    });

    renderAt(["/order/GRA202612300014/confirmed?token=stale-tok"]);

    await waitFor(() => {
      expect(screen.getByText("Payment Confirmed!")).toBeInTheDocument();
      expect(screen.getByTestId("confirmed-bill-summary")).toHaveTextContent(
        "₹199.50",
      );
    });
    expect(
      screen.queryByText(/Unable to Load Confirmation/i),
    ).not.toBeInTheDocument();
  });
});
