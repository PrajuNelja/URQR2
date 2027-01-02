import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Bell, Building2, CreditCard, RefreshCw, Save, ShieldCheck } from "lucide-react";
import {
  dismissPropertyBillingNotice,
  fetchPropertySaasBilling,
  formatAdminApiError,
  listPropertySaasPlans,
  requestPropertySaasPlanActivation,
  savePropertySaasBillingProfile,
  startPropertySaasCheckout,
  changePropertySaasPlan,
  type SaasBillingProfile,
} from "../lib/adminApi";
import { useAdminAuthStore } from "../stores/adminAuthStore";

type Interval = "MONTHLY" | "ANNUAL";
type BillingProfileDraft = Omit<SaasBillingProfile, "providerCustomerId">;
const EMPTY_PLANS: Awaited<ReturnType<typeof listPropertySaasPlans>> = [];

function money(paise: number | null | undefined): string {
  if (paise == null) return "Not available";
  return new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 2,
  }).format(paise / 100);
}

export function SaasBillingPage() {
  const isPropertyAdmin = useAdminAuthStore((state) => state.isPropertyAdmin());
  const queryClient = useQueryClient();
  const [selectedPlan, setSelectedPlan] = useState("");
  const [interval, setInterval] = useState<Interval>("MONTHLY");
  const [password, setPassword] = useState("");
  const [selectedHotelIdsOverride, setSelectedHotelIdsOverride] = useState<string[] | null>(null);
  const [selectedStationCodes, setSelectedStationCodes] = useState<Record<string, string[]>>({});
  const [startTrial, setStartTrial] = useState(true);
  const [changeAtCycleEnd, setChangeAtCycleEnd] = useState(false);
  const [profileDraft, setProfileDraft] = useState<BillingProfileDraft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const billingQuery = useQuery({
    queryKey: ["admin", "property-admin", "saas-billing"],
    enabled: isPropertyAdmin,
    queryFn: fetchPropertySaasBilling,
    refetchInterval: 30_000,
  });
  const plansQuery = useQuery({
    queryKey: ["admin", "property-admin", "saas-plans"],
    enabled: isPropertyAdmin,
    queryFn: listPropertySaasPlans,
  });

  const plans = plansQuery.data ?? EMPTY_PLANS;
  const current = billingQuery.data?.subscription ?? null;
  const manualActivationEnabled = plans.some((plan) => plan.manualPlanActivationEnabled);
  const hasAnnualPlans = plans.some((plan) => plan.annualPricePaise != null);
  const activePlan = useMemo(
    () => plans.find((plan) => plan.planCode === (selectedPlan || current?.planCode)) ?? plans[0],
    [plans, selectedPlan, current?.planCode],
  );
  const selectedIntervalHasPrice = interval === "MONTHLY"
    ? activePlan?.monthlyPricePaise != null
    : activePlan?.annualPricePaise != null;
  const includesKitchen = activePlan?.enabledModules.includes("KITCHEN_KDS") ?? false;
  const hotelOptions = billingQuery.data?.hotelQuotas ?? [];
  const alreadyIncludedHotels = hotelOptions.filter((hotel) => hotel.includedInPlan && hotel.hotelStatus === "ACTIVE");
  const eligibleHotels = hotelOptions.filter((hotel) => hotel.hotelStatus === "ACTIVE");
  const initialSelectedHotelIds = (alreadyIncludedHotels.length ? alreadyIncludedHotels : eligibleHotels)
    .slice(0, activePlan?.maxHotels ?? eligibleHotels.length)
    .map((hotel) => hotel.hotelId);
  const selectedHotelIds = selectedHotelIdsOverride ?? initialSelectedHotelIds;
  const selectedHotels = hotelOptions
    .filter((hotel) => selectedHotelIds.includes(hotel.hotelId));
  const maxHotelsReached = activePlan?.maxHotels != null && selectedHotelIds.length > activePlan.maxHotels;
  const defaultStationCodes = (hotel: (typeof hotelOptions)[number]) => {
    const editingCurrentPlan = current?.planCode === activePlan?.planCode && hotel.includedInPlan;
    return hotel.activeStationOptions
      .filter((station) => !editingCurrentPlan || station.includedInPlan)
      .map((station) => station.code);
  };
  const stationSelectionProblems = selectedHotels.flatMap((hotel) => {
    if (!includesKitchen) return [];
    const selected = selectedStationCodes[hotel.hotelId] ?? defaultStationCodes(hotel);
    const activeCodes = hotel.activeStationOptions.map((station) => station.code);
    const overLimit = activePlan?.maxActiveStationsPerHotel != null
      && selected.length > activePlan.maxActiveStationsPerHotel;
    const staleSelection = selected.some((code) => !activeCodes.includes(code));
    return [
      ...(selected.length === 0 ? [`${hotel.hotelName} needs at least one selected kitchen station.`] : []),
      ...(overLimit ? [`${hotel.hotelName} has more selected stations than the plan allows.`] : []),
      ...(staleSelection ? [`${hotel.hotelName} has a station selection that is no longer active. Refresh the page and review it again.`] : []),
    ];
  });
  const activationRequest = billingQuery.data?.latestPlanActivationRequest ?? null;
  const hasPendingActivationRequest = activationRequest?.status === "PENDING_ADMIN_APPROVAL";

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin", "property-admin", "saas-billing"] }),
      queryClient.invalidateQueries({ queryKey: ["admin", "property-admin", "saas-plans"] }),
    ]);
  };

  const activationRequestMutation = useMutation({
    mutationFn: () => {
      if (!activePlan) throw new Error("Select a published plan first.");
      if (selectedHotelIds.length === 0) throw new Error("Select at least one hotel.");
      if (activePlan.maxHotels != null && selectedHotelIds.length > activePlan.maxHotels) {
        throw new Error(`Select no more than ${activePlan.maxHotels} hotels for this plan.`);
      }
      if (stationSelectionProblems.length) throw new Error(stationSelectionProblems[0]);
      return requestPropertySaasPlanActivation({
        password,
        planCode: activePlan.planCode,
        billingInterval: interval,
        hotelSelections: selectedHotels.map((hotel) => ({
          hotelId: hotel.hotelId,
          stationCodes: includesKitchen ? selectedStationCodes[hotel.hotelId] ?? defaultStationCodes(hotel) : [],
        })),
      });
    },
    onSuccess: async (result) => {
      setError(null);
      setNotice(`${result.planName} request sent to the platform administrator. Plan limits and modules will apply only after approval.`);
      setPassword("");
      setSelectedPlan(result.planCode);
      await invalidate();
    },
    onError: (cause) => {
      setNotice(null);
      setError(formatAdminApiError(cause));
    },
  });

  const toggleHotel = (hotelId: string, checked: boolean) => {
    setSelectedHotelIdsOverride((previous) => {
      const currentIds = previous ?? initialSelectedHotelIds;
      return checked
        ? currentIds.includes(hotelId) ? currentIds : [...currentIds, hotelId]
        : currentIds.filter((id) => id !== hotelId);
    });
    if (checked) {
      const hotel = billingQuery.data?.hotelQuotas.find((item) => item.hotelId === hotelId);
      if (hotel) setSelectedStationCodes((previous) => ({
        ...previous,
        [hotelId]: previous[hotelId] ?? hotel.activeStationOptions.map((station) => station.code),
      }));
    }
  };

  const toggleStation = (hotelId: string, stationCode: string, checked: boolean) => {
    setSelectedStationCodes((previous) => {
      const hotel = hotelOptions.find((item) => item.hotelId === hotelId);
      const codes = previous[hotelId] ?? hotel?.activeStationOptions.map((station) => station.code) ?? [];
      return {
        ...previous,
        [hotelId]: checked
          ? codes.includes(stationCode) ? codes : [...codes, stationCode]
          : codes.filter((code) => code !== stationCode),
      };
    });
  };

  const billingProfile = dataProfileDraft(billingQuery.data?.billingProfile);
  const currentProfile = profileDraft ?? billingProfile;
  const profileIsDirty = JSON.stringify(currentProfile) !== JSON.stringify(billingProfile);
  const saveProfileMutation = useMutation({
    mutationFn: () => savePropertySaasBillingProfile({
      legalName: currentProfile.legalName.trim(),
      billingEmail: currentProfile.billingEmail.trim(),
      phoneE164: currentProfile.phoneE164.trim(),
      gstin: currentProfile.gstin?.trim() || null,
      addressLine: currentProfile.addressLine?.trim() || null,
      stateCode: currentProfile.stateCode?.trim() || null,
      postalCode: currentProfile.postalCode?.trim() || null,
    }),
    onSuccess: async () => {
      setError(null);
      setNotice("Billing profile saved. You can continue to Razorpay checkout.");
      await invalidate();
    },
    onError: (cause) => {
      setNotice(null);
      setError(formatAdminApiError(cause));
    },
  });
  const checkoutMutation = useMutation({
    mutationFn: () => {
      if (!activePlan) throw new Error("Select a published plan first.");
      return startPropertySaasCheckout({
        password,
        planCode: activePlan.planCode,
        billingInterval: interval,
        startTrial: Boolean(activePlan.trialDays) && startTrial && !current,
      });
    },
    onSuccess: async (result) => {
      setError(null);
      setNotice(result.trialEndsAt
        ? `Trial started. It ends ${new Date(result.trialEndsAt).toLocaleString("en-IN")}; reminders will appear before expiry.`
        : "Razorpay checkout is ready. Continue using the secure link below.");
      setPassword("");
      setSelectedPlan(result.planCode);
      await invalidate();
    },
    onError: (cause) => {
      setNotice(null);
      setError(formatAdminApiError(cause));
    },
  });
  const noticeMutation = useMutation({
    mutationFn: dismissPropertyBillingNotice,
    onSuccess: invalidate,
    onError: (cause) => setError(formatAdminApiError(cause)),
  });
  const changePlanMutation = useMutation({
    mutationFn: () => {
      if (!activePlan) throw new Error("Select a published plan first.");
      return changePropertySaasPlan({
        password,
        planCode: activePlan.planCode,
        billingInterval: interval,
        atCycleEnd: changeAtCycleEnd,
      });
    },
    onSuccess: async (result) => {
      setError(null);
      setNotice(result.message);
      setPassword("");
      await invalidate();
    },
    onError: (cause) => {
      setNotice(null);
      setError(formatAdminApiError(cause));
    },
  });
  const checkoutConfigured = Boolean(activePlan?.razorpayConfigured
    && (interval === "MONTHLY" ? activePlan.razorpayMonthlyPlanId : activePlan.razorpayAnnualPlanId));

  if (!isPropertyAdmin) {
    return <AccessCard text="Plan selection is available to the Property Owner account for this hotel group." />;
  }

  if (billingQuery.isLoading || plansQuery.isLoading) {
    return <div className="mx-auto max-w-6xl rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-8 text-sm text-(--urqr-text-secondary)">Loading group plan details…</div>;
  }

  if (billingQuery.error || plansQuery.error) {
    return (
      <div className="mx-auto max-w-6xl rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-6">
        <p role="alert" className="text-sm font-semibold text-(--urqr-error)">{formatAdminApiError(billingQuery.error ?? plansQuery.error)}</p>
        <button className="mt-4 inline-flex items-center gap-2 rounded-lg bg-(--urqr-primary) px-4 py-2 text-sm font-semibold text-white" onClick={() => { void billingQuery.refetch(); void plansQuery.refetch(); }}><RefreshCw className="h-4 w-4" />Retry</button>
      </div>
    );
  }

  const data = billingQuery.data;
  if (!data) return null;

  return (
    <main data-testid="saas-billing-page" className="mx-auto flex max-w-6xl flex-col gap-5 pb-10">
      <header className="rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-5 sm:p-7">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-(--urqr-primary)">Property group plan</p>
        <h1 className="mt-1 text-2xl font-bold">Choose a plan</h1>
        <p className="mt-1 text-sm text-(--urqr-text-secondary)">{data.groupName} · select which hotels and kitchen stations this plan will cover.</p>
      </header>

      {error && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm font-semibold text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">{notice}</p>}
      {data.dueNotices.map((item) => <div key={item.id} role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <span className="flex items-center gap-2"><Bell className="h-4 w-4 shrink-0" />{billingNoticeLabel(item.stage)} · due {new Date(item.dueAt).toLocaleString("en-IN")}</span>
        <button type="button" disabled={noticeMutation.isPending} onClick={() => noticeMutation.mutate(item.id)} className="rounded-lg border border-amber-500 px-3 py-1.5 text-xs font-bold disabled:opacity-50">Mark read</button>
      </div>)}

      <section className="rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Available plans</h2>
            <p className="mt-1 text-sm text-(--urqr-text-secondary)">Chair quota is per hotel outlet. Existing chairs and open sessions are preserved when a plan changes.</p>
          </div>
          {hasAnnualPlans && (
            <div aria-label="Billing interval" className="inline-flex rounded-lg bg-(--urqr-surface-alt) p-1">
              {(["MONTHLY", "ANNUAL"] as const).map((value) => (
                <button key={value} type="button" aria-pressed={interval === value} onClick={() => setInterval(value)} className={`rounded-md px-3 py-2 text-xs font-bold ${interval === value ? "bg-(--urqr-primary) text-white" : "text-(--urqr-text-secondary)"}`}>
                  {value === "MONTHLY" ? "Monthly" : "Annual"}
                </button>
              ))}
            </div>
          )}
        </div>

        {plans.length === 0 ? (
          <p className="mt-5 rounded-lg bg-(--urqr-surface-alt) p-4 text-sm">There are no published plans yet. The platform administrator must publish a plan first.</p>
        ) : (
          <div className="mt-4 grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {plans.map((plan) => {
              const price = interval === "MONTHLY" ? plan.monthlyPricePaise : plan.annualPricePaise;
              const selected = (selectedPlan || current?.planCode) === plan.planCode;
              return (
                <button key={plan.planCode} type="button" onClick={() => setSelectedPlan(plan.planCode)} className={`rounded-xl border p-4 text-left transition ${selected ? "border-(--urqr-primary) bg-(--urqr-surface-alt) ring-1 ring-(--urqr-primary)" : "border-(--urqr-border) hover:border-(--urqr-primary)"}`}>
                  <div className="flex items-center justify-between"><span className="font-bold">{plan.displayName}</span>{selected && <BadgeCheck className="h-5 w-5 text-(--urqr-primary)" />}</div>
                  <div className="mt-3 text-lg font-bold">{money(price)} <span className="text-xs font-medium text-(--urqr-text-muted)">/{interval === "MONTHLY" ? "month" : "year"}</span></div>
                  <p className="mt-2 text-xs leading-5 text-(--urqr-text-secondary)">{plan.description}</p>
                  <div className="mt-3 space-y-1 text-xs text-(--urqr-text-secondary)">
                    <p>{plan.maxHotels == null ? "Unlimited hotels" : `${plan.maxHotels} hotel${plan.maxHotels === 1 ? "" : "s"}`}</p>
                    <p>{plan.maxActiveChairsPerHotel == null ? "Unlimited chairs per hotel" : `${plan.maxActiveChairsPerHotel} chairs per hotel base quota`}</p>
                    <p>{plan.maxActiveStationsPerHotel == null ? "Unlimited kitchen stations per hotel" : `${plan.maxActiveStationsPerHotel} active kitchen stations per hotel`}</p>
                    <p>{plan.maxManagersPerHotel == null ? "Unlimited managers per hotel" : `${plan.maxManagersPerHotel} active managers per hotel`}</p>
                    <p>{plan.maxStaffPerHotel == null ? "Unlimited staff per hotel" : `${plan.maxStaffPerHotel} active staff per hotel, excluding managers`}</p>
                    <p>{plan.trialDays ? `${plan.trialDays}-day trial available` : "No trial"}</p>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          Published plan limits apply immediately. Existing accounts and active chair sessions are preserved; additions and reactivations are blocked until any over-limit usage is resolved.
        </p>

        {current && (
          <div className="mt-4 rounded-xl border border-(--urqr-border) p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong>Current plan</strong><span className="rounded-full bg-(--urqr-surface-alt) px-3 py-1 text-xs font-bold">{current.status.replaceAll("_", " ")}</span></div>
            <p className="mt-2">{current.planName} · {current.billingInterval.toLowerCase()} · {money(current.baseAmountPaise)}</p>
            {current.trialEndsAt && <p className="mt-1 text-xs text-(--urqr-text-secondary)">Trial ends {new Date(current.trialEndsAt).toLocaleString("en-IN")}.</p>}
            {current.status === "PAST_DUE" && <p className="mt-1 text-xs text-amber-800">Payment is past due. New setup remains available only during the shown grace period; existing orders and chair sessions remain available.</p>}
            {current.checkoutUrl && ["PENDING_PAYMENT", "PAST_DUE"].includes(current.status) && <a href={current.checkoutUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-2 rounded-lg border border-(--urqr-primary) px-3 py-2 text-xs font-bold text-(--urqr-primary)"><CreditCard className="h-4 w-4" />{current.status === "PENDING_PAYMENT" ? "Retry checkout" : "Open Razorpay billing link"}</a>}
            {current.pendingPlanCode && <p className="mt-1 text-xs text-(--urqr-text-muted)">Pending plan change: {current.pendingPlanCode} ({current.pendingInterval?.toLowerCase() ?? ""})</p>}
          </div>
        )}

        {activePlan && (
          <section className="mt-5 rounded-xl border border-(--urqr-border) p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-bold">Choose hotels and kitchen stations</h3>
                <p className="mt-1 text-xs text-(--urqr-text-secondary)">After platform admin approval, this plan’s modules and limits apply only to these selections. {activePlan.maxHotels == null ? "No hotel cap." : `Choose up to ${activePlan.maxHotels} hotel${activePlan.maxHotels === 1 ? "" : "s"}.`}</p>
              </div>
              <span className="rounded-full bg-(--urqr-surface-alt) px-3 py-1 text-xs font-bold">{selectedHotelIds.length}{activePlan.maxHotels == null ? " selected" : ` / ${activePlan.maxHotels} hotels`}</span>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {data.hotelQuotas.map((hotel) => {
                const selected = selectedHotelIds.includes(hotel.hotelId);
                const overHotelCap = activePlan.maxHotels != null && selectedHotelIds.length >= activePlan.maxHotels;
                return <label key={hotel.hotelId} className={`rounded-lg border p-3 text-sm ${selected ? "border-(--urqr-primary) bg-(--urqr-surface-alt)" : "border-(--urqr-border)"}`}>
                  <span className="flex items-start gap-2">
                    <input type="checkbox" checked={selected} disabled={hotel.hotelStatus !== "ACTIVE" || (!selected && overHotelCap)} onChange={(event) => toggleHotel(hotel.hotelId, event.target.checked)} className="mt-0.5 accent-(--urqr-primary)" />
                    <span><strong>{hotel.hotelName}</strong><span className="ml-2 text-xs text-(--urqr-text-muted)">{hotel.hotelStatus}</span></span>
                  </span>
                  {selected && includesKitchen && <span className="mt-3 block border-t border-(--urqr-border) pt-3">
                    <span className="mb-2 block text-xs font-bold">Active kitchen stations {activePlan.maxActiveStationsPerHotel == null ? "(unlimited)" : `(up to ${activePlan.maxActiveStationsPerHotel})`}</span>
                    {hotel.activeStationOptions.length === 0 ? <span className="text-xs text-(--urqr-text-muted)">No active kitchen stations are configured.</span> : <span className="grid gap-1.5 sm:grid-cols-2">
                      {hotel.activeStationOptions.map((station) => {
                        const codes = selectedStationCodes[hotel.hotelId] ?? defaultStationCodes(hotel);
                        const checked = codes.includes(station.code);
                        const stationCapReached = activePlan.maxActiveStationsPerHotel != null && codes.length >= activePlan.maxActiveStationsPerHotel;
                        return <span key={station.code} className="flex items-center gap-2 rounded-md bg-white px-2 py-1.5 text-xs">
                          <input type="checkbox" checked={checked} disabled={!checked && stationCapReached} onChange={(event) => toggleStation(hotel.hotelId, station.code, event.target.checked)} className="accent-(--urqr-primary)" />
                          <span>{station.label}{current?.planCode === activePlan.planCode && hotel.includedInPlan
                            ? station.includedInPlan ? " · Included" : " · Excluded from new work"
                            : ""}</span>
                        </span>;
                      })}
                    </span>}
                    {(() => {
                      const codes = selectedStationCodes[hotel.hotelId] ?? defaultStationCodes(hotel);
                      const omittedActive = hotel.activeStationOptions.filter((station) => !codes.includes(station.code)).length;
                      return omittedActive > 0 ? <span className="mt-2 block text-xs font-semibold text-amber-800">{omittedActive} active station{omittedActive === 1 ? " is" : "s are"} outside this selection. New staff assignments, menu routing, and orders will be blocked there after approval; existing assignments and work remain available.</span> : null;
                    })()}
                  </span>}
                </label>;
              })}
            </div>
            {!manualActivationEnabled && <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900">Test activation requests are disabled. The backend must start with SAAS_MANUAL_PLAN_ACTIVATION_ENABLED=true before you can submit for review.</p>}
            {maxHotelsReached && <p role="alert" className="mt-3 text-xs font-semibold text-red-700">Selected hotels exceed this plan’s hotel allowance.</p>}
            {activationRequest && <div className="mt-4 rounded-lg border border-(--urqr-border) bg-(--urqr-surface-alt) p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><strong>Latest test activation request · {activationRequest.planName}</strong><span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold">{activationRequest.status.replaceAll("_", " ")}</span></div>
              {activationRequest.status === "PENDING_ADMIN_APPROVAL" && <p className="mt-1 text-xs text-(--urqr-text-secondary)">The plan remains inactive until the platform administrator approves this request.</p>}
              {activationRequest.status === "REJECTED" && activationRequest.decisionNote && <p className="mt-1 text-xs text-red-800">Admin note: {activationRequest.decisionNote}</p>}
              <p className="mt-2 text-xs text-(--urqr-text-secondary)">{activationRequest.selectedHotels.map((hotel) => `${hotel.hotelName}${hotel.stations.length ? ` (${hotel.stations.map((station) => station.label).join(", ")})` : ""}`).join(" · ")}</p>
            </div>}
          </section>
        )}

        <div className="mt-5 rounded-xl border border-(--urqr-border) p-4">
          <h3 className="font-bold">Billing details for paid activation</h3>
          <p className="mt-1 text-xs text-(--urqr-text-secondary)">Save the invoice recipient and contact details before opening Razorpay checkout.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <ProfileField label="Legal name" value={currentProfile.legalName} onChange={(value) => setProfileDraft((profile) => ({ ...(profile ?? billingProfile), legalName: value }))} />
            <ProfileField label="Billing email" type="email" value={currentProfile.billingEmail} onChange={(value) => setProfileDraft((profile) => ({ ...(profile ?? billingProfile), billingEmail: value }))} />
            <ProfileField label="Phone (E.164)" type="tel" value={currentProfile.phoneE164} onChange={(value) => setProfileDraft((profile) => ({ ...(profile ?? billingProfile), phoneE164: value }))} />
            <ProfileField label="GSTIN (optional)" value={currentProfile.gstin ?? ""} onChange={(value) => setProfileDraft((profile) => ({ ...(profile ?? billingProfile), gstin: value || null }))} />
            <ProfileField label="Billing address (optional)" value={currentProfile.addressLine ?? ""} onChange={(value) => setProfileDraft((profile) => ({ ...(profile ?? billingProfile), addressLine: value || null }))} />
            <ProfileField label="State code (optional)" value={currentProfile.stateCode ?? ""} onChange={(value) => setProfileDraft((profile) => ({ ...(profile ?? billingProfile), stateCode: value || null }))} />
            <ProfileField label="Postal code (optional)" value={currentProfile.postalCode ?? ""} onChange={(value) => setProfileDraft((profile) => ({ ...(profile ?? billingProfile), postalCode: value || null }))} />
          </div>
          <button type="button" disabled={saveProfileMutation.isPending || !currentProfile.legalName.trim() || !currentProfile.billingEmail.trim() || !currentProfile.phoneE164.trim()} onClick={() => saveProfileMutation.mutate()} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-(--urqr-border-strong) px-3 py-2 text-xs font-bold disabled:opacity-50"><Save className="h-4 w-4" />{saveProfileMutation.isPending ? "Saving…" : "Save billing details"}</button>
        </div>

        <label className="mt-4 block text-xs font-semibold">Confirm with property owner password
          <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-(--urqr-border-strong) bg-white px-3 text-sm" />
        </label>
        {Boolean(activePlan?.trialDays) && !current && <label className="mt-3 flex items-center gap-2 text-xs font-medium text-(--urqr-text-secondary)"><input type="checkbox" checked={startTrial} onChange={(event) => setStartTrial(event.target.checked)} className="accent-(--urqr-primary)" />Start the {activePlan?.trialDays}-day trial</label>}
        <button type="button" disabled={Boolean(current && current.status !== "PENDING_PAYMENT") || !activePlan || !selectedIntervalHasPrice || !checkoutConfigured || !password || profileIsDirty || checkoutMutation.isPending || !currentProfile.legalName.trim() || !currentProfile.billingEmail.trim() || !currentProfile.phoneE164.trim()} onClick={() => checkoutMutation.mutate()} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-(--urqr-primary) px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
          <CreditCard className="h-4 w-4" />{checkoutMutation.isPending ? "Preparing checkout…" : current?.status === "PENDING_PAYMENT" ? "Retry payment checkout" : "Continue to paid activation"}
        </button>
        {profileIsDirty && <p className="mt-2 text-xs text-amber-800">Save your edited billing details before starting checkout.</p>}
        {current?.providerSubscriptionId && current.status !== "PENDING_PAYMENT" && <>
          <label className="mt-3 flex items-center gap-2 text-xs font-medium text-(--urqr-text-secondary)"><input type="checkbox" checked={changeAtCycleEnd} onChange={(event) => setChangeAtCycleEnd(event.target.checked)} className="accent-(--urqr-primary)" />Schedule this plan change at the current billing period end</label>
          <button type="button" disabled={!activePlan || !selectedIntervalHasPrice || !checkoutConfigured || !password || changePlanMutation.isPending} onClick={() => changePlanMutation.mutate()} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-(--urqr-primary) px-4 py-2.5 text-sm font-bold text-(--urqr-primary) disabled:opacity-50"><CreditCard className="h-4 w-4" />{changePlanMutation.isPending ? "Updating plan…" : "Change paid plan"}</button>
        </>}
        {!checkoutConfigured && <p className="mt-2 text-xs text-(--urqr-text-muted)">Razorpay checkout is unavailable for this plan and billing interval. Ask the platform administrator to configure its provider plan and credentials.</p>}
        {checkoutMutation.data?.checkoutUrl && <a href={checkoutMutation.data.checkoutUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-2 rounded-lg border border-emerald-700 px-3 py-2 text-sm font-bold text-emerald-800"><CreditCard className="h-4 w-4" />Continue to Razorpay</a>}
        <button
          disabled={!manualActivationEnabled || !activePlan || !selectedIntervalHasPrice || !password || selectedHotelIds.length === 0 || maxHotelsReached || stationSelectionProblems.length > 0 || hasPendingActivationRequest || Boolean(current?.providerSubscriptionId) || activationRequestMutation.isPending}
          onClick={() => activationRequestMutation.mutate()}
          className="mt-4 inline-flex items-center gap-2 rounded-lg bg-(--urqr-primary) px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
        >
          <ShieldCheck className="h-4 w-4" />{activationRequestMutation.isPending ? "Sending request…" : hasPendingActivationRequest ? "Waiting for platform approval" : "Request test activation"}
        </button>
        {!manualActivationEnabled && <p className="mt-2 text-xs text-(--urqr-text-muted)">Plan activation is not enabled in this environment.</p>}
        {manualActivationEnabled && <p className="mt-2 text-xs text-(--urqr-text-muted)">This request does not collect payment or activate a plan. A platform administrator must approve it first.</p>}
      </section>

      <section className="rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-5 sm:p-6">
        <div className="flex items-center gap-2"><Building2 className="h-5 w-5 text-(--urqr-primary)" /><h2 className="text-lg font-bold">Usage and allowances by hotel</h2></div>
        <p className="mt-1 text-sm text-(--urqr-text-secondary)">Chair, kitchen station, manager, and other staff allowances apply independently to each hotel. Staff limits count active accounts; Managers are counted separately. Lowering a plan keeps existing accounts active, but blocks new accounts, role changes into an over-limit category, or reactivation until usage is within the allowance. Over-limit chairs are soft-locked for new sessions.</p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead><tr className="border-b border-(--urqr-border) text-xs uppercase tracking-wide text-(--urqr-text-muted)"><th className="pb-2">Hotel</th><th className="pb-2">Active chairs</th><th className="pb-2">Chair allowance</th><th className="pb-2">Soft-locked</th><th className="pb-2">Stations / limit</th><th className="pb-2">Managers / limit</th><th className="pb-2">Staff / limit</th><th className="pb-2">Multiplier</th><th className="pb-2">Quota status</th></tr></thead>
            <tbody>{data.hotelQuotas.map((hotel) => {
              const overLimit = hotel.chairAllowance != null && hotel.activeChairs > hotel.chairAllowance
                || hotel.stationAllowance != null && hotel.activeStations > hotel.stationAllowance
                || hotel.managerAllowance != null && hotel.activeManagers > hotel.managerAllowance
                || hotel.staffAllowance != null && hotel.activeStaff > hotel.staffAllowance;
              return <tr key={hotel.hotelId} className="border-b border-(--urqr-border)"><td className="py-3 font-semibold">{hotel.hotelName}<span className="ml-2 text-xs font-normal text-(--urqr-text-muted)">{hotel.hotelStatus}</span><span className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold ${hotel.includedInPlan ? "bg-emerald-100 text-emerald-800" : "bg-(--urqr-surface-alt) text-(--urqr-text-muted)"}`}>{hotel.includedInPlan ? "Plan covered" : "Legacy package"}</span></td><td className="py-3 tabular-nums">{hotel.activeChairs}</td><td className="py-3 tabular-nums">{hotel.includedInPlan ? hotel.chairAllowance ?? "Unlimited" : "—"}</td><td className="py-3 tabular-nums">{hotel.softLockedChairs}</td><td className="py-3 tabular-nums">{hotel.activeStations} / {hotel.includedInPlan ? hotel.stationAllowance ?? "Unlimited" : "—"}</td><td className="py-3 tabular-nums">{hotel.activeManagers} / {hotel.includedInPlan ? hotel.managerAllowance ?? "Unlimited" : "—"}</td><td className="py-3 tabular-nums">{hotel.activeStaff} / {hotel.includedInPlan ? hotel.staffAllowance ?? "Unlimited" : "—"}</td><td className="py-3 tabular-nums">{hotel.quotaMultiplier.toFixed(2)}</td><td className={`py-3 text-xs font-bold ${!hotel.includedInPlan ? "text-(--urqr-text-muted)" : overLimit ? "text-amber-800" : "text-emerald-700"}`}>{!hotel.includedInPlan ? "Not covered" : overLimit ? "Over limit" : "Within limits"}</td></tr>;
            })}</tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

function AccessCard({ text }: { text: string }) {
  return <div className="mx-auto max-w-5xl rounded-2xl border border-(--urqr-border) bg-(--urqr-surface) p-6"><p className="text-sm text-(--urqr-text-secondary)">{text}</p></div>;
}

function dataProfileDraft(profile: SaasBillingProfile | null | undefined): BillingProfileDraft {
  return {
    legalName: profile?.legalName ?? "",
    billingEmail: profile?.billingEmail ?? "",
    phoneE164: profile?.phoneE164 ?? "",
    gstin: profile?.gstin ?? null,
    addressLine: profile?.addressLine ?? null,
    stateCode: profile?.stateCode ?? null,
    postalCode: profile?.postalCode ?? null,
  };
}

function billingNoticeLabel(stage: string): string {
  const labels: Record<string, string> = {
    T7D: "Your trial ends in 7 days",
    T3D: "Your trial ends in 3 days",
    T1D: "Your trial ends tomorrow",
    T0: "Your trial ends today",
    D0: "Payment is due today",
    D1: "Payment is 1 day overdue",
    D3: "Payment is 3 days overdue",
    D7: "Payment is 7 days overdue",
  };
  return labels[stage] ?? `Billing reminder (${stage})`;
}

function ProfileField({ label, value, onChange, type = "text" }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
}) {
  return <label className="grid gap-1 text-[11px] font-semibold text-(--urqr-text-secondary)">{label}<input type={type} value={value} onChange={(event) => onChange(event.target.value)} className="h-10 rounded-lg border border-(--urqr-border-strong) bg-white px-3 text-sm text-(--urqr-text)" /></label>;
}
