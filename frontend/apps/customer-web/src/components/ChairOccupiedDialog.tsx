import type { ChairSplitAccessResponse } from "@urqr/types";
import { AlertCircle, MapPin, ShieldAlert, Users } from "lucide-react";
import { formatINR } from "../lib/money";

export interface ChairOccupiedDialogProps {
  chairCode?: string | null;
  message?: string | null;
  splitAccess?: ChairSplitAccessResponse | null;
  onJoinSplitPay?: () => void;
}

/**
 * Responsive, warm-toned dialog shown when a guest scans a QR code for a chair
 * that is already locked by an active dining session or waiting to be vacated.
 * When Split Bill is active on the occupied chair, offers a Pay-Only pass (Scenario 1.4).
 */
export function ChairOccupiedDialog({
  chairCode,
  message,
  splitAccess,
  onJoinSplitPay,
}: ChairOccupiedDialogProps) {
  const cleanChairCode = chairCode?.trim();
  const displayMessage =
    message?.trim() || "Chair is occupied, please move to another chair.";
  const canJoinSplit = Boolean(
    splitAccess?.splitAvailable && splitAccess.splitJoinToken && onJoinSplitPay,
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="chair-occupied-title"
      data-testid="customer-chair-occupied-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#2A1D12]/60 p-3.5 sm:p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-[360px] sm:max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[24px] border border-[#E4D8C3] bg-[#FFFDF9] p-5 shadow-[0_20px_50px_rgba(43,31,23,0.28)]">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E4D8C3] bg-[#FAF3E6] text-[#87451F]">
            <ShieldAlert className="h-4.5 w-4.5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#78695B]">
              Seat Unavailable
            </p>
            <h2
              id="chair-occupied-title"
              className="font-[var(--urqr-font-display)] text-[19px] font-bold leading-tight text-[#2B1F17]"
            >
              Chair Occupied
            </h2>
          </div>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
          {cleanChairCode ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E4D8C3] bg-[#FAF3E6] px-3 py-1 font-[var(--urqr-font-mono)] text-[11.5px] font-bold text-[#3B2A1E]">
              <MapPin className="h-3.5 w-3.5 text-[#87451F]" aria-hidden="true" />
              <span>Chair {cleanChairCode}</span>
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F1C6BC] bg-[#FDF1EF] px-3 py-1 text-[11.5px] font-bold text-[#B91C1C]">
            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>In Active Session</span>
          </span>
        </div>

        <div className="mt-3.5 flex flex-col gap-3 text-left">
          <p className="text-[13px] font-medium leading-relaxed text-[#5E4F42]">
            {displayMessage} Scan an empty chair nearby or ask your waiter to assist.
          </p>

          {canJoinSplit && splitAccess ? (
            <div className="rounded-[16px] border border-[#E7D4BA] bg-[#FDF5E8] p-3.5 text-left">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[12.5px] font-extrabold text-[#5C3D26]">
                  <Users className="h-4 w-4 text-[#87451F]" aria-hidden="true" />
                  <span>Splitting this chair bill?</span>
                </span>
                <span className="rounded-full border border-[#F3D9A4] bg-[#FEF6E7] px-2.5 py-0.5 font-[var(--urqr-font-mono)] text-[11.5px] font-extrabold text-[#87451F] tabular-nums">
                  {formatINR(splitAccess.remainingDuePaise)} due
                </span>
              </div>
              <p className="mt-1.5 text-[11.5px] leading-snug text-[#7A5B40]">
                Join your friend&apos;s bill as a pay-only guest to pay your equal share or pick your dishes without editing their order.
              </p>
              <button
                type="button"
                data-testid="join-split-pay-btn"
                onClick={onJoinSplitPay}
                className="mt-3 inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#5C3D26] px-4 py-2.5 text-[13px] font-bold text-white shadow-[0_6px_14px_rgba(92,61,38,0.22)] transition hover:bg-[#49301D]"
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                <span>Join &amp; Pay Split Share</span>
              </button>
            </div>
          ) : (
            <div className="rounded-[14px] border border-[#E4D8C3] bg-[#FAF6EE] px-3.5 py-3 text-[12px] leading-relaxed text-[#78695B]">
              <p className="font-semibold text-[#2B1F17]">What you can do:</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                <li>Scan the QR code on any empty chair nearby.</li>
                <li>Ask your waiter to assist or relocate your seat.</li>
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
