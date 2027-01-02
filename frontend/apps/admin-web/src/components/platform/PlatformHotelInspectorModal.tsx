import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, BadgeCheck, BellPlus, X } from "lucide-react";
import {
  assignPlatformSaasPlan,
  confirmHotelRenewal,
  fetchPlatformHotelAnalytics,
  fetchPlatformSaasPlanAssignmentContext,
  formatAdminApiError,
  listPlatformSaasPlans,
  listPlatformHotelMessages,
  sendPlatformMessage,
  type PlatformHotelSummary,
  type PlatformMessageCategory,
} from "../../lib/adminApi";
import { adminQueryKeys } from "../../lib/queryClient";
import { useAutoDismissNotice } from "../../lib/useAutoDismissNotice";

export interface PlatformHotelInspectorModalProps {
  hotel: PlatformHotelSummary | null;
  broadcastOnly?: boolean;
  onClose: () => void;
  onRenewalConfirmed?: () => void;
}

function defaultValidUntil(): string {
  const date = new Date();
  date.setDate(date.getDate() + 7);
  return date.toISOString();
}

function formatCurrency(amount: number, currencyCode: string): string {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currencyCode,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currencyCode} ${amount.toFixed(2)}`;
  }
}

function formatSaasPrice(amountPaise: number | null): string {
  return amountPaise == null ? "Not available" : formatCurrency(amountPaise / 100, "INR");
}

export function PlatformHotelInspectorModal({
  hotel,
  broadcastOnly = false,
  onClose,
  onRenewalConfirmed,
}: PlatformHotelInspectorModalProps) {
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState<PlatformMessageCategory>("GENERAL");
  const [sendToAll, setSendToAll] = useState(broadcastOnly);
  const [renewBy, setRenewBy] = useState("");
  const [selectedPlanCode, setSelectedPlanCode] = useState("");
  const [billingInterval, setBillingInterval] = useState<"MONTHLY" | "ANNUAL">("MONTHLY");
  const [selectedHotelIdsOverride, setSelectedHotelIdsOverride] = useState<string[] | null>(null);
  const [selectedStationCodes, setSelectedStationCodes] = useState<Record<string, string[]>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  useAutoDismissNotice(feedback, () => setFeedback(null));

  const hotelId = hotel?.hotelId ?? "";

  const analyticsQuery = useQuery({
    queryKey: adminQueryKeys.platformHotelAnalytics(hotelId),
    enabled: Boolean(hotelId) && !broadcastOnly,
    queryFn: () => fetchPlatformHotelAnalytics(hotelId),
  });

  const messagesQuery = useQuery({
    queryKey: adminQueryKeys.platformHotelMessages(hotelId),
    enabled: Boolean(hotelId) && !broadcastOnly,
    queryFn: () => listPlatformHotelMessages(hotelId),
  });

  const planAssignmentContextQuery = useQuery({
    queryKey: ["platform", "saas-plan-assignment", hotelId] as const,
    enabled: Boolean(hotelId) && !broadcastOnly,
    queryFn: () => fetchPlatformSaasPlanAssignmentContext(hotelId),
  });

  const saasPlansQuery = useQuery({
    queryKey: ["platform", "saas-plans"],
    enabled: Boolean(hotelId) && !broadcastOnly,
    queryFn: listPlatformSaasPlans,
  });

  const allSaasPlans = saasPlansQuery.data ?? [];
  const availableSaasPlans = allSaasPlans.filter((plan) => plan.published);
  const assignmentContext = planAssignmentContextQuery.data;
  const activeSaasPlan = availableSaasPlans.find((plan) => plan.planCode ===
    (selectedPlanCode || assignmentContext?.subscription?.planCode)) ?? availableSaasPlans[0];
  const currentSubscription = assignmentContext?.subscription;
  const initialBillingInterval = !selectedPlanCode
    && currentSubscription?.planCode === activeSaasPlan?.planCode
    && currentSubscription?.billingInterval === "ANNUAL"
    ? "ANNUAL"
    : billingInterval;
  const resolvedBillingInterval = initialBillingInterval === "ANNUAL" && activeSaasPlan?.annualPricePaise == null
    ? "MONTHLY" : initialBillingInterval;
  const includesKitchen = activeSaasPlan?.enabledModules.includes("KITCHEN_KDS") ?? false;
  const eligibleHotels = (assignmentContext?.hotels ?? []).filter((groupHotel) => groupHotel.hotelStatus === "ACTIVE");
  const initialSelectedHotelIds = (() => {
    if (!activeSaasPlan || eligibleHotels.length === 0) return [];
    const currentlyIncluded = eligibleHotels.filter((groupHotel) =>
      groupHotel.includedInPlan && assignmentContext?.subscription?.planCode === activeSaasPlan.planCode,
    );
    const base = currentlyIncluded.length ? currentlyIncluded : eligibleHotels;
    const targetFirst = [
      ...base.filter((groupHotel) => groupHotel.hotelId === hotelId),
      ...base.filter((groupHotel) => groupHotel.hotelId !== hotelId),
    ];
    return targetFirst.slice(0, activeSaasPlan.maxHotels ?? targetFirst.length).map((groupHotel) => groupHotel.hotelId);
  })();
  const selectedHotelIds = selectedHotelIdsOverride ?? initialSelectedHotelIds;
  const selectedHotels = (assignmentContext?.hotels ?? []).filter((groupHotel) =>
    selectedHotelIds.includes(groupHotel.hotelId),
  );
  const defaultStationCodes = (groupHotel: NonNullable<typeof assignmentContext>["hotels"][number]) => {
    const currentSelection = assignmentContext?.subscription?.planCode === activeSaasPlan?.planCode
      && groupHotel.includedInPlan
      ? groupHotel.activeStationOptions.filter((station) => station.includedInPlan).map((station) => station.code)
      : [];
    const availableCodes = groupHotel.activeStationOptions.map((station) => station.code);
    const baseCodes = currentSelection.length ? currentSelection : availableCodes;
    return baseCodes.slice(0, activeSaasPlan?.maxActiveStationsPerHotel ?? baseCodes.length);
  };
  const stationSelectionProblems = selectedHotels.flatMap((groupHotel) => {
    if (!includesKitchen) return [];
    const selectedCodes = selectedStationCodes[groupHotel.hotelId] ?? defaultStationCodes(groupHotel);
    const activeCodes = groupHotel.activeStationOptions.map((station) => station.code);
    return [
      ...(selectedCodes.length === 0 ? [`${groupHotel.hotelName} needs at least one selected kitchen station.`] : []),
      ...(activeSaasPlan?.maxActiveStationsPerHotel != null
        && selectedCodes.length > activeSaasPlan.maxActiveStationsPerHotel
        ? [`${groupHotel.hotelName} exceeds the ${activeSaasPlan.maxActiveStationsPerHotel} station allowance.`] : []),
      ...(selectedCodes.some((code) => !activeCodes.includes(code))
        ? [`${groupHotel.hotelName} has an inactive station selected.`] : []),
    ];
  });
  const planAssignmentMutation = useMutation({
    mutationFn: () => {
      if (!activeSaasPlan) throw new Error("Select a published SaaS plan first.");
      if (!assignmentContext?.manualPlanActivationEnabled || !activeSaasPlan.manualPlanActivationEnabled) {
        throw new Error("Manual SaaS plan assignment is disabled in this environment.");
      }
      if (assignmentContext.subscription?.providerSubscriptionId) {
        throw new Error("This group has a paid Razorpay subscription. Manage plan changes through the billing workflow.");
      }
      if (assignmentContext.hasPendingActivationRequest) {
        throw new Error("A SaaS plan activation request is already waiting for review.");
      }
      if (!selectedHotelIds.includes(hotelId)) throw new Error("Include the inspected hotel in this plan assignment.");
      if (selectedHotelIds.length === 0) throw new Error("Select at least one active hotel.");
      if (activeSaasPlan.maxHotels != null && selectedHotelIds.length > activeSaasPlan.maxHotels) {
        throw new Error(`Select no more than ${activeSaasPlan.maxHotels} hotels for this plan.`);
      }
      if (stationSelectionProblems.length) throw new Error(stationSelectionProblems[0]);
      const priceAvailable = resolvedBillingInterval === "MONTHLY"
        ? activeSaasPlan.monthlyPricePaise != null : activeSaasPlan.annualPricePaise != null;
      if (!priceAvailable) throw new Error(`The ${resolvedBillingInterval.toLowerCase()} interval is not priced for this plan.`);
      return assignPlatformSaasPlan(hotelId, {
        planCode: activeSaasPlan.planCode,
        billingInterval: resolvedBillingInterval,
        hotelSelections: selectedHotels.map((groupHotel) => ({
          hotelId: groupHotel.hotelId,
          stationCodes: includesKitchen
            ? selectedStationCodes[groupHotel.hotelId] ?? defaultStationCodes(groupHotel)
            : [],
        })),
      });
    },
    onSuccess: (res) => {
      setErrorMsg(null);
      setSelectedPlanCode(res.planCode);
      setBillingInterval(res.billingInterval === "ANNUAL" ? "ANNUAL" : "MONTHLY");
      setFeedback(`${res.planName} assigned to ${res.selectedHotels.length} hotel${res.selectedHotels.length === 1 ? "" : "s"} in ${res.groupName}.`);
      void queryClient.invalidateQueries({ queryKey: ["platform", "saas-plan-assignment", hotelId] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "platform", "saas-activation-requests"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "kitchen-stations"] });
    },
    onError: (err) => setErrorMsg(formatAdminApiError(err)),
  });

  const toggleHotel = (groupHotelId: string, checked: boolean) => {
    setSelectedHotelIdsOverride((previous) => {
      const ids = previous ?? initialSelectedHotelIds;
      return checked
        ? ids.includes(groupHotelId) ? ids : [...ids, groupHotelId]
        : ids.filter((id) => id !== groupHotelId);
    });
    if (checked) {
      const groupHotel = assignmentContext?.hotels.find((item) => item.hotelId === groupHotelId);
      if (groupHotel) setSelectedStationCodes((previous) => ({
        ...previous,
        [groupHotelId]: previous[groupHotelId] ?? defaultStationCodes(groupHotel),
      }));
    }
  };

  const toggleStation = (groupHotelId: string, stationCode: string, checked: boolean) => {
    const groupHotel = assignmentContext?.hotels.find((item) => item.hotelId === groupHotelId);
    const current = selectedStationCodes[groupHotelId] ?? (groupHotel ? defaultStationCodes(groupHotel) : []);
    setSelectedStationCodes((previous) => ({
      ...previous,
      [groupHotelId]: checked
        ? current.includes(stationCode) ? current : [...current, stationCode]
        : current.filter((code) => code !== stationCode),
    }));
  };

  const sendMutation = useMutation({
    mutationFn: sendPlatformMessage,
    onSuccess: (res) => {
      setSubject("");
      setBody("");
      setRenewBy("");
      setErrorMsg(null);
      setFeedback(
        `Sent ${res.category} message to ${res.recipientCount} ${res.recipientCount === 1 ? "hotel" : "hotels"}.`,
      );
      if (hotelId) {
        void queryClient.invalidateQueries({
          queryKey: adminQueryKeys.platformHotelMessages(hotelId),
        });
      }
    },
    onError: (err) => setErrorMsg(formatAdminApiError(err)),
  });

  const renewalMutation = useMutation({
    mutationFn: () => confirmHotelRenewal(hotelId),
    onSuccess: (res) => {
      setErrorMsg(null);
      setFeedback(
        `Renewal confirmed for ${res.hotelId} (${res.clearedSubscriptionNotices} notice(s) cleared).`,
      );
      void queryClient.invalidateQueries({
        queryKey: ["admin", "platform", "hotels"],
      });
      void queryClient.invalidateQueries({
        queryKey: adminQueryKeys.platformHotelMessages(hotelId),
      });
      onRenewalConfirmed?.();
    },
    onError: (err) => setErrorMsg(formatAdminApiError(err)),
  });

  const handleSend = (event: FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    if (!subject.trim() || !body.trim()) {
      setErrorMsg("Subject and message body are required.");
      return;
    }
    if (!sendToAll && !hotelId) {
      setErrorMsg("Select a hotel or enable Send to all hotels.");
      return;
    }
    sendMutation.mutate({
      subject: subject.trim(),
      body: body.trim(),
      category,
      sendToAll,
      hotelIds: sendToAll ? [] : [hotelId],
      validUntil: defaultValidUntil(),
      ...(category === "SUBSCRIPTION" && renewBy
        ? { renewBy: new Date(`${renewBy}T23:59:59+05:30`).toISOString() }
        : {}),
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={
        broadcastOnly
          ? "Platform Broadcast Message"
          : `Inspect ${hotel?.name ?? hotelId}`
      }
      data-testid="platform-hotel-inspector-modal"
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto no-scrollbar rounded-2xl bg-[var(--urqr-surface)] border border-[var(--urqr-border)] shadow-xl p-6 flex flex-col gap-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--urqr-primary)]">
              {broadcastOnly ? "Platform Broadcast" : `Hotel Insights · ${hotelId}`}
            </p>
            <h2 className="text-lg font-bold text-[var(--urqr-text)]">
              {broadcastOnly
                ? "Notify All Provisioned Hotels"
                : `${hotel?.name ?? hotelId} — Analytics, Messages & Renewal`}
            </h2>
          </div>
          <button
            type="button"
            data-testid="close-hotel-inspector-btn"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[var(--urqr-surface-alt)] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {!broadcastOnly && hotel && (
          <section
            data-testid="platform-hotel-saas-assignment"
            className="rounded-xl border border-[var(--urqr-border)] bg-[var(--urqr-surface-alt)] p-4 flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--urqr-text-secondary)]">
                  SaaS plan assignment
                </h3>
                <p className="text-[11px] text-[var(--urqr-text-muted)]">
                  Group: <strong>{assignmentContext?.groupName ?? (planAssignmentContextQuery.isLoading ? "Loading..." : "Unavailable")}</strong>
                  {assignmentContext?.subscription && (
                    <> · Active: <strong>{assignmentContext.subscription.planName} ({assignmentContext.subscription.status})</strong></>
                  )}
                </p>
                <p className="mt-1 text-[11px] text-[var(--urqr-text-muted)]">
                  Published plans from SaaS Plans are available here. Hotel and station selections apply to this whole group.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <label className="flex flex-col gap-1 text-[10px] font-semibold text-[var(--urqr-text-secondary)]">
                  SaaS plan
                  <select
                    aria-label="SaaS plan"
                    data-testid="platform-hotel-saas-plan-select"
                    value={activeSaasPlan?.planCode ?? ""}
                    disabled={saasPlansQuery.isLoading || allSaasPlans.length === 0}
                    onChange={(event) => {
                      setSelectedPlanCode(event.target.value);
                      setBillingInterval("MONTHLY");
                      setSelectedHotelIdsOverride(null);
                      setSelectedStationCodes({});
                    }}
                    className="min-w-56 rounded-lg border border-[var(--urqr-border)] bg-white px-2.5 py-2 text-xs font-semibold text-[var(--urqr-text)]"
                  >
                    {allSaasPlans.length === 0 && <option value="">No SaaS plans have been created</option>}
                    {allSaasPlans.length > 0 && !activeSaasPlan && <option value="">Select a published plan</option>}
                    {allSaasPlans.map((plan) => (
                      <option key={plan.planCode} value={plan.planCode} disabled={!plan.published}>
                        {plan.displayName} · {formatSaasPrice(plan.monthlyPricePaise)}/month{plan.published ? "" : " (Draft · publish to assign)"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[10px] font-semibold text-[var(--urqr-text-secondary)]">
                  Billing interval
                  <select
                    aria-label="SaaS billing interval"
                    data-testid="platform-hotel-saas-interval-select"
                    value={resolvedBillingInterval}
                    disabled={!activeSaasPlan || planAssignmentMutation.isPending}
                    onChange={(event) => setBillingInterval(event.target.value as "MONTHLY" | "ANNUAL")}
                    className="min-w-28 rounded-lg border border-[var(--urqr-border)] bg-white px-2.5 py-2 text-xs font-semibold text-[var(--urqr-text)]"
                  >
                    <option value="MONTHLY">Monthly · {formatSaasPrice(activeSaasPlan?.monthlyPricePaise ?? null)}</option>
                    {activeSaasPlan?.annualPricePaise != null && (
                      <option value="ANNUAL">Annual · {formatSaasPrice(activeSaasPlan.annualPricePaise)}</option>
                    )}
                  </select>
                </label>
              </div>
            </div>

            {planAssignmentContextQuery.isLoading || saasPlansQuery.isLoading ? (
              <p role="status" className="text-xs text-[var(--urqr-text-muted)]">Loading SaaS plans and group outlets...</p>
            ) : planAssignmentContextQuery.isError || saasPlansQuery.isError ? (
              <p role="alert" className="text-xs text-[var(--urqr-error)]">
                {formatAdminApiError(planAssignmentContextQuery.error ?? saasPlansQuery.error, "Could not load SaaS assignment details.")}
              </p>
            ) : (
              <>
                {!activeSaasPlan && <p className="text-xs text-[var(--urqr-text-muted)]">Created draft plans are listed in the selector. Publish a plan before assigning it to a hotel group.</p>}
                {activeSaasPlan && !activeSaasPlan.manualPlanActivationEnabled && (
                  <p className="rounded-lg bg-[var(--urqr-warning-bg)] px-3 py-2 text-xs">
                    This plan is not enabled for direct manual assignment. Enable manual activation in SaaS Plans or use its paid billing flow.
                  </p>
                )}
                {assignmentContext && !assignmentContext.manualPlanActivationEnabled && (
                  <p className="rounded-lg bg-[var(--urqr-warning-bg)] px-3 py-2 text-xs">
                    Direct SaaS assignment is disabled in this environment.
                  </p>
                )}
                {assignmentContext?.subscription?.providerSubscriptionId && (
                  <p className="rounded-lg bg-[var(--urqr-warning-bg)] px-3 py-2 text-xs">
                    This group has a paid Razorpay subscription. Manage plan changes through the billing workflow.
                  </p>
                )}
                {assignmentContext?.hasPendingActivationRequest && (
                  <p className="rounded-lg bg-[var(--urqr-warning-bg)] px-3 py-2 text-xs">
                    A SaaS plan activation request for this group is waiting for review.
                  </p>
                )}
                {assignmentContext && assignmentContext.groupStatus !== "ACTIVE" && (
                  <p className="rounded-lg bg-[var(--urqr-warning-bg)] px-3 py-2 text-xs">
                    This property group is {assignmentContext.groupStatus.toLowerCase()}; plan assignment is unavailable.
                  </p>
                )}

                {activeSaasPlan && assignmentContext && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--urqr-border)] pt-3 text-[11px]">
                      <span>
                        Plan limits: {activeSaasPlan.maxHotels == null ? "unlimited hotels" : `${activeSaasPlan.maxHotels} hotel${activeSaasPlan.maxHotels === 1 ? "" : "s"}`}
                        {includesKitchen && ` · ${activeSaasPlan.maxActiveStationsPerHotel == null ? "unlimited" : activeSaasPlan.maxActiveStationsPerHotel} active kitchen stations per hotel`}
                      </span>
                      <span className="font-semibold">
                        Selected {selectedHotelIds.length}{activeSaasPlan.maxHotels == null ? "" : ` / ${activeSaasPlan.maxHotels}`} hotels
                      </span>
                    </div>
                    <div className="grid gap-2">
                      {assignmentContext.hotels.map((groupHotel) => {
                        const checked = selectedHotelIds.includes(groupHotel.hotelId);
                        const selectedCodes = selectedStationCodes[groupHotel.hotelId] ?? defaultStationCodes(groupHotel);
                        const atHotelLimit = activeSaasPlan.maxHotels != null
                          && selectedHotelIds.length >= activeSaasPlan.maxHotels;
                        return (
                          <div key={groupHotel.hotelId} className="rounded-lg border border-[var(--urqr-border)] bg-white p-3">
                            <label className={`flex items-start gap-2 text-xs ${groupHotel.hotelStatus === "ACTIVE" ? "cursor-pointer" : "opacity-60"}`}>
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={groupHotel.hotelStatus !== "ACTIVE" || groupHotel.hotelId === hotelId || (!checked && atHotelLimit)}
                                onChange={(event) => toggleHotel(groupHotel.hotelId, event.target.checked)}
                                className="mt-0.5 rounded border-[var(--urqr-border)]"
                              />
                              <span className="min-w-0 flex-1">
                                <strong>{groupHotel.hotelName}</strong>
                                <span className="ml-2 text-[var(--urqr-text-muted)]">{groupHotel.hotelId} · {groupHotel.hotelStatus}</span>
                                {groupHotel.hotelId === hotelId && <span className="ml-2 text-[var(--urqr-primary)]">(inspected hotel)</span>}
                              </span>
                            </label>
                            {checked && includesKitchen && (
                              <div className="mt-2 border-t border-[var(--urqr-border)] pt-2">
                                <p className="mb-1 text-[10px] font-semibold text-[var(--urqr-text-secondary)]">
                                  Kitchen stations · {selectedCodes.length}{activeSaasPlan.maxActiveStationsPerHotel == null ? "" : ` / ${activeSaasPlan.maxActiveStationsPerHotel}`}
                                </p>
                                {groupHotel.activeStationOptions.length === 0 ? (
                                  <p className="text-[11px] text-[var(--urqr-error)]">No active kitchen stations are configured for this hotel.</p>
                                ) : (
                                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                                    {groupHotel.activeStationOptions.map((station) => {
                                      const stationChecked = selectedCodes.includes(station.code);
                                      const atStationLimit = activeSaasPlan.maxActiveStationsPerHotel != null
                                        && selectedCodes.length >= activeSaasPlan.maxActiveStationsPerHotel;
                                      return (
                                        <label key={station.code} className="inline-flex items-center gap-1.5 text-[11px]">
                                          <input
                                            type="checkbox"
                                            checked={stationChecked}
                                            disabled={!stationChecked && atStationLimit}
                                            onChange={(event) => toggleStation(groupHotel.hotelId, station.code, event.target.checked)}
                                            className="rounded border-[var(--urqr-border)]"
                                          />
                                          {station.label}
                                        </label>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {stationSelectionProblems.map((problem) => (
                      <p key={problem} role="alert" className="text-xs font-semibold text-[var(--urqr-error)]">{problem}</p>
                    ))}
                    <button
                      type="button"
                      data-testid="platform-hotel-assign-saas-plan"
                      disabled={
                        planAssignmentMutation.isPending
                        || !assignmentContext.manualPlanActivationEnabled
                        || !activeSaasPlan.manualPlanActivationEnabled
                        || Boolean(assignmentContext.subscription?.providerSubscriptionId)
                        || assignmentContext.hasPendingActivationRequest
                        || assignmentContext.groupStatus !== "ACTIVE"
                        || !selectedHotelIds.includes(hotelId)
                        || selectedHotelIds.length === 0
                        || stationSelectionProblems.length > 0
                        || (resolvedBillingInterval === "MONTHLY" ? activeSaasPlan.monthlyPricePaise == null : activeSaasPlan.annualPricePaise == null)
                      }
                      onClick={() => {
                        setErrorMsg(null);
                        setFeedback(null);
                        planAssignmentMutation.mutate();
                      }}
                      className="self-start rounded-lg bg-[var(--urqr-accent)] px-3 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {planAssignmentMutation.isPending ? "Assigning SaaS plan..." : "Apply plan to selected hotels"}
                    </button>
                  </>
                )}
              </>
            )}
          </section>
        )}
        {!broadcastOnly && hotel && (
          <section className="rounded-xl border border-[var(--urqr-border)] bg-[var(--urqr-surface-alt)] p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--urqr-text-secondary)]">
                <BarChart3 className="w-4 h-4 text-[var(--urqr-primary)]" aria-hidden="true" />
                <span>Platform Performance</span>
              </div>
              <button
                type="button"
                data-testid="confirm-hotel-renewal-btn"
                disabled={renewalMutation.isPending}
                onClick={() => renewalMutation.mutate()}
                className="h-8 px-3 rounded-lg bg-[var(--urqr-success)] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <BadgeCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {renewalMutation.isPending ? "Confirming..." : "Confirm Renewal"}
                </span>
              </button>
            </div>

            {analyticsQuery.isLoading ? (
              <p className="text-xs text-[var(--urqr-text-muted)]">
                Loading hotel analytics...
              </p>
            ) : analyticsQuery.data ? (
              <div
                data-testid="platform-hotel-analytics-cards"
                className="grid grid-cols-2 sm:grid-cols-4 gap-3"
              >
                <div className="rounded-lg bg-white border border-[var(--urqr-border)] p-3">
                  <p className="text-[11px] text-[var(--urqr-text-muted)]">Paid Sales</p>
                  <p className="text-sm font-bold text-[var(--urqr-text)]">
                    {formatCurrency(
                      analyticsQuery.data.grossSales,
                      analyticsQuery.data.currencyCode,
                    )}
                  </p>
                </div>
                <div className="rounded-lg bg-white border border-[var(--urqr-border)] p-3">
                  <p className="text-[11px] text-[var(--urqr-text-muted)]">Paid Orders</p>
                  <p className="text-sm font-bold text-[var(--urqr-text)]">
                    {analyticsQuery.data.orderCount}
                  </p>
                </div>
                <div className="rounded-lg bg-white border border-[var(--urqr-border)] p-3">
                  <p className="text-[11px] text-[var(--urqr-text-muted)]">Active Chairs</p>
                  <p className="text-sm font-bold text-[var(--urqr-text)]">
                    {analyticsQuery.data.activeChairs}
                  </p>
                </div>
                <div className="rounded-lg bg-white border border-[var(--urqr-border)] p-3">
                  <p className="text-[11px] text-[var(--urqr-text-muted)]">Total Chairs</p>
                  <p className="text-sm font-bold text-[var(--urqr-text)]">
                    {analyticsQuery.data.totalChairs}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--urqr-text-muted)]">
                Analytics unavailable for this hotel.
              </p>
            )}
          </section>
        )}

        {feedback && (
          <p
            data-testid="platform-inspector-feedback"
            className="text-xs font-semibold text-[var(--urqr-success)] bg-[var(--urqr-success-bg)] px-3 py-2 rounded-lg"
          >
            {feedback}
          </p>
        )}
        {errorMsg && (
          <p
            role="alert"
            className="text-xs font-semibold text-[var(--urqr-error)] bg-[var(--urqr-error-bg)] px-3 py-2 rounded-lg"
          >
            {errorMsg}
          </p>
        )}

        <form onSubmit={handleSend} className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--urqr-text-secondary)] flex items-center gap-1.5">
              <BellPlus className="w-4 h-4 text-[var(--urqr-primary)]" aria-hidden="true" />
              <span>Send Platform Message</span>
            </h3>
            {!broadcastOnly && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendToAll}
                  onChange={(e) => setSendToAll(e.target.checked)}
                />
                <span>Send to all hotels</span>
              </label>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs font-semibold">
              Category
              <select
                data-testid="platform-message-category"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as PlatformMessageCategory)
                }
                className="h-9 rounded-lg border border-[var(--urqr-border-strong)] bg-white px-2.5 text-xs"
              >
                <option value="GENERAL">GENERAL</option>
                <option value="SUBSCRIPTION">SUBSCRIPTION</option>
                <option value="FESTIVAL">FESTIVAL</option>
                <option value="OFFER">OFFER</option>
              </select>
            </label>

            {category === "SUBSCRIPTION" && (
              <label className="flex flex-col gap-1 text-xs font-semibold">
                Renew By (optional)
                <input
                  type="date"
                  value={renewBy}
                  onChange={(e) => setRenewBy(e.target.value)}
                  className="h-9 rounded-lg border border-[var(--urqr-border-strong)] bg-white px-2.5 text-xs"
                />
              </label>
            )}
          </div>

          <label className="flex flex-col gap-1 text-xs font-semibold">
            Subject
            <input
              type="text"
              data-testid="platform-message-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Scheduled Maintenance or Renewal Notice"
              className="h-9 rounded-lg border border-[var(--urqr-border-strong)] bg-white px-3 text-xs"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs font-semibold">
            Message
            <textarea
              data-testid="platform-message-body"
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write announcement or renewal instructions..."
              className="rounded-lg border border-[var(--urqr-border-strong)] bg-white p-2.5 text-xs"
            />
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              data-testid="send-platform-message-btn"
              disabled={sendMutation.isPending}
              className="h-9 px-4 rounded-lg bg-[var(--urqr-primary)] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              {sendMutation.isPending ? "Sending..." : "Send Message"}
            </button>
          </div>
        </form>

        {!broadcastOnly && (
          <section className="flex flex-col gap-2 border-t border-[var(--urqr-border)] pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--urqr-text-secondary)]">
              Recent Messages Sent to {hotel?.name ?? hotelId}
            </h3>
            {messagesQuery.isLoading ? (
              <p className="text-xs text-[var(--urqr-text-muted)]">
                Loading message history...
              </p>
            ) : (messagesQuery.data ?? []).length === 0 ? (
              <p className="text-xs text-[var(--urqr-text-muted)]">
                No platform messages sent to this hotel yet.
              </p>
            ) : (
              <div className="flex flex-col gap-2 max-h-48 overflow-y-auto no-scrollbar">
                {(messagesQuery.data ?? []).map((msg) => (
                  <div
                    key={msg.messageId}
                    data-testid={`platform-hotel-message-${msg.messageId}`}
                    className="rounded-lg border border-[var(--urqr-border)] bg-[var(--urqr-surface-alt)] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--urqr-text)]">
                        {msg.subject}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-white border border-[var(--urqr-border)] font-mono text-[10px] font-bold">
                        {msg.category}
                      </span>
                    </div>
                    <p className="mt-1 text-[var(--urqr-text-secondary)]">
                      {msg.body}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
