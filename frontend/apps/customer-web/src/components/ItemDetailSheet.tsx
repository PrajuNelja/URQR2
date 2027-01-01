import { useEffect, useId, useRef, useState } from "react";
import type { PublicMenuItem } from "@urqr/types";
import { Clock, Minus, Plus, Sparkles, X } from "lucide-react";
import { formatHappyHourEndsAt, formatINR } from "../lib/money";
import { MAX_CART_ITEM_QUANTITY } from "../stores/cartStore";
import { StitchDishThumb } from "./stitch/StitchDishThumb";

const SUGGESTED_ADDONS = [
  { label: "Extra Ghee", pricePaise: 0 },
  { label: "Extra Chutney", pricePaise: 0 },
  { label: "Less Spicy", pricePaise: 0 },
  { label: "No Onion / Garlic", pricePaise: 0 },
] as const;
export interface ItemDetailSheetProps {
  item: PublicMenuItem | null;
  initialQuantity?: number;
  initialAddonCounts?: Record<string, number>;
  initialComboSelections?: Record<string, string>;
  initialNotes?: string;
  initialSpiceLevel?: string;
  allergenLabels?: Record<string, string>;
  spiceLabels?: Record<string, string>;
  crossContactDisclaimer?: string | null;
  submitLabel?: string;
  onClose: () => void;
  onAddToCart: (
    item: PublicMenuItem,
    options: {
      quantity: number;
      notes?: string;
      spiceLevel?: string;
      addons?: string[];
      addonPricePaise?: number;
      comboSelections?: Record<string, string>;
      comboUpgradePaise?: number;
      comboSummaryLabels?: string[];
    },
  ) => void;
  onReplaceInCart?: (
    item: PublicMenuItem,
    entries: Array<{
      quantity: number;
      notes?: string;
      spiceLevel?: string;
      addons?: string[];
      addonPricePaise?: number;
      comboSelections?: Record<string, string>;
      comboUpgradePaise?: number;
      comboSummaryLabels?: string[];
    }>,
  ) => void;
}

