// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as loyaltyStaffApi from "../../../lib/loyaltyStaffApi";
import type { OrderView } from "../../Table_Management/Types/Orders";
import { WaiterTabletPaymentPanel } from "../Components/WaiterTabletPaymentPanel";

describe("WaiterTabletPaymentPanel with useStaffOrderLoyalty", () => {
  it("auto-loads guest loyalty wallet points in React StrictMode without manual lookup", async () => {
    vi.spyOn(loyaltyStaffApi, "lookupStaffLoyalty").mockResolvedValue({
      walletId: "LW-1",
      walletType: "PHONE",
      maskedPhone: "+91 ••••• 9148",
      customerName: "Shivu",
      publicRewardKey: "URQR-RWD-500756",
      pointsBalance: 57,
      lockedPoints: 0,
      availablePoints: 57,
      availableValuePaise: 5700,
    });

    const sampleOrder = {
      id: "GRA-1",
      orderNumber: "ORD-GRA-1",
      status: "OPEN",
      paymentStatus: "UNPAID",
      subtotal: 100,
      discountTotal: 0,
      taxTotal: 5,
      grandTotal: 105,
      createdAt: "2027-01-02T07:00:00Z",
      updatedAt: "2027-01-02T07:00:00Z",
      customerName: "Shivu",
      customerPhone: "+918951239148",
      items: [],
    } as OrderView;

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <WaiterTabletPaymentPanel
            tableCode="GRHA4"
            paymentOrders={[sampleOrder]}
            paymentTotal={105}
            paymentSubtotal={100}
            paymentTaxTotal={5}
            hasOutstandingOrders
            paymentMode="UPI"
            onPaymentModeChange={() => {}}
            paymentRef=""
            onPaymentRefChange={() => {}}
            cashTendered=""
            onCashTenderedChange={() => {}}
            cashShort={0}
            cashChange={0}
            paymentError={null}
            isSubmitting={false}
            canConfirm
            onBack={() => {}}
            onConfirm={() => {}}
          />
        </QueryClientProvider>
      </StrictMode>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("waiter-loyalty-box")).toHaveTextContent("57 pts (₹57)");
    });
    expect(screen.getByTestId("waiter-loyalty-box")).toHaveTextContent("Shivu");
    expect(screen.getByTestId("waiter-loyalty-box")).toHaveTextContent("+918951239148");
    expect(screen.getByTestId("waiter-loyalty-box")).toHaveTextContent(
      "+ Claim past receipt reward code (optional)",
    );
  });
});
