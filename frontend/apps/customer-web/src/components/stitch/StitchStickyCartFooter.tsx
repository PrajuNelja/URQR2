import { Link } from "@tanstack/react-router";
import { ArrowRight, ShoppingBag } from "lucide-react";
import { getCustomerUiCopy } from "../../lib/customerUiCopy";
import { formatINR } from "../../lib/money";

export interface StitchStickyCartFooterProps {
  itemCount: number;
  totalPaise: number;
  previousOrdersTotalPaise?: number;
  locale?: string;
}

/**
 * Stitch sticky bottom cart bar matching Verdant Home pill theme while
 * displaying combined chair bill (previous active orders + current draft items).
 */
export function StitchStickyCartFooter({
  itemCount,
  totalPaise,
  previousOrdersTotalPaise = 0,
  locale = "en",
}: StitchStickyCartFooterProps) {
  if (itemCount <= 0) {
    return null;
  }

  const copy = getCustomerUiCopy(locale);
  const label = copy.formatItemCount(itemCount);
  const combinedTotalPaise = totalPaise + Math.max(0, previousOrdersTotalPaise);

  return (
    <div
      data-testid="sticky-cart-bar"
      className="flex items-center justify-between gap-2 rounded-[18px] bg-[#5C3D26] px-3 py-2.5 text-white shadow-[0_8px_22px_rgba(59,42,30,0.24)] transition-all duration-200 min-[360px]:px-3.5"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
          <ShoppingBag className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 leading-tight">
          <div className="flex items-baseline gap-1.5 truncate">
            <span className="text-[12.5px] font-bold text-white">{label}</span>
            <span className="text-white/60" aria-hidden="true">·</span>
            <span
              data-testid="sticky-cart-total"
              className="font-[var(--urqr-font-mono)] text-[13.5px] font-extrabold tabular-nums text-white"
            >
              {formatINR(combinedTotalPaise)}
            </span>
          </div>
          {previousOrdersTotalPaise > 0 ? (
            <p className="mt-0.5 truncate text-[10.5px] font-medium text-white/80">
              {copy.inclKitchenBill} ({formatINR(previousOrdersTotalPaise)})
            </p>
          ) : null}
        </div>
      </div>

      <Link
        to="/cart"
        className="urqr-focus inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FFFDF8] px-3.5 py-2 text-[12px] font-bold text-[#3B2A1E] shadow-xs transition-all duration-150 hover:bg-[#FAF3E6] active:scale-[0.98] min-[360px]:gap-1.5 min-[360px]:px-4 min-[360px]:text-[13px]"
      >
        <span>{copy.viewOrder}</span>
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </div>
  );
}