function ItemDetailForm({
  item,
  initialQuantity = 1,
  initialAddonCounts,
  initialComboSelections,
  initialNotes = "",
  initialSpiceLevel,
  allergenLabels,
  spiceLabels,
  crossContactDisclaimer,
  submitLabel = "Add",
  titleId,
  onCloseClick,
  onAddToCart,
  onReplaceInCart,
}: {
  item: PublicMenuItem;
  initialQuantity?: number;
  initialAddonCounts?: Record<string, number>;
  initialComboSelections?: Record<string, string>;
  initialNotes?: string;
  initialSpiceLevel?: string;
  allergenLabels?: Record<string, string>;
  spiceLabels?: Record<string, string>;
  crossContactDisclaimer?: string | null;
  submitLabel?: string;
  titleId: string;
  onCloseClick: () => void;
  onAddToCart: ItemDetailSheetProps["onAddToCart"];
  onReplaceInCart?: ItemDetailSheetProps["onReplaceInCart"];
}) {
  const notesId = useId();
  const safeInitialQty = Math.max(
    1,
    Math.min(MAX_CART_ITEM_QUANTITY, Math.floor(initialQuantity || 1)),
  );
  const [quantity, setQuantity] = useState(safeInitialQty);
  const [notes, setNotes] = useState(initialNotes);
  const [spiceLevel, setSpiceLevel] = useState<string>(
    initialSpiceLevel ||
      (item.spiceRequired ? "" : item.spiceLevel && item.spiceLevel !== "NONE" ? item.spiceLevel : "MEDIUM"),
  );
  const [spiceError, setSpiceError] = useState<string | null>(null);
  const [comboSelections, setComboSelections] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const group of item.promo?.comboChoiceGroups ?? []) {
      const requested = initialComboSelections?.[group.id];
      const matchRequested = requested
        ? group.options.find((opt) => opt.menuItemId === requested && opt.available)
        : undefined;
      const fallback = group.options.find((opt) => opt.available) ?? group.options[0];
      if (matchRequested) {
        initial[group.id] = matchRequested.menuItemId;
      } else if (fallback) {
        initial[group.id] = fallback.menuItemId;
      }
    }
    return initial;
  });
  const [addonCounts, setAddonCounts] = useState<Record<string, number>>(() => {
    if (!initialAddonCounts) return {};
    const clean: Record<string, number> = {};
    for (const [label, count] of Object.entries(initialAddonCounts)) {
      const clamped = Math.min(safeInitialQty, Math.max(0, Math.floor(count)));
      if (clamped > 0) clean[label] = clamped;
    }
    return clean;
  });

  const availableAddons =
    item.addons && item.addons.length > 0
      ? item.addons
          .filter((entry) => entry.available)
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
          .map((entry) => ({
            label: entry.name,
            pricePaise: entry.priceDeltaPaise,
          }))
      : SUGGESTED_ADDONS.map((entry) => ({
          label: entry.label,
          pricePaise: entry.pricePaise,
        }));

  const updateItemQuantity = (nextQty: number) => {
    const clamped = Math.max(1, Math.min(MAX_CART_ITEM_QUANTITY, nextQty));
    setQuantity(clamped);
    setAddonCounts((curr) => {
      let changed = false;
      const next: Record<string, number> = {};
      for (const [label, count] of Object.entries(curr)) {
        const capped = Math.min(clamped, Math.max(0, count));
        if (capped !== count) changed = true;
        if (capped > 0) next[label] = capped;
      }
      return changed ? next : curr;
    });
  };

  const toggleAddon = (addon: string) => {
    setAddonCounts((prev) => {
      const current = prev[addon] ?? 0;
      const next = { ...prev };
      if (current > 0) {
        delete next[addon];
      } else {
        next[addon] = 1;
      }
      return next;
    });
  };

  const stepAddonCount = (addon: string, delta: number) => {
    setAddonCounts((prev) => {
      const current = prev[addon] ?? 0;
      const nextCount = Math.max(0, Math.min(quantity, current + delta));
      const next = { ...prev };
      if (nextCount <= 0) {
        delete next[addon];
      } else {
        next[addon] = nextCount;
      }
      return next;
    });
  };

  const promo = item.promo;
  const isOrderable = item.available && (promo?.orderable ?? true);
  const baseRegularPaise = promo?.basePricePaise ?? item.pricePaise;
  const effectiveBasePaise = promo?.promoApplied
    ? promo.effectiveUnitPricePaise
    : item.pricePaise;
  const promoUnits =
    promo?.promoApplied && promo.maxPromoQtyPerOrder != null
      ? Math.min(quantity, Math.max(1, promo.maxPromoQtyPerOrder))
      : quantity;
  const regularUnits = Math.max(0, quantity - promoUnits);

  let comboUpgradePerUnitPaise = 0;
  const resolvedComboSummaryLabels: string[] = [];
  if (promo?.isCombo) {
    for (const comp of promo.comboComponents ?? []) {
      resolvedComboSummaryLabels.push(comp.name);
    }
    for (const group of promo.comboChoiceGroups ?? []) {
      const chosenId = comboSelections[group.id];
      const chosenOpt =
        group.options.find((opt) => opt.menuItemId === chosenId) ??
        group.options.find((opt) => opt.available) ??
        group.options[0];
      if (chosenOpt) {
        comboUpgradePerUnitPaise += Math.max(0, chosenOpt.priceDeltaPaise);
        resolvedComboSummaryLabels.push(
          chosenOpt.priceDeltaPaise > 0
            ? `${group.label}: ${chosenOpt.label} (+₹${(chosenOpt.priceDeltaPaise / 100).toFixed(0)})`
            : `${group.label}: ${chosenOpt.label}`,
        );
      }
    }
  }

  const totalRate = item.cgstRate + item.sgstRate;
  const addonsTotalPaise = availableAddons.reduce((sum, entry) => {
    const count = Math.min(quantity, Math.max(0, addonCounts[entry.label] ?? 0));
    return sum + entry.pricePaise * count;
  }, 0);
  const grandTotalPaise =
    effectiveBasePaise * promoUnits +
    baseRegularPaise * regularUnits +
    comboUpgradePerUnitPaise * quantity +
    addonsTotalPaise;
  const baseEtaMinutes = item.etaMaxMinutes ?? item.etaMinMinutes ?? null;
  const batchEtaExtraMinutes =
    quantity > 1 && baseEtaMinutes != null
      ? Math.max(
          0,
          Math.round(
            (item.prepTimeMinutes ?? baseEtaMinutes) *
              (Math.min(2, 1 + 0.22 * Math.sqrt(quantity - 1)) - 1),
          ),
        )
      : 0;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!isOrderable) return;
    const cleanNote = notes.trim() || undefined;
    if (item.spiceRequired && !spiceLevel) {
      setSpiceError("Please select your preferred spice level.");
      return;
    }
    setSpiceError(null);
    const chosenSpice = spiceLevel || undefined;
    const activeAddons = availableAddons
      .map((entry) => ({
        label: entry.label,
        pricePaise: entry.pricePaise,
        count: Math.min(quantity, Math.max(0, addonCounts[entry.label] ?? 0)),
      }))
      .filter((entry) => entry.count > 0);

    const comboPayload = promo?.isCombo
      ? {
          comboSelections:
            Object.keys(comboSelections).length > 0 ? comboSelections : undefined,
          comboUpgradePaise: comboUpgradePerUnitPaise,
          comboSummaryLabels:
            resolvedComboSummaryLabels.length > 0
              ? resolvedComboSummaryLabels
              : undefined,
        }
      : {};

    const entries: Array<{
      quantity: number;
      notes?: string;
      spiceLevel?: string;
      addons?: string[];
      addonPricePaise?: number;
      comboSelections?: Record<string, string>;
      comboUpgradePaise?: number;
      comboSummaryLabels?: string[];
    }> = [];

    if (activeAddons.length === 0) {
      entries.push({
        quantity,
        notes: cleanNote,
        ...(chosenSpice ? { spiceLevel: chosenSpice } : {}),
        addons: undefined,
        addonPricePaise: 0,
        ...comboPayload,
      });
    } else {
      const grouped = new Map<
        string,
        { quantity: number; labels: string[]; addonPricePaise: number }
      >();
      for (let unit = 1; unit <= quantity; unit += 1) {
        const unitEntries = activeAddons.filter((entry) => entry.count >= unit);
        const labels = unitEntries.map((entry) => entry.label).sort();
        const addonPricePaise = unitEntries.reduce(
          (sum, entry) => sum + entry.pricePaise,
          0,
        );
        const key = labels.join("|");
        const existing = grouped.get(key);
        if (existing) {
          existing.quantity += 1;
        } else {
          grouped.set(key, { quantity: 1, labels, addonPricePaise });
        }
      }

      for (const group of grouped.values()) {
        entries.push({
          quantity: group.quantity,
          notes: cleanNote,
          ...(chosenSpice ? { spiceLevel: chosenSpice } : {}),
          addons: group.labels.length > 0 ? group.labels : undefined,
          addonPricePaise: group.addonPricePaise,
          ...comboPayload,
        });
      }
    }

    if (onReplaceInCart) {
      onReplaceInCart(item, entries);
    } else {
      for (const entry of entries) {
        onAddToCart(item, entry);
      }
    }
    onCloseClick();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="relative flex max-h-[88dvh] flex-col overflow-hidden rounded-t-[26px] bg-[#FAF6EE] shadow-[0_18px_50px_rgba(55,35,19,0.28)]"
    >
      <div className="flex shrink-0 justify-center pt-2 pb-1">
        <div className="h-1.5 w-12 rounded-full bg-[#D9C5AB]" />
      </div>

      {/* Hero Photo Banner matching Mockup Screen 2 */}
      <div className="shrink-0 px-4 pb-2.5">
        <div className="relative h-32 sm:h-40 w-full overflow-hidden rounded-[16px] border border-[#E4D8C3] bg-[#EFE6D6]">
          <StitchDishThumb
            name={item.name}
            imageUrl={item.imageUrl}
            size="md"
            className="h-full w-full object-cover"
          />
          {promo?.promoApplied && promo.promoBadge ? (
            <span className="absolute left-2.5 top-2.5 inline-flex max-w-[70%] items-center gap-1 truncate rounded-full bg-gradient-to-r from-[#87451F] to-[#6E3616] px-2.5 py-1 text-[11px] font-bold text-white shadow-sm">
              <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{promo.promoBadge}</span>
            </span>
          ) : null}
          <button
            type="button"
            onClick={onCloseClick}
            aria-label="Close item details"
            className="urqr-focus absolute right-2.5 top-2.5 z-20 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#E4D8C3] bg-white/95 text-[#3B2A1E] shadow-sm transition hover:bg-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h1
              id={titleId}
              className="font-[var(--urqr-font-display)] text-[19px] font-bold leading-[1.2] tracking-tight text-[#2B1F17]"
            >
              {item.name}
            </h1>
            {item.description ? (
              <p className="mt-1 text-[12.5px] leading-[1.4] text-[#78695B]">
                {item.description}
              </p>
            ) : null}
          </div>
          <span
            className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold ${
              item.veg
                ? "border-[#C7DEC2] bg-[#EEF6EC] text-[#3F6B3A]"
                : "border-[#F1C6BC] bg-[#FDF1EF] text-[#B91C1C]"
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                item.veg ? "bg-[#3F6B3A]" : "bg-[#B91C1C]"
              }`}
            />
            {item.veg ? "Veg" : "Non-Veg"}
          </span>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <span className="font-[var(--urqr-font-mono)] text-[17px] font-extrabold text-[#2E7D32] tabular-nums">
            {formatINR(effectiveBasePaise)}
          </span>
          {promo?.promoApplied && promo.promoSavingsPaise > 0 ? (
            <span className="font-[var(--urqr-font-mono)] text-[13px] text-[#8E7B6A] line-through tabular-nums">
              {formatINR(baseRegularPaise)}
            </span>
          ) : null}
          {baseEtaMinutes != null ? (
            <span
              data-testid="detail-eta-badge"
              className="inline-flex items-center gap-1 rounded-full border border-[#E4D8C3] bg-[#FFFDF9] px-2.5 py-0.5 text-[11px] font-semibold text-[#5C3D26]"
            >
              <Clock className="h-3 w-3 shrink-0 text-[#8B5E3C]" aria-hidden="true" />
              <span>{baseEtaMinutes + batchEtaExtraMinutes} min</span>
            </span>
          ) : null}
          {(() => {
            const endsLabel =
              promo?.promoApplied && promo.happyHourEndsAt
                ? formatHappyHourEndsAt(promo.happyHourEndsAt)
                : null;
            return endsLabel ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#E7D4BA] bg-[#FDF5E8] px-2.5 py-0.5 text-[11px] font-semibold text-[#87451F]">
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{endsLabel}</span>
              </span>
            ) : null;
          })()}
          <span className="ml-auto text-[11px] font-medium text-[#78695B]">
            GST {totalRate}%
          </span>
        </div>

        {promo?.promoApplied && (promo.maxPromoQtyPerOrder || promo.promoSavingsPaise > 0) ? (
          <p className="mt-1.5 text-[11px] font-medium text-[#7A5B40]">
            Base dish offer only · Add-ons &amp; upgrades charged normally
            {promo.maxPromoQtyPerOrder
              ? ` · Up to ${promo.maxPromoQtyPerOrder} per order`
              : ""}
          </p>
        ) : null}
        {!isOrderable ? (
          <p className="mt-2 rounded-xl border border-[#E6B8AF] bg-[#FDF1EF] px-3 py-1.5 text-[11.5px] font-semibold text-[#9B2C2C]">
            {promo?.unavailableReason ??
              promo?.scheduleLabel ??
              "This item is currently unavailable."}
          </p>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-2 pb-4 [&>*]:shrink-0">
        {promo?.isCombo && promo.comboComponents.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-[14px] border border-[#E4D8C3] bg-[#FFFDF9] p-3">
            <span className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#5C3D26]">
              Included in this Combo
            </span>
            <div className="flex flex-wrap gap-1.5">
              {promo.comboComponents.map((comp) => (
                <span
                  key={comp.menuItemId}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold ${
                    comp.available
                      ? "border-[#E4D8C3] bg-[#FAF3E6] text-[#3B2A1E]"
                      : "border-[#F1C6BC] bg-[#FDF1EF] text-[#9B2C2C]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${
                      comp.available ? "bg-[#3F6B3A]" : "bg-[#B91C1C]"
                    }`}
                  />
                  <span>{comp.name}</span>
                  {!comp.available ? <span className="text-[10px]">(Sold Out)</span> : null}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {promo?.isCombo && promo.comboChoiceGroups.length > 0
          ? promo.comboChoiceGroups.map((group) => (
              <fieldset key={group.id} className="flex flex-col gap-1.5 border-0 p-0">
                <legend className="mb-1 text-[12px] font-bold uppercase tracking-[0.03em] text-[#3B2A1E]">
                  {group.label} {group.required ? "(Required)" : "(Optional)"}
                </legend>
                <div className="grid grid-cols-1 gap-1.5">
                  {group.options.map((opt) => {
                    const selected = comboSelections[group.id] === opt.menuItemId;
                    return (
                      <label
                        key={opt.menuItemId}
                        className={`flex min-h-[44px] items-center justify-between gap-2.5 rounded-[12px] border px-3 py-2 text-[13px] font-medium transition-all ${
                          !opt.available
                            ? "cursor-not-allowed border-[#E4D8C3] bg-[#F3ECE3] text-[#9A8C80] opacity-65"
                            : selected
                              ? "cursor-pointer border-[#8B5E3C] bg-[#FDF5E8] text-[#5C3D26] shadow-2xs"
                              : "cursor-pointer border-[#E4D8C3] bg-[#FFFDF9] text-[#302820] hover:bg-[#FAF3E6]"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="radio"
                            name={`combo-group-${group.id}`}
                            disabled={!opt.available}
                            checked={selected}
                            onChange={() =>
                              setComboSelections((prev) => ({
                                ...prev,
                                [group.id]: opt.menuItemId,
                              }))
                            }
                            className="h-4 w-4 shrink-0 accent-[#8B5E3C]"
                          />
                          <span className="truncate font-semibold">{opt.label}</span>
                        </span>
                        <span className="shrink-0 font-[var(--urqr-font-mono)] text-[12px] font-bold">
                          {!opt.available
                            ? "Sold Out"
                            : opt.priceDeltaPaise > 0
                              ? `+${formatINR(opt.priceDeltaPaise)}`
                              : "+₹0"}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))
          : null}
        <fieldset className="flex flex-col gap-1.5 border-0 p-0">
          <legend className="mb-1 text-[12px] font-bold uppercase tracking-[0.03em] text-[#3B2A1E]">
            Add-ons {quantity > 1 ? `(max ${quantity} per option)` : ""}
          </legend>

          <div className="grid grid-cols-1 gap-1.5">
            {availableAddons.map((addon) => {
              const count = Math.min(quantity, Math.max(0, addonCounts[addon.label] ?? 0));
              const checked = count > 0;

              return (
                <div
                  key={addon.label}
                  className={`flex min-h-[46px] items-center justify-between gap-2.5 rounded-[12px] border px-3 py-2 text-[13px] font-medium transition-all ${
                    checked
                      ? "border-[#8B5E3C] bg-[#FDF5E8] text-[#5C3D26]"
                      : "border-[#E4D8C3] bg-[#FFFDF9] text-[#302820] hover:bg-[#FAF3E6]"
                  }`}
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      aria-label={addon.label}
                      checked={checked}
                      onChange={() => toggleAddon(addon.label)}
                      className="h-4 w-4 shrink-0 accent-[#8B5E3C]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{addon.label}</span>
                      <span className="block font-[var(--urqr-font-mono)] text-[11px] font-semibold text-[#87451F]">
                        {addon.pricePaise > 0 ? `+${formatINR(addon.pricePaise)}` : "Free"}
                      </span>
                    </span>
                  </label>

                  <div
                    role="group"
                    aria-label={`${addon.label} quantity`}
                    className="inline-flex h-8 shrink-0 items-center overflow-hidden rounded-lg border border-[#E4D8C3] bg-white"
                  >
                    <button
                      type="button"
                      aria-label={`Decrease ${addon.label}`}
                      disabled={count <= 0}
                      onClick={() => stepAddonCount(addon.label, -1)}
                      className="inline-flex h-full w-8 items-center justify-center border-r border-[#EFE2CE] text-[#5C3D26] hover:bg-[#FAF3E6] disabled:opacity-35 cursor-pointer transition"
                    >
                      <Minus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                    </button>
                    <span className="min-w-[26px] px-1 text-center font-[var(--urqr-font-mono)] text-[12.5px] font-bold tabular-nums text-[#261D16]">
                      {count}
                    </span>
                    <button
                      type="button"
                      aria-label={`Increase ${addon.label}`}
                      disabled={count >= quantity}
                      onClick={() => stepAddonCount(addon.label, 1)}
                      className="inline-flex h-full w-8 items-center justify-center bg-[#5C3D26] hover:bg-[#49301D] text-white disabled:opacity-35 cursor-pointer transition"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>

          {item.spiceRequired || (item.spiceLevel && item.spiceLevel !== "NONE") ? (
            <fieldset className="flex flex-col gap-1.5 border-0 p-0">
              <legend className="mb-1 text-[12px] font-bold uppercase tracking-[0.03em] text-[#3B2A1E]">
                Spice Level {item.spiceRequired ? "(Required)" : ""}
              </legend>
              <div className="grid grid-cols-3 gap-1.5">
                {(["MILD", "MEDIUM", "SPICY"] as const).map((lvl) => {
                  const active = spiceLevel === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      data-testid={`sheet-spice-${lvl}`}
                      onClick={() => {
                        setSpiceLevel(lvl);
                        setSpiceError(null);
                      }}
                      className={`min-h-[38px] rounded-[10px] border px-2 text-xs font-bold transition cursor-pointer ${
                        active
                          ? "border-[#8B5E3C] bg-[#5C3D26] text-white"
                          : "border-[#E4D8C3] bg-[#FFFDF9] text-[#5C3D26]"
                      }`}
                    >
                      {spiceLabels?.[lvl] ?? lvl}
                    </button>
                  );
                })}
              </div>
              {spiceError ? (
                <p className="text-[11px] font-semibold text-[#B91C1C] m-0">{spiceError}</p>
              ) : null}
            </fieldset>
          ) : null}

          {(item.allergens && item.allergens.length > 0) || crossContactDisclaimer ? (
            <div
              data-testid="sheet-allergen-disclaimer"
              className="rounded-[12px] border border-[#F3D9A4] bg-[#FEF6E7] p-2.5 text-[11.5px] text-[#78350F] space-y-1"
            >
              {item.allergens && item.allergens.length > 0 ? (
                <p className="font-bold m-0">
                  Allergens:{" "}
                  {item.allergens.map((a) => allergenLabels?.[a] ?? a).join(", ")}
                </p>
              ) : null}
              {crossContactDisclaimer ? (
                <p className="m-0 leading-snug">{crossContactDisclaimer}</p>
              ) : null}
            </div>
          ) : null}

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={notesId}
            className="text-[12px] font-bold uppercase tracking-[0.03em] text-[#3B2A1E]"
          >
            Cooking Instructions (Optional)
          </label>
          <textarea
            id={notesId}
            name="notes"
            rows={2}
            maxLength={240}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="e.g., Less spicy, no onions..."
            className="urqr-input min-h-[50px] resize-y rounded-[12px] border-[#E4D8C3] bg-[#FFFDF9] text-sm placeholder:text-[#A99D91]"
          />
        </div>
      </div>

      <div className="sticky bottom-0 flex shrink-0 items-center justify-between gap-3 border-t border-[#E4D8C3] bg-[#FFFDF9]/95 px-4 py-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] backdrop-blur-sm">
        <div
          role="group"
          aria-label="Select item quantity"
          className="inline-flex h-[44px] shrink-0 items-center overflow-hidden rounded-full border border-[#E4D8C3] bg-[#FAF3E6]"
        >
          <button
            type="button"
            aria-label="Decrease sheet quantity"
            disabled={quantity <= 1}
            onClick={() => updateItemQuantity(quantity - 1)}
            className="urqr-focus inline-flex h-full w-10 items-center justify-center text-[#5C3D26] hover:bg-[#EFE4D2] disabled:opacity-35 cursor-pointer transition"
          >
            <Minus className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
          </button>
          <span
            data-testid="sheet-quantity-value"
            className="min-w-[28px] px-1 text-center font-[var(--urqr-font-mono)] text-[14.5px] font-extrabold tabular-nums text-[#261D16]"
          >
            {quantity}
          </span>
          <button
            type="button"
            aria-label="Increase sheet quantity"
            disabled={quantity >= MAX_CART_ITEM_QUANTITY}
            onClick={() => updateItemQuantity(quantity + 1)}
            className="urqr-focus inline-flex h-full w-10 items-center justify-center text-[#5C3D26] hover:bg-[#EFE4D2] disabled:opacity-35 cursor-pointer transition"
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
          </button>
        </div>

        <button
          type="submit"
          disabled={!isOrderable}
          className="urqr-focus h-[44px] min-h-[44px] min-w-0 flex-1 inline-flex items-center justify-center gap-1.5 rounded-full bg-[#5C3D26] hover:bg-[#49301D] px-4 py-2.5 text-[13.5px] font-bold text-white shadow-[0_6px_14px_rgba(92,61,38,0.25)] transition active:scale-[0.98] disabled:bg-[var(--urqr-disabled-bg)] disabled:text-[var(--urqr-disabled-text)] cursor-pointer"
        >
          {isOrderable ? (
            <>
              <span className="truncate">{submitLabel}</span>
              <span className="shrink-0 whitespace-nowrap font-[var(--urqr-font-mono)] tabular-nums">
                {formatINR(grandTotalPaise)}
              </span>
            </>
          ) : (
            promo?.scheduleStatus === "UPCOMING"
              ? "Upcoming"
              : promo?.scheduleStatus === "ENDED"
                ? "Schedule Ended"
                : "Sold Out"
          )}
        </button>
      </div>
    </form>
  );
}

export function ItemDetailSheet({
  item,
  initialQuantity = 1,
  initialAddonCounts,
  initialComboSelections,
  initialNotes = "",
  initialSpiceLevel,
  allergenLabels,
  spiceLabels,
  crossContactDisclaimer,
  submitLabel = "Add",
  onClose,
  onAddToCart,
  onReplaceInCart,
}: ItemDetailSheetProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (item) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [item]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };

    const handleBackdropClick = (event: MouseEvent) => {
      if ("closedBy" in HTMLDialogElement.prototype) return;
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) {
        if (typeof dialog.close === "function") {
          dialog.close();
        } else {
          dialog.removeAttribute("open");
          onClose();
        }
      }
    };

    dialog.addEventListener("close", handleClose);
    dialog.addEventListener("click", handleBackdropClick);
    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("click", handleBackdropClick);
    };
  }, [onClose]);

  const handleCloseClick = () => {
    const dialog = dialogRef.current;
    if (dialog && typeof dialog.close === "function" && dialog.open) {
      dialog.close();
    } else {
      dialog?.removeAttribute("open");
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby={titleId}
      data-testid="item-detail-sheet"
      className="urqr-sheet"
    >
      {item ? (
        <ItemDetailForm
          key={`${item.id}:${initialQuantity}:${JSON.stringify(initialAddonCounts ?? {})}:${JSON.stringify(initialComboSelections ?? {})}:${initialNotes}:${submitLabel}`}
          item={item}
          initialQuantity={initialQuantity}
          initialAddonCounts={initialAddonCounts}
          initialComboSelections={initialComboSelections}
          initialNotes={initialNotes}
          initialSpiceLevel={initialSpiceLevel}
          allergenLabels={allergenLabels}
          spiceLabels={spiceLabels}
          crossContactDisclaimer={crossContactDisclaimer}
          submitLabel={submitLabel}
          titleId={titleId}
          onCloseClick={handleCloseClick}
          onAddToCart={onAddToCart}
          onReplaceInCart={onReplaceInCart}
        />
      ) : null}
    </dialog>
  );
}
