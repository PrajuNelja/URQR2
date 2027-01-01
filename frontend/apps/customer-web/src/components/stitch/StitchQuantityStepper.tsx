import { Minus, Plus } from "lucide-react";

export interface StitchQuantityStepperProps {
  itemName: string;
  quantity: number;
  onDecrement: () => void;
  decrementDisabled?: boolean;
  onIncrement: () => void;
  qtyTestId?: string;
  variant?: "menu-pill" | "cart-box";
}

/**
 * Separate reusable Stitch quantity stepper sized accurately for both narrow
 * 2-column Menu cards (left price + right stepper) and Cart item rows.
 */
export function StitchQuantityStepper({
  itemName,
  quantity,
  onDecrement,
  decrementDisabled = false,
  onIncrement,
  qtyTestId,
  variant = "cart-box",
}: StitchQuantityStepperProps) {
  if (variant === "menu-pill") {
    return (
      <div
        role="group"
        aria-label={`${itemName} quantity`}
        className="inline-flex h-[30px] max-w-full shrink-0 items-center overflow-hidden rounded-full border border-[#8B5E3C]/55 bg-[#FAF4E8] shadow-2xs min-[400px]:h-[32px]"
      >
        <button
          type="button"
          aria-label={`Decrease ${itemName}`}
          onClick={onDecrement}
          disabled={decrementDisabled}
          className="urqr-focus inline-flex h-full w-7 shrink-0 cursor-pointer items-center justify-center text-[#5C3D26] transition-colors hover:bg-[#EFE2CE] disabled:opacity-35 min-[400px]:w-[30px]"
        >
          <Minus className="h-3 w-3 min-[400px]:h-3.5 min-[400px]:w-3.5" strokeWidth={2.5} aria-hidden="true" />
        </button>
        <span
          data-testid={qtyTestId}
          className="min-w-[18px] px-0.5 text-center font-[var(--urqr-font-mono)] text-[11.5px] font-extrabold leading-none tabular-nums text-[#2B1F17] min-[400px]:min-w-[20px] min-[400px]:text-[12px]"
        >
          {quantity}
        </span>
        <button
          type="button"
          aria-label={`Increase ${itemName}`}
          onClick={onIncrement}
          className="urqr-focus inline-flex h-full w-7 shrink-0 cursor-pointer items-center justify-center bg-[#5C3D26] text-white transition-colors hover:bg-[#49301D] min-[400px]:w-[30px]"
        >
          <Plus className="h-3 w-3 min-[400px]:h-3.5 min-[400px]:w-3.5" strokeWidth={2.5} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={`${itemName} cart quantity`}
      className="inline-flex h-[32px] shrink-0 items-center overflow-hidden rounded-[10px] border-[1.5px] border-[var(--urqr-border)] bg-[var(--urqr-surface-alt)]"
    >
      <button
        type="button"
        aria-label={`Decrease ${itemName}`}
        onClick={onDecrement}
        className="urqr-focus flex h-full w-8 cursor-pointer items-center justify-center border-r border-[var(--urqr-border)] text-[var(--urqr-text)] transition-colors hover:bg-[var(--urqr-border)]/40"
      >
        <Minus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
      </button>
      <span
        data-testid={qtyTestId}
        className="min-w-[26px] px-1 text-center font-[var(--urqr-font-mono)] text-[12.5px] font-extrabold tabular-nums text-[var(--urqr-text)]"
      >
        {quantity}
      </span>
      <button
        type="button"
        aria-label={`Increase ${itemName}`}
        onClick={onIncrement}
        className="urqr-focus flex h-full w-8 cursor-pointer items-center justify-center bg-[var(--urqr-primary)] text-[var(--urqr-on-primary)] transition-colors hover:bg-[var(--urqr-primary-active)]"
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
  );
}
