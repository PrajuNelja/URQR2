import { useEffect, useRef, useState } from "react";
import {
  claimStaffReceiptCode,
  lookupStaffLoyalty,
  type StaffWalletView,
} from "../../../lib/loyaltyStaffApi";
import type { OrderView } from "../../Table_Management/Types/Orders";

export interface StaffOrderLoyaltyState {
  attachedCustomerName: string | null;
  attachedCustomerPhone: string | null;
  attachedMaskedPhone: string | null;
  attachedWalletId: string | null;
  isGuestConnected: boolean;
  loyaltyQuery: string;
  setLoyaltyQuery: (val: string) => void;
  loyaltyClaimCode: string;
  setLoyaltyClaimCode: (val: string) => void;
  loyaltyWallet: StaffWalletView | null;
  loyaltyMsg: string | null;
  loyaltyBusy: boolean;
  showManualLookup: boolean;
  setShowManualLookup: React.Dispatch<React.SetStateAction<boolean>>;
  showClaimCodeInput: boolean;
  setShowClaimCodeInput: React.Dispatch<React.SetStateAction<boolean>>;
  handleStaffLoyaltyLookup: () => Promise<void>;
  handleStaffClaimCode: () => Promise<void>;
}

/**
 * Auto-hydrates guest identity and loyalty wallet state from active chair/table
 * orders so Waiter and Manager POS screens reflect customer-entered details
 * automatically without requiring staff re-entry.
 */
export function useStaffOrderLoyalty(paymentOrders: OrderView[]): StaffOrderLoyaltyState {
  const attachedCustomerName =
    paymentOrders.map((o) => o.customerName?.trim()).find(Boolean) ?? null;
  const attachedCustomerPhone =
    paymentOrders.map((o) => o.customerPhone?.trim()).find(Boolean) ?? null;
  const attachedMaskedPhone =
    paymentOrders.map((o) => o.whatsappMaskedPhone?.trim()).find(Boolean) ?? null;
  const attachedWalletId =
    paymentOrders.map((o) => o.loyaltyWalletId?.trim()).find(Boolean) ?? null;
  const orderScopeKey = paymentOrders
    .map((o) => `${o.id}:${o.customerPhone ?? ""}:${o.loyaltyWalletId ?? ""}`)
    .join("|");

  const [queryOverride, setQueryOverride] = useState<{ scope: string; value: string } | null>(null);
  const [loyaltyClaimCode, setLoyaltyClaimCode] = useState("");
  const [walletState, setWalletState] = useState<{ scope: string; wallet: StaffWalletView | null } | null>(null);
  const [msgState, setMsgState] = useState<{ scope: string; msg: string | null } | null>(null);
  const [loyaltyBusy, setLoyaltyBusy] = useState(false);
  const [manualLookupScope, setManualLookupScope] = useState<string | null>(null);
  const [showClaimCodeInput, setShowClaimCodeInput] = useState(false);
  const lastAutoLookupRef = useRef<string | null>(null);

  const loyaltyQuery =
    queryOverride?.scope === orderScopeKey ? queryOverride.value : (attachedCustomerPhone ?? "");
  const loyaltyWallet = walletState?.scope === orderScopeKey ? walletState.wallet : null;
  const loyaltyMsg = msgState?.scope === orderScopeKey ? msgState.msg : null;
  const showManualLookup = manualLookupScope === orderScopeKey;

  const setLoyaltyQuery = (value: string) => {
    setQueryOverride({ scope: orderScopeKey, value });
  };

  const setShowManualLookup: React.Dispatch<React.SetStateAction<boolean>> = (updater) => {
    setManualLookupScope((prev) => {
      const curr = prev === orderScopeKey;
      const next = typeof updater === "function" ? updater(curr) : updater;
      return next ? orderScopeKey : null;
    });
  };

  useEffect(() => {
    if (!attachedCustomerPhone) return;
    const fetchKey = `${orderScopeKey}:${attachedCustomerPhone}`;
    if (lastAutoLookupRef.current === fetchKey) return;

    let cancelled = false;
    void lookupStaffLoyalty({ phone: attachedCustomerPhone })
      .then((found) => {
        if (!cancelled) {
          lastAutoLookupRef.current = fetchKey;
          setWalletState({ scope: orderScopeKey, wallet: found });
        }
      })
      .catch(() => {
        // Keep customer name/phone visible cleanly even if wallet doesn't exist yet
      });
    return () => {
      cancelled = true;
    };
  }, [attachedCustomerPhone, orderScopeKey]);

  const handleStaffLoyaltyLookup = async () => {
    const q = loyaltyQuery.trim();
    if (!q || loyaltyBusy) return;
    setLoyaltyBusy(true);
    setMsgState({ scope: orderScopeKey, msg: null });
    try {
      const found = await lookupStaffLoyalty(
        q.toUpperCase().startsWith("URQR-") ? { rewardKey: q.toUpperCase() } : { phone: q },
      );
      setWalletState({ scope: orderScopeKey, wallet: found });
      if (!found) {
        setMsgState({
          scope: orderScopeKey,
          msg: "No loyalty wallet found for this mobile/key yet (creates on Pay).",
        });
      } else {
        setManualLookupScope(null);
      }
    } catch {
      setMsgState({ scope: orderScopeKey, msg: "Unable to look up loyalty wallet." });
    } finally {
      setLoyaltyBusy(false);
    }
  };

  const handleStaffClaimCode = async () => {
    const code = loyaltyClaimCode.trim().toUpperCase();
    if (!code || loyaltyBusy) return;
    setLoyaltyBusy(true);
    setMsgState({ scope: orderScopeKey, msg: null });
    try {
      const effectivePhone =
        loyaltyQuery.trim() && !loyaltyQuery.trim().toUpperCase().startsWith("URQR-")
          ? loyaltyQuery.trim()
          : attachedCustomerPhone ?? undefined;
      const res = await claimStaffReceiptCode({
        claimCode: code,
        walletId: loyaltyWallet?.walletId ?? attachedWalletId ?? undefined,
        phone: effectivePhone,
      });
      setWalletState({ scope: orderScopeKey, wallet: res.wallet });
      setLoyaltyClaimCode("");
      setShowClaimCodeInput(false);
      setMsgState({
        scope: orderScopeKey,
        msg: `Credited +${res.creditedPoints} pts to wallet (${res.wallet.publicRewardKey ?? "OK"}).`,
      });
    } catch {
      setMsgState({
        scope: orderScopeKey,
        msg: "Invalid, expired, or already claimed receipt reward code.",
      });
    } finally {
      setLoyaltyBusy(false);
    }
  };

  const isGuestConnected = Boolean(
    attachedCustomerName || attachedCustomerPhone || attachedMaskedPhone || loyaltyWallet,
  );

  return {
    attachedCustomerName,
    attachedCustomerPhone,
    attachedMaskedPhone,
    attachedWalletId,
    isGuestConnected,
    loyaltyQuery,
    setLoyaltyQuery,
    loyaltyClaimCode,
    setLoyaltyClaimCode,
    loyaltyWallet,
    loyaltyMsg,
    loyaltyBusy,
    showManualLookup,
    setShowManualLookup,
    showClaimCodeInput,
    setShowClaimCodeInput,
    handleStaffLoyaltyLookup,
    handleStaffClaimCode,
  };
}
