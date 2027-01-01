import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type {
  ChairSplitMode,
  ChairSplitShareSummary,
  ChairSplitUnitItem,
} from "@urqr/types";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  CreditCard,
  Loader2,
  Lock,
  Minus,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  Share2,
  Smartphone,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import {
  cancelChairSplitShare,
  createChairSplitShare,
  createIdempotencyKey,
  fetchChairSplitState,
  isCustomerApiError,
  updateChairSplitConfig,
  type PublicOrderItemExtended,
} from "../lib/customerApi";
import { formatINR } from "../lib/money";
import { fetchPublicLoyaltyPolicy } from "../lib/loyaltyApi";
import { subscribeToPublicOrder } from "../lib/publicRealtimeClient";
import { customerQueryKeys } from "../lib/queryClient";
import {
  resolveSettledSplitNavigationTarget,
  saveSelfPayDraft,
  type SelfPayDraft,
} from "../lib/selfPayContext";
import { CHAIR_ROUTE_SENTINEL, useSessionStore } from "../stores/sessionStore";
import { CheckoutGuestLoyaltyCard } from "./LoyaltyAndGuestPanel";
import { ThermalReceiptSheet } from "./ThermalReceiptSheet";

export interface ChairSplitBillPanelProps {
  chairCode: string;
  qrToken?: string | null;
  chairSessionToken?: string | null;
  splitJoinToken?: string | null;
  orderId?: string | null;
  trackingToken?: string | null;
  hotelName?: string;
  displayTable: string;
  selfCheckoutEnabled?: boolean;
  payAtCounterEnabled?: boolean;
  onRequestFullBill?: () => void;
  onSettledChairComplete?: () => void;
}

type SplitPayMethod = "UPI" | "CARD" | "CASH";

