import type {
  ComboRule,
  CouponRule,
  HappyHourRule,
  ScheduledMenuRule,
} from "../../../../lib/hotelSettingsApi";
import type { MenuCategoryDto, MenuItemDto } from "../Billing/catalogApi";

export const DAYS_OF_WEEK = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;

export type OfferKind = "combo" | "happyHour" | "scheduled" | "coupon";

export function makeOfferRuleId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function toggleArrayItem(arr: string[], id: string): string[] {
  return arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];
}

export function formatInrCompact(rupees: number): string {
  const safe = Number.isFinite(rupees) ? rupees : 0;
  return `₹${safe.toLocaleString("en-IN", {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDaysSummary(days: string[]): string {
  if (!days || days.length === 0 || days.length === 7) return "Mon – Sun";
  if (
    days.length === 2 &&
    days.includes("SAT") &&
    days.includes("SUN")
  ) {
    return "Sat – Sun";
  }
  if (days.length <= 3) {
    return days
      .map((d) => d.charAt(0) + d.slice(1).toLowerCase())
      .join(", ");
  }
  return `${days.length} days/wk`;
}

export function formatTargetSummary(
  targetType: "ALL" | "CATEGORY" | "ITEM",
  targetIds: string[],
  categories: MenuCategoryDto[],
  items: MenuItemDto[],
): string {
  if (targetType === "ALL") return "Entire Menu";
  if (targetIds.length === 0) {
    return targetType === "CATEGORY" ? "No categories selected" : "No items selected";
  }
  if (targetType === "CATEGORY") {
    const names = targetIds
      .map((id) => categories.find((c) => c.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    if (names.length === 0) return `${targetIds.length} categories`;
    return names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
  }
  const names = targetIds
    .map((id) => items.find((d) => d.id === id)?.name)
    .filter((n): n is string => Boolean(n));
  if (names.length === 0) return `${targetIds.length} dishes`;
  return names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
}

export function formatHappyHourBadge(rule: HappyHourRule): string {
  if (rule.discountType === "PERCENT") {
    return `${rule.discountValue}% Off`;
  }
  if (rule.discountType === "FLAT_AMOUNT") {
    return `${formatInrCompact(rule.discountValue)} Off`;
  }
  return `Fixed ${formatInrCompact(rule.discountValue)}`;
}

export function formatCouponBadge(coupon: CouponRule): string {
  return coupon.discountType === "PERCENT"
    ? `${coupon.discountValue}% Off`
    : `${formatInrCompact(coupon.discountValue)} Off`;
}

export function computeComboPreviewPrices(
  combo: ComboRule,
  parentDish?: MenuItemDto,
): { baseRupees: number; effectiveRupees: number; savingsRupees: number } {
  const base = Math.max(0, Number(parentDish?.price ?? 0));
  if (!parentDish) {
    const fallbackEff =
      combo.discountType === "FIXED_PRICE" ? Math.max(0, combo.discountValue) : 0;
    return { baseRupees: fallbackEff, effectiveRupees: fallbackEff, savingsRupees: 0 };
  }
  let eff = base;
  if (combo.discountType === "PERCENT") {
    eff = Math.max(0, base * (1 - Math.min(100, Math.max(0, combo.discountValue)) / 100));
  } else if (combo.discountType === "FLAT_AMOUNT") {
    eff = Math.max(0, base - Math.max(0, combo.discountValue));
  } else if (combo.discountType === "FIXED_PRICE") {
    eff = Math.min(base, Math.max(0, combo.discountValue));
  }
  const roundedEff = Math.round(eff * 100) / 100;
  return {
    baseRupees: base,
    effectiveRupees: roundedEff,
    savingsRupees: Math.max(0, Math.round((base - roundedEff) * 100) / 100),
  };
}

export function formatScheduleLabel(rule: ScheduledMenuRule): string {
  return `${rule.startTime} – ${rule.endTime}`;
}
