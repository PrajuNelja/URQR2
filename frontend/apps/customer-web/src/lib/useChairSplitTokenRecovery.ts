import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { fetchChairSplitState, isCustomerApiError } from "./customerApi";
import { resolveSettledSplitNavigationTarget } from "./selfPayContext";
import { CHAIR_ROUTE_SENTINEL, useSessionStore } from "../stores/sessionStore";

/**
 * Recovers settled chair split confirmation/receipt routes when opened or refreshed
 * with an older tracking token that predates settled-split token verification.
 */
export function useChairSplitTokenRecovery(params: {
  routeTo: "/order/$orderId/confirmed" | "/order/$orderId/receipt";
  orderId: string;
  trackingToken: string;
  hasOrder: boolean;
  isError: boolean;
  error: unknown;
  enabled?: boolean;
}): boolean {
  const {
    routeTo,
    orderId,
    trackingToken,
    hasOrder,
    isError,
    error,
    enabled = true,
  } = params;
  const navigate = useNavigate();
  const tableCode = useSessionStore((s) => s.tableCode);
  const qrToken = useSessionStore((s) => s.qrToken);
  const getChairSessionToken = useSessionStore((s) => s.getChairSessionToken);
  const setActiveOrder = useSessionStore((s) => s.setActiveOrder);
  const recordSettledBillBatch = useSessionStore((s) => s.recordSettledBillBatch);
  const navigatedKeyRef = useRef<string | null>(null);

  const chairSessionToken = tableCode ? getChairSessionToken(tableCode) : null;
  const canRecover =
    enabled &&
    !hasOrder &&
    isError &&
    isCustomerApiError(error) &&
    error.status === 401 &&
    Boolean(orderId && tableCode && (qrToken || chairSessionToken));

  const recoveryQuery = useQuery({
    queryKey: [
      "customer",
      "split-token-recovery",
      orderId,
      trackingToken,
      tableCode ?? "",
    ],
    queryFn: ({ signal }) =>
      fetchChairSplitState(
        {
          chairCode: tableCode!,
          qrToken,
          chairSessionToken,
        },
        signal,
      ),
    enabled: canRecover,
    retry: false,
    staleTime: 0,
  });

  useEffect(() => {
    const splitState = recoveryQuery.data;
    if (!canRecover || !splitState || !tableCode) return;
    if (splitState.grandTotalPaise <= 0 || splitState.remainingDuePaise !== 0) {
      return;
    }
    const target = resolveSettledSplitNavigationTarget({
      preferredOrderId: orderId,
      allowPreferredToken: false,
      rounds: splitState.orders,
      settledTrackingToken: splitState.settledTrackingToken,
    });
    if (
      !target.orderId ||
      !target.trackingToken ||
      target.trackingToken === trackingToken
    ) {
      return;
    }
    const navKey = `${target.orderId}:${target.trackingToken}`;
    if (navigatedKeyRef.current === navKey) return;
    navigatedKeyRef.current = navKey;

    const batchIds: string[] = [];
    for (const round of splitState.orders) {
      batchIds.push(round.orderId);
      const roundToken =
        round.trackingToken ||
        (round.orderId === target.orderId ? target.trackingToken : null);
      if (roundToken) {
        setActiveOrder({
          orderId: round.orderId,
          orderNumber: round.orderNumber,
          trackingToken: roundToken,
          hotelCode: CHAIR_ROUTE_SENTINEL,
          tableCode,
          createdAt: new Date().toISOString(),
        });
      }
    }
    recordSettledBillBatch(batchIds);
    void navigate({
      to: routeTo,
      params: { orderId: target.orderId },
      search: { token: target.trackingToken },
      replace: true,
    });
  }, [
    canRecover,
    navigate,
    orderId,
    recordSettledBillBatch,
    recoveryQuery.data,
    routeTo,
    setActiveOrder,
    tableCode,
    trackingToken,
  ]);

  return canRecover && recoveryQuery.isLoading;
}
