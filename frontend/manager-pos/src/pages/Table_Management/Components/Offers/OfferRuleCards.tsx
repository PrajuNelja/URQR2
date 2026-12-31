import {
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  Martini,
  PauseCircle,
  Plus,
  Ticket,
  Utensils,
  X,
} from "lucide-react";
import { Button } from "../../../../components/Buttons/Button";
import { IconButton } from "../../../../components/Buttons/IconButton";
import { Card } from "../../../../components/DataCard/Card";
import { AvailabilityToggle } from "../../../../components/MenuManagement/AvailabilityToggle";
import { MenuItemImage } from "../../../../components/MenuItemImage";
import {
  BADGE_BASE,
  BADGE_SIZES,
  BADGE_VARIANTS,
} from "../../../../components/StatusBadge/StatusBadge.config";
import type {
  ComboRule,
  CouponRule,
  HappyHourRule,
  ScheduledMenuRule,
} from "../../../../lib/hotelSettingsApi";
import type { MenuCategoryDto, MenuItemDto } from "../Billing/catalogApi";
import {
  DAYS_OF_WEEK,
  computeComboPreviewPrices,
  formatCouponBadge,
  formatDaysSummary,
  formatHappyHourBadge,
  formatInrCompact,
  formatTargetSummary,
  makeOfferRuleId,
  toggleArrayItem,
  type OfferKind,
} from "./offerUtils";

const FIELD_LABEL =
  "flex flex-col gap-1.5 text-[11.5px] font-semibold text-[#5C3D26] dark:text-[#D5C5AA]";
const UNIFORM_BOX =
  "flex h-[38px] w-full items-center rounded-[10px] border border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#2E241C] px-3 text-[13px] text-[#3B2A1E] dark:text-[#F5EEE0] focus-within:border-[#8B5E3C] transition-colors";
const UNIFORM_SELECT =
  "h-[38px] w-full rounded-[10px] border border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#2E241C] px-2.5 text-[13px] text-[#3B2A1E] dark:text-[#F5EEE0] outline-none focus:border-[#8B5E3C]";
const UNIFORM_INPUT_INNER =
  "w-full min-w-0 bg-transparent text-[13px] text-[#3B2A1E] dark:text-[#F5EEE0] placeholder:text-[#9C8B7A] outline-none focus:placeholder:text-transparent";

function clearZeroOnFocus(val: string, apply: (next: string) => void): void {
  if (val === "0") apply("");
}

