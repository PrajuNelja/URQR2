import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Building2, CreditCard, RefreshCw, Save, ShieldCheck } from "lucide-react";
import {
  configurePlatformSaasPlan,
  approvePlatformSaasActivationRequest,
  formatAdminApiError,
  getPlatformHotelChairMultiplier,
  listPlatformHotels,
  listPlatformSaasPlans,
  listPlatformSaasActivationRequests,
  listPlatformFailedSaasWebhooks,
  listPlatformSaasPlanImpacts,
  rejectPlatformSaasActivationRequest,
  setPlatformHotelChairMultiplier,
  type SaasPlan,
} from "../lib/adminApi";
import { useAdminAuthStore } from "../stores/adminAuthStore";

const MODULES = [
  ["CUSTOMER_QR", "Customer QR ordering"],
  ["WAITER_MOBILE", "Waiter mobile"],
  ["WAITER_TABLET", "Waiter tablet"],
  ["KITCHEN_KDS", "Kitchen display"],
  ["MANAGER_POS", "Manager POS"],
] as const;

interface PlanDraft {
  planCode: string;
  displayName: string;
  description: string;
  monthlyPrice: string;
  annualPrice: string;
  maxHotels: string;
  maxActiveChairsPerHotel: string;
  maxActiveStationsPerHotel: string;
  maxManagersPerHotel: string;
  maxStaffPerHotel: string;
  trialDays: string;
  enabledModules: string[];
}

const emptyDraft: PlanDraft = {
  planCode: "STARTER",
  displayName: "",
  description: "",
  monthlyPrice: "",
  annualPrice: "",
  maxHotels: "",
  maxActiveChairsPerHotel: "",
  maxActiveStationsPerHotel: "",
  maxManagersPerHotel: "",
  maxStaffPerHotel: "",
  trialDays: "0",
  enabledModules: ["CUSTOMER_QR", "WAITER_MOBILE", "WAITER_TABLET", "KITCHEN_KDS", "MANAGER_POS"],
};
const EMPTY_PLANS: SaasPlan[] = [];

function toRupees(paise: number | null): string {
  return paise == null ? "" : (paise / 100).toFixed(2);
}

function parseRupees(value: string, label: string, required: boolean): number | null {
  const normalized = value.trim();
  if (!normalized) {
    if (required) throw new Error(`${label} is required.`);
    return null;
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error(`${label} must be a positive INR amount with up to two decimals.`);
  }
  const [whole, fraction = ""] = normalized.split(".");
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(paise) || paise <= 0) throw new Error(`${label} must be greater than ₹0.`);
  return paise;
}