function formatCountdown(expiresAtIso?: string | null, nowMs = Date.now()): string | null {
  if (!expiresAtIso) return null;
  const targetMs = new Date(expiresAtIso).getTime();
  if (!Number.isFinite(targetMs)) return null;
  const remainingSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function unitSelectionKey(orderItemId: string, unitIndex: number): string {
  return `${orderItemId}#${unitIndex}`;
}

export function ChairSplitBillPanel({
  chairCode,
  qrToken,
  chairSessionToken,
  splitJoinToken,
  orderId,
  trackingToken,
  hotelName,
  displayTable,
  selfCheckoutEnabled = true,
  payAtCounterEnabled = true,
  onRequestFullBill,
  onSettledChairComplete,
}: ChairSplitBillPanelProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setPaymentSelection = useSessionStore((s) => s.setPaymentSelection);
  const recordSettledBillBatch = useSessionStore((s) => s.recordSettledBillBatch);
  const setActiveOrder = useSessionStore((s) => s.setActiveOrder);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedUnits, setSelectedUnits] = useState<string[]>([]);
  const [customRupeesInput, setCustomRupeesInput] = useState("");
  const [loyaltyRupeesInput, setLoyaltyRupeesInput] = useState("");
  const [showLoyaltyBox, setShowLoyaltyBox] = useState(false);
  const [friendName, setFriendName] = useState("");
  const [friendPhone, setFriendPhone] = useState("");
  const [friendWalletId, setFriendWalletId] = useState<string | undefined>();
  const [friendOtpChallengeId, setFriendOtpChallengeId] = useState<string | undefined>();
  const [friendAnonToken, setFriendAnonToken] = useState<string | undefined>();
  const [selectedMethod, setSelectedMethod] = useState<SplitPayMethod>(
    selfCheckoutEnabled ? "UPI" : "CASH",
  );
  const [ackHeldItems, setAckHeldItems] = useState(false);
  const [showShareQr, setShowShareQr] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [openReceiptIntentId, setOpenReceiptIntentId] = useState<string | null>(null);
  const [thermalShareModal, setThermalShareModal] =
    useState<ChairSplitShareSummary | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [pendingKeySeed, setPendingKeySeed] = useState(() => createIdempotencyKey());

  const queryKey = customerQueryKeys.splitBill(chairCode, orderId, splitJoinToken);

  const loyaltyPolicyQuery = useQuery({
    queryKey: ["customer", "split-loyalty-policy", chairCode, qrToken ?? ""],
    queryFn: () => fetchPublicLoyaltyPolicy({ chairCode, t: qrToken }),
    enabled: Boolean(chairCode),
    staleTime: 60_000,
    retry: false,
  });
  const friendPolicyMode =
    loyaltyPolicyQuery.data?.detailsMode ?? "OPTIONAL_DETAILS";
  const friendPolicyLoyaltyEnabled =
    loyaltyPolicyQuery.data?.loyaltyEnabled ?? true;

  const {
    data: splitState,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      fetchChairSplitState(
        {
          chairCode,
          qrToken,
          chairSessionToken,
          splitJoinToken,
          orderId,
          trackingToken,
        },
        signal,
      ),
    enabled: Boolean(chairCode || (orderId && trackingToken)),
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return false;
      if (data.remainingDuePaise === 0) return false;
      return 3_000;
    },
  });

  // Scenario 1.2 live countdown ticker when pending shares or locks exist
  useEffect(() => {
    const hasPending = Boolean(
      splitState?.shares.some((s) => s.status === "PENDING" || s.status === "AWAITING_CASH"),
    );
    if (!hasPending) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [splitState?.shares]);

  // Scenario 1.15 real-time updates from primary order / chair channel
  useEffect(() => {
    if (!orderId || !trackingToken) return;
    const unsub = subscribeToPublicOrder({
      orderId,
      trackingToken,
      onStatusChange: () => {
        void queryClient.invalidateQueries({ queryKey });
      },
    });
    return () => unsub();
  }, [orderId, queryClient, queryKey, trackingToken]);

  const settledNotifiedRef = useRef(false);
  // Auto-notify parent once when 100% of the chair bill settles
  useEffect(() => {
    if (
      splitState &&
      splitState.grandTotalPaise > 0 &&
      splitState.remainingDuePaise === 0 &&
      splitState.pendingOnlinePaise === 0 &&
      splitState.pendingCashPaise === 0 &&
      !settledNotifiedRef.current
    ) {
      settledNotifiedRef.current = true;
      onSettledChairComplete?.();
    }
  }, [onSettledChairComplete, splitState]);

  const activeMode: ChairSplitMode = useMemo(() => {
    const mode = splitState?.splitMode ?? "EQUAL";
    return mode === "FULL" ? "EQUAL" : mode;
  }, [splitState?.splitMode]);

  const effectiveSharesCount = splitState?.totalShares ?? 2;

  const configMutation = useMutation({
    mutationFn: async (next: { splitMode: ChairSplitMode; totalShares?: number }) =>
      updateChairSplitConfig({
        chairCode,
        qrToken,
        chairSessionToken,
        splitJoinToken,
        orderId,
        trackingToken,
        splitMode: next.splitMode,
        totalShares: next.totalShares,
      }),
    onSuccess: (updated) => {
      setActionError(null);
      setPendingKeySeed(createIdempotencyKey());
      queryClient.setQueryData(queryKey, updated);
    },
    onError: (err) => {
      setActionError(
        isCustomerApiError(err) ? err.message : "Unable to update split configuration right now.",
      );
      void refetch();
    },
  });

  const selectedUnitsTotalPaise = useMemo(() => {
    if (!splitState) return 0;
    const selectedSet = new Set(selectedUnits);
    return splitState.units
      .filter(
        (u) =>
          u.claimStatus === "AVAILABLE" &&
          selectedSet.has(unitSelectionKey(u.orderItemId, u.unitIndex)),
      )
      .reduce((sum, u) => sum + u.unitTotalPaise, 0);
  }, [selectedUnits, splitState]);

  const customAmountPaise = useMemo(() => {
    const parsed = Number.parseFloat(customRupeesInput);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.round(parsed * 100);
  }, [customRupeesInput]);

  const grossSelectedPaise = useMemo(() => {
    if (!splitState) return 0;
    if (activeMode === "ITEM_UNIT") {
      return Math.min(selectedUnitsTotalPaise, splitState.availableToReservePaise);
    }
    if (activeMode === "CUSTOM") {
      return customAmountPaise;
    }
    return splitState.suggestedEqualSharePaise;
  }, [activeMode, customAmountPaise, selectedUnitsTotalPaise, splitState]);

  const loyaltyPaise = useMemo(() => {
    const parsed = Number.parseFloat(loyaltyRupeesInput);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.min(grossSelectedPaise, Math.round(parsed * 100));
  }, [grossSelectedPaise, loyaltyRupeesInput]);

  const netPayablePaise = Math.max(0, grossSelectedPaise - loyaltyPaise);
  const belowOnlineMinimum =
    netPayablePaise > 0 && netPayablePaise < 100 && selectedMethod !== "CASH";

  const createShareMutation = useMutation({
    mutationFn: async (opts: { payAllRemaining?: boolean }) => {
      if (!splitState) throw new Error("Split bill state is still loading.");
      if (splitState.heldItemCount > 0 && !ackHeldItems) {
        throw new Error(
          "Please fire, remove, or acknowledge the held future course items above before splitting.",
        );
      }

      const method = opts.payAllRemaining ? selectedMethod : selectedMethod;
      const unitsPayload =
        !opts.payAllRemaining && activeMode === "ITEM_UNIT"
          ? selectedUnits
              .map((k) => {
                const [itemId, rawIdx] = k.split("#");
                return { orderItemId: itemId, unitIndex: Number.parseInt(rawIdx || "1", 10) };
              })
              .filter((u) => Number.isFinite(u.unitIndex) && u.unitIndex >= 1)
          : undefined;

      return createChairSplitShare({
        chairCode,
        qrToken,
        chairSessionToken,
        splitJoinToken,
        orderId: orderId ?? splitState.orders[0]?.orderId,
        trackingToken,
        idempotencyKey: pendingKeySeed,
        payload: {
          splitMode: opts.payAllRemaining ? "CUSTOM" : activeMode,
          method,
          totalShares: activeMode === "EQUAL" ? effectiveSharesCount : undefined,
          customAmountPaise: !opts.payAllRemaining && activeMode === "CUSTOM" ? customAmountPaise : undefined,
          loyaltyAppliedPaise: !opts.payAllRemaining && loyaltyPaise > 0 ? loyaltyPaise : undefined,
          ...(friendWalletId ? { loyaltyWalletId: friendWalletId } : {}),
          ...(friendOtpChallengeId ? { otpChallengeId: friendOtpChallengeId } : {}),
          ...(friendName.trim() ? { customerName: friendName.trim() } : {}),
          ...(friendPhone.trim() ? { customerPhone: friendPhone.trim() } : {}),
          ...(friendAnonToken ? { anonymousToken: friendAnonToken } : {}),
          payAllRemaining: Boolean(opts.payAllRemaining),
          acknowledgeHeldItems: splitState.heldItemCount > 0 ? ackHeldItems : true,
          units: unitsPayload,
        },
      });
    },
    onSuccess: (res) => {
      setActionError(null);
      setPendingKeySeed(createIdempotencyKey());
      setSelectedUnits([]);
      void queryClient.invalidateQueries({ queryKey });

      const targetOrderId = res.orderIds[0] || orderId || "";
      if (res.method === "ZERO" || res.status === "CAPTURED") {
        setStatusNotice(
          `Share ${res.shareIndex} of ${res.totalShares} settled cleanly (${formatINR(res.amountPaise)}).`,
        );
        return;
      }
      if (res.method === "CASH") {
        setPaymentSelection("CASH", "WAITER_PAY");
        setStatusNotice(
          `Waiter notified at Chair ${chairCode} to collect ${formatINR(res.amountPaise)} Cash for Share ${res.shareIndex}/${res.totalShares}.`,
        );
        return;
      }

      const routeTarget = resolveSettledSplitNavigationTarget({
        preferredOrderId: targetOrderId,
        preferredTrackingToken: trackingToken,
        allowPreferredToken: Boolean(trackingToken && targetOrderId === orderId),
        rounds: splitState?.orders ?? [],
        settledTrackingToken: splitState?.settledTrackingToken,
        lookupStoredToken: (id) =>
          useSessionStore.getState().getTrackingTokenForOrder(id),
      });
      const routeOrderId =
        routeTarget.trackingToken && routeTarget.orderId
          ? routeTarget.orderId
          : orderId && trackingToken
            ? orderId
            : targetOrderId;
      const routeToken =
        routeTarget.trackingToken ||
        (routeOrderId === orderId ? trackingToken : undefined);

      const unitSelectionList =
        activeMode === "ITEM_UNIT"
          ? selectedUnits
              .map((k) => {
                const [itemId, rawIdx] = k.split("#");
                return { orderItemId: itemId, unitIndex: Number.parseInt(rawIdx || "1", 10) };
              })
              .filter((u) => Number.isFinite(u.unitIndex) && u.unitIndex >= 1)
          : undefined;

      const nextDraft: SelfPayDraft = {
        orderId: routeOrderId,
        intentId: res.intentId,
        method: res.method === "CARD" ? "CARD" : "UPI",
        amountPaise: res.amountPaise,
        currency: res.currency || "INR",
        isGrouped: res.orderIds.length > 1,
        orderIds: res.orderIds,
        orderNumbersText: splitState?.orders.map((o) => o.orderNumber).join(", ") || displayTable,
        hotelName: hotelName || "Grand Horizon",
        displayTable,
        upiUri: res.upiUrl ?? null,
        paymentUrl: res.paymentUrl ?? null,
        createdAtIso: new Date().toISOString(),
        isSplitShare: true,
        splitMode: res.splitMode,
        shareIndex: res.shareIndex,
        totalShares: res.totalShares,
        chairCode,
        qrToken: qrToken ?? undefined,
        splitJoinToken: splitJoinToken || splitState?.splitJoinToken || undefined,
        expiresAtIso: res.expiresAt,
        splitUnits: unitSelectionList,
        loyaltyAppliedPaise: res.loyaltyAppliedPaise,
      };
      saveSelfPayDraft(nextDraft);
      setPaymentSelection(nextDraft.method, "SELF_PAY");

      const targetRoute =
        nextDraft.method === "CARD"
          ? "/order/$orderId/payment/card"
          : "/order/$orderId/payment/upi";
      const splitTok = splitJoinToken || splitState?.splitJoinToken;
      void navigate({
        to: targetRoute,
        params: { orderId: routeOrderId },
        search: {
          ...(routeToken ? { token: routeToken } : {}),
          ...(splitTok ? { st: splitTok } : {}),
          intentId: res.intentId,
        },
      });
    },
    onError: (err) => {
      setPendingKeySeed(createIdempotencyKey());
      setActionError(
        isCustomerApiError(err) || err instanceof Error
          ? err.message
          : "Could not start this split share right now.",
      );
      void refetch();
    },
  });

  const cancelShareMutation = useMutation({
    mutationFn: async (intentId: string) =>
      cancelChairSplitShare({
        chairCode,
        intentId,
        qrToken,
        chairSessionToken,
        splitJoinToken: splitJoinToken || splitState?.splitJoinToken,
        orderId,
        trackingToken,
      }),
    onSuccess: (updated) => {
      setActionError(null);
      setStatusNotice("Pending split request released — claimed dishes are available again.");
      queryClient.setQueryData(queryKey, updated);
    },
    onError: (err) => {
      setActionError(
        isCustomerApiError(err) ? err.message : "Could not cancel the pending share right now.",
      );
    },
  });

  const shareUrl = useMemo(() => {
    const tokenToShare = splitJoinToken || splitState?.splitJoinToken;
    if (!chairCode || !tokenToShare) return null;
    if (typeof window === "undefined") return `/c/${chairCode}/split?st=${tokenToShare}`;
    const url = new URL(`/c/${encodeURIComponent(chairCode)}/split`, window.location.origin);
    if (qrToken) url.searchParams.set("t", qrToken);
    url.searchParams.set("st", tokenToShare);
    return url.toString();
  }, [chairCode, qrToken, splitJoinToken, splitState?.splitJoinToken]);

  if (isLoading && !splitState) {
    return (
      <div
        data-testid="chair-split-loading"
        className="flex items-center justify-center gap-2 rounded-[14px] border border-[var(--urqr-border)] bg-[var(--urqr-surface)] p-5 text-xs text-[var(--urqr-text-muted)]"
      >
        <Loader2 className="h-4 w-4 animate-spin text-[var(--urqr-primary)]" />
        <span>Loading chair split bill details…</span>
      </div>
    );
  }

  if (isError && !splitState) {
    return (
      <div
        data-testid="chair-split-error"
        className="flex flex-col gap-2.5 rounded-[14px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs text-[#991B1B]"
      >
        <p className="font-bold">Unable to load Split Bill</p>
        <p className="leading-snug">
          {isCustomerApiError(error)
            ? error.message
            : "This chair split session may have been vacated or expired."}
        </p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="inline-flex min-h-[36px] self-start cursor-pointer items-center gap-1.5 rounded-full border border-[#FCA5A5] bg-white px-3 py-1 font-semibold text-[#991B1B]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  if (!splitState) return null;

  if (!splitState.splitEnabled && splitState.paidPaise === 0) {
    return (
      <div
        data-testid="chair-split-disabled"
        className="flex flex-col gap-2 rounded-[14px] border border-[var(--urqr-border)] bg-[var(--urqr-surface)] p-4 text-xs text-[var(--urqr-text-muted)]"
      >
        <p className="font-bold text-[var(--urqr-text)]">Split Bill Disabled</p>
        <p>Split bill is not enabled for this restaurant right now. You can settle the full bill below.</p>
        {onRequestFullBill ? (
          <button
            type="button"
            onClick={onRequestFullBill}
            className="mt-1 inline-flex min-h-[36px] self-start cursor-pointer items-center rounded-full bg-[var(--urqr-primary)] px-4 py-1.5 font-semibold text-white"
          >
            Back to Full Bill
          </button>
        ) : null}
      </div>
    );
  }

  const paidPercent =
    splitState.grandTotalPaise > 0
      ? Math.min(100, Math.round(((splitState.paidPaise + splitState.writeOffPaise) / splitState.grandTotalPaise) * 100))
      : 100;
  const lateOverpayShares = splitState.shares.filter((s) => s.status === "LATE_OVERPAY");

  return (
    <div data-testid="chair-split-bill-panel" className="flex flex-col gap-3 min-w-0">
      {/* Progress & Totals Summary Card (Scenarios 1.5, 1.7, 1.19) */}
      <div className="flex flex-col gap-2.5 rounded-[14px] border border-[#E4D8C3] bg-[#FFFDF9] p-3.5 shadow-[0_2px_8px_rgba(59,42,30,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Users className="h-4 w-4 shrink-0 text-[#5C3D26]" aria-hidden="true" />
            <span className="truncate text-[13px] font-extrabold text-[#2B1F17]">
              Split Chair Bill · {splitState.chairCode}
            </span>
            {splitState.payOnly ? (
              <span className="shrink-0 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                Pay-Only Pass
              </span>
            ) : null}
          </div>
          {onRequestFullBill && !splitState.modeLocked && splitState.paidPaise === 0 ? (
            <button
              type="button"
              onClick={onRequestFullBill}
              className="shrink-0 cursor-pointer text-[11px] font-semibold text-[#5C3D26] underline"
            >
              Pay Full Bill Instead
            </button>
          ) : null}
        </div>

        {/* Multi-round badges FIFO (Order 1 first) */}
        {splitState.orders.length > 1 ? (
          <div className="flex flex-wrap items-center gap-1 text-[10.5px] text-[var(--urqr-text-muted)]">
            <span className="font-semibold">Combined {splitState.orders.length} rounds:</span>
            {splitState.orders.map((ord) => (
              <span
                key={ord.orderId}
                className="rounded-md bg-[var(--urqr-surface-alt)] px-1.5 py-0.5 font-mono font-semibold text-[var(--urqr-text-secondary)] break-all"
              >
                #{ord.orderNumber}
              </span>
            ))}
          </div>
        ) : null}

        {/* Clean Ledger Summary + Progress */}
        <div className="flex flex-col gap-1.5 text-[12px]">
          <div className="flex items-center justify-between text-[#78695B]">
            <span>Full Bill</span>
            <span className="font-mono font-bold tabular-nums text-[#2B1F17]">
              {formatINR(splitState.grandTotalPaise)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[#2E7D32]">
            <span>Paid So Far ({paidPercent}%)</span>
            <span className="font-mono font-bold tabular-nums">
              −{formatINR(splitState.paidPaise)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[#78695B]">
            <span>Locked / Pending</span>
            <span className="font-mono font-semibold tabular-nums text-[#2B1F17]">
              {formatINR(splitState.pendingOnlinePaise + splitState.pendingCashPaise)}
            </span>
          </div>
          <div className="my-0.5 h-1.5 w-full overflow-hidden rounded-full bg-[#EFE4D2]">
            <div
              className="h-full rounded-full bg-[#2E7D32] transition-all duration-300"
              style={{ width: `${paidPercent}%` }}
            />
          </div>
          <div className="flex items-center justify-between rounded-[10px] border border-[#A7D7A2] bg-[#EEF6EC] px-3 py-2">
            <span className="text-[13px] font-bold text-[#2B1F17]">Remaining Due</span>
            <span
              data-testid="split-remaining-due"
              className="font-mono text-[15px] font-extrabold tabular-nums text-[#2E7D32]"
            >
              {formatINR(splitState.remainingDuePaise)}
            </span>
          </div>
        </div>
      </div>

      {/* Held Future-Course Warning (Scenario 1.24) */}
      {splitState.heldItemCount > 0 ? (
        <div
          role="alert"
          data-testid="split-held-items-warning"
          className="flex flex-col gap-2 rounded-[12px] border border-[#F59E0B] bg-[#FFFBEB] p-3 text-xs text-[#92400E]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" aria-hidden="true" />
            <p className="min-w-0 leading-snug">
              <span className="font-bold">{splitState.heldItemCount} held item(s)</span> are still on this chair. Fire or cancel held items before locking the final split, or tick below to include current items now.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={ackHeldItems}
              onChange={(e) => setAckHeldItems(e.target.checked)}
              className="h-4 w-4 accent-[var(--urqr-primary)]"
            />
            <span>Continue splitting current bill</span>
          </label>
        </div>
      ) : null}

      {/* Overpaid Credit Notice after item cancellation (Scenario 1.8) */}
      {splitState.overpaidCreditPaise > 0 ? (
        <div
          data-testid="split-overpaid-credit-banner"
          className="flex items-start gap-2 rounded-[12px] border border-[#86EFAC] bg-[#F0FDF4] p-3 text-xs text-[#166534]"
        >
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 leading-snug">
            Menu items were adjusted after partial payment: <span className="font-mono font-bold">{formatINR(splitState.overpaidCreditPaise)}</span> credit is flagged for refund by the manager.
          </p>
        </div>
      ) : null}

      {/* Late Overpay Auto-Refund Notice (Scenario 1.3) */}
      {lateOverpayShares.length > 0 ? (
        <div className="flex items-start gap-2 rounded-[12px] border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-xs text-[#1E40AF]">
          <RefreshCw className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 leading-snug">
            A late payment arrived after expiry and was automatically queued for refund ({lateOverpayShares.map((s) => formatINR(s.amountPaise)).join(", ")}).
          </p>
        </div>
      ) : null}

      {/* Share Pay-Only Link with Friends at This Chair (Scenario 1.4) */}
      {shareUrl && splitState.remainingDuePaise > 0 ? (
        <div className="flex flex-col gap-2 rounded-[12px] border border-dashed border-[var(--urqr-border)] bg-[var(--urqr-surface-alt)]/75 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-[var(--urqr-text)]">
                {splitState.paidSharesCount > 0
                  ? `Pay remaining ${formatINR(splitState.remainingDuePaise)} on Chair ${splitState.chairCode} without QR scanner`
                  : `Invite friends at Chair ${splitState.chairCode} to pay their share`}
              </p>
              <p className="text-[10.5px] text-[var(--urqr-text-muted)]">
                {splitState.paidSharesCount > 0
                  ? "Tap Pay Remaining below on this phone, OR send this direct link to a friend — opens without scanning QR."
                  : "Pay-only link (works without QR scanner; cannot place or cancel orders)"}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-testid="copy-split-link-btn"
                onClick={() => {
                  try {
                    void navigator.clipboard?.writeText(shareUrl);
                    setCopiedLink(true);
                    window.setTimeout(() => setCopiedLink(false), 2000);
                  } catch {
                    setStatusNotice(`Share link: ${shareUrl}`);
                  }
                }}
                className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-full border border-[var(--urqr-border)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--urqr-text)] hover:bg-[var(--urqr-surface)]"
              >
                {copiedLink ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                <span>{copiedLink ? "Copied" : "Copy Link"}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowShareQr((prev) => !prev)}
                className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-full border border-[var(--urqr-border)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--urqr-text)] hover:bg-[var(--urqr-surface)]"
              >
                <QrCode className="h-3 w-3" />
                <span>{showShareQr ? "Hide QR" : "QR"}</span>
              </button>
            </div>
          </div>
          {showShareQr ? (
            <div className="flex flex-col items-center gap-1.5 rounded-xl bg-white p-3">
              <QRCodeSVG value={shareUrl} size={136} level="M" includeMargin />
              <span className="text-[10px] text-[var(--urqr-text-muted)]">
                Friend scans to open Pay-Only split checkout
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Mode Selection Tabs (Scenarios 1.14, 1.25, 1.26) */}
      {splitState.availableToReservePaise > 0 ? (
        <div className="flex flex-col gap-3 rounded-[14px] border border-[var(--urqr-border)] bg-[var(--urqr-surface)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--urqr-text-muted)]">
              Split Method
            </span>
            {splitState.modeLocked ? (
              <span
                data-testid="split-mode-locked-badge"
                className="inline-flex items-center gap-1 rounded-full bg-[var(--urqr-surface-container)] px-2 py-0.5 text-[10px] font-bold text-[var(--urqr-text-secondary)]"
              >
                <Lock className="h-3 w-3" />
                <span>Locked ({activeMode === "ITEM_UNIT" ? "By Items" : activeMode})</span>
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: "EQUAL", label: "Equal" },
                { id: "ITEM_UNIT", label: "By Items" },
                { id: "CUSTOM", label: "Custom ₹" },
              ] as const
            ).map((tab) => {
              const isSelected = activeMode === tab.id;
              const lockedOut = splitState.modeLocked && !isSelected;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`split-mode-tab-${tab.id.toLowerCase()}`}
                  disabled={lockedOut || configMutation.isPending}
                  onClick={() =>
                    configMutation.mutate({
                      splitMode: tab.id,
                      totalShares: tab.id === "EQUAL" ? effectiveSharesCount : undefined,
                    })
                  }
                  className={`min-h-[38px] cursor-pointer rounded-[10px] border px-2 py-1.5 text-xs font-bold transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                    isSelected
                      ? "border-[#5C3D26] bg-[#5C3D26] text-white shadow-2xs"
                      : "border-[#E4D8C3] bg-[#FAF3E6] text-[#3B2A1E] hover:bg-[#EFE4D2]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Mode Body */}
          {activeMode === "EQUAL" ? (
            <div className="flex flex-col gap-2 rounded-[12px] bg-[var(--urqr-surface-alt)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--urqr-text)]">Number of friends</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Decrease split count"
                    disabled={splitState.modeLocked || effectiveSharesCount <= 2 || configMutation.isPending}
                    onClick={() =>
                      configMutation.mutate({
                        splitMode: "EQUAL",
                        totalShares: Math.max(2, effectiveSharesCount - 1),
                      })
                    }
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--urqr-border)] bg-white text-[var(--urqr-text)] disabled:opacity-40"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span
                    data-testid="split-friends-count"
                    className="min-w-[24px] text-center font-mono text-sm font-extrabold"
                  >
                    {effectiveSharesCount}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase split count"
                    disabled={splitState.modeLocked || effectiveSharesCount >= 20 || configMutation.isPending}
                    onClick={() =>
                      configMutation.mutate({
                        splitMode: "EQUAL",
                        totalShares: Math.min(20, effectiveSharesCount + 1),
                      })
                    }
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--urqr-border)] bg-white text-[var(--urqr-text)] disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-[var(--urqr-text-muted)]">
                Your equal share:{" "}
                <span className="font-mono font-bold text-[var(--urqr-text)]">
                  {formatINR(splitState.suggestedEqualSharePaise)}
                </span>{" "}
                · Any odd 1p rounding remainder goes cleanly on the final share.
              </p>
            </div>
          ) : null}

          {activeMode === "ITEM_UNIT" ? (
            <div className="flex flex-col gap-1.5 max-h-[260px] overflow-y-auto pr-0.5">
              {splitState.units.map((unit: ChairSplitUnitItem) => {
                const key = unitSelectionKey(unit.orderItemId, unit.unitIndex);
                const checked = selectedUnits.includes(key);
                const unavailable = unit.claimStatus !== "AVAILABLE";
                const claimLeft = formatCountdown(unit.claimExpiresAt, nowMs);
                return (
                  <button
                    key={key}
                    type="button"
                    data-testid={`split-unit-${unit.orderItemId}-${unit.unitIndex}`}
                    disabled={unavailable}
                    onClick={() =>
                      setSelectedUnits((prev) =>
                        prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key],
                      )
                    }
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border p-2.5 text-left transition disabled:cursor-not-allowed ${
                      unavailable
                        ? "border-stone-200 bg-stone-100/80 opacity-65"
                        : checked
                          ? "border-[var(--urqr-primary)] bg-[var(--urqr-surface-alt)] ring-1 ring-[var(--urqr-primary)]"
                          : "border-[var(--urqr-border)] bg-white hover:bg-[var(--urqr-surface-alt)]"
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <span
                        className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          checked
                            ? "border-[var(--urqr-primary)] bg-[var(--urqr-primary)] text-white"
                            : "border-stone-300 bg-white"
                        }`}
                      >
                        {checked || unit.claimStatus === "PAID" ? (
                          <Check className="h-3 w-3" strokeWidth={2.5} />
                        ) : null}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-[var(--urqr-text)]">
                          {unit.name}
                          {unit.totalQuantity > 1 ? ` (#${unit.unitIndex} of ${unit.totalQuantity})` : ""}
                        </p>
                        {unit.addons.length > 0 ? (
                          <p className="truncate text-[10.5px] text-[var(--urqr-text-muted)]">
                            + {unit.addons.join(", ")} (incl. tax)
                          </p>
                        ) : (
                          <p className="text-[10.5px] text-[var(--urqr-text-muted)]">
                            {unit.orderNumber} · GST incl.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-0.5">
                      <span className="font-mono text-xs font-extrabold tabular-nums text-[var(--urqr-text)]">
                        {formatINR(unit.unitTotalPaise)}
                      </span>
                      {unit.claimStatus === "PAID" ? (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9.5px] font-bold text-emerald-800">
                          Paid
                        </span>
                      ) : unit.claimStatus === "CLAIMED" ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800">
                          Claimed{claimLeft ? ` · ${claimLeft}` : ""}
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}

          {activeMode === "CUSTOM" ? (
            <div className="flex flex-col gap-1.5 rounded-[12px] bg-[var(--urqr-surface-alt)] p-3">
              <label
                htmlFor="split-custom-amount-input"
                className="text-[11px] font-bold text-[var(--urqr-text)]"
              >
                Enter your custom amount (max {formatINR(splitState.availableToReservePaise)})
              </label>
              <input
                id="split-custom-amount-input"
                data-testid="split-custom-amount-input"
                type="number"
                inputMode="decimal"
                min="1"
                step="0.01"
                value={customRupeesInput}
                onChange={(e) => {
                  setActionError(null);
                  setCustomRupeesInput(e.target.value);
                }}
                placeholder={`e.g. ${(splitState.availableToReservePaise / 200).toFixed(2)}`}
                className="h-10 w-full rounded-[10px] border border-[var(--urqr-border)] bg-white px-3 font-mono text-sm font-bold text-[var(--urqr-text)] focus:border-[var(--urqr-primary)] focus:outline-none"
              />
              {customAmountPaise > splitState.availableToReservePaise ? (
                <p className="text-[11px] font-semibold text-[#B91C1C]">
                  Amount cannot exceed remaining chair balance of {formatINR(splitState.availableToReservePaise)}.
                </p>
              ) : null}
            </div>
          ) : null}

          {/* Private Per-Friend Details & Post-Tax Loyalty Redemption (Scenarios 1.11, 1.21, 5.16–5.18) */}
          <div className="flex flex-col gap-1.5 border-t border-dashed border-[var(--urqr-border)] pt-2">
            {friendPolicyMode !== "REQUIRED_DETAILS" ? (
              <button
                type="button"
                onClick={() => setShowLoyaltyBox((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1 self-start text-[11px] font-semibold text-[var(--urqr-primary)]"
              >
                <Sparkles className="h-3 w-3" />
                <span>
                  {showLoyaltyBox
                    ? "Hide personal details & loyalty rewards"
                    : "Apply personal loyalty points / WhatsApp receipt (private to you)"}
                </span>
              </button>
            ) : null}
            {showLoyaltyBox || (friendPolicyLoyaltyEnabled && friendPolicyMode === "REQUIRED_DETAILS") ? (
              <CheckoutGuestLoyaltyCard
                scope={{ chairCode, t: qrToken }}
                loyaltyEnabled={friendPolicyLoyaltyEnabled}
                detailsMode={friendPolicyMode}
                customerName={friendName}
                customerPhone={friendPhone}
                maxRedeemBillPaise={grossSelectedPaise}
                pointsRedeemEnabled={friendPolicyLoyaltyEnabled}
                onCustomerDetailsChange={(next) => {
                  if (next.customerName !== undefined) setFriendName(next.customerName);
                  if (next.customerPhone !== undefined) setFriendPhone(next.customerPhone);
                }}
                onRedeemSelectionChange={(sel) => {
                  if (sel.walletId !== undefined) setFriendWalletId(sel.walletId);
                  if (sel.otpChallengeId !== undefined) setFriendOtpChallengeId(sel.otpChallengeId);
                  if (sel.anonymousToken !== undefined) setFriendAnonToken(sel.anonymousToken);
                  if (sel.discountPaise !== undefined) {
                    setLoyaltyRupeesInput((sel.discountPaise / 100).toFixed(2));
                  }
                }}
              />
            ) : null}
          </div>

          {/* Payment Tender Picker (Scenario 1.17) */}
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: "UPI", label: "UPI", icon: Smartphone, enabled: selfCheckoutEnabled },
                { id: "CARD", label: "Card", icon: CreditCard, enabled: selfCheckoutEnabled },
                { id: "CASH", label: "Cash", icon: Receipt, enabled: payAtCounterEnabled },
              ] as const
            )
              .filter((t) => t.enabled)
              .map((tender) => {
                const Icon = tender.icon;
                const active = selectedMethod === tender.id;
                return (
                  <button
                    key={tender.id}
                    type="button"
                    data-testid={`split-tender-${tender.id.toLowerCase()}`}
                    onClick={() => setSelectedMethod(tender.id)}
                    className={`inline-flex min-h-[36px] cursor-pointer items-center justify-center gap-1 rounded-[10px] border px-2 text-xs font-bold transition ${
                      active
                        ? "border-[var(--urqr-primary)] bg-[#FFF7ED] text-[var(--urqr-primary-active)]"
                        : "border-[var(--urqr-border)] bg-white text-[var(--urqr-text-muted)] hover:text-[var(--urqr-text)]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{tender.label}</span>
                  </button>
                );
              })}
          </div>

          {belowOnlineMinimum ? (
            <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
              Online UPI/Card splits require at least ₹1.00. Switch to Cash or tap Pay Remaining Balance.
            </p>
          ) : null}

          {actionError ? (
            <p
              role="alert"
              data-testid="chair-split-action-error"
              className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[11px] font-semibold text-[#B91C1C]"
            >
              {actionError}
            </p>
          ) : null}

          {statusNotice ? (
            <p
              role="status"
              data-testid="chair-split-status-notice"
              className="rounded-[10px] border border-[#86EFAC] bg-[#F0FDF4] px-3 py-2 text-[11px] font-semibold text-[#166534]"
            >
              {statusNotice}
            </p>
          ) : null}

          {/* Primary Actions */}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              data-testid="split-pay-share-btn"
              disabled={
                createShareMutation.isPending ||
                grossSelectedPaise <= 0 ||
                belowOnlineMinimum ||
                (activeMode === "CUSTOM" && customAmountPaise > splitState.availableToReservePaise) ||
                (activeMode === "ITEM_UNIT" && selectedUnits.length === 0)
              }
              onClick={() => createShareMutation.mutate({ payAllRemaining: false })}
              className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-[#5C3D26] px-4 py-2.5 text-sm font-bold text-white shadow-[0_6px_14px_rgba(92,61,38,0.22)] transition hover:bg-[#49301D] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {createShareMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Share2 className="h-4 w-4" />
              )}
              <span>
                {netPayablePaise === 0 && loyaltyPaise > 0
                  ? "Confirm ₹0 Share with Credit"
                  : `Pay My Share · ${formatINR(netPayablePaise)}`}
              </span>
            </button>

            {splitState.availableToReservePaise > netPayablePaise || splitState.paidPaise > 0 ? (
              <button
                type="button"
                data-testid="split-pay-remaining-btn"
                disabled={createShareMutation.isPending || splitState.availableToReservePaise <= 0}
                onClick={() => createShareMutation.mutate({ payAllRemaining: true })}
                className="inline-flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[var(--urqr-border)] bg-[var(--urqr-surface-alt)] px-4 py-2 text-xs font-bold text-[var(--urqr-text)] hover:bg-[var(--urqr-surface-container)] disabled:opacity-45"
              >
                <span>Pay Remaining Balance · {formatINR(splitState.availableToReservePaise)}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Share History & Live 5-Min Pending Reservations (Scenarios 1.2, 1.15, 1.17) */}
      {splitState.shares.length > 0 ? (() => {
        const isChairFullySettled = splitState.remainingDuePaise <= 0;
        return (
        <div className="flex flex-col gap-2 rounded-[14px] border border-[var(--urqr-border)] bg-[var(--urqr-surface)] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--urqr-text-muted)]">
              Split Payments ({splitState.shares.length})
            </p>
            {isChairFullySettled && orderId && trackingToken ? (
              <button
                type="button"
                data-testid="split-view-full-receipt-btn"
                onClick={() => {
                  const batchIds = Array.from(
                    new Set([orderId, ...splitState.orders.map((o) => o.orderId)]),
                  );
                  for (const round of splitState.orders) {
                    if (round.trackingToken) {
                      setActiveOrder({
                        orderId: round.orderId,
                        orderNumber: round.orderNumber,
                        trackingToken: round.trackingToken,
                        hotelCode: CHAIR_ROUTE_SENTINEL,
                        tableCode: splitState.chairCode || chairCode,
                        createdAt: new Date().toISOString(),
                      });
                    }
                  }
                  recordSettledBillBatch(batchIds);
                  void navigate({
                    to: "/order/$orderId/receipt",
                    params: { orderId },
                    search: { token: trackingToken },
                  });
                }}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-[#15803D] px-2.5 text-[10.5px] font-bold text-white shadow-2xs hover:bg-[#166534]"
              >
                <Receipt className="h-3 w-3" />
                <span>View Full Bill</span>
              </button>
            ) : !isChairFullySettled ? (
              <span
                data-testid="split-bill-locked-pill"
                className="inline-flex items-center gap-1 rounded-full border border-[#F3D9A4] bg-[#FEF6E7] px-2 py-0.5 text-[10px] font-semibold text-[#92400E]"
              >
                <Lock className="h-2.5 w-2.5" />
                <span>Bill unlocks at ₹0 due</span>
              </span>
            ) : null}
          </div>
          {!isChairFullySettled ? (
            <p className="rounded-lg border border-[#F3D9A4]/80 bg-[#FEF6E7]/70 px-2.5 py-1.5 text-[10.5px] font-medium text-[#7C4A0B]">
              Official Full &amp; Split Bills unlock once the remaining {formatINR(splitState.remainingDuePaise)} is paid (no unpaid orders left).
            </p>
          ) : null}
          <div className="flex flex-col gap-1.5">
            {splitState.shares.map((share: ChairSplitShareSummary) => {
              const countdown = formatCountdown(share.expiresAt, nowMs);
              const isPending = share.status === "PENDING" || share.status === "AWAITING_CASH";
              const isSettled = share.status === "CAPTURED" || share.status === "CASH_CONFIRMED";
              const receiptOpen = openReceiptIntentId === share.intentId;
              return (
                <div
                  key={share.intentId}
                  data-testid={`split-share-row-${share.shareIndex}`}
                  className="flex flex-col gap-2 rounded-[10px] border border-[var(--urqr-border)] bg-[var(--urqr-surface-alt)] px-2.5 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-bold text-[var(--urqr-text)]">
                        Share {share.shareIndex}/{share.totalShares} · {share.method}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--urqr-text-muted)]">
                        {isPending && countdown ? (
                          <>
                            <Clock className="h-3 w-3 text-amber-600" />
                            <span>Expires in {countdown}</span>
                          </>
                        ) : isSettled ? (
                          <span className="font-semibold text-emerald-700">Paid ✓</span>
                        ) : (
                          <span>{share.status}</span>
                        )}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono font-extrabold tabular-nums text-[var(--urqr-text)]">
                        {formatINR(share.amountPaise)}
                      </span>
                      {isSettled ? (
                        <>
                          <button
                            type="button"
                            data-testid={`toggle-share-receipt-${share.shareIndex}`}
                            onClick={() =>
                              setOpenReceiptIntentId((prev) =>
                                prev === share.intentId ? null : share.intentId,
                              )
                            }
                            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[var(--urqr-border)] bg-white px-2 text-[10.5px] font-bold text-[var(--urqr-primary-active)]"
                          >
                            <Receipt className="h-3 w-3" />
                            <span>{receiptOpen ? "Hide" : "Receipt"}</span>
                          </button>
                          <button
                            type="button"
                            data-testid={`open-share-thermal-${share.shareIndex}`}
                            disabled={!isChairFullySettled}
                            title={
                              isChairFullySettled
                                ? "View Share Thermal Bill"
                                : "Complete full chair payment to unlock Official Bill"
                            }
                            onClick={() => {
                              if (!isChairFullySettled) return;
                              if (orderId && trackingToken) {
                                const batchIds = Array.from(
                                  new Set([orderId, ...splitState.orders.map((o) => o.orderId)]),
                                );
                                for (const round of splitState.orders) {
                                  if (round.trackingToken) {
                                    setActiveOrder({
                                      orderId: round.orderId,
                                      orderNumber: round.orderNumber,
                                      trackingToken: round.trackingToken,
                                      hotelCode: CHAIR_ROUTE_SENTINEL,
                                      tableCode: splitState.chairCode || chairCode,
                                      createdAt: new Date().toISOString(),
                                    });
                                  }
                                }
                                recordSettledBillBatch(batchIds);
                                void navigate({
                                  to: "/order/$orderId/receipt",
                                  params: { orderId },
                                  search: {
                                    token: trackingToken,
                                    share: share.intentId,
                                  },
                                });
                                return;
                              }
                              setThermalShareModal(share);
                            }}
                            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[var(--urqr-primary)]/40 bg-[var(--urqr-surface)] px-2 text-[10.5px] font-bold text-[var(--urqr-primary-active)] hover:bg-[var(--urqr-surface-container)] disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <span>{isChairFullySettled ? "Bill" : "Locked"}</span>
                          </button>
                        </>
                      ) : null}
                      {isPending ? (
                        <button
                          type="button"
                          data-testid={`cancel-split-share-${share.intentId}`}
                          disabled={cancelShareMutation.isPending}
                          onClick={() => cancelShareMutation.mutate(share.intentId)}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[#FCA5A5] bg-white px-2 text-[10.5px] font-bold text-[#B91C1C]"
                        >
                          <X className="h-3 w-3" />
                          <span>Release</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {isSettled && receiptOpen ? (
                    <div
                      data-testid={`split-share-receipt-${share.shareIndex}`}
                      className="rounded-lg border border-dashed border-[var(--urqr-border)] bg-white px-2.5 py-2 text-[11px] text-[var(--urqr-text-muted)] space-y-0.5"
                    >
                      <div className="flex items-center justify-between font-bold text-[var(--urqr-text)]">
                        <span>Share #{share.shareIndex} Payment Receipt</span>
                        <span className="font-mono">{formatINR(share.amountPaise)}</span>
                      </div>
                      <p>Ref: <span className="font-mono">{share.intentId}</span> · Method: {share.method}</p>
                      {share.loyaltyAppliedPaise > 0 ? (
                        <p>Loyalty credit applied: {formatINR(share.loyaltyAppliedPaise)}</p>
                      ) : null}
                      <p className="text-[10.5px]">
                        GST Tax: Included once on main Chair {splitState.chairCode} GST bill (₹0 duplicate GST).
                      </p>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
        );
      })() : null}

      {thermalShareModal ? (() => {
        const share = thermalShareModal;
        const unitMatches =
          share.splitMode === "ITEM_UNIT"
            ? splitState.units.filter(
                (u: ChairSplitUnitItem) =>
                  u.claimedByIntentId === share.intentId && u.claimStatus === "PAID",
              )
            : [];
        const modalItems: PublicOrderItemExtended[] =
          unitMatches.length > 0
            ? unitMatches.map((u) => ({
                id: `${u.orderItemId}-${u.unitIndex}`,
                menuItemId: u.menuItemId,
                name:
                  u.addons.length > 0
                    ? `${u.name} (${u.addons.join(", ")})`
                    : u.name,
                quantity: 1,
                unitPricePaise: Math.max(0, u.unitPreTaxPaise - u.unitDiscountPaise),
                lineTotalPaise: Math.max(0, u.unitPreTaxPaise - u.unitDiscountPaise),
                addons: u.addons,
              }))
            : [
                {
                  id: share.intentId,
                  menuItemId: share.intentId,
                  name: `Chair ${splitState.chairCode} Split Payment (Share ${share.shareIndex}/${share.totalShares})`,
                  quantity: 1,
                  unitPricePaise: share.amountPaise,
                  lineTotalPaise: share.amountPaise,
                  addons: [],
                },
              ];
        const modalSubtotalPaise =
          unitMatches.length > 0
            ? unitMatches.reduce(
                (sum, u) => sum + Math.max(0, u.unitPreTaxPaise - u.unitDiscountPaise),
                0,
              )
            : share.amountPaise;
        const modalCgstPaise =
          unitMatches.length > 0
            ? unitMatches.reduce((sum, u) => sum + u.unitCgstPaise, 0)
            : 0;
        const modalSgstPaise =
          unitMatches.length > 0
            ? unitMatches.reduce((sum, u) => sum + u.unitSgstPaise, 0)
            : 0;
        const modalTaxPaise =
          unitMatches.length > 0
            ? unitMatches.reduce(
                (sum, u) => sum + u.unitCgstPaise + u.unitSgstPaise + u.unitVatPaise,
                0,
              )
            : 0;
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Share ${share.shareIndex} Thermal Receipt`}
            data-testid="split-share-thermal-modal"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          >
            <div className="flex max-h-[90dvh] w-full max-w-[390px] flex-col overflow-hidden rounded-[18px] bg-[var(--urqr-bg)] shadow-2xl">
              <div className="flex items-center justify-between border-b border-[var(--urqr-border)] bg-[var(--urqr-surface)] px-4 py-2.5">
                <span className="text-xs font-extrabold text-[var(--urqr-text)]">
                  Paid Receipt · {formatINR(share.amountPaise)}
                </span>
                <button
                  type="button"
                  onClick={() => setThermalShareModal(null)}
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-[var(--urqr-border)] text-[var(--urqr-text)] hover:bg-[var(--urqr-surface-container)]"
                  aria-label="Close share receipt"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="overflow-y-auto px-3 py-3">
                <ThermalReceiptSheet
                  hotelName={hotelName || "URQR Restaurant"}
                  hotelAddress={null}
                  hotelPhone={null}
                  hotelGstin={null}
                  billNumber={`SPL-${share.intentId.slice(-6).toUpperCase()}`}
                  formattedTimestamp={new Date().toLocaleString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  displayTable={displayTable}
                  orderNumber={splitState.orders[0]?.orderNumber || splitState.chairCode}
                  orderNumbers={splitState.orders.map((o) => o.orderNumber)}
                  items={modalItems}
                  subtotalPaise={modalSubtotalPaise}
                  discountPaise={share.loyaltyAppliedPaise}
                  cgstPaise={modalCgstPaise}
                  sgstPaise={modalSgstPaise}
                  taxPaise={modalTaxPaise}
                  totalPaise={share.amountPaise}
                  hasOrder
                  paymentMode={share.method}
                  isPaid
                  receiptNumber={share.intentId}
                  paidPaise={share.amountPaise}
                  balanceDuePaise={splitState.remainingDuePaise}
                  billTotalPaise={splitState.grandTotalPaise}
                  shareLabel={`SPLIT SHARE #${share.shareIndex} OF ${share.totalShares}`}
                  shareNote={`Chair Bill ${formatINR(splitState.grandTotalPaise)} · Paid This Share ${formatINR(share.amountPaise)} · Remaining Due ${formatINR(splitState.remainingDuePaise)}`}
                />
              </div>
            </div>
          </div>
        );
      })() : null}
    </div>
  );
}