function DaysOfWeekSelector({
  daysOfWeek,
  onToggle,
}: {
  daysOfWeek: string[];
  onToggle: (day: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11.5px] font-semibold text-[#5C3D26] dark:text-[#D5C5AA]">
        Active Days *
      </span>
      <div className="grid grid-cols-7 gap-1">
        {DAYS_OF_WEEK.map((day) => {
          const selected = daysOfWeek.includes(day);
          return (
            <button
              key={day}
              type="button"
              onClick={() => onToggle(day)}
              className={`h-[30px] rounded-full text-[10.5px] font-bold cursor-pointer transition-colors inline-flex items-center justify-center gap-1 ${
                selected
                  ? "bg-[#2A7B46] text-white shadow-2xs"
                  : "border border-[#E4D8C3] dark:border-[#43352A] bg-[#FAF3E6] dark:bg-[#2E241C] text-[#7A6A5A] dark:text-[#BFAEA0] hover:border-[#8B5E3C]"
              }`}
            >
              {selected && <Check size={12} strokeWidth={2.5} className="shrink-0" aria-hidden="true" />}
              <span>{day.charAt(0) + day.slice(1).toLowerCase()}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TargetSelectorPills({
  targetType,
  targetIds,
  categories,
  items,
  onToggleTarget,
}: {
  targetType: "ALL" | "CATEGORY" | "ITEM";
  targetIds: string[];
  categories: MenuCategoryDto[];
  items: MenuItemDto[];
  onToggleTarget: (id: string) => void;
}) {
  if (targetType === "ALL") return null;

  const list =
    targetType === "CATEGORY"
      ? categories.map((c) => ({ id: c.id, label: c.name }))
      : items.map((d) => ({ id: d.id, label: d.name }));

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11.5px] font-semibold text-[#5C3D26] dark:text-[#D5C5AA]">
        {targetType === "CATEGORY" ? "Selected Categories *" : "Selected Dishes *"}
      </span>
      <div className="flex flex-wrap gap-1.5 max-h-[116px] overflow-y-auto rounded-[10px] border border-[#EFE5D6] dark:border-[#43352A] bg-[#FAF6EF] dark:bg-[#201813] p-2">
        {list.length === 0 ? (
          <span className="text-[11.5px] text-[#8E7B6A]">No items available.</span>
        ) : (
          list.map((entry) => {
            const checked = targetIds.includes(entry.id);
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => onToggleTarget(entry.id)}
                className={`inline-flex h-[28px] items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold cursor-pointer transition-colors ${
                  checked
                    ? "bg-[#5C3D26] text-white"
                    : "border border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#251D17] text-[#5C3D26] dark:text-[#E5D7C6] hover:border-[#8B5E3C]"
                }`}
              >
                <span>{entry.label}</span>
                {checked && <X size={14} strokeWidth={2.25} className="shrink-0" aria-hidden="true" />}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

/**
 * Renders the real dish photo when available, or a high-contrast warm brand icon
 * tile when a dish/category has no uploaded photo so preview icons never look invisible.
 */
function OfferPreviewVisual({
  kind,
  name,
  imageUrl,
}: {
  kind: Exclude<OfferKind, "coupon">;
  name: string;
  imageUrl?: string | null;
}) {
  const hasPhoto = Boolean(imageUrl && imageUrl.trim().length > 0);
  if (hasPhoto) {
    return (
      <MenuItemImage
        name={name}
        imageUrl={imageUrl}
        className="h-[72px] w-[72px] shrink-0 rounded-[12px] border border-[#E4D8C3] object-cover"
      />
    );
  }
  const FallbackIcon =
    kind === "happyHour" ? Martini : kind === "scheduled" ? CalendarClock : Utensils;
  return (
    <span
      role="img"
      aria-label={`${name} preview`}
      className="inline-flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-[12px] border border-[#E7C9A5] bg-[#FDF1E4] text-[#87451F]"
    >
      <FallbackIcon size={30} strokeWidth={1.85} className="shrink-0" aria-hidden="true" />
    </span>
  );
}

/**
 * Consistent Customer QR Preview widget inside the right-side drawer so
 * every offer type (Happy Hour, Schedule, Combo, Coupon) has a uniform visual footprint.
 */
function CustomerQrOfferPreview({
  kind,
  happyHour,
  scheduled,
  combo,
  coupon,
  categories,
  items,
}: {
  kind: OfferKind;
  happyHour?: HappyHourRule;
  scheduled?: ScheduledMenuRule;
  combo?: ComboRule;
  coupon?: CouponRule;
  categories: MenuCategoryDto[];
  items: MenuItemDto[];
}) {
  if (kind === "happyHour" && happyHour) {
    const sampleDish =
      (happyHour.targetType === "ITEM"
        ? items.find((d) => happyHour.targetIds.includes(d.id))
        : happyHour.targetType === "CATEGORY"
          ? items.find((d) => d.categoryId && happyHour.targetIds.includes(d.categoryId))
          : items[0]) ?? items[0];
    const baseRupees = Number(sampleDish?.price ?? 100);
    const effRupees =
      happyHour.discountType === "PERCENT"
        ? Math.max(0, baseRupees * (1 - Math.min(100, happyHour.discountValue) / 100))
        : happyHour.discountType === "FLAT_AMOUNT"
          ? Math.max(0, baseRupees - happyHour.discountValue)
          : Math.min(baseRupees, happyHour.discountValue);

    return (
      <PreviewShell title="Customer Menu Preview">
        <div className="flex items-center gap-3.5">
          <OfferPreviewVisual
            kind="happyHour"
            name={sampleDish?.name ?? happyHour.name}
            imageUrl={sampleDish?.imageUrl}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="truncate text-[14px] font-bold text-[#3B2A1E] dark:text-[#F5EEE0]">
              {sampleDish?.name ?? "Sample Dish"}
            </p>
            <span className="inline-flex min-h-[24px] max-w-full items-center gap-1.5 truncate rounded-full bg-[#FDF5E8] border border-[#E7D4BA] px-2.5 py-0.5 text-[11px] font-bold text-[#87451F]">
              <Martini size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              <span className="truncate">
                {formatHappyHourBadge(happyHour)} · {happyHour.name || "Happy Hour"}
              </span>
            </span>
            <div className="flex flex-wrap items-baseline gap-2 text-[12px]">
              {effRupees < baseRupees && (
                <span className="font-mono text-[11px] text-[#8E7B6A] line-through">
                  {formatInrCompact(baseRupees)}
                </span>
              )}
              <span className="font-mono text-[14px] font-extrabold text-[#15803D]">
                {formatInrCompact(Math.round(effRupees * 100) / 100)}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FAF6EF] border border-[#E4D8C3] px-2 py-0.5 text-[10.5px] font-semibold text-[#7A5B40]">
                <Clock size={12} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                <span>Ends at {happyHour.endTime}</span>
              </span>
            </div>
          </div>
        </div>
      </PreviewShell>
    );
  }

  if (kind === "scheduled" && scheduled) {
    const sampleDish =
      (scheduled.targetType === "ITEM"
        ? items.find((d) => scheduled.targetIds.includes(d.id))
        : items.find((d) => d.categoryId && scheduled.targetIds.includes(d.categoryId))) ??
      items[0];
    const targetText = formatTargetSummary(
      scheduled.targetType,
      scheduled.targetIds,
      categories,
      items,
    );

    return (
      <PreviewShell title="Customer Menu Preview">
        <div className="flex items-center gap-3.5">
          <OfferPreviewVisual
            kind="scheduled"
            name={targetText || scheduled.name || "Scheduled Menu"}
            imageUrl={scheduled.targetType === "ITEM" ? sampleDish?.imageUrl : undefined}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex min-h-[24px] max-w-full items-center gap-1.5 truncate rounded-full border border-[#E7D4BA] bg-[#FDF5E8] px-2.5 py-0.5 text-[11px] font-bold text-[#87451F]">
                <CalendarClock size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {scheduled.name || "Scheduled Menu"}
                </span>
              </span>
            </div>
            <p className="truncate text-[13.5px] font-bold text-[#3B2A1E] dark:text-[#F5EEE0]">
              {targetText}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FAF6EF] border border-[#E4D8C3] px-2 py-0.5 font-mono font-semibold text-[#5C3D26]">
                <Clock size={12} strokeWidth={2} className="shrink-0 text-[#8B5E3C]" aria-hidden="true" />
                <span>
                  {scheduled.startTime} – {scheduled.endTime}
                </span>
              </span>
              <span className="truncate text-[10.5px] text-[#7A5B40]">
                {formatDaysSummary(scheduled.daysOfWeek)} · Auto-hidden outside window
              </span>
            </div>
          </div>
        </div>
      </PreviewShell>
    );
  }

  if (kind === "combo" && combo) {
    const parentDish = items.find((d) => d.id === combo.comboItemId);
    const { baseRupees, effectiveRupees, savingsRupees } = computeComboPreviewPrices(
      combo,
      parentDish,
    );
    const includedNames = combo.requiredItemIds
      .map((id) => items.find((d) => d.id === id)?.name)
      .filter((n): n is string => Boolean(n));

    return (
      <PreviewShell title="Customer Menu Preview">
        <div className="flex items-center gap-3.5">
          <OfferPreviewVisual
            kind="combo"
            name={parentDish?.name ?? "Combo Meal"}
            imageUrl={parentDish?.imageUrl}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="truncate text-[14px] font-bold text-[#3B2A1E] dark:text-[#F5EEE0]">
              {parentDish?.name ?? "Select Combo Item"}
            </p>
            <span className="inline-flex min-h-[24px] max-w-full items-center gap-1.5 truncate rounded-full bg-[#87451F] px-2.5 py-0.5 text-[11px] font-bold text-white">
              <Utensils size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              <span className="truncate">
                {savingsRupees > 0 ? `Combo · Save ${formatInrCompact(savingsRupees)}` : "Combo Meal"}
              </span>
            </span>
            <div className="flex flex-wrap items-baseline gap-2 text-[12px]">
              {savingsRupees > 0 && (
                <span className="font-mono text-[11px] text-[#8E7B6A] line-through">
                  {formatInrCompact(baseRupees)}
                </span>
              )}
              <span className="font-mono text-[14px] font-extrabold text-[#15803D]">
                {formatInrCompact(effectiveRupees)}
              </span>
              <span className="truncate text-[10.5px] text-[#7A5B40]">
                {includedNames.length > 0
                  ? `Includes: ${includedNames.slice(0, 2).join(", ")}${includedNames.length > 2 ? ` +${includedNames.length - 2}` : ""}`
                  : combo.choiceGroups.length > 0
                    ? `${combo.choiceGroups.length} choice group(s)`
                    : ""}
              </span>
            </div>
          </div>
        </div>
      </PreviewShell>
    );
  }

  if (kind === "coupon" && coupon) {
    const voucherAmount =
      coupon.discountType === "PERCENT"
        ? `${coupon.discountValue}%`
        : formatInrCompact(coupon.discountValue);

    return (
      <PreviewShell title="Customer Cart Promo Preview">
        <div className="flex items-stretch gap-3">
          {/* Typographic Promo Voucher Stub (no icon clutter) */}
          <div className="flex w-[72px] min-h-[72px] shrink-0 flex-col items-center justify-center rounded-[12px] border border-dashed border-[#D89A58] bg-[#FDF1E4] px-2 py-2 text-center">
            <span className="font-mono text-[15px] font-extrabold leading-none text-[#87451F] tabular-nums">
              {voucherAmount}
            </span>
            <span className="mt-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#A25B28]">
              OFF
            </span>
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex min-h-[24px] items-center rounded-[6px] border border-[#E7D4BA] bg-[#FAF6EF] px-2.5 py-0.5 font-mono text-[12px] font-extrabold tracking-wider text-[#3B2A1E]">
                  {coupon.code || "CODE"}
                </span>
                <span className="rounded-full bg-[#EEF7F0] border border-[#CBE3D1] px-2 py-0.5 text-[10.5px] font-bold text-[#15803D]">
                  {formatCouponBadge(coupon)}
                </span>
              </div>
              <p className="mt-1.5 truncate text-[11px] text-[#7A5B40]">
                Min bill {formatInrCompact(coupon.minSpendAmount)}
                {coupon.maxDiscountAmount != null && coupon.maxDiscountAmount > 0
                  ? ` · Max cap ${formatInrCompact(coupon.maxDiscountAmount)}`
                  : " · No max cap"}{" "}
                · Regular dishes
              </p>
            </div>
            <span className="shrink-0 rounded-full border border-[#8B5E3C] bg-[#5C3D26] px-3 py-1 text-[11px] font-bold text-white">
              Apply
            </span>
          </div>
        </div>
      </PreviewShell>
    );
  }

  return null;
}

function PreviewShell({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card
      padding="sm"
      className="!rounded-[12px] !border-[#E7D4BA] dark:!border-[#4B392C] !bg-[#F5EEE0]/85 dark:!bg-[#201813] shadow-none"
    >
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-[#8B5E3C]">
        <Eye size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
        <span>{title}</span>
      </div>
      <div className="rounded-[10px] border border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#251D17] p-3">
        {children}
      </div>
    </Card>
  );
}

export interface OfferEditorDrawerProps {
  kind: OfferKind;
  isNew: boolean;
  allowSwitchKind: boolean;
  onSwitchKind?: (nextKind: OfferKind) => void;
  happyHour?: HappyHourRule;
  scheduled?: ScheduledMenuRule;
  combo?: ComboRule;
  coupon?: CouponRule;
  categories: MenuCategoryDto[];
  items: MenuItemDto[];
  isSaving: boolean;
  onUpdateHappyHour?: (patch: Partial<HappyHourRule>) => void;
  onUpdateScheduled?: (patch: Partial<ScheduledMenuRule>) => void;
  onUpdateCombo?: (patch: Partial<ComboRule>) => void;
  onUpdateCoupon?: (patch: Partial<CouponRule>) => void;
  onCancel: () => void;
  onSave: () => void;
}

const OFFER_KIND_META: Record<
  OfferKind,
  { title: string; saveLabel: string; shortLabel: string; Icon: typeof Utensils }
> = {
  combo: { title: "Combo Meal", saveLabel: "Save Combo Meal", shortLabel: "Combo Meal", Icon: Utensils },
  happyHour: { title: "Happy Hour", saveLabel: "Save Happy Hour", shortLabel: "Happy Hour", Icon: Martini },
  scheduled: { title: "Scheduled Menu", saveLabel: "Save Scheduled Menu", shortLabel: "Scheduled", Icon: CalendarClock },
  coupon: { title: "Coupon", saveLabel: "Save Coupon", shortLabel: "Coupon", Icon: Ticket },
};

export function OfferEditorDrawer({
  kind,
  isNew,
  allowSwitchKind,
  onSwitchKind,
  happyHour,
  scheduled,
  combo,
  coupon,
  categories,
  items,
  isSaving,
  onUpdateHappyHour,
  onUpdateScheduled,
  onUpdateCombo,
  onUpdateCoupon,
  onCancel,
  onSave,
}: OfferEditorDrawerProps) {
  const meta = OFFER_KIND_META[kind];
  const HeaderIcon = meta.Icon;

  const currentActive =
    kind === "happyHour"
      ? (happyHour?.active ?? true)
      : kind === "scheduled"
        ? (scheduled?.active ?? true)
        : kind === "combo"
          ? (combo?.active ?? true)
          : (coupon?.active ?? true);

  const toggleActive = (next: boolean) => {
    if (kind === "happyHour") onUpdateHappyHour?.({ active: next });
    else if (kind === "scheduled") onUpdateScheduled?.({ active: next });
    else if (kind === "combo") onUpdateCombo?.({ active: next });
    else onUpdateCoupon?.({ active: next });
  };

  return (
    <aside
      data-testid="offer-editor-drawer"
      aria-label={`${isNew ? "Add" : "Edit"} ${meta.title}`}
      className="flex w-full lg:w-[376px] xl:w-[396px] shrink-0 flex-col min-h-0 max-h-[680px] lg:max-h-full rounded-[16px] border border-[#E4D8C3] dark:border-[#43352A] bg-[#FFFDF8] dark:bg-[#251D17] shadow-[0_6px_24px_rgba(59,42,30,0.08)] overflow-hidden"
    >
      {/* Pinned Drawer Header */}
      <div className="shrink-0 border-b border-[#EFE5D6] dark:border-[#43352A] bg-[#FAF6EF] dark:bg-[#2B221B] px-5 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#FDF1E4] border border-[#E7C9A5] text-[#87451F]">
              <HeaderIcon size={18} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
            </span>
            <h2 className="truncate text-[15px] font-bold text-[#3B2A1E] dark:text-[#F5EEE0]">
              {isNew ? `Add ${meta.title}` : `Edit ${meta.title}`}
            </h2>
            <span
              className={`${BADGE_BASE} ${
                currentActive ? BADGE_VARIANTS.success : BADGE_VARIANTS.warning
              } ${BADGE_SIZES.sm} !min-h-[24px] !px-2 !py-0.5 !text-[11px] shrink-0`}
            >
              {currentActive ? (
                <CheckCircle2 size={13} strokeWidth={2.1} className="shrink-0" aria-hidden="true" />
              ) : (
                <PauseCircle size={13} strokeWidth={2.1} className="shrink-0" aria-hidden="true" />
              )}
              <span>{currentActive ? "Active" : "Paused"}</span>
            </span>
          </div>
          <IconButton
            variant="ghost"
            size="sm"
            onClick={onCancel}
            label="Close offer editor"
            icon={<X size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />}
            className="!w-[32px] !h-[32px] !p-0 !rounded-[8px] !border !border-transparent !text-[#7A6A5A] hover:!border-[#E4D8C3] hover:!bg-white dark:hover:!bg-[#2E241C] cursor-pointer shrink-0"
          />
        </div>

        {allowSwitchKind && onSwitchKind && (
          <div className="mt-3 grid grid-cols-4 gap-1.5" role="group" aria-label="Select offer type">
            {(["combo", "happyHour", "scheduled", "coupon"] as const).map((optKind) => {
              const optMeta = OFFER_KIND_META[optKind];
              const OptIcon = optMeta.Icon;
              const selected = optKind === kind;
              return (
                <button
                  key={optKind}
                  type="button"
                  onClick={() => onSwitchKind(optKind)}
                  className={`flex h-[56px] flex-col items-center justify-center gap-1 rounded-[10px] border px-1.5 py-2 text-[11px] font-bold leading-tight cursor-pointer transition-colors ${
                    selected
                      ? "border-[#87451F] bg-[#FDF1E4] text-[#87451F]"
                      : "border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#251D17] text-[#7A6A5A] dark:text-[#BFAEA0] hover:border-[#8B5E3C]"
                  }`}
                >
                  <OptIcon size={16} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
                  <span className="truncate max-w-full">{optMeta.shortLabel}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Scrollable Inner Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-[20px] py-[16px] space-y-3.5">
        {kind === "happyHour" && happyHour && onUpdateHappyHour && (
          <HappyHourFormFields
            rule={happyHour}
            categories={categories}
            items={items}
            onUpdate={onUpdateHappyHour}
          />
        )}

        {kind === "scheduled" && scheduled && onUpdateScheduled && (
          <ScheduledMenuFormFields
            rule={scheduled}
            categories={categories}
            items={items}
            onUpdate={onUpdateScheduled}
          />
        )}

        {kind === "combo" && combo && onUpdateCombo && (
          <ComboFormFields
            combo={combo}
            items={items}
            onUpdate={onUpdateCombo}
          />
        )}

        {kind === "coupon" && coupon && onUpdateCoupon && (
          <CouponFormFields
            coupon={coupon}
            onUpdate={onUpdateCoupon}
          />
        )}

        <CustomerQrOfferPreview
          kind={kind}
          happyHour={happyHour}
          scheduled={scheduled}
          combo={combo}
          coupon={coupon}
          categories={categories}
          items={items}
        />
      </div>

      {/* Pinned Drawer Footer */}
      <div className="shrink-0 flex items-center justify-between gap-2 border-t border-[#EFE5D6] dark:border-[#43352A] bg-[#FAF6EF] dark:bg-[#2B221B] px-5 py-3">
        <div className="inline-flex items-center gap-2.5 text-[12.5px] font-semibold text-[#3B2A1E] dark:text-[#F5EEE0] shrink-0">
          <AvailabilityToggle
            checked={currentActive}
            onToggle={() => toggleActive(!currentActive)}
            label={`Toggle ${meta.title} active status`}
            data-testid="drawer-active-toggle"
          />
          <span>{currentActive ? "Active" : "Paused"}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            className="!h-9 !px-3.5 !rounded-[10px] !border-[#E4D8C3] dark:!border-[#43352A] !bg-white dark:!bg-[#251D17] !text-[12.5px] !font-semibold !text-[#5C3D26] dark:!text-[#F5EEE0] hover:!bg-[#FAF3E6] cursor-pointer"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            isLoading={isSaving}
            disabled={isSaving}
            onClick={onSave}
            data-testid="drawer-save-offer-btn"
            leftIcon={<Check size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />}
            className="!h-9 !px-3.5 !rounded-[10px] !bg-[#5C3D26] hover:!bg-[#4A301E] !text-[12.5px] !font-bold whitespace-nowrap cursor-pointer"
          >
            {meta.saveLabel}
          </Button>
        </div>
      </div>
    </aside>
  );
}

function HappyHourFormFields({
  rule,
  categories,
  items,
  onUpdate,
}: {
  rule: HappyHourRule;
  categories: MenuCategoryDto[];
  items: MenuItemDto[];
  onUpdate: (patch: Partial<HappyHourRule>) => void;
}) {
  return (
    <div className="space-y-3">
      <label className={FIELD_LABEL}>
        <span>Happy Hour Name *</span>
        <div className={UNIFORM_BOX}>
          <input
            type="text"
            value={rule.name}
            onChange={(e) => onUpdate({ name: e.target.value })}
            placeholder="Evening Happy Hour"
            className={`${UNIFORM_INPUT_INNER} font-semibold`}
          />
        </div>
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className={FIELD_LABEL}>
          <span>Discount Type *</span>
          <select
            value={rule.discountType}
            onChange={(e) =>
              onUpdate({ discountType: e.target.value as HappyHourRule["discountType"] })
            }
            className={UNIFORM_SELECT}
          >
            <option value="PERCENT">% Off</option>
            <option value="FLAT_AMOUNT">Flat ₹ Off</option>
            <option value="FIXED_PRICE">Fixed Price (₹)</option>
          </select>
        </label>

        <label className={FIELD_LABEL}>
          <span>Value *</span>
          <div className={`${UNIFORM_BOX} gap-1.5`}>
            {rule.discountType !== "PERCENT" && (
              <span className="text-[12px] font-bold text-[#8E7B6A]">₹</span>
            )}
            <input
              type="text"
              inputMode="decimal"
              placeholder="0"
              value={String(rule.discountValue)}
              onFocus={() =>
                clearZeroOnFocus(String(rule.discountValue), (v) =>
                  onUpdate({ discountValue: Number(v || 0) }),
                )
              }
              onChange={(e) => {
                const raw = e.target.value;
                if (raw !== "" && !/^\d*\.?\d{0,2}$/.test(raw)) return;
                onUpdate({ discountValue: raw === "" ? 0 : Number(raw) });
              }}
              className={`${UNIFORM_INPUT_INNER} font-mono font-semibold`}
            />
            {rule.discountType === "PERCENT" && (
              <span className="text-[12px] font-bold text-[#8E7B6A]">%</span>
            )}
          </div>
        </label>

        <label className={FIELD_LABEL}>
          <span>Start Time *</span>
          <div className={`${UNIFORM_BOX} gap-2`}>
            <Clock size={15} strokeWidth={1.9} className="shrink-0 text-[#8B5E3C]" aria-hidden="true" />
            <input
              type="time"
              value={rule.startTime}
              onChange={(e) => onUpdate({ startTime: e.target.value })}
              className={`${UNIFORM_INPUT_INNER} font-mono`}
            />
          </div>
        </label>

        <label className={FIELD_LABEL}>
          <span>End Time *</span>
          <div className={`${UNIFORM_BOX} gap-2`}>
            <Clock size={15} strokeWidth={1.9} className="shrink-0 text-[#8B5E3C]" aria-hidden="true" />
            <input
              type="time"
              value={rule.endTime}
              onChange={(e) => onUpdate({ endTime: e.target.value })}
              className={`${UNIFORM_INPUT_INNER} font-mono`}
            />
          </div>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className={FIELD_LABEL}>
          <span>Applies To *</span>
          <select
            value={rule.targetType}
            onChange={(e) =>
              onUpdate({
                targetType: e.target.value as HappyHourRule["targetType"],
                targetIds: [],
              })
            }
            className={UNIFORM_SELECT}
          >
            <option value="ALL">Entire Menu</option>
            <option value="CATEGORY">Selected Categories</option>
            <option value="ITEM">Selected Dishes</option>
          </select>
        </label>

        <label className={FIELD_LABEL}>
          <span>Max Qty / Order</span>
          <div className={UNIFORM_BOX}>
            <input
              type="text"
              inputMode="numeric"
              placeholder="Unlimited"
              value={rule.maxQtyPerOrder == null ? "" : String(rule.maxQtyPerOrder)}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw !== "" && !/^\d{0,2}$/.test(raw)) return;
                onUpdate({ maxQtyPerOrder: raw === "" ? null : Math.max(1, Number(raw)) });
              }}
              className={`${UNIFORM_INPUT_INNER} font-mono`}
            />
          </div>
        </label>
      </div>

      <DaysOfWeekSelector
        daysOfWeek={rule.daysOfWeek}
        onToggle={(day) => onUpdate({ daysOfWeek: toggleArrayItem(rule.daysOfWeek, day) })}
      />

      <TargetSelectorPills
        targetType={rule.targetType}
        targetIds={rule.targetIds}
        categories={categories}
        items={items}
        onToggleTarget={(id) => onUpdate({ targetIds: toggleArrayItem(rule.targetIds, id) })}
      />
    </div>
  );
}

function ScheduledMenuFormFields({
  rule,
  categories,
  items,
  onUpdate,
}: {
  rule: ScheduledMenuRule;
  categories: MenuCategoryDto[];
  items: MenuItemDto[];
  onUpdate: (patch: Partial<ScheduledMenuRule>) => void;
}) {
  return (
    <div className="space-y-3">
      <label className={FIELD_LABEL}>
        <span>Menu Name *</span>
        <div className={UNIFORM_BOX}>
          <input
            type="text"
            value={rule.name}
            onChange={(e) => onUpdate({ name: e.target.value })}
            placeholder="Breakfast Menu"
            className={`${UNIFORM_INPUT_INNER} font-semibold`}
          />
        </div>
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className={FIELD_LABEL}>
          <span>Start Time *</span>
          <div className={`${UNIFORM_BOX} gap-2`}>
            <Clock size={15} strokeWidth={1.9} className="shrink-0 text-[#8B5E3C]" aria-hidden="true" />
            <input
              type="time"
              value={rule.startTime}
              onChange={(e) => onUpdate({ startTime: e.target.value })}
              className={`${UNIFORM_INPUT_INNER} font-mono`}
            />
          </div>
        </label>

        <label className={FIELD_LABEL}>
          <span>End Time *</span>
          <div className={`${UNIFORM_BOX} gap-2`}>
            <Clock size={15} strokeWidth={1.9} className="shrink-0 text-[#8B5E3C]" aria-hidden="true" />
            <input
              type="time"
              value={rule.endTime}
              onChange={(e) => onUpdate({ endTime: e.target.value })}
              className={`${UNIFORM_INPUT_INNER} font-mono`}
            />
          </div>
        </label>
      </div>

      <DaysOfWeekSelector
        daysOfWeek={rule.daysOfWeek}
        onToggle={(day) => onUpdate({ daysOfWeek: toggleArrayItem(rule.daysOfWeek, day) })}
      />

      <div className="flex flex-col gap-1.5">
        <span className="text-[11.5px] font-semibold text-[#5C3D26] dark:text-[#D5C5AA]">
          Applies To *
        </span>
        <div className="grid grid-cols-2 gap-2">
          {(["CATEGORY", "ITEM"] as const).map((t) => {
            const selected = rule.targetType === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => onUpdate({ targetType: t, targetIds: [] })}
                className={`h-[38px] rounded-[10px] border px-3 text-[12.5px] font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                  selected
                    ? "border-[#87451F] bg-[#FDF1E4] text-[#87451F]"
                    : "border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#2E241C] text-[#5C3D26] dark:text-[#E5D7C6]"
                }`}
              >
                <span
                  className={`h-3.5 w-3.5 rounded-full border flex items-center justify-center ${
                    selected ? "border-[#87451F]" : "border-[#9C8B7A]"
                  }`}
                >
                  {selected && <span className="h-1.5 w-1.5 rounded-full bg-[#87451F]" />}
                </span>
                <span>{t === "CATEGORY" ? "Categories" : "Specific Dishes"}</span>
              </button>
            );
          })}
        </div>
      </div>

      <TargetSelectorPills
        targetType={rule.targetType}
        targetIds={rule.targetIds}
        categories={categories}
        items={items}
        onToggleTarget={(id) => onUpdate({ targetIds: toggleArrayItem(rule.targetIds, id) })}
      />
    </div>
  );
}

function ComboFormFields({
  combo,
  items,
  onUpdate,
}: {
  combo: ComboRule;
  items: MenuItemDto[];
  onUpdate: (patch: Partial<ComboRule>) => void;
}) {
  const childCandidates = items.filter((d) => d.id !== combo.comboItemId);

  return (
    <div className="space-y-3">
      <label className={FIELD_LABEL}>
        <span>Combo Parent Menu Item *</span>
        <select
          value={combo.comboItemId}
          onChange={(e) => onUpdate({ comboItemId: e.target.value })}
          className={UNIFORM_SELECT}
        >
          <option value="">Select combo item...</option>
          {items.map((dish) => (
            <option key={dish.id} value={dish.id}>
              {dish.name} (₹{dish.price})
            </option>
          ))}
        </select>
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className={FIELD_LABEL}>
          <span>Pricing Rule *</span>
          <select
            value={combo.discountType}
            onChange={(e) =>
              onUpdate({ discountType: e.target.value as ComboRule["discountType"] })
            }
            className={UNIFORM_SELECT}
          >
            <option value="FIXED_PRICE">Fixed Combo Price (₹)</option>
            <option value="PERCENT">% Off Base</option>
            <option value="FLAT_AMOUNT">Flat ₹ Off Base</option>
            <option value="NONE">Use Base Price</option>
          </select>
        </label>

        <label className={FIELD_LABEL}>
          <span>Value *</span>
          <div className={`${UNIFORM_BOX} gap-1.5`}>
            {combo.discountType !== "PERCENT" && combo.discountType !== "NONE" && (
              <span className="text-[12px] font-bold text-[#8E7B6A]">₹</span>
            )}
            <input
              type="text"
              inputMode="decimal"
              disabled={combo.discountType === "NONE"}
              placeholder="0"
              value={combo.discountType === "NONE" ? "0" : String(combo.discountValue)}
              onFocus={() =>
                clearZeroOnFocus(String(combo.discountValue), (v) =>
                  onUpdate({ discountValue: Number(v || 0) }),
                )
              }
              onChange={(e) => {
                const raw = e.target.value;
                if (raw !== "" && !/^\d*\.?\d{0,2}$/.test(raw)) return;
                onUpdate({ discountValue: raw === "" ? 0 : Number(raw) });
              }}
              className={`${UNIFORM_INPUT_INNER} font-mono font-semibold`}
            />
            {combo.discountType === "PERCENT" && (
              <span className="text-[12px] font-bold text-[#8E7B6A]">%</span>
            )}
          </div>
        </label>
      </div>

      <label className={FIELD_LABEL}>
        <span>Max Qty / Order</span>
        <div className={UNIFORM_BOX}>
          <input
            type="text"
            inputMode="numeric"
            placeholder="Unlimited"
            value={combo.maxQtyPerOrder == null ? "" : String(combo.maxQtyPerOrder)}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw !== "" && !/^\d{0,2}$/.test(raw)) return;
              onUpdate({ maxQtyPerOrder: raw === "" ? null : Math.max(1, Number(raw)) });
            }}
            className={`${UNIFORM_INPUT_INNER} font-mono`}
          />
        </div>
      </label>

      <div className="flex flex-col gap-1.5">
        <span className="text-[11.5px] font-semibold text-[#5C3D26] dark:text-[#D5C5AA]">
          Included Dishes *
        </span>
        <div className="flex flex-wrap gap-1.5 max-h-[104px] overflow-y-auto rounded-[10px] border border-[#EFE5D6] dark:border-[#43352A] bg-[#FAF6EF] dark:bg-[#201813] p-2">
          {childCandidates.map((dish) => {
            const checked = combo.requiredItemIds.includes(dish.id);
            return (
              <button
                key={dish.id}
                type="button"
                onClick={() =>
                  onUpdate({ requiredItemIds: toggleArrayItem(combo.requiredItemIds, dish.id) })
                }
                className={`inline-flex h-[28px] items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold cursor-pointer transition-colors ${
                  checked
                    ? "bg-[#5C3D26] text-white"
                    : "border border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#251D17] text-[#5C3D26] dark:text-[#E5D7C6]"
                }`}
              >
                <span>{dish.name}</span>
                {checked && <X size={14} strokeWidth={2.25} className="shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <p className="rounded-[8px] border border-[#F2DEC2] bg-[#FDF5E8] px-2.5 py-1.5 text-[11px] font-medium text-[#87451F]">
          Included dishes route to child kitchen stations automatically.
        </p>
      </div>

      <div className="space-y-3 border-t border-[#EFE5D6] dark:border-[#43352A] pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-bold text-[#5C3D26] dark:text-[#D5C5AA]">
              Choice Groups
            </span>
            <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full border border-[#E4D8C3] dark:border-[#43352A] bg-[#FAF6EF] dark:bg-[#201813] px-1.5 text-[10.5px] font-bold text-[#7A6A5A] tabular-nums">
              {combo.choiceGroups.length}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              onUpdate({
                choiceGroups: [
                  ...combo.choiceGroups,
                  {
                    id: makeOfferRuleId("grp"),
                    label: "Choose Side / Drink",
                    required: true,
                    options: childCandidates.slice(0, 2).map((d) => ({
                      menuItemId: d.id,
                      label: d.name,
                      priceDeltaPaise: 0,
                    })),
                  },
                ],
              })
            }
            leftIcon={<Plus size={15} strokeWidth={2} className="shrink-0" aria-hidden="true" />}
            aria-label="Add choice group"
            className="!h-[32px] !min-h-[32px] !px-[14px] !rounded-[8px] !border-[#8B5E3C] !bg-white dark:!bg-[#251D17] !text-[12px] !font-semibold !text-[#5C3D26] dark:!text-[#F5EEE0] hover:!bg-[#FDF5E8] shrink-0 cursor-pointer"
          >
            Add
          </Button>
        </div>

        {combo.choiceGroups.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-[#E4D8C3] dark:border-[#43352A] bg-[#FAF6EF]/60 dark:bg-[#201813]/60 px-[12px] py-[10px] text-[11.5px] text-[#7A6A5A] dark:text-[#BFAEA0]">
            Optional: add a choice group so guests can pick a side or drink with this combo.
          </div>
        ) : (
          combo.choiceGroups.map((group) => (
            <div
              key={group.id}
              className="rounded-[12px] border border-[#E4D8C3] dark:border-[#43352A] bg-[#FAF6EF] dark:bg-[#201813] p-[14px] space-y-3"
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={group.label}
                  onChange={(e) =>
                    onUpdate({
                      choiceGroups: combo.choiceGroups.map((g) =>
                        g.id === group.id ? { ...g, label: e.target.value } : g,
                      ),
                    })
                  }
                  placeholder="Group label (e.g. Choose Drink)"
                  aria-label="Choice group label"
                  className="h-9 flex-1 min-w-0 rounded-[8px] border border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#2E241C] px-[12px] text-[12.5px] font-semibold text-[#3B2A1E] dark:text-[#F5EEE0] outline-none focus:border-[#8B5E3C]"
                />
                <IconButton
                  variant="ghost"
                  size="sm"
                  label="Remove choice group"
                  onClick={() =>
                    onUpdate({
                      choiceGroups: combo.choiceGroups.filter((g) => g.id !== group.id),
                    })
                  }
                  icon={<X size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />}
                  className="!w-[36px] !h-[36px] !p-0 !rounded-[8px] !border !border-[#FECACA] !bg-white dark:!bg-[#2E241C] !text-[#B91C1C] hover:!bg-[#FEE2E2] shrink-0 cursor-pointer"
                />
              </div>

              <div className="rounded-[10px] border border-[#EFE5D6] dark:border-[#43352A] bg-white/85 dark:bg-[#251D17] p-[10px] space-y-2">
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#EFE5D6]/80 dark:border-[#43352A]">
                  <span className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#7A6A5A] dark:text-[#BFAEA0]">
                    Options ({group.options.length})
                  </span>
                </div>

                {group.options.map((opt, optIdx) => (
                  <div key={`${group.id}-opt-${optIdx}`} className="flex items-center gap-2">
                    <select
                      value={opt.menuItemId}
                      onChange={(e) => {
                        const picked = items.find((d) => d.id === e.target.value);
                        onUpdate({
                          choiceGroups: combo.choiceGroups.map((g) =>
                            g.id === group.id
                              ? {
                                  ...g,
                                  options: g.options.map((o, idx) =>
                                    idx === optIdx
                                      ? {
                                          ...o,
                                          menuItemId: e.target.value,
                                          label: picked?.name ?? o.label,
                                        }
                                      : o,
                                  ),
                                }
                              : g,
                          ),
                        });
                      }}
                      className="h-9 flex-1 min-w-0 rounded-[8px] border border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#2E241C] px-2.5 text-[12px] text-[#3B2A1E] dark:text-[#F5EEE0] outline-none focus:border-[#8B5E3C]"
                    >
                      {items.map((dish) => (
                        <option key={dish.id} value={dish.id}>
                          {dish.name}
                        </option>
                      ))}
                    </select>
                    <div className="flex h-9 w-[86px] shrink-0 items-center rounded-[8px] border border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#2E241C] px-2.5 text-[12px] focus-within:border-[#8B5E3C]">
                      <span className="mr-1 font-bold text-[#8E7B6A]">+₹</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={String(Math.round(opt.priceDeltaPaise / 100))}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw !== "" && !/^\d{0,5}$/.test(raw)) return;
                          const deltaPaise = raw === "" ? 0 : Number(raw) * 100;
                          onUpdate({
                            choiceGroups: combo.choiceGroups.map((g) =>
                              g.id === group.id
                                ? {
                                    ...g,
                                    options: g.options.map((o, idx) =>
                                      idx === optIdx ? { ...o, priceDeltaPaise: deltaPaise } : o,
                                    ),
                                  }
                                : g,
                            ),
                          });
                        }}
                        className="w-full min-w-0 bg-transparent font-mono text-[12px] text-[#3B2A1E] dark:text-[#F5EEE0] outline-none"
                      />
                    </div>
                    <IconButton
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        onUpdate({
                          choiceGroups: combo.choiceGroups.map((g) =>
                            g.id === group.id
                              ? { ...g, options: g.options.filter((_, idx) => idx !== optIdx) }
                              : g,
                          ),
                        })
                      }
                      label="Remove choice option"
                      icon={<X size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />}
                      className="!w-[36px] !h-[36px] !p-0 !rounded-[8px] !border !border-[#FECACA] !bg-white dark:!bg-[#2E241C] !text-[#B91C1C] hover:!bg-[#FEE2E2] shrink-0 cursor-pointer"
                    />
                  </div>
                ))}

                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  fullWidth
                  onClick={() =>
                    onUpdate({
                      choiceGroups: combo.choiceGroups.map((g) =>
                        g.id === group.id
                          ? {
                              ...g,
                              options: [
                                ...g.options,
                                {
                                  menuItemId: items[0]?.id ?? "",
                                  label: items[0]?.name ?? "Option",
                                  priceDeltaPaise: 0,
                                },
                              ],
                            }
                          : g,
                      ),
                    })
                  }
                  leftIcon={<Plus size={15} strokeWidth={2} className="shrink-0" aria-hidden="true" />}
                  aria-label="Add choice option"
                  className="!h-[32px] !min-h-[32px] !px-[12px] !rounded-[8px] !border-dashed !border-[#D5C5AA] !bg-[#FAF3E6]/75 !text-[12px] !font-semibold !text-[#5C3D26] hover:!border-[#8B5E3C] cursor-pointer"
                >
                  Add
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function CouponFormFields({
  coupon,
  onUpdate,
}: {
  coupon: CouponRule;
  onUpdate: (patch: Partial<CouponRule>) => void;
}) {
  return (
    <div className="space-y-3">
      <label className={FIELD_LABEL}>
        <span>Coupon Code *</span>
        <div className={`${UNIFORM_BOX} gap-2`}>
          <input
            type="text"
            maxLength={24}
            placeholder="SAVE20"
            value={coupon.code}
            onChange={(e) => onUpdate({ code: e.target.value.toUpperCase() })}
            className={`${UNIFORM_INPUT_INNER} font-mono font-bold uppercase tracking-wide`}
          />
          <span className="shrink-0 font-mono text-[11px] font-medium text-[#9C8B7A]">
            {coupon.code.length}/24
          </span>
        </div>
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className={FIELD_LABEL}>
          <span>Discount Type *</span>
          <select
            value={coupon.discountType}
            onChange={(e) =>
              onUpdate({ discountType: e.target.value as CouponRule["discountType"] })
            }
            className={UNIFORM_SELECT}
          >
            <option value="PERCENT">% Off</option>
            <option value="FLAT_AMOUNT">Flat ₹ Off</option>
          </select>
        </label>

        <label className={FIELD_LABEL}>
          <span>Value *</span>
          <div className={`${UNIFORM_BOX} gap-1.5`}>
            {coupon.discountType !== "PERCENT" && (
              <span className="text-[12px] font-bold text-[#8E7B6A]">₹</span>
            )}
            <input
              type="text"
              inputMode="decimal"
              placeholder="0"
              value={String(coupon.discountValue)}
              onFocus={() =>
                clearZeroOnFocus(String(coupon.discountValue), (v) =>
                  onUpdate({ discountValue: Number(v || 0) }),
                )
              }
              onChange={(e) => {
                const raw = e.target.value;
                if (raw !== "" && !/^\d*\.?\d{0,2}$/.test(raw)) return;
                onUpdate({ discountValue: raw === "" ? 0 : Number(raw) });
              }}
              className={`${UNIFORM_INPUT_INNER} font-mono font-semibold`}
            />
            {coupon.discountType === "PERCENT" && (
              <span className="text-[12px] font-bold text-[#8E7B6A]">%</span>
            )}
          </div>
        </label>

        <label className={FIELD_LABEL}>
          <span>Minimum Bill (₹) *</span>
          <div className={`${UNIFORM_BOX} gap-1.5`}>
            <span className="text-[12px] font-bold text-[#8E7B6A]">₹</span>
            <input
              type="text"
              inputMode="decimal"
              placeholder="0"
              value={String(coupon.minSpendAmount)}
              onFocus={() =>
                clearZeroOnFocus(String(coupon.minSpendAmount), (v) =>
                  onUpdate({ minSpendAmount: Number(v || 0) }),
                )
              }
              onChange={(e) => {
                const raw = e.target.value;
                if (raw !== "" && !/^\d*\.?\d{0,2}$/.test(raw)) return;
                onUpdate({ minSpendAmount: raw === "" ? 0 : Number(raw) });
              }}
              className={`${UNIFORM_INPUT_INNER} font-mono`}
            />
          </div>
        </label>

        <label className={FIELD_LABEL}>
          <span>Maximum Cap (₹)</span>
          <div className={`${UNIFORM_BOX} gap-1.5`}>
            <span className="text-[12px] font-bold text-[#8E7B6A]">₹</span>
            <input
              type="text"
              inputMode="decimal"
              placeholder="No cap"
              value={coupon.maxDiscountAmount == null ? "" : String(coupon.maxDiscountAmount)}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw !== "" && !/^\d*\.?\d{0,2}$/.test(raw)) return;
                onUpdate({ maxDiscountAmount: raw === "" ? null : Number(raw) });
              }}
              className={`${UNIFORM_INPUT_INNER} font-mono`}
            />
          </div>
        </label>
      </div>
    </div>
  );
}