function parsePositiveLimit(value: string, label: string): number | null {
  const normalized = value.trim();
  if (!normalized) return null;
  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${label} must be a positive whole number or blank for unlimited.`);
  return parsed;
}

function draftFromPlan(plan: SaasPlan): PlanDraft {
  return {
    planCode: plan.planCode,
    displayName: plan.displayName,
    description: plan.description,
    monthlyPrice: toRupees(plan.monthlyPricePaise),
    annualPrice: toRupees(plan.annualPricePaise),
    maxHotels: plan.maxHotels?.toString() ?? "",
    maxActiveChairsPerHotel: plan.maxActiveChairsPerHotel?.toString() ?? "",
    maxActiveStationsPerHotel: plan.maxActiveStationsPerHotel?.toString() ?? "",
    maxManagersPerHotel: plan.maxManagersPerHotel?.toString() ?? "",
    maxStaffPerHotel: plan.maxStaffPerHotel?.toString() ?? "",
    trialDays: plan.trialDays.toString(),
    enabledModules: [...plan.enabledModules],
  };
}

export function PlatformSaasPlansPage() {
  const isPlatformAdmin = useAdminAuthStore((store) => store.isPlatformAdmin());
  const queryClient = useQueryClient();
  const [selectedCode, setSelectedCode] = useState("");
  const [isNewPlan, setIsNewPlan] = useState(false);
  const [draftOverride, setDraftOverride] = useState<PlanDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedHotelId, setSelectedHotelId] = useState("");
  const [multiplierOverride, setMultiplierOverride] = useState<string | null>(null);
  const [rejectionNotes, setRejectionNotes] = useState<Record<string, string>>({});

  const plansQuery = useQuery({
    queryKey: ["admin", "platform", "saas-plans"],
    enabled: isPlatformAdmin,
    queryFn: listPlatformSaasPlans,
  });
  const hotelsQuery = useQuery({
    queryKey: ["admin", "platform", "saas-plan-hotels"],
    enabled: isPlatformAdmin,
    queryFn: () => listPlatformHotels({ page: 0, size: 100 }),
  });
  const activationRequestsQuery = useQuery({
    queryKey: ["admin", "platform", "saas-activation-requests"],
    enabled: isPlatformAdmin,
    queryFn: listPlatformSaasActivationRequests,
    refetchInterval: 15_000,
  });
  const failedWebhooksQuery = useQuery({
    queryKey: ["admin", "platform", "saas-failed-webhooks"],
    enabled: isPlatformAdmin,
    queryFn: listPlatformFailedSaasWebhooks,
    refetchInterval: 15_000,
  });
  const impactPlanCode = selectedCode || plansQuery.data?.[0]?.planCode || "";
  const planImpactsQuery = useQuery({
    queryKey: ["admin", "platform", "saas-plan-impact", impactPlanCode],
    enabled: isPlatformAdmin && Boolean(impactPlanCode),
    queryFn: () => listPlatformSaasPlanImpacts(impactPlanCode),
  });
  const hotels = hotelsQuery.data?.content ?? [];
  const plans = plansQuery.data ?? EMPTY_PLANS;
  const selectedPlan = useMemo(
    () => plans.find((plan) => plan.planCode === selectedCode) ?? (!isNewPlan ? plans[0] : undefined),
    [isNewPlan, plans, selectedCode],
  );
  const draft = draftOverride ?? (selectedPlan ? draftFromPlan(selectedPlan) : emptyDraft);
  const activeSelectedHotelId = selectedHotelId || hotels[0]?.hotelId || "";
  const selectedHotel = hotels.find((hotel) => hotel.hotelId === activeSelectedHotelId);

  const quotaQuery = useQuery({
    queryKey: ["admin", "platform", "saas-chair-quota", activeSelectedHotelId],
    enabled: isPlatformAdmin && Boolean(activeSelectedHotelId),
    queryFn: () => getPlatformHotelChairMultiplier(activeSelectedHotelId),
  });
  const multiplier = multiplierOverride ?? quotaQuery.data?.chairQuotaMultiplier.toFixed(2) ?? "1.00";

  const reviewActivationMutation = useMutation({
    mutationFn: async (input: { requestId: string; decision: "approve" | "reject" }) => {
      if (input.decision === "approve") return approvePlatformSaasActivationRequest(input.requestId);
      const note = rejectionNotes[input.requestId]?.trim();
      if (!note) throw new Error("Enter a reason before rejecting this request.");
      return rejectPlatformSaasActivationRequest(input.requestId, note);
    },
    onSuccess: async (result) => {
      setFormError(null);
      setNotice(result.status === "APPROVED"
        ? `${result.planName} approved for ${result.selectedHotels.length} selected hotel(s).`
        : `${result.planName} request rejected.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "platform", "saas-activation-requests"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "platform", "saas-plans"] }),
      ]);
    },
    onError: (error) => {
      setNotice(null);
      setFormError(formatAdminApiError(error));
    },
  });

  const savePlanMutation = useMutation({
    mutationFn: async (publish: boolean) => {
      setFormError(null);
      const code = draft.planCode.trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(code)) throw new Error("Plan code must be 2–32 uppercase letters, numbers, or underscores, beginning with a letter.");
      const trialDays = Number(draft.trialDays);
      if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 90) throw new Error("Trial days must be from 0 to 90.");
      if (draft.enabledModules.length === 0) throw new Error("Select at least one module for this plan.");
      return configurePlatformSaasPlan(code, {
        displayName: draft.displayName.trim(),
        description: draft.description.trim(),
        monthlyPricePaise: parseRupees(draft.monthlyPrice, "Monthly price", true),
        annualPricePaise: parseRupees(draft.annualPrice, "Annual price", false),
        maxHotels: parsePositiveLimit(draft.maxHotels, "Hotel allowance"),
        maxActiveChairsPerHotel: parsePositiveLimit(draft.maxActiveChairsPerHotel, "Chair allowance per hotel"),
        maxActiveStationsPerHotel: parsePositiveLimit(draft.maxActiveStationsPerHotel, "Kitchen station allowance per hotel"),
        maxManagersPerHotel: parsePositiveLimit(draft.maxManagersPerHotel, "Manager allowance per hotel"),
        maxStaffPerHotel: parsePositiveLimit(draft.maxStaffPerHotel, "Staff allowance per hotel"),
        trialDays,
        enabledModules: draft.enabledModules,
        published: publish,
      });
    },
    onSuccess: async (plan) => {
      setFormError(null);
      setNotice(plan.published
        ? plan.razorpayMonthlyPlanId && plan.razorpayConfigured
          ? `${plan.displayName} is published; its price and usage limits take effect immediately (${new Date().toLocaleString("en-IN")}). Razorpay checkout is enabled.`
          : `${plan.displayName} is published; its price and usage limits take effect immediately (${new Date().toLocaleString("en-IN")}). Razorpay checkout will be enabled after provider credentials are configured.`
        : `${plan.displayName} draft saved.`);
      setSelectedCode(plan.planCode);
      setIsNewPlan(false);
      await queryClient.invalidateQueries({ queryKey: ["admin", "platform", "saas-plans"] });
      await queryClient.invalidateQueries({ queryKey: ["admin", "platform", "saas-plan-impact", plan.planCode] });
      setDraftOverride(draftFromPlan(plan));
    },
    onError: (error) => {
      setNotice(null);
      setFormError(formatAdminApiError(error));
    },
  });

  const quotaMutation = useMutation({
    mutationFn: async () => {
      const parsed = Number(multiplier);
      if (!Number.isFinite(parsed) || parsed < 0.25 || parsed > 10) {
        throw new Error("Chair multiplier must be between 0.25 and 10.00.");
      }
      return setPlatformHotelChairMultiplier(activeSelectedHotelId, parsed);
    },
    onSuccess: async () => {
      setFormError(null);
      setNotice("Hotel chair allowance multiplier saved.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "platform", "saas-chair-quota", activeSelectedHotelId] });
    },
    onError: (error) => {
      setNotice(null);
      setFormError(formatAdminApiError(error));
    },
  });

  const choosePlan = (plan: SaasPlan) => {
    setSelectedCode(plan.planCode);
    setIsNewPlan(false);
    setDraftOverride(draftFromPlan(plan));
    setFormError(null);
    setNotice(null);
  };

  const updateDraft = <K extends keyof PlanDraft>(key: K, value: PlanDraft[K]) => {
    setDraftOverride((previous) => ({ ...(previous ?? draft), [key]: value }));
  };

  if (!isPlatformAdmin) {
    return <div className="mx-auto max-w-5xl rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-6 text-sm text-(--urqr-text-secondary)">SaaS plan administration is available to platform administrators.</div>;
  }

  if (plansQuery.isLoading || hotelsQuery.isLoading || activationRequestsQuery.isLoading) {
    return <div className="mx-auto max-w-6xl rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-8 text-sm text-(--urqr-text-secondary)">Loading SaaS plans and hotel chair summaries…</div>;
  }

  if (plansQuery.error || hotelsQuery.error || activationRequestsQuery.error) {
    return <div className="mx-auto max-w-6xl rounded-2xl border border-red-300 bg-red-50 p-6 text-sm font-semibold text-red-800">{formatAdminApiError(plansQuery.error ?? hotelsQuery.error ?? activationRequestsQuery.error)}<button className="ml-4 underline" onClick={() => { void plansQuery.refetch(); void hotelsQuery.refetch(); void activationRequestsQuery.refetch(); }}>Retry</button></div>;
  }

  return (
    <main data-testid="platform-saas-plans-page" className="mx-auto flex max-w-6xl flex-col gap-5 pb-10">
      <header className="rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-(--urqr-primary)">Platform billing control</p>
            <h1 className="mt-1 text-2xl font-bold">SaaS plans & chair allowances</h1>
            <p className="mt-1 text-sm text-(--urqr-text-secondary)">Configure group subscription plans, module access, and per-hotel chair limits.</p>
          </div>
          <div className="rounded-xl bg-(--urqr-surface-alt) px-4 py-3 text-right"><div className="text-xs text-(--urqr-text-muted)">Hotels in directory</div><div className="text-xl font-bold tabular-nums">{hotelsQuery.data?.totalElements ?? hotels.length}</div></div>
        </div>
      </header>

      {formError && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm font-semibold text-red-800">{formError}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">{notice}</p>}

      <section className="rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-lg font-bold">Test plan activation requests</h2><p className="mt-1 text-sm text-(--urqr-text-secondary)">Review the property owner’s hotel and station selection. Approval activates the plan only for those hotels.</p></div>
          <button type="button" onClick={() => void activationRequestsQuery.refetch()} className="inline-flex items-center gap-2 rounded-lg border border-(--urqr-border-strong) px-3 py-2 text-xs font-bold"><RefreshCw className="h-4 w-4" />Refresh requests</button>
        </div>
        {(activationRequestsQuery.data ?? []).length === 0 ? <p className="mt-4 rounded-lg bg-(--urqr-surface-alt) p-4 text-sm text-(--urqr-text-secondary)">No pending test activation requests.</p> : <div className="mt-4 grid gap-3">
          {(activationRequestsQuery.data ?? []).map((request) => {
            const requestPlan = plansQuery.data?.find((plan) => plan.planCode === request.planCode);
            const busy = reviewActivationMutation.isPending && reviewActivationMutation.variables?.requestId === request.requestId;
            return <article key={request.requestId} className="rounded-xl border border-(--urqr-border) p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h3 className="font-bold">{request.planName} · {request.billingInterval.toLowerCase()}</h3><p className="mt-1 text-xs text-(--urqr-text-secondary)">{request.groupName} · requested by {request.requestedBy} · {new Date(request.createdAt).toLocaleString("en-IN")}</p></div>
                <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">Pending approval</span>
              </div>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {request.selectedHotels.map((hotel) => <li key={hotel.hotelId} className="rounded-lg bg-(--urqr-surface-alt) p-3 text-sm"><strong>{hotel.hotelName}</strong><div className="mt-1 text-xs text-(--urqr-text-secondary)">{hotel.stations.length ? hotel.stations.map((station) => station.label).join(", ") : "No kitchen stations selected"}</div></li>)}
              </ul>
              {!requestPlan?.manualPlanActivationEnabled && <p className="mt-3 text-xs font-semibold text-amber-800">Manual approval is disabled in this environment. Enable the test activation feature before approving.</p>}
              <label className="mt-3 block text-xs font-semibold">Rejection reason (required only when rejecting)
                <textarea value={rejectionNotes[request.requestId] ?? ""} onChange={(event) => setRejectionNotes((previous) => ({ ...previous, [request.requestId]: event.target.value }))} maxLength={500} rows={2} className="mt-1 w-full rounded-lg border border-(--urqr-border-strong) bg-white px-3 py-2 text-sm font-normal" />
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy || !requestPlan?.manualPlanActivationEnabled} onClick={() => reviewActivationMutation.mutate({ requestId: request.requestId, decision: "approve" })} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy && reviewActivationMutation.variables?.decision === "approve" ? "Approving…" : "Approve and activate"}</button>
                <button type="button" disabled={busy || !(rejectionNotes[request.requestId]?.trim())} onClick={() => reviewActivationMutation.mutate({ requestId: request.requestId, decision: "reject" })} className="rounded-lg border border-red-300 px-4 py-2 text-sm font-bold text-red-800 disabled:opacity-50">{busy && reviewActivationMutation.variables?.decision === "reject" ? "Rejecting…" : "Reject request"}</button>
              </div>
            </article>;
          })}
        </div>}
      </section>

      <section data-testid="failed-saas-webhooks" className="rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-lg font-bold">Failed Razorpay webhook events</h2><p className="mt-1 text-sm text-(--urqr-text-secondary)">Visible to platform administrators for billing support. Provider payloads and signatures are not shown.</p></div>
          <button type="button" onClick={() => void failedWebhooksQuery.refetch()} className="inline-flex items-center gap-2 rounded-lg border border-(--urqr-border-strong) px-3 py-2 text-xs font-bold"><RefreshCw className="h-4 w-4" />Refresh events</button>
        </div>
        {failedWebhooksQuery.error && <p role="alert" className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{formatAdminApiError(failedWebhooksQuery.error)}</p>}
        {!failedWebhooksQuery.error && (failedWebhooksQuery.data ?? []).length === 0 && <p className="mt-4 rounded-lg bg-(--urqr-surface-alt) p-4 text-sm text-(--urqr-text-secondary)">No failed webhook events.</p>}
        {(failedWebhooksQuery.data ?? []).map((event) => <article key={event.eventId} className="mt-3 rounded-xl border border-red-200 bg-red-50/50 p-3 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><strong>{event.eventType}</strong><span className="text-xs text-(--urqr-text-secondary)">Processed {event.processedAt ? new Date(event.processedAt).toLocaleString("en-IN") : "not recorded"}</span></div>
          <p className="mt-1 text-xs text-(--urqr-text-secondary)">Event {event.eventId} · provider subscription {event.providerSubscriptionId ?? "unknown"} · provider event {new Date(event.providerCreatedAt).toLocaleString("en-IN")}</p>
          <p className="mt-2 font-semibold text-red-900">{event.failureReason ?? "Processing failed without a recorded reason."}</p>
        </article>)}
      </section>

      <section data-testid="saas-plan-impact" className="rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-5 sm:p-6">
        <h2 className="text-lg font-bold">Hotels newly over this plan’s limits</h2>
        <p className="mt-1 text-sm text-(--urqr-text-secondary)">Compared with the previous published allowances. The latest limit edit is effective immediately.</p>
        {planImpactsQuery.error && <p role="alert" className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{formatAdminApiError(planImpactsQuery.error)}</p>}
        {!planImpactsQuery.error && (planImpactsQuery.data ?? []).length === 0 && <p className="mt-3 rounded-lg bg-(--urqr-surface-alt) p-4 text-sm text-(--urqr-text-secondary)">No newly over-limit hotels or groups for this plan.</p>}
        {(planImpactsQuery.data ?? []).length > 0 && <ul className="mt-3 grid gap-2">
          {(planImpactsQuery.data ?? []).map((impact, index) => <li key={`${impact.hotelGroupId}-${impact.hotelId ?? "group"}-${impact.dimension}-${index}`} className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
            <strong>{impact.hotelName ?? impact.groupName}</strong><span className="text-(--urqr-text-secondary)"> · {impact.groupName} · {impact.dimension}: {impact.currentUsage} used / {impact.newAllowance ?? "unlimited"} allowed</span>
          </li>)}
        </ul>}
      </section>

      <section className="grid gap-5 xl:grid-cols-[0.8fr_1.2fr]">
        <div className="rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-5">
          <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Plan catalog</h2><p className="mt-1 text-xs text-(--urqr-text-secondary)">Published plans appear to property owners.</p></div><button type="button" onClick={() => { setSelectedCode(""); setIsNewPlan(true); setDraftOverride({ ...emptyDraft, planCode: "" }); setFormError(null); setNotice(null); }} className="rounded-lg border border-(--urqr-border-strong) px-3 py-2 text-xs font-bold">New plan</button></div>
          <div className="mt-4 flex flex-col gap-2">
            {plans.map((plan) => <button key={plan.planCode} type="button" onClick={() => choosePlan(plan)} className={`rounded-xl border p-3 text-left ${(selectedCode || selectedPlan?.planCode) === plan.planCode ? "border-(--urqr-primary) bg-(--urqr-surface-alt) ring-1 ring-(--urqr-primary)" : "border-(--urqr-border) hover:border-(--urqr-primary)"}`}>
              <div className="flex items-center justify-between gap-2"><span className="font-bold">{plan.displayName}</span><span className={`rounded-full px-2 py-1 text-[10px] font-bold ${plan.published ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>{plan.published ? plan.razorpayMonthlyPlanId && plan.razorpayConfigured ? "Published" : "Published · payment setup" : "Draft"}</span></div>
              <p className="mt-1 text-[11px] text-(--urqr-text-muted)">{plan.planCode} · {plan.maxHotels == null ? "unlimited hotels" : `${plan.maxHotels} hotels`} · {plan.maxActiveChairsPerHotel == null ? "unlimited chairs per hotel" : `${plan.maxActiveChairsPerHotel} chairs per hotel`} · {plan.maxActiveStationsPerHotel == null ? "unlimited stations per hotel" : `${plan.maxActiveStationsPerHotel} stations per hotel`} · {plan.maxManagersPerHotel == null ? "unlimited managers per hotel" : `${plan.maxManagersPerHotel} managers per hotel`} · {plan.maxStaffPerHotel == null ? "unlimited staff per hotel" : `${plan.maxStaffPerHotel} staff per hotel`}</p>
            </button>)}
            {!plansQuery.data?.length && <p className="rounded-lg bg-(--urqr-surface-alt) p-3 text-sm text-(--urqr-text-secondary)">No plans are configured yet.</p>}
          </div>
        </div>

        <div className="rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-bold">{selectedPlan ? `Configure ${selectedPlan.displayName}` : "Configure a new plan"}</h2><p className="mt-1 text-sm text-(--urqr-text-secondary)">Price values are taxable INR; Razorpay charges the configured amount plus 18% GST (SAC 998314).</p></div>{selectedPlan?.published && <BadgeCheck className="h-6 w-6 shrink-0 text-emerald-700" />}</div>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <Field label="Plan code"><input value={draft.planCode} onChange={(event) => updateDraft("planCode", event.target.value.toUpperCase())} disabled={!isNewPlan} placeholder="STARTER" className={inputClass} /></Field>
            <Field label="Display name"><input value={draft.displayName} onChange={(event) => updateDraft("displayName", event.target.value)} maxLength={80} placeholder="Starter" className={inputClass} /></Field>
            <Field label="Monthly taxable price (₹)"><input inputMode="decimal" value={draft.monthlyPrice} onChange={(event) => updateDraft("monthlyPrice", event.target.value)} placeholder="e.g. 999.00" className={inputClass} /></Field>
            <Field label="Annual taxable price (₹), optional"><input inputMode="decimal" value={draft.annualPrice} onChange={(event) => updateDraft("annualPrice", event.target.value)} placeholder="Leave blank to disable annual billing" className={inputClass} /></Field>
            <Field label="Hotel allowance, blank = unlimited"><input inputMode="numeric" value={draft.maxHotels} onChange={(event) => updateDraft("maxHotels", event.target.value)} placeholder="e.g. 3" className={inputClass} /></Field>
            <Field label="Active chairs per hotel, blank = unlimited"><input inputMode="numeric" value={draft.maxActiveChairsPerHotel} onChange={(event) => updateDraft("maxActiveChairsPerHotel", event.target.value)} placeholder="e.g. 40" className={inputClass} /></Field>
            <Field label="Active kitchen stations per hotel, blank = unlimited"><input inputMode="numeric" value={draft.maxActiveStationsPerHotel} onChange={(event) => updateDraft("maxActiveStationsPerHotel", event.target.value)} placeholder="e.g. 6" className={inputClass} /></Field>
            <Field label="Active managers per hotel, blank = unlimited"><input inputMode="numeric" value={draft.maxManagersPerHotel} onChange={(event) => updateDraft("maxManagersPerHotel", event.target.value)} placeholder="e.g. 3" className={inputClass} /></Field>
            <Field label="Active staff per hotel (excluding managers), blank = unlimited"><input inputMode="numeric" value={draft.maxStaffPerHotel} onChange={(event) => updateDraft("maxStaffPerHotel", event.target.value)} placeholder="e.g. 20" className={inputClass} /></Field>
            <Field label="Trial days (0–90)"><input inputMode="numeric" value={draft.trialDays} onChange={(event) => updateDraft("trialDays", event.target.value)} className={inputClass} /></Field>
            <Field label="Description"><input value={draft.description} onChange={(event) => updateDraft("description", event.target.value)} maxLength={500} className={inputClass} /></Field>
          </div>
          <fieldset className="mt-5 rounded-xl border border-(--urqr-border) p-4">
            <legend className="px-1 text-sm font-bold">Included modules</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {MODULES.map(([value, label]) => <label key={value} className="flex items-center gap-2 rounded-lg bg-(--urqr-surface-alt) px-3 py-2 text-sm"><input type="checkbox" checked={draft.enabledModules.includes(value)} onChange={(event) => updateDraft("enabledModules", event.target.checked ? [...draft.enabledModules, value] : draft.enabledModules.filter((item) => item !== value))} className="accent-(--urqr-primary)" />{label}</label>)}
            </div>
          </fieldset>
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"><strong>Effective date and impact:</strong> published price and limit edits take effect as soon as this save succeeds. Existing accounts and chair sessions are preserved, but new usage can be blocked by a lower limit. Changes and old/new limits are recorded in the platform audit log; review each property group’s usage page for any over-limit hotels. <strong>Razorpay:</strong> publishing creates a provider plan when an interval price changes. Existing subscriptions keep their current provider price until a plan change or renewal update is processed.</div>
          <div className="mt-5 flex flex-wrap gap-2">
            {!selectedPlan?.published && <button type="button" disabled={savePlanMutation.isPending} onClick={() => savePlanMutation.mutate(false)} className="inline-flex items-center gap-2 rounded-lg border border-(--urqr-border-strong) px-4 py-2.5 text-sm font-bold disabled:opacity-50"><Save className="h-4 w-4" />Save draft</button>}
            <button type="button" disabled={savePlanMutation.isPending} onClick={() => savePlanMutation.mutate(true)} className="inline-flex items-center gap-2 rounded-lg bg-(--urqr-primary) px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"><CreditCard className="h-4 w-4" />{savePlanMutation.isPending ? "Saving…" : selectedPlan?.published ? "Save & publish update" : "Publish plan"}</button>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3"><div><div className="flex items-center gap-2"><Building2 className="h-5 w-5 text-(--urqr-primary)" /><h2 className="text-lg font-bold">Outlet chair quota multiplier</h2></div><p className="mt-1 text-sm text-(--urqr-text-secondary)">Multiply the selected plan’s active chair allowance for one hotel outlet. Use 1.00 for the plan default.</p></div><ShieldCheck className="h-5 w-5 shrink-0 text-(--urqr-primary)" /></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px_auto] sm:items-end">
          <Field label="Hotel outlet"><select value={activeSelectedHotelId} onChange={(event) => { setSelectedHotelId(event.target.value); setMultiplierOverride(null); }} className={inputClass}><option value="">Select a hotel</option>{hotels.map((hotel) => <option key={hotel.hotelId} value={hotel.hotelId}>{hotel.name} · {hotel.activeChairCount} active chairs · {hotel.status}</option>)}</select></Field>
          <Field label="Chair multiplier (0.25–10.00)"><input inputMode="decimal" value={multiplier} onChange={(event) => setMultiplierOverride(event.target.value)} className={inputClass} /></Field>
          <button type="button" disabled={!activeSelectedHotelId || quotaMutation.isPending || quotaQuery.isLoading} onClick={() => quotaMutation.mutate()} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-(--urqr-primary) px-4 text-sm font-bold text-white disabled:opacity-50"><RefreshCw className="h-4 w-4" />Save multiplier</button>
        </div>
        {selectedHotel && <p className="mt-3 text-xs text-(--urqr-text-muted)">{selectedHotel.name} currently has {selectedHotel.activeChairCount} active chairs. The multiplier is stored only for hotels linked to a property group.</p>}
      </section>
    </main>
  );
}

const inputClass = "mt-1 h-10 w-full rounded-lg border border-(--urqr-border-strong) bg-white px-3 text-sm font-normal";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-xs font-semibold text-(--urqr-text)">{label}{children}</label>;
}
