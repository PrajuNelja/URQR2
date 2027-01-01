import { Layers, MessageSquareText, Sparkles, Trash2 } from "lucide-react";
import {
  computeCartLineBreakdown,
  type CustomerCartItem,
} from "../../stores/cartStore";
import { formatINR } from "../../lib/money";
import { StitchDishThumb } from "./StitchDishThumb";
import { StitchQuantityStepper } from "./StitchQuantityStepper";

export interface StitchCartItemCardProps {
  item: CustomerCartItem;
  onIncrement: (lineKey: string) => void;
  onDecrement: (lineKey: string) => void;
  onRemove: (lineKey: string) => void;
}

/**
 * Stitch cart item card matching cart_verdant_home_mobile/code.html lines 82-113.
 */
export function StitchCartItemCard({
  item,
  onIncrement,
  onDecrement,
  onRemove,
}: StitchCartItemCardProps) {
  const breakdown = computeCartLineBreakdown(item);
  const formattedAddons = (item.addons ?? []).map((addon) =>
    item.quantity > 1 ? `+ ${item.quantity}× ${addon}` : `+ ${addon}`,
  );
  const metaParts: string[] = [
    item.veg ? "Veg" : "Non-Veg",
    ...(item.quantity > 1 ? [`${formatINR(item.unitPricePaise)} each`] : []),
  ];

  return (
    <li
      data-testid={`cart-item-${item.menuItemId}`}
      className="flex items-start gap-3 rounded-[16px] border border-[#E4D8C3] bg-[#FFFDF8] p-3 shadow-[0_2px_10px_rgba(59,42,30,0.04)] transition-all duration-150"
    >
      <div className="h-[68px] w-[68px] shrink-0 overflow-hidden rounded-[12px] border border-[#E4D8C3] bg-[#FAF6EE]">
        <StitchDishThumb
          name={item.name}
          veg={item.veg}
          size="md"
          imageUrl={item.imageUrl}
          className="h-full w-full"
        />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* Top Row: Dish Name + Live Line Price */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="line-clamp-2 font-[var(--urqr-font-display)] text-[14px] font-bold leading-snug text-[#2B1F17]">
              {item.name}
            </h2>
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] font-medium text-[#7A6A5A]">
              <span
                aria-hidden="true"
                className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                  item.veg ? "bg-[#3F6B3A]" : "bg-[#B91C1C]"
                }`}
              />
              <span className="truncate">{metaParts.join(" · ")}</span>
            </p>
          </div>

          <div className="flex shrink-0 flex-col items-end text-right font-[var(--urqr-font-mono)] tabular-nums">
            <span className="text-[14px] font-extrabold leading-snug text-[#2B1F17]">
              {formatINR(breakdown.netBeforeCouponPaise)}
            </span>
            {breakdown.promoDiscountTotalPaise > 0 ? (
              <span className="text-[10.5px] font-medium text-[#8C7D6E] line-through">
                {formatINR(breakdown.grossPaise)}
              </span>
            ) : null}
          </div>
        </div>

        {/* Customizations, Combo Picks, Add-ons & Note Chips */}
        {(item.promoBadge && breakdown.promoDiscountTotalPaise > 0) ||
        (breakdown.regularUnits > 0 && item.maxPromoQtyPerOrder) ||
        (item.comboSummaryLabels && item.comboSummaryLabels.length > 0) ||
        formattedAddons.length > 0 ||
        item.notes ? (
          <div className="flex flex-col gap-1.5 pt-0.5">
            {item.promoBadge && breakdown.promoDiscountTotalPaise > 0 ? (
              <p className="inline-flex w-fit max-w-full items-center gap-1 rounded-full border border-[#E7D4BA] bg-[#FDF5E8] px-2 py-0.5 text-[10px] font-bold text-[#87451F]">
                <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {item.promoBadge} · Save {formatINR(breakdown.promoDiscountTotalPaise)}
                </span>
              </p>
            ) : null}
            {breakdown.regularUnits > 0 && item.maxPromoQtyPerOrder ? (
              <p className="text-[10.5px] font-medium text-[#7A5B40]">
                Offer applied on {breakdown.promoUnits} · regular price on {breakdown.regularUnits}
              </p>
            ) : null}
            {item.comboSummaryLabels && item.comboSummaryLabels.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#87451F]">
                  <Layers className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span>Combo:</span>
                </span>
                {item.comboSummaryLabels.map((lbl, idx) => (
                  <span
                    key={`${lbl}-${idx}`}
                    className="inline-flex items-center rounded-full border border-[#E4D8C3] bg-[#FAF3E6] px-2 py-0.5 text-[10.5px] font-semibold leading-tight text-[#3B2A1E]"
                  >
                    {lbl.replace(/\s*\[[A-Z0-9_]+\]\s*$/i, "").trim()}
                  </span>
                ))}
              </div>
            ) : null}
            {formattedAddons.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#7A6A5A]">
                  Add-ons:
                </span>
                {formattedAddons.map((addon, idx) => (
                  <span
                    key={`${addon}-${idx}`}
                    className="inline-flex items-center rounded-full border border-[#E7D4BA] bg-[#FDF5E8] px-2 py-0.5 text-[10.5px] font-semibold leading-tight text-[#87451F]"
                  >
                    {addon}
                  </span>
                ))}
              </div>
            ) : null}
            {item.notes?.trim() ? (
              <div className="flex items-start gap-1.5 rounded-[8px] border border-[#E7DAC7] bg-[#FAF6EE] px-2 py-1 text-[11px] leading-snug text-[#5C493A]">
                <MessageSquareText className="mt-0.5 h-3 w-3 shrink-0 text-[#8B5E3C]" aria-hidden="true" />
                <span className="min-w-0 break-words">
                  <span className="font-semibold text-[#3B2A1E]">Note:</span>{" "}
                  <span className="italic">&ldquo;{item.notes.trim()}&rdquo;</span>
                </span>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Bottom Controls Row: Aligned Stepper + Delete Icon */}
        <div className="mt-1 flex items-center justify-end gap-2">
          <StitchQuantityStepper
            variant="cart-box"
            itemName={item.name}
            quantity={item.quantity}
            qtyTestId={`cart-qty-${item.menuItemId}`}
            onDecrement={() => onDecrement(item.lineKey)}
            onIncrement={() => onIncrement(item.lineKey)}
          />

          <button
            type="button"
            aria-label={`Remove ${item.name}`}
            onClick={() => onRemove(item.lineKey)}
            className="urqr-focus inline-flex h-[32px] w-[32px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[#F5C6CB] bg-[#FEF2F2] text-[#B91C1C] transition-colors hover:bg-[#FEE2E2]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </li>
  );
}
