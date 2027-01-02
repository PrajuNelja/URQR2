import { Ban, Clock, Layers, Plus, Sparkles, Zap } from "lucide-react";
import { type PublicMenuItem } from "@urqr/types";
import {
  getCustomerUiCopy,
  localizePromoLabel,
} from "../../lib/customerUiCopy";
import { formatHappyHourEndsAt, formatINR } from "../../lib/money";
import { StitchDishThumb } from "./StitchDishThumb";
import { StitchQuantityStepper } from "./StitchQuantityStepper";

export interface StitchMenuCardProps {
  item: PublicMenuItem;
  qtyInCart: number;
  previousOrderQuantity?: number;
  allergenLabels?: Record<string, string>;
  spiceLabels?: Record<string, string>;
  locale?: string;
  onOpenDetail: (item: PublicMenuItem) => void;
  onDecrement: (menuItemId: string) => void;
}

/**
 * Uniform 2-column menu card matching the URQR mobile ordering design:
 * aspect-locked full-bleed dish photo (object-cover, never compressed),
 * top-left offer/schedule pill, top-right dietary dot, aligned meta pills,
 * and pinned bottom price + Add/stepper row.
 */
export function StitchMenuCard({
  item,
  qtyInCart,
  previousOrderQuantity = 0,
  allergenLabels,
  spiceLabels,
  locale = "en",
  onOpenDetail,
  onDecrement,
}: StitchMenuCardProps) {
  const copy = getCustomerUiCopy(locale);
  const allergens = item.allergens ?? [];
  const primaryAllergen = allergens[0]
    ? allergenLabels?.[allergens[0]] ?? allergens[0]
    : null;
  const spiceBadgeLabel =
    item.spiceLevel && item.spiceLevel !== "NONE"
      ? spiceLabels?.[item.spiceLevel] ?? item.spiceLevel
      : null;
  const displayedQuantity = previousOrderQuantity + qtyInCart;
  const promo = item.promo;
  const isOrderable = item.available && (promo?.orderable ?? true);
  const effectivePricePaise = promo?.promoApplied
    ? promo.effectiveUnitPricePaise
    : item.pricePaise;
  const showStrikePrice = Boolean(
    promo?.promoApplied && promo.promoSavingsPaise > 0,
  );
  const scheduleBlocked =
    promo?.scheduleStatus === "ENDED" || promo?.scheduleStatus === "UPCOMING";
  const disabledLabel = !item.available
    ? copy.soldOut
    : scheduleBlocked
      ? promo?.scheduleStatus === "UPCOMING"
        ? copy.upcoming
        : copy.ended
      : copy.unavailable;

  const comboItemCount = promo?.isCombo
    ? (promo.comboComponents?.length ?? 0) + (promo.comboChoiceGroups?.length ?? 0)
    : 0;

  return (
    <li
      data-testid={`menu-item-${item.id}`}
      className={`flex h-full min-w-0 flex-col justify-between overflow-hidden rounded-[16px] border border-[#E4D8C3] bg-[#FFFDF8] p-2 min-[380px]:p-2.5 shadow-[0_2px_10px_rgba(59,42,30,0.05)] transition-all duration-200 hover:border-[#C9B89C] hover:shadow-[0_4px_14px_rgba(59,42,30,0.09)] ${
        !isOrderable ? "opacity-80" : ""
      }`}
    >
      <div className="flex w-full flex-1 flex-col gap-2 text-left">
        {/* Aspect-locked full-bleed photo so tall or wide images never stretch or leave gaps */}
        <div className="relative aspect-[16/10] w-full shrink-0 overflow-hidden rounded-[12px] border border-[#E8DEC8] bg-[#FAF3E6]">
          <StitchDishThumb
            name={item.name}
            imageUrl={item.imageUrl}
            className="h-full w-full object-cover object-center"
          />

          {promo?.promoApplied && promo.promoBadge ? (
            <span
              data-testid={`menu-promo-${item.id}`}
              className="absolute left-1.5 top-1.5 inline-flex max-w-[calc(100%-34px)] items-center gap-1 truncate rounded-full bg-gradient-to-r from-[#87451F] to-[#6E3616] px-2 py-0.5 text-[9.5px] font-bold leading-tight text-white shadow-xs"
            >
              {promo.promoSource === "HAPPY_HOUR" ? (
                <Zap className="h-2.5 w-2.5 shrink-0 fill-current" aria-hidden="true" />
              ) : (
                <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{localizePromoLabel(promo.promoBadge, locale)}</span>
            </span>
          ) : promo?.scheduleStatus && promo.scheduleStatus !== "ACTIVE" ? (
            <span className="absolute left-1.5 top-1.5 inline-flex max-w-[calc(100%-34px)] items-center gap-1 truncate rounded-full bg-[#3B2A1E]/85 px-2 py-0.5 text-[9.5px] font-bold leading-tight text-white backdrop-blur-xs">
              <Clock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {promo.scheduleStatus === "UPCOMING" ? copy.upcoming : copy.ended}
              </span>
            </span>
          ) : null}

          <span
            aria-hidden="true"
            title={item.veg ? "Veg" : "Non-Veg"}
            className={`absolute right-1.5 top-1.5 inline-flex h-[18px] w-[18px] items-center justify-center rounded-[4px] border bg-white/95 shadow-2xs ${
              item.veg ? "border-[#3F6B3A]" : "border-[#B91C1C]"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                item.veg ? "bg-[#3F6B3A]" : "bg-[#B91C1C]"
              }`}
            />
          </span>
        </div>

        {/* Dish Title & Uniform Meta Pills (Description shown inside ItemDetailSheet) */}
        <div className="flex flex-1 flex-col gap-1 min-w-0">
          <h2 className="line-clamp-2 min-h-[34px] font-[var(--urqr-font-display)] text-[13.5px] font-bold leading-[17px] text-[#3B2A1E]">
            {item.name}
          </h2>

          {(promo?.scheduleStatus && promo.scheduleStatus !== "ACTIVE") ||
          (!promo?.promoApplied && promo?.scheduleLabel) ||
          (promo?.promoApplied && promo?.promoSource === "HAPPY_HOUR" && promo?.happyHourEndsAt) ||
          (promo?.unavailableReason && !promo.orderable) ||
          (item.etaMaxMinutes ?? item.etaMinMinutes) != null ||
          comboItemCount > 0 ||
          Boolean(primaryAllergen) ||
          Boolean(spiceBadgeLabel) ? (
            <div className="mt-auto flex flex-wrap items-center gap-1 pt-1 min-w-0">
              {(item.etaMaxMinutes ?? item.etaMinMinutes) != null ? (
                <span
                  data-testid={`menu-eta-${item.id}`}
                  className="inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-full border border-[#E4D8C3] bg-[#FAF3E6] px-1.5 py-0.5 text-[10px] font-semibold text-[#5C3D26]"
                >
                  <Clock className="h-2.5 w-2.5 shrink-0 text-[#8B5E3C]" aria-hidden="true" />
                  <span>{item.etaMaxMinutes ?? item.etaMinMinutes} {copy.min}</span>
                </span>
              ) : null}

              {comboItemCount > 0 ? (
                <span className="inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-full border border-[#E4D8C3] bg-[#FDF5E8] px-1.5 py-0.5 text-[10px] font-semibold text-[#87451F]">
                  <Layers className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span>{comboItemCount} {copy.itemsWord}</span>
                </span>
              ) : null}

              {promo?.scheduleStatus && promo.scheduleStatus !== "ACTIVE" ? (
                <span
                  data-testid={`menu-schedule-${item.id}`}
                  className="inline-flex max-w-full items-center truncate rounded-full border border-[#E7D4BA] bg-[#FDF5E8] px-1.5 py-0.5 text-[10px] font-semibold text-[#87451F]"
                >
                  <span className="truncate">
                    {localizePromoLabel(promo.scheduleLabel ?? promo.unavailableReason, locale) || disabledLabel}
                  </span>
                </span>
              ) : !promo?.promoApplied && promo?.scheduleLabel ? (
                <span
                  data-testid={`menu-upcoming-hh-${item.id}`}
                  className="inline-flex max-w-full items-center truncate rounded-full border border-[#E7D4BA] bg-[#FDF5E8] px-1.5 py-0.5 text-[10px] font-medium text-[#87451F]"
                >
                  <span className="truncate">{localizePromoLabel(promo.scheduleLabel, locale)}</span>
                </span>
              ) : promo?.promoApplied && promo?.promoSource === "HAPPY_HOUR" && promo?.happyHourEndsAt ? (
                <span
                  data-testid={`menu-hh-countdown-${item.id}`}
                  className="inline-flex max-w-full items-center gap-0.5 truncate rounded-full border border-[#F3D9A4] bg-[#FEF6E7] px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309]"
                >
                  <Zap className="h-2.5 w-2.5 shrink-0 fill-current" aria-hidden="true" />
                  <span className="truncate">
                    {formatHappyHourEndsAt(promo.happyHourEndsAt, undefined, locale) ?? ""}
                  </span>
                </span>
              ) : promo?.unavailableReason && !promo.orderable ? (
                <span
                  data-testid={`menu-unavailable-reason-${item.id}`}
                  className="inline-flex max-w-full items-center truncate rounded-full border border-[var(--urqr-error-border)] bg-[var(--urqr-error-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--urqr-error)]"
                >
                  <span className="truncate">{localizePromoLabel(promo.unavailableReason, locale)}</span>
                </span>
              ) : null}

              {primaryAllergen ? (
                <span
                  data-testid={`menu-allergen-${item.id}`}
                  className="inline-flex max-w-full items-center gap-0.5 truncate rounded-full border border-[#F3D9A4] bg-[#FEF6E7] px-1.5 py-0.5 text-[9.5px] font-bold text-[#92400E]"
                >
                  <span className="truncate">{primaryAllergen}</span>
                  {allergens.length > 1 ? <span>+{allergens.length - 1}</span> : null}
                </span>
              ) : null}

              {spiceBadgeLabel ? (
                <span className="inline-flex max-w-full items-center truncate rounded-full border border-[#E7D4BA] bg-[#FFFDF9] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#6E3616]">
                  {spiceBadgeLabel}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* Bottom Price + Add / Stepper Row aligned cleanly across narrow 2-column cards */}
      <div className="mt-2 flex min-h-[34px] min-w-0 flex-nowrap items-center justify-between gap-1.5 border-t border-[#EFE5D4] pt-2">
        <div className="flex min-w-0 shrink flex-col justify-center font-[var(--urqr-font-mono)] leading-none tabular-nums">
          <span className="whitespace-nowrap text-[12.5px] font-extrabold text-[#2E7D32] min-[390px]:text-[13px]">
            {formatINR(effectivePricePaise)}
          </span>
          {showStrikePrice ? (
            <span className="mt-0.5 whitespace-nowrap text-[10px] font-medium text-[#8C7D6E] line-through">
              {formatINR(promo!.basePricePaise)}
            </span>
          ) : null}
        </div>

        {!isOrderable ? (
          <button
            type="button"
            disabled
            aria-label={`${item.name} is ${disabledLabel.toLowerCase()}`}
            className="ml-auto inline-flex h-[30px] max-w-full shrink-0 items-center justify-center gap-1 rounded-full bg-[var(--urqr-disabled-bg)] px-2.5 text-[10.5px] font-semibold text-[var(--urqr-disabled-text)] min-[400px]:h-[32px]"
          >
            <Ban className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{disabledLabel}</span>
          </button>
        ) : displayedQuantity > 0 ? (
          <div className="ml-auto flex shrink-0 justify-end">
            <StitchQuantityStepper
              variant="menu-pill"
              itemName={item.name}
              quantity={displayedQuantity}
              qtyTestId={`menu-qty-${item.id}`}
              decrementDisabled={qtyInCart <= 0}
              onDecrement={() => {
                if (qtyInCart > 0) onDecrement(item.id);
              }}
              onIncrement={() => onOpenDetail(item)}
            />
          </div>
        ) : (
          <button
            type="button"
            aria-label={`Add ${item.name}`}
            onClick={() => onOpenDetail(item)}
            className="urqr-focus ml-auto inline-flex h-[30px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full bg-[#5C3D26] px-2.5 text-[11px] font-bold leading-none text-white transition-all duration-150 hover:bg-[#49301D] active:scale-[0.97] min-[400px]:h-[32px] min-[400px]:px-3 min-[400px]:text-[11.5px]"
          >
            <Plus className="h-3 w-3 shrink-0 min-[400px]:h-3.5 min-[400px]:w-3.5" strokeWidth={2.5} aria-hidden="true" />
            <span>{copy.add}</span>
          </button>
        )}
      </div>
    </li>
  );
}
