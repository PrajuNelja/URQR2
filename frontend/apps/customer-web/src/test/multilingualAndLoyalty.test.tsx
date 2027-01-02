// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CheckoutGuestLoyaltyCard,
  PostPaymentRewardsAndWhatsAppCard,
} from "../components/LoyaltyAndGuestPanel";
import { ItemDetailSheet } from "../components/ItemDetailSheet";
import { StitchMenuCard } from "../components/stitch/StitchMenuCard";
import { StitchOrderItemCard } from "../components/stitch/StitchOrderItemCard";
import * as loyaltyApi from "../lib/loyaltyApi";
import { createCustomerQueryClient } from "../lib/queryClient";
import { useSessionStore } from "../stores/sessionStore";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Feature 4 & 5 Customer Components", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useSessionStore.getState().clearSession();
  });

  it("renders compact allergen overflow +N badge on card and enforces required spice selection in detail sheet", () => {
    const onAddToCart = vi.fn();
    const dish = {
      id: "item-paneer",
      categoryId: "cat-main",
      name: "पनीर टिक्का",
      englishName: "Paneer Tikka",
      pricePaise: 24000,
      cgstRate: 2.5,
      sgstRate: 2.5,
      available: true,
      veg: true,
      allergens: ["DAIRY", "NUTS", "SESAME"],
      spiceLevel: "MEDIUM",
      spiceRequired: true,
    };

    render(
      <ul>
        <StitchMenuCard
          item={dish}
          qtyInCart={0}
          allergenLabels={{ DAIRY: "डेयरी", NUTS: "मेवे", SESAME: "तिल" }}
          spiceLabels={{ MEDIUM: "मध्यम" }}
          onOpenDetail={() => {}}
          onDecrement={() => {}}
        />
      </ul>,
    );

    expect(screen.getByTestId("menu-allergen-item-paneer")).toHaveTextContent("डेयरी+2");
    cleanup();

    render(
      <ItemDetailSheet
        item={dish}
        allergenLabels={{ DAIRY: "Dairy", NUTS: "Nuts", SESAME: "Sesame" }}
        spiceLabels={{ MILD: "Mild", MEDIUM: "Medium", SPICY: "Spicy" }}
        crossContactDisclaimer="Shared kitchen handles nuts and dairy."
        onClose={() => {}}
        onAddToCart={onAddToCart}
      />,
    );

    expect(screen.getByTestId("sheet-allergen-disclaimer")).toHaveTextContent(
      "Shared kitchen handles nuts and dairy.",
    );

    // Submitting without choosing spice shows error and blocks add-to-cart
    fireEvent.click(screen.getByRole("button", { name: /Add/i }));
    expect(onAddToCart).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("sheet-spice-SPICY"));
    fireEvent.click(screen.getByRole("button", { name: /Add/i }));
    expect(onAddToCart).toHaveBeenCalledWith(
      dish,
      expect.objectContaining({ spiceLevel: "SPICY", quantity: 1 }),
    );
  });

  it("supports Required, Optional+Skip, and Anonymous Zero-Details Passkey + 1-Time Claim QR modes", async () => {
    const qc = createCustomerQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <CheckoutGuestLoyaltyCard
          scope={{ chairCode: "GRHA4", t: "sec1" }}
          loyaltyEnabled
          detailsMode="REQUIRED_DETAILS"
          customerName=""
          customerPhone=""
          onCustomerDetailsChange={() => {}}
        />
      </QueryClientProvider>,
    );

    // REQUIRED_DETAILS has NO Skip button and enforces Customer Profile & Rewards
    expect(screen.queryByTestId("loyalty-skip-btn")).not.toBeInTheDocument();
    expect(screen.getByTestId("guest-name-input")).toBeRequired();
    expect(screen.getByTestId("guest-phone-input")).toBeRequired();

    // OPTIONAL_DETAILS exposes Skip button
    rerender(
      <QueryClientProvider client={qc}>
        <CheckoutGuestLoyaltyCard
          scope={{ chairCode: "GRHA4", t: "sec1" }}
          loyaltyEnabled
          detailsMode="OPTIONAL_DETAILS"
          customerName="Aarav"
          customerPhone=""
          onCustomerDetailsChange={() => {}}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("loyalty-skip-btn")).toBeInTheDocument();

    // NO_DETAILS_ANONYMOUS hides phone/name inputs and shows 1-time code claim + Post-payment 1-Tap Save Rewards
    rerender(
      <QueryClientProvider client={qc}>
        <CheckoutGuestLoyaltyCard
          scope={{ chairCode: "GRHA4", t: "sec1" }}
          loyaltyEnabled
          detailsMode="NO_DETAILS_ANONYMOUS"
          customerName=""
          customerPhone=""
          onCustomerDetailsChange={() => {}}
        />
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId("guest-name-input")).not.toBeInTheDocument();
    expect(screen.getByTestId("claim-or-key-input")).toBeInTheDocument();

    vi.spyOn(loyaltyApi, "issueOrLoadAnonymousWallet").mockResolvedValueOnce({
      wallet: {
        walletId: "LW-ANON-1",
        walletType: "ANONYMOUS",
        publicRewardKey: "URQR-RWD-882910",
        pointsBalance: 50,
        lockedPoints: 0,
        availablePoints: 50,
        availableValuePaise: 5000,
      },
      anonymousToken: "tok-1",
      passkeyBound: false,
    });
    vi.spyOn(loyaltyApi, "claimReceiptRewardCodePublic").mockResolvedValueOnce({
      wallet: {
        walletId: "LW-ANON-1",
        walletType: "ANONYMOUS",
        publicRewardKey: "URQR-RWD-882910",
        pointsBalance: 50,
        lockedPoints: 0,
        availablePoints: 50,
        availableValuePaise: 5000,
      },
      creditedPoints: 50,
      creditedValuePaise: 5000,
      anonymousToken: "tok-1",
    });

    render(
      <QueryClientProvider client={qc}>
        <PostPaymentRewardsAndWhatsAppCard
          scope={{ chairCode: "GRHA4", t: "sec1" }}
          orderId="ORD-1"
          trackingToken="trk-1"
          isPaid
          loyaltyEnabled
          whatsappReceiptsEnabled
          detailsMode="NO_DETAILS_ANONYMOUS"
          loyaltyClaimCode="URQR-50-7X4K"
          loyaltyClaimValuePaise={5000}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("receipt-claim-code-card")).toHaveTextContent("URQR-50-7X4K");
    fireEvent.click(screen.getByTestId("one-tap-save-rewards-btn"));
    await waitFor(() => {
      expect(loyaltyApi.issueOrLoadAnonymousWallet).toHaveBeenCalled();
    });
  });

  it("displays bilingual item names, spice badges, and localized status pills on order tracker cards", () => {
    render(
      <StitchOrderItemCard
        item={{
          id: "oi-1",
          menuItemId: "item-1",
          name: "मसाला डोसा",
          englishName: "Masala Dosa",
          quantity: 1,
          unitPricePaise: 12000,
          lineTotalPaise: 12000,
          spiceLevel: "MEDIUM",
          addons: [],
        }}
        kitchenStatus="PREPARING"
        spiceLabels={{ MEDIUM: "मध्यम तीखा" }}
        statusLabels={{ PREPARING: "बन रहा है" }}
      />,
    );
    expect(screen.getByText("मसाला डोसा")).toBeInTheDocument();
    expect(screen.getByText("Masala Dosa")).toBeInTheDocument();
    expect(screen.getByText("मध्यम तीखा")).toBeInTheDocument();
    expect(screen.getByTestId("order-item-status-oi-1")).toHaveTextContent("बन रहा है");
  });

  it("remembers confirmed guest details and wallet summary across screens without forcing re-entry", () => {
    const qc = createCustomerQueryClient();
    useSessionStore.getState().setLoyaltyDeviceSession({
      walletId: "LW-1",
      guestConfirmed: true,
      confirmedPhone: "8951239148",
      walletSummary: {
        walletId: "LW-1",
        walletType: "PHONE",
        customerName: "Shivu",
        maskedPhone: "+91 ••••• 9148",
        publicRewardKey: "URQR-RWD-500756",
        availablePoints: 37,
        availableValuePaise: 3700,
      },
    });
    render(
      <QueryClientProvider client={qc}>
        <CheckoutGuestLoyaltyCard
          scope={{ chairCode: "GRHA4", t: "sec1" }}
          loyaltyEnabled
          detailsMode="REQUIRED_DETAILS"
          customerName="Shivu"
          customerPhone="8951239148"
          onCustomerDetailsChange={() => {}}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("connected-guest-loyalty-summary")).toHaveTextContent("Shivu");
    expect(screen.getByTestId("connected-guest-loyalty-summary")).toHaveTextContent("37 pts");
    expect(screen.queryByTestId("guest-name-input")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("edit-phone-typo-btn"));
    expect(screen.getByTestId("guest-name-input")).toBeInTheDocument();
  });
});
