import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Copy,
  LayoutGrid,
  Martini,
  PauseCircle,
  Pencil,
  Plus,
  Save,
  Tag,
  Ticket,
  Trash2,
  Utensils,
  X,
} from "lucide-react";

import { Button } from "../../../../components/Buttons/Button";
import { IconButton } from "../../../../components/Buttons/IconButton";
import { Card } from "../../../../components/DataCard/Card";
import { DataTable } from "../../../../components/DataTable/DataTable";
import type { Column } from "../../../../components/DataTable/DataTable.types";
import { SearchInput } from "../../../../components/InputField/SearchInput";
import { VirtualKeyboard } from "../../../../components/Keyboard/VirtualKeyboard";
import { PosLayoutContext } from "../../../../components/Layout/PosLayoutContext";
import { AvailabilityToggle } from "../../../../components/MenuManagement/AvailabilityToggle";
import { MenuItemImage } from "../../../../components/MenuItemImage";
import {
  BADGE_BASE,
  BADGE_SIZES,
  BADGE_VARIANTS,
} from "../../../../components/StatusBadge/StatusBadge.config";
import { useAuthStore } from "../../../../lib/authStore";
import {
  HOTEL_SETTINGS_KEY,
  getHotelSettings,
  updateHotelSettings,
  type ComboRule,
  type CouponRule,
  type HappyHourRule,
  type HotelSettings,
  type PromoScheduleConfig,
  type ScheduledMenuRule,
} from "../../../../lib/hotelSettingsApi";
import { POS_CATALOG_QUERY_KEY } from "../../../../queryClient";
import { POS_MENU_ITEMS_KEY } from "../../Hooks/useCatalogSync";
import {
  fetchAllItems,
  fetchCategories,
  type MenuCategoryDto,
  type MenuItemDto,
} from "../Billing/catalogApi";
import { OfferEditorDrawer } from "./OfferRuleCards";
import {
  DAYS_OF_WEEK,
  computeComboPreviewPrices,
  formatCouponBadge,
  formatDaysSummary,
  formatHappyHourBadge,
  formatInrCompact,
  formatScheduleLabel,
  formatTargetSummary,
  makeOfferRuleId,
  type OfferKind,
} from "./offerUtils";

type OfferFilterTab =
  | "ALL"
  | "combos"
  | "happyHours"
  | "scheduledMenus"
  | "coupons";

type StatusFilter = "ALL" | "ACTIVE" | "PAUSED";
type SortMode = "LATEST" | "NAME";

type SelectedOfferRef =
  | { kind: "happyHour"; index: number; isNew?: boolean; prevRulesSnapshot?: PromoScheduleConfig }
  | { kind: "scheduled"; index: number; isNew?: boolean; prevRulesSnapshot?: PromoScheduleConfig }
  | { kind: "combo"; index: number; isNew?: boolean; prevRulesSnapshot?: PromoScheduleConfig }
  | { kind: "coupon"; index: number; isNew?: boolean; prevRulesSnapshot?: PromoScheduleConfig }
  | null;

const PAGE_SIZE = 10;

type OfferPaginationItem = number | "ellipsis";

function buildOfferPaginationItems(
  currentPageZeroBased: number,
  totalPages: number,
): OfferPaginationItem[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i);
  }
  const last = totalPages - 1;
  if (currentPageZeroBased <= 3) {
    return [0, 1, 2, 3, 4, "ellipsis", last];
  }
  if (currentPageZeroBased >= last - 3) {
    return [0, "ellipsis", last - 4, last - 3, last - 2, last - 1, last];
  }
  return [
    0,
    "ellipsis",
    currentPageZeroBased - 1,
    currentPageZeroBased,
    currentPageZeroBased + 1,
    "ellipsis",
    last,
  ];
}

const KIND_TAB_MAP: Record<OfferKind, Exclude<OfferFilterTab, "ALL">> = {
  happyHour: "happyHours",
  scheduled: "scheduledMenus",
  combo: "combos",
  coupon: "coupons",
};

export default function OffersManagementPage() {
  const hotelId = useAuthStore((state) => state.tenantId);
  const accessToken = useAuthStore((state) => state.accessToken);
  const layoutContext = useContext(PosLayoutContext);
  const setPageHeader = layoutContext?.setPageHeader;

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<OfferFilterTab>("ALL");
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const headerConfig = useMemo(
    () => ({
      searchText: searchQuery,
      onSearchChange: setSearchQuery,
      searchPlaceholder: "Search items, offers, coupons...",
      searchAriaLabel: "Search offers, menu schedules, combos, or coupons",
      searchInputRef,
      isKeyboardOpen: keyboardOpen,
      onToggleKeyboard: () => setKeyboardOpen((open) => !open),
      onClearSearch: () => setSearchQuery(""),
      pathname: "/pos/offer",
    }),
    [searchQuery, keyboardOpen],
  );

  useLayoutEffect(() => {
    if (!setPageHeader) return;
    setPageHeader(headerConfig);
    return () => setPageHeader(null);
  }, [setPageHeader, headerConfig]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && keyboardOpen) {
        setKeyboardOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [keyboardOpen]);

  const settingsQuery = useQuery({
    queryKey: [...HOTEL_SETTINGS_KEY, hotelId],
    queryFn: ({ signal }) => getHotelSettings(hotelId!, signal),
    enabled: Boolean(hotelId),
    retry: false,
  });

  const categoriesQuery = useQuery({
    queryKey: ["pos", "offers-categories", hotelId],
    queryFn: () => fetchCategories(true, accessToken ?? undefined),
    enabled: Boolean(hotelId),
    staleTime: 60_000,
  });

  const itemsQuery = useQuery({
    queryKey: ["pos", "offers-items", hotelId],
    queryFn: () => fetchAllItems(accessToken ?? undefined),
    enabled: Boolean(hotelId),
    staleTime: 60_000,
  });

  if (settingsQuery.isLoading) {
    return (
      <div
        data-testid="pos-offers-management-page"
        className="flex flex-col w-full min-w-0 max-w-full overflow-x-hidden px-6 py-5 gap-[16px] bg-[#F5EEE0] dark:bg-[#1B1511] text-[#3B2A1E] dark:text-[#F5EEE0] min-h-full"
      >
        <section className="rounded-[16px] border border-[#E4D8C3] dark:border-[#43352A] bg-[#FFFDF8] dark:bg-[#251D17] p-6 space-y-3 animate-pulse">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-14 rounded-xl bg-[#FAF3E6] dark:bg-[#2E241C]"
            />
          ))}
        </section>
      </div>
    );
  }

  return (
    <>
      <OffersWorkspace
        key={settingsQuery.data ? `loaded-${settingsQuery.data.hotelId}` : "default"}
        hotelId={hotelId}
        initialData={settingsQuery.data}
        categories={categoriesQuery.data ?? []}
        items={itemsQuery.data ?? []}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        feedback={feedback}
        onSetFeedback={setFeedback}
      />

      {keyboardOpen && (
        <div
          className="dashboard-keyboard-dock"
          role="region"
          aria-label="Offers management touch keyboard"
        >
          <VirtualKeyboard
            isOpen={keyboardOpen}
            onKeyPress={(key) => setSearchQuery((prev) => prev + key)}
            onBackspace={() => setSearchQuery((prev) => prev.slice(0, -1))}
            onClear={() => setSearchQuery("")}
            onEnter={() => setKeyboardOpen(false)}
          />
        </div>
      )}
    </>
  );
}

interface UnifiedOfferRow {
  kind: OfferKind;
  index: number;
  codeLabel?: string;
  title: string;
  subtitle: string;
  includedChips: string[];
  badgeText: string;
  pricingRuleText: string;
  priceText: string;
  strikePriceText?: string;
  timeText: string;
  daysText: string;
  appliesToText: string;
  appliesToDetail: string;
  minBillText: string;
  maxCapText: string;
  metaPrimary: string;
  metaSecondary: string;
  active: boolean;
  imageUrl?: string;
  imageAlt: string;
}

const TAB_UI_META: Record<
  OfferFilterTab,
  { searchPlaceholder: string; countNoun: string; emptyDescription: string }
> = {
  ALL: {
    searchPlaceholder: "Search offers, names, codes...",
    countNoun: "offers",
    emptyDescription: "Add Happy Hours, Scheduled Menus, Combo Meals, or Coupons to manage them live.",
  },
  combos: {
    searchPlaceholder: "Search combo meals...",
    countNoun: "combos",
    emptyDescription: "Bundle multiple dishes into a combo meal with child kitchen station routing.",
  },
  happyHours: {
    searchPlaceholder: "Search happy hours...",
    countNoun: "happy hours",
    emptyDescription: "Configure time-window discounts for selected categories, dishes, or the full menu.",
  },
  scheduledMenus: {
    searchPlaceholder: "Search scheduled menus...",
    countNoun: "scheduled menus",
    emptyDescription: "Restrict Breakfast, Lunch, or Dinner menus cleanly by time and weekday.",
  },
  coupons: {
    searchPlaceholder: "Search coupons...",
    countNoun: "coupons",
    emptyDescription: "Create promo codes with percentage or flat discounts and minimum bill caps.",
  },
};

interface OffersWorkspaceProps {
  hotelId: string | null;
  initialData?: HotelSettings;
  categories: MenuCategoryDto[];
  items: MenuItemDto[];
  activeTab: OfferFilterTab;
  onChangeTab: (tab: OfferFilterTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  feedback: { kind: "success" | "error"; text: string } | null;
  onSetFeedback: (msg: { kind: "success" | "error"; text: string } | null) => void;
}

function OffersWorkspace({
  hotelId,
  initialData,
  categories,
  items,
  activeTab,
  onChangeTab,
  searchQuery,
  onSearchChange,
  feedback,
  onSetFeedback,
}: OffersWorkspaceProps) {
  const queryClient = useQueryClient();
  const [combosHappyHourEnabled, setCombosHappyHourEnabled] = useState(
    initialData?.combosHappyHourEnabled ?? true,
  );
  const [promoRules, setPromoRules] = useState<PromoScheduleConfig>(() => ({
    happyHours: initialData?.promoRules?.happyHours ?? [],
    scheduledMenus: initialData?.promoRules?.scheduledMenus ?? [],
    combos: initialData?.promoRules?.combos ?? [],
    coupons: initialData?.promoRules?.coupons ?? [],
  }));
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [sortMode, setSortMode] = useState<SortMode>("LATEST");
  const [page, setPage] = useState(1);
  const [drawerClosed, setDrawerClosed] = useState(false);
  const [selectedRef, setSelectedRef] = useState<SelectedOfferRef>(() => {
    const r = initialData?.promoRules;
    if (r?.happyHours?.length) return { kind: "happyHour", index: 0 };
    if (r?.combos?.length) return { kind: "combo", index: 0 };
    if (r?.scheduledMenus?.length) return { kind: "scheduled", index: 0 };
    if (r?.coupons?.length) return { kind: "coupon", index: 0 };
    return null;
  });

  const saveMutation = useMutation({
    mutationFn: async (rulesToSave?: PromoScheduleConfig) => {
      if (!hotelId) {
        throw new Error("No active hotel session.");
      }
      return updateHotelSettings(hotelId, {
        combosHappyHourEnabled,
        promoRules: rulesToSave ?? promoRules,
      });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData([...HOTEL_SETTINGS_KEY, hotelId], updated);
      void queryClient.invalidateQueries({ queryKey: POS_CATALOG_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: POS_MENU_ITEMS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["pos", "dishes"] });
      void queryClient.invalidateQueries({ queryKey: ["pos", "waiter-menu-items"] });
      onSetFeedback({
        kind: "success",
        text: "Offers, Happy Hour windows, menu schedules, combos, and coupons saved.",
      });
    },
    onError: (err) => {
      onSetFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to save offers.",
      });
    },
  });

  const toggleMasterMutation = useMutation({
    mutationFn: async (nextEnabled: boolean) => {
      if (!hotelId) {
        throw new Error("No active hotel session.");
      }
      return updateHotelSettings(hotelId, {
        combosHappyHourEnabled: nextEnabled,
        promoRules,
      });
    },
    onMutate: (nextEnabled) => {
      const previous = combosHappyHourEnabled;
      setCombosHappyHourEnabled(nextEnabled);
      return { previous };
    },
    onSuccess: (updated, nextEnabled) => {
      queryClient.setQueryData([...HOTEL_SETTINGS_KEY, hotelId], updated);
      void queryClient.invalidateQueries({ queryKey: POS_CATALOG_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: POS_MENU_ITEMS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["pos", "dishes"] });
      void queryClient.invalidateQueries({ queryKey: ["pos", "waiter-menu-items"] });
      onSetFeedback({
        kind: "success",
        text: nextEnabled
          ? "Offers, Happy Hours & Combos enabled for guests."
          : "Offers, Happy Hours & Combos paused for guests.",
      });
    },
    onError: (err, _nextEnabled, context) => {
      if (context) {
        setCombosHappyHourEnabled(context.previous);
      }
      onSetFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to update offers toggle.",
      });
    },
  });

  const handleToggleMaster = () => {
    if (toggleMasterMutation.isPending) return;
    onSetFeedback(null);
    toggleMasterMutation.mutate(!combosHappyHourEnabled);
  };

  const makeRuleForKind = (kind: OfferKind, source: PromoScheduleConfig): PromoScheduleConfig => {
    if (kind === "happyHour") {
      const next: HappyHourRule = {
        id: makeOfferRuleId("hh"),
        name: "Evening Happy Hour",
        discountType: "PERCENT",
        discountValue: 20,
        startTime: "16:00",
        endTime: "19:00",
        daysOfWeek: [...DAYS_OF_WEEK],
        targetType: "ALL",
        targetIds: [],
        maxQtyPerOrder: null,
        active: true,
      };
      return { ...source, happyHours: [...source.happyHours, next] };
    }
    if (kind === "scheduled") {
      const firstCat = categories[0]?.id ? [categories[0].id] : [];
      const next: ScheduledMenuRule = {
        id: makeOfferRuleId("sched"),
        name: "Breakfast Menu",
        startTime: "07:00",
        endTime: "11:00",
        daysOfWeek: [...DAYS_OF_WEEK],
        targetType: "CATEGORY",
        targetIds: firstCat,
        active: true,
      };
      return { ...source, scheduledMenus: [...source.scheduledMenus, next] };
    }
    if (kind === "combo") {
      const existingIds = new Set(source.combos.map((c) => c.comboItemId));
      const availableParent = items.find((d) => !existingIds.has(d.id)) ?? items[0];
      if (!availableParent) return source;
      const child = items.find((d) => d.id !== availableParent.id);
      const next: ComboRule = {
        comboItemId: availableParent.id,
        requiredItemIds: child ? [child.id] : [],
        choiceGroups: [],
        discountType: "FIXED_PRICE",
        discountValue: Math.max(1, Math.round(Number(availableParent.price || 100))),
        maxQtyPerOrder: null,
        active: true,
      };
      return { ...source, combos: [...source.combos, next] };
    }
    const next: CouponRule = {
      code: `SAVE${source.coupons.length + 1}0`,
      discountType: "FLAT_AMOUNT",
      discountValue: 50,
      minSpendAmount: 300,
      maxDiscountAmount: 100,
      active: true,
    };
    return { ...source, coupons: [...source.coupons, next] };
  };

  const getIndexForNew = (kind: OfferKind, updated: PromoScheduleConfig): number => {
    if (kind === "happyHour") return updated.happyHours.length - 1;
    if (kind === "scheduled") return updated.scheduledMenus.length - 1;
    if (kind === "combo") return updated.combos.length - 1;
    return updated.coupons.length - 1;
  };

  const startCreateOffer = (kind: OfferKind) => {
    if (kind === "combo" && items.length === 0) return;
    const baseSnapshot = selectedRef?.isNew && selectedRef.prevRulesSnapshot
      ? selectedRef.prevRulesSnapshot
      : promoRules;
    const updated = makeRuleForKind(kind, baseSnapshot);
    const nextIdx = getIndexForNew(kind, updated);
    if (nextIdx < 0) return;
    setPromoRules(updated);
    setDrawerClosed(false);
    setSelectedRef({
      kind,
      index: nextIdx,
      isNew: true,
      prevRulesSnapshot: baseSnapshot,
    });
  };

  const handleSwitchKindInDrawer = (nextKind: OfferKind) => {
    if (!selectedRef?.isNew) return;
    const baseSnapshot = selectedRef.prevRulesSnapshot ?? promoRules;
    const updated = makeRuleForKind(nextKind, baseSnapshot);
    const nextIdx = getIndexForNew(nextKind, updated);
    if (nextIdx < 0) return;
    setPromoRules(updated);
    setSelectedRef({
      kind: nextKind,
      index: nextIdx,
      isNew: true,
      prevRulesSnapshot: baseSnapshot,
    });
  };

  const openEditOffer = (kind: OfferKind, index: number) => {
    setDrawerClosed(false);
    setSelectedRef({ kind, index, isNew: false, prevRulesSnapshot: promoRules });
  };

  const duplicateOffer = (kind: OfferKind, index: number) => {
    const next = { ...promoRules };
    if (kind === "happyHour" && promoRules.happyHours[index]) {
      const src = promoRules.happyHours[index];
      next.happyHours = [
        ...promoRules.happyHours,
        { ...src, id: makeOfferRuleId("hh"), name: `${src.name} (Copy)` },
      ];
      setPromoRules(next);
      setDrawerClosed(false);
      setSelectedRef({ kind: "happyHour", index: next.happyHours.length - 1 });
    } else if (kind === "scheduled" && promoRules.scheduledMenus[index]) {
      const src = promoRules.scheduledMenus[index];
      next.scheduledMenus = [
        ...promoRules.scheduledMenus,
        { ...src, id: makeOfferRuleId("sched"), name: `${src.name} (Copy)` },
      ];
      setPromoRules(next);
      setDrawerClosed(false);
      setSelectedRef({ kind: "scheduled", index: next.scheduledMenus.length - 1 });
    } else if (kind === "combo" && promoRules.combos[index]) {
      const src = promoRules.combos[index];
      const used = new Set(promoRules.combos.map((c) => c.comboItemId));
      const nextParent = items.find((d) => !used.has(d.id));
      if (!nextParent) {
        onSetFeedback({
          kind: "error",
          text: "Every menu dish already has a combo rule configured.",
        });
        return;
      }
      next.combos = [...promoRules.combos, { ...src, comboItemId: nextParent.id }];
      setPromoRules(next);
      setDrawerClosed(false);
      setSelectedRef({ kind: "combo", index: next.combos.length - 1 });
    } else if (kind === "coupon" && promoRules.coupons[index]) {
      const src = promoRules.coupons[index];
      next.coupons = [
        ...promoRules.coupons,
        { ...src, code: `${src.code.slice(0, 18)}2` },
      ];
      setPromoRules(next);
      setDrawerClosed(false);
      setSelectedRef({ kind: "coupon", index: next.coupons.length - 1 });
    }
  };

  const removeOffer = (kind: OfferKind, index: number) => {
    const next: PromoScheduleConfig = {
      happyHours:
        kind === "happyHour"
          ? promoRules.happyHours.filter((_, i) => i !== index)
          : promoRules.happyHours,
      scheduledMenus:
        kind === "scheduled"
          ? promoRules.scheduledMenus.filter((_, i) => i !== index)
          : promoRules.scheduledMenus,
      combos:
        kind === "combo"
          ? promoRules.combos.filter((_, i) => i !== index)
          : promoRules.combos,
      coupons:
        kind === "coupon"
          ? promoRules.coupons.filter((_, i) => i !== index)
          : promoRules.coupons,
    };
    setPromoRules(next);
    if (selectedRef && selectedRef.kind === kind) {
      setSelectedRef(null);
    }
  };

  const allRows = useMemo<UnifiedOfferRow[]>(() => {
    const list: UnifiedOfferRow[] = [];

    promoRules.happyHours.forEach((rule, index) => {
      const sampleDish =
        rule.targetType === "ITEM"
          ? items.find((d) => rule.targetIds.includes(d.id))
          : rule.targetType === "CATEGORY"
            ? items.find((d) => d.categoryId && rule.targetIds.includes(d.categoryId))
            : items[0];
      const badge = formatHappyHourBadge(rule);
      const targetText = formatTargetSummary(rule.targetType, rule.targetIds, categories, items);
      const timeRange = `${rule.startTime} – ${rule.endTime}`;
      const daysSummary = formatDaysSummary(rule.daysOfWeek);
      list.push({
        kind: "happyHour",
        index,
        title: rule.name || "Untitled Happy Hour",
        subtitle: `${badge} on ${targetText}`,
        includedChips: [],
        badgeText: badge,
        pricingRuleText: badge,
        priceText: badge,
        timeText: timeRange,
        daysText: daysSummary,
        appliesToText: targetText,
        appliesToDetail: targetText,
        minBillText: "—",
        maxCapText: "—",
        metaPrimary: timeRange,
        metaSecondary: daysSummary,
        active: rule.active,
        imageUrl: sampleDish?.imageUrl ?? undefined,
        imageAlt: rule.name,
      });
    });

    promoRules.scheduledMenus.forEach((rule, index) => {
      const sampleDish =
        rule.targetType === "ITEM"
          ? items.find((d) => rule.targetIds.includes(d.id))
          : items.find((d) => d.categoryId && rule.targetIds.includes(d.categoryId));
      const targetText = formatTargetSummary(rule.targetType, rule.targetIds, categories, items);
      const timeRange = formatScheduleLabel(rule);
      const daysSummary = formatDaysSummary(rule.daysOfWeek);
      list.push({
        kind: "scheduled",
        index,
        title: rule.name || "Untitled Schedule",
        subtitle: targetText,
        includedChips: [],
        badgeText: rule.targetType === "CATEGORY" ? "Categories" : "Specific Dishes",
        pricingRuleText: "Window Lock",
        priceText: timeRange,
        timeText: timeRange,
        daysText: daysSummary,
        appliesToText: rule.targetType === "CATEGORY" ? "Categories" : "Specific Dishes",
        appliesToDetail: targetText,
        minBillText: "—",
        maxCapText: "—",
        metaPrimary: timeRange,
        metaSecondary: daysSummary,
        active: rule.active,
        imageUrl: sampleDish?.imageUrl ?? undefined,
        imageAlt: rule.name,
      });
    });

    promoRules.combos.forEach((combo, index) => {
      const parentDish = items.find((d) => d.id === combo.comboItemId);
      const { baseRupees, effectiveRupees, savingsRupees } = computeComboPreviewPrices(
        combo,
        parentDish,
      );
      const childNames = combo.requiredItemIds
        .map((id) => items.find((d) => d.id === id)?.name)
        .filter((n): n is string => Boolean(n));
      const chips: string[] = [];
      if (childNames.length > 0) {
        chips.push(childNames[0]);
      }
      if (childNames.length === 2) {
        chips.push(`+ ${childNames[1]}`);
      } else if (childNames.length > 2) {
        chips.push(`+${childNames.length - 1} items`);
      }
      if (combo.choiceGroups.length > 0) {
        chips.push(
          `+${combo.choiceGroups.length} choice${combo.choiceGroups.length > 1 ? "s" : ""}`,
        );
      }
      if (chips.length === 0) {
        chips.push("No items selected");
      }

      const subtitleParts = [
        ...childNames.slice(0, 3),
        ...(combo.choiceGroups.length > 0
          ? [`+${combo.choiceGroups.length} choice group${combo.choiceGroups.length > 1 ? "s" : ""}`]
          : []),
      ];
      const pricingRuleLabel =
        combo.discountType === "FIXED_PRICE"
          ? "Fixed Combo Price"
          : combo.discountType === "PERCENT"
            ? `${combo.discountValue}% Off Base`
            : combo.discountType === "FLAT_AMOUNT"
              ? `${formatInrCompact(combo.discountValue)} Off Base`
              : "Base Price";
      const priceDisplay = formatInrCompact(effectiveRupees);
      const comboCode = `#CM${String(index + 1).padStart(3, "0")}`;
      list.push({
        kind: "combo",
        index,
        codeLabel: comboCode,
        title: parentDish?.name ?? combo.comboItemId,
        subtitle:
          subtitleParts.length > 0
            ? subtitleParts.join(" + ")
            : `${combo.requiredItemIds.length} included items`,
        includedChips: chips,
        badgeText: pricingRuleLabel,
        pricingRuleText: pricingRuleLabel,
        priceText: priceDisplay,
        strikePriceText: savingsRupees > 0 ? formatInrCompact(baseRupees) : undefined,
        timeText: "All Hours",
        daysText: "Mon – Sun",
        appliesToText: `${combo.requiredItemIds.length} items`,
        appliesToDetail: subtitleParts.join(" + "),
        minBillText: "—",
        maxCapText: "—",
        metaPrimary: priceDisplay,
        metaSecondary: `${combo.requiredItemIds.length + combo.choiceGroups.length} components`,
        active: combo.active,
        imageUrl: parentDish?.imageUrl ?? undefined,
        imageAlt: parentDish?.name ?? "Combo Meal",
      });
    });

    promoRules.coupons.forEach((coupon, index) => {
      const badge = formatCouponBadge(coupon);
      const minBill = formatInrCompact(coupon.minSpendAmount);
      const maxCap =
        coupon.maxDiscountAmount != null && coupon.maxDiscountAmount > 0
          ? formatInrCompact(coupon.maxDiscountAmount)
          : "—";
      list.push({
        kind: "coupon",
        index,
        title: coupon.code || "COUPON",
        subtitle: `${badge} on orders above ${minBill}`,
        includedChips: [],
        badgeText: badge,
        pricingRuleText: badge,
        priceText: badge,
        timeText: "Always",
        daysText: "All Days",
        appliesToText: "Regular Dishes",
        appliesToDetail: "All Regular Items",
        minBillText: minBill,
        maxCapText: maxCap,
        metaPrimary: `Min Bill: ${minBill}`,
        metaSecondary: maxCap === "—" ? "No Max Cap" : `Max Cap: ${maxCap}`,
        active: coupon.active,
        imageAlt: coupon.code,
      });
    });

    return list;
  }, [promoRules, items, categories]);

  const query = searchQuery.trim().toLowerCase();
  const filteredRows = useMemo(() => {
    const byTab = allRows.filter((row) => {
      if (activeTab !== "ALL" && KIND_TAB_MAP[row.kind] !== activeTab) return false;
      if (statusFilter === "ACTIVE" && !row.active) return false;
      if (statusFilter === "PAUSED" && row.active) return false;
      if (!query) return true;
      return (
        row.title.toLowerCase().includes(query) ||
        row.subtitle.toLowerCase().includes(query) ||
        row.badgeText.toLowerCase().includes(query)
      );
    });
    if (sortMode === "NAME") {
      return [...byTab].sort((a, b) => a.title.localeCompare(b.title));
    }
    return byTab;
  }, [allRows, activeTab, statusFilter, query, sortMode]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = filteredRows.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE,
  );

  // Resolve active drawer target safely without setState-in-effect
  const resolvedSelection = useMemo<SelectedOfferRef>(() => {
    if (drawerClosed) return null;
    if (selectedRef) {
      if (selectedRef.kind === "happyHour" && promoRules.happyHours[selectedRef.index]) {
        return selectedRef;
      }
      if (selectedRef.kind === "scheduled" && promoRules.scheduledMenus[selectedRef.index]) {
        return selectedRef;
      }
      if (selectedRef.kind === "combo" && promoRules.combos[selectedRef.index]) {
        return selectedRef;
      }
      if (selectedRef.kind === "coupon" && promoRules.coupons[selectedRef.index]) {
        return selectedRef;
      }
    }
    const first = filteredRows[0];
    return first ? { kind: first.kind, index: first.index } : null;
  }, [drawerClosed, selectedRef, promoRules, filteredRows]);

  const counts = {
    ALL: allRows.length,
    combos: promoRules.combos.length,
    happyHours: promoRules.happyHours.length,
    scheduledMenus: promoRules.scheduledMenus.length,
    coupons: promoRules.coupons.length,
  };

  const filterTabs: ReadonlyArray<{
    key: OfferFilterTab;
    label: string;
    Icon: typeof LayoutGrid;
  }> = [
    { key: "ALL", label: "All", Icon: LayoutGrid },
    { key: "combos", label: "Combo Meals", Icon: Utensils },
    { key: "happyHours", label: "Happy Hours", Icon: Martini },
    { key: "scheduledMenus", label: "Scheduled Menus", Icon: CalendarClock },
    { key: "coupons", label: "Coupons", Icon: Ticket },
  ];

  const primaryAddAction: { kind: OfferKind; label: string; testId: string } =
    activeTab === "combos"
      ? { kind: "combo", label: "Add Combo Meal", testId: "add-combo-btn" }
      : activeTab === "happyHours"
        ? { kind: "happyHour", label: "Add Happy Hour", testId: "add-happy-hour-btn" }
        : activeTab === "scheduledMenus"
          ? { kind: "scheduled", label: "Add Scheduled Menu", testId: "add-schedule-btn" }
          : activeTab === "coupons"
            ? { kind: "coupon", label: "Add Coupon", testId: "add-coupon-btn" }
            : { kind: "happyHour", label: "Add Offer", testId: "add-happy-hour-btn" };

  const activeUiMeta = TAB_UI_META[activeTab];

  const activeSectionTestId =
    activeTab === "happyHours"
      ? "offers-section-happy-hours"
      : activeTab === "scheduledMenus"
        ? "offers-section-scheduled-menus"
        : activeTab === "combos"
          ? "offers-section-combos"
          : activeTab === "coupons"
            ? "offers-section-coupons"
            : "offers-section-all";

  const tableColumns: Column<UnifiedOfferRow>[] = (() => {
    const firstColWidth =
      activeTab === "happyHours"
        ? "22%"
        : activeTab === "combos"
          ? "24%"
          : activeTab === "coupons"
            ? "26%"
            : "25%";

    const firstHeaderLabel =
      activeTab === "combos"
        ? "Combo Name"
        : activeTab === "happyHours"
          ? "Happy Hour Name"
          : activeTab === "scheduledMenus"
            ? "Menu Name"
            : activeTab === "coupons"
              ? "Coupon Code"
              : "Offer";

    const firstCol: Column<UnifiedOfferRow> = {
      key: "primary",
      header: firstHeaderLabel,
      width: firstColWidth,
      headerClassName: "!pl-[24px] !pr-[12px] !py-[12px]",
      cellClassName: "!pl-[24px] !pr-[12px] !py-[14px]",
      render: (row) => (
        <div className="flex items-center gap-[12px] min-w-0">
          <OfferThumbnail row={row} />
          <div className="min-w-0 flex-1">
            <p
              title={row.title}
              className="truncate text-[13.5px] font-bold text-[#3B2A1E] dark:text-[#F5EEE0]"
            >
              {row.title}
            </p>
            <p
              title={activeTab === "combos" && row.codeLabel ? row.codeLabel : row.subtitle}
              className="truncate text-[11.5px] text-[#7A6A5A] dark:text-[#BFAEA0]"
            >
              {activeTab === "combos" && row.codeLabel ? row.codeLabel : row.subtitle}
            </p>
          </div>
        </div>
      ),
    };

    const statusCol: Column<UnifiedOfferRow> = {
      key: "status",
      header: "Status",
      align: "center",
      width: "12%",
      headerClassName: "!px-[12px] !py-[12px]",
      cellClassName: "!px-[12px] !py-[14px] whitespace-nowrap",
      render: (row) => <StatusPill active={row.active} />,
    };

    const actionsCol: Column<UnifiedOfferRow> = {
      key: "actions",
      header: "Actions",
      align: "right",
      width: "17%",
      headerClassName: "!pl-[12px] !pr-[24px] !py-[12px]",
      cellClassName: "!pl-[12px] !pr-[24px] !py-[14px] whitespace-nowrap",
      render: (row) => (
        <div
          className="inline-flex items-center justify-end gap-[6px]"
          onClick={(e) => e.stopPropagation()}
        >
          <IconButton
            variant="ghost"
            size="sm"
            onClick={() => openEditOffer(row.kind, row.index)}
            label={`Edit ${row.title}`}
            icon={<Pencil size={16} strokeWidth={1.85} className="shrink-0" aria-hidden="true" />}
            className="!w-[32px] !h-[32px] !p-0 !rounded-[6px] !border !border-[#E4D8C3] dark:!border-[#43352A] !bg-[#FFFDF8] dark:!bg-[#201813] !text-[#3B2A1E] dark:!text-[#E5D7C6] hover:!bg-[#FAF3E6] hover:!border-[#8B5E3C] shrink-0 cursor-pointer"
          />
          <IconButton
            variant="ghost"
            size="sm"
            onClick={() => duplicateOffer(row.kind, row.index)}
            label={`Duplicate ${row.title}`}
            icon={<Copy size={16} strokeWidth={1.85} className="shrink-0" aria-hidden="true" />}
            className="!w-[32px] !h-[32px] !p-0 !rounded-[6px] !border !border-[#E4D8C3] dark:!border-[#43352A] !bg-[#FFFDF8] dark:!bg-[#201813] !text-[#3B2A1E] dark:!text-[#E5D7C6] hover:!bg-[#FAF3E6] hover:!border-[#8B5E3C] shrink-0 cursor-pointer"
          />
          <IconButton
            variant="ghost"
            size="sm"
            onClick={() => removeOffer(row.kind, row.index)}
            label={`Delete ${row.title}`}
            icon={<Trash2 size={16} strokeWidth={1.85} className="shrink-0" aria-hidden="true" />}
            className="!w-[32px] !h-[32px] !p-0 !rounded-[6px] !border !border-[#FECACA] !bg-[#FFFDF8] !text-[#7A6A5A] hover:!text-[#B91C1C] hover:!bg-[#FEE2E2] shrink-0 cursor-pointer"
          />
        </div>
      ),
    };

    if (activeTab === "combos") {
      return [
        firstCol,
        {
          key: "includedItems",
          header: "Included Items",
          align: "left",
          width: "23%",
          headerClassName: "!px-[12px] !py-[12px]",
          cellClassName: "!px-[12px] !py-[14px]",
          render: (row) => (
            <div className="flex flex-wrap items-center justify-start gap-1.5 min-w-0">
              {row.includedChips.map((chip, idx) => (
                <span
                  key={`${chip}-${idx}`}
                  title={chip}
                  className="inline-flex min-h-[24px] max-w-full items-center truncate rounded-full border border-[#E4D8C3] dark:border-[#43352A] bg-[#FAF6EF] dark:bg-[#201813] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#5C3D26] dark:text-[#E5D7C6]"
                >
                  {chip}
                </span>
              ))}
            </div>
          ),
        },
        {
          key: "pricingRule",
          header: "Pricing Rule",
          align: "center",
          width: "14%",
          headerClassName: "!px-[12px] !py-[12px]",
          cellClassName: "!px-[12px] !py-[14px] text-[12.5px] font-semibold text-[#5C3D26] dark:text-[#D5C5AA] truncate",
          render: (row) => row.pricingRuleText,
        },
        {
          key: "price",
          header: "Price (₹)",
          align: "center",
          width: "10%",
          headerClassName: "!px-[12px] !py-[12px]",
          cellClassName: "!px-[12px] !py-[14px] whitespace-nowrap",
          render: (row) => (
            <div className="inline-flex items-baseline justify-center gap-1.5">
              <span className="font-mono text-[13.5px] font-bold tabular-nums text-[#3B2A1E] dark:text-[#F5EEE0]">
                {row.priceText}
              </span>
              {row.strikePriceText && (
                <span className="font-mono text-[11px] text-[#9C8B7A] line-through tabular-nums">
                  {row.strikePriceText}
                </span>
              )}
            </div>
          ),
        },
        statusCol,
        actionsCol,
      ];
    }

    if (activeTab === "happyHours") {
      return [
        firstCol,
        {
          key: "discount",
          header: "Discount",
          align: "center",
          width: "11%",
          headerClassName: "!px-[10px] !py-[12px]",
          cellClassName: "!px-[10px] !py-[14px] whitespace-nowrap",
          render: (row) => (
            <span className={`${BADGE_BASE} ${BADGE_VARIANTS.success} ${BADGE_SIZES.sm} !px-2.5 !py-0.5`}>
              {row.badgeText}
            </span>
          ),
        },
        {
          key: "time",
          header: "Time",
          align: "center",
          width: "14%",
          headerClassName: "!px-[10px] !py-[12px]",
          cellClassName: "!px-[10px] !py-[14px] whitespace-nowrap",
          render: (row) => (
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold text-[#3B2A1E] dark:text-[#F5EEE0]">
              <Clock size={14} strokeWidth={2} className="shrink-0 text-[#8B5E3C]" aria-hidden="true" />
              <span>{row.timeText}</span>
            </span>
          ),
        },
        {
          key: "days",
          header: "Days",
          align: "center",
          width: "11%",
          headerClassName: "!px-[10px] !py-[12px]",
          cellClassName: "!px-[10px] !py-[14px] whitespace-nowrap",
          render: (row) => (
            <span className="inline-flex min-h-[24px] items-center rounded-full border border-[#E4D8C3] dark:border-[#43352A] bg-[#FAF6EF] dark:bg-[#201813] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#5C3D26] dark:text-[#E5D7C6]">
              {row.daysText}
            </span>
          ),
        },
        {
          key: "appliesTo",
          header: "Applies To",
          align: "center",
          width: "13%",
          headerClassName: "!px-[10px] !py-[12px]",
          cellClassName: "!px-[10px] !py-[14px]",
          render: (row) => (
            <span
              title={row.appliesToText}
              className="inline-flex min-h-[24px] max-w-full items-center gap-1.5 truncate rounded-full border border-[#E7D4BA] bg-[#FDF5E8] px-2.5 py-0.5 text-[11.5px] font-bold text-[#87451F]"
            >
              <Tag size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{row.appliesToText}</span>
            </span>
          ),
        },
        statusCol,
        actionsCol,
      ];
    }

    if (activeTab === "scheduledMenus") {
      return [
        firstCol,
        {
          key: "time",
          header: "Time",
          align: "center",
          width: "16%",
          headerClassName: "!px-[12px] !py-[12px]",
          cellClassName: "!px-[12px] !py-[14px] whitespace-nowrap",
          render: (row) => (
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold text-[#3B2A1E] dark:text-[#F5EEE0]">
              <Clock size={14} strokeWidth={2} className="shrink-0 text-[#8B5E3C]" aria-hidden="true" />
              <span>{row.timeText}</span>
            </span>
          ),
        },
        {
          key: "days",
          header: "Days",
          align: "center",
          width: "13%",
          headerClassName: "!px-[12px] !py-[12px]",
          cellClassName: "!px-[12px] !py-[14px] whitespace-nowrap",
          render: (row) => (
            <span className="inline-flex min-h-[24px] items-center rounded-full border border-[#E4D8C3] dark:border-[#43352A] bg-[#FAF6EF] dark:bg-[#201813] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#5C3D26] dark:text-[#E5D7C6]">
              {row.daysText}
            </span>
          ),
        },
        {
          key: "appliesTo",
          header: "Applies To",
          align: "center",
          width: "17%",
          headerClassName: "!px-[12px] !py-[12px]",
          cellClassName: "!px-[12px] !py-[14px]",
          render: (row) => (
            <span
              title={row.appliesToText}
              className="inline-flex min-h-[24px] max-w-full items-center gap-1.5 truncate rounded-full border border-[#E7D4BA] bg-[#FDF5E8] px-2.5 py-0.5 text-[11.5px] font-bold text-[#87451F]"
            >
              <Tag size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{row.appliesToText}</span>
            </span>
          ),
        },
        statusCol,
        actionsCol,
      ];
    }

    if (activeTab === "coupons") {
      return [
        firstCol,
        {
          key: "discount",
          header: "Discount",
          align: "center",
          width: "15%",
          headerClassName: "!px-[12px] !py-[12px]",
          cellClassName: "!px-[12px] !py-[14px] whitespace-nowrap",
          render: (row) => (
            <span className={`${BADGE_BASE} ${BADGE_VARIANTS.success} ${BADGE_SIZES.sm} !px-2.5 !py-0.5`}>
              {row.badgeText}
            </span>
          ),
        },
        {
          key: "minBill",
          header: "Min Bill (₹)",
          align: "center",
          width: "15%",
          headerClassName: "!px-[12px] !py-[12px]",
          cellClassName: "!px-[12px] !py-[14px] font-mono text-[12.5px] font-bold tabular-nums text-[#3B2A1E] dark:text-[#F5EEE0] whitespace-nowrap",
          render: (row) => row.minBillText,
        },
        {
          key: "maxCap",
          header: "Max Cap (₹)",
          align: "center",
          width: "15%",
          headerClassName: "!px-[12px] !py-[12px]",
          cellClassName: "!px-[12px] !py-[14px] font-mono text-[12.5px] font-semibold tabular-nums text-[#7A6A5A] dark:text-[#BFAEA0] whitespace-nowrap",
          render: (row) => row.maxCapText,
        },
        statusCol,
        actionsCol,
      ];
    }

    return [
      firstCol,
      {
        key: "offerType",
        header: "Offer Type",
        align: "center",
        width: "16%",
        headerClassName: "!px-[12px] !py-[12px]",
        cellClassName: "!px-[12px] !py-[14px] whitespace-nowrap",
        render: (row) => {
          const kindInfo = KIND_BADGE_INFO[row.kind];
          const KindIcon = kindInfo.Icon;
          return (
            <span className="inline-flex min-h-[24px] items-center gap-1.5 rounded-full border border-[#E7D4BA] bg-[#FDF5E8] px-2.5 py-0.5 text-[11px] font-bold text-[#87451F] whitespace-nowrap">
              <KindIcon size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              <span>{kindInfo.label}</span>
            </span>
          );
        },
      },
      {
        key: "details",
        header: "Discount / Rule",
        align: "center",
        width: "14%",
        headerClassName: "!px-[12px] !py-[12px]",
        cellClassName: "!px-[12px] !py-[14px] whitespace-nowrap",
        render: (row) => (
          <span className={`${BADGE_BASE} ${BADGE_VARIANTS.success} ${BADGE_SIZES.sm} !px-2.5 !py-0.5`}>
            {row.badgeText}
          </span>
        ),
      },
      {
        key: "schedule",
        header: "Window / Pricing",
        align: "center",
        width: "16%",
        headerClassName: "!px-[12px] !py-[12px]",
        cellClassName: "!px-[12px] !py-[14px]",
        render: (row) => (
          <div className="flex flex-col items-center min-w-0 text-[12px]">
            <div className="flex items-baseline gap-1.5 truncate font-semibold text-[#3B2A1E] dark:text-[#F5EEE0]">
              <span className="font-mono tabular-nums">{row.metaPrimary}</span>
              {row.strikePriceText && (
                <span className="font-mono text-[11px] text-[#9C8B7A] line-through">
                  {row.strikePriceText}
                </span>
              )}
            </div>
            <span className="truncate max-w-full text-[11px] text-[#7A6A5A] dark:text-[#BFAEA0]">
              {row.metaSecondary}
            </span>
          </div>
        ),
      },
      statusCol,
      actionsCol,
    ];
  })();

  return (
    <div
      data-testid="pos-offers-management-page"
      className="flex flex-col lg:flex-row w-full min-w-0 max-w-full min-h-[calc(100dvh-var(--pos-header-height,72px)-var(--pos-network-banner-height,0px))] lg:h-[calc(100dvh-var(--pos-header-height,72px)-var(--pos-network-banner-height,0px))] lg:overflow-hidden gap-[16px] px-6 py-5 bg-[#F5EEE0] dark:bg-[#1B1511] text-[#3B2A1E] dark:text-[#F5EEE0]"
    >
      {/* Left Main Panel: Header + Tabs + Offer List/Table */}
      <div className="flex-1 min-w-0 flex flex-col gap-3.5 min-h-0">
        {/* Top Header Card */}
        <Card
          as="section"
          padding="none"
          className="shrink-0 !rounded-[16px] !border-[#E4D8C3] dark:!border-[#43352A] !bg-[#FFFDF8] dark:!bg-[#251D17] px-6 py-5 min-h-[92px] shadow-[0_2px_10px_rgba(59,42,30,0.04)] flex flex-col xl:flex-row xl:items-center justify-between gap-[16px]"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="inline-flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-[14px] border border-[#E7D4BA] bg-[#FDF5E8] text-[#87451F]">
              <Tag size={22} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-[22px] font-bold tracking-[-0.02em] leading-tight text-[#3B2A1E] dark:text-[#F5EEE0]">
                Offers &amp; Promotions
              </h1>
              <p className="mt-1 truncate text-[13px] text-[#7A6A5A] dark:text-[#BFAEA0]">
                Create and manage combo meals, happy hours, scheduled menus and coupons.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="inline-flex h-11 items-center gap-3 rounded-[12px] border border-[#E4D8C3] dark:border-[#43352A] bg-[#FAF6EF] dark:bg-[#201813] px-[16px]">
              <span className="text-[12.5px] font-semibold text-[#5C3D26] dark:text-[#D5C5AA] whitespace-nowrap">
                Enable Offers
              </span>
              <AvailabilityToggle
                checked={combosHappyHourEnabled}
                disabled={toggleMasterMutation.isPending || !hotelId}
                onToggle={handleToggleMaster}
                label="Enable Offers"
                data-testid="toggle-combos-happy-hour"
              />
            </div>

            <Button
              type="button"
              variant="primary"
              size="sm"
              data-testid="save-offers-btn"
              disabled={saveMutation.isPending || !hotelId}
              isLoading={saveMutation.isPending}
              onClick={() => {
                onSetFeedback(null);
                saveMutation.mutate(undefined);
              }}
              leftIcon={<Save size={16} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />}
              className="!h-11 !px-5 !rounded-[10px] !bg-[#5C3D26] hover:!bg-[#4A301E] !text-[13px] !font-bold shrink-0 whitespace-nowrap cursor-pointer"
            >
              Save Offers
            </Button>
          </div>
        </Card>

        {!combosHappyHourEnabled && (
          <div
            role="status"
            data-testid="offers-paused-notice"
            className="shrink-0 rounded-[12px] border border-[#F2DEC2] bg-[#FEF7EC] px-5 py-2.5 text-xs font-semibold text-[#87451F] flex items-center gap-2"
          >
            <AlertTriangle size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
            <span>
              Offers &amp; promotions are currently paused for guests. Toggle the switch ON above to resume live deals.
            </span>
          </div>
        )}

        {feedback && (
          <div
            role={feedback.kind === "error" ? "alert" : "status"}
            data-testid="offers-feedback-banner"
            className={`shrink-0 rounded-[12px] border px-5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
              feedback.kind === "success"
                ? "border-[#CBE3D1] bg-[#EEF7F0] text-[#2A7B46]"
                : "border-[#F2C9C6] bg-[#FDF1F0] text-[#B91C1C]"
            }`}
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              {feedback.kind === "success" && (
                <CheckCircle2 size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{feedback.text}</span>
            </span>
            <IconButton
              variant="ghost"
              size="sm"
              onClick={() => onSetFeedback(null)}
              label="Dismiss message"
              icon={<X size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />}
              className="!w-[28px] !h-[28px] !p-0 !rounded-md !text-current hover:!bg-black/5 cursor-pointer shrink-0"
            />
          </div>
        )}

        {/* Filter Tab Bar */}
        <div
          role="tablist"
          aria-label="Filter offer types"
          className="shrink-0 flex flex-wrap items-center gap-2"
        >
          {filterTabs.map(({ key, label, Icon }) => {
            const isActive = activeTab === key;
            return (
              <Button
                key={key}
                type="button"
                variant={isActive ? "primary" : "secondary"}
                size="sm"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  onChangeTab(key);
                  setPage(1);
                }}
                leftIcon={<Icon size={16} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />}
                className={`!h-9 !px-3.5 !rounded-[10px] !text-[12.5px] !font-bold tabular-nums cursor-pointer ${
                  isActive
                    ? "!bg-[#5C3D26] !border-[#5C3D26] !text-[#FFFDF8] shadow-2xs"
                    : "!bg-[#FFFDF8] dark:!bg-[#2E241C] !border-[#E4D8C3] dark:!border-[#43352A] !text-[#5C3D26] dark:!text-[#BFAEA0] hover:!border-[#8B5E3C]"
                }`}
              >
                {label} ({counts[key]})
              </Button>
            );
          })}
        </div>

        {/* Main Table / List Container */}
        <Card
          as="section"
          padding="none"
          data-testid={activeSectionTestId}
          aria-label={`${filterTabs.find((t) => t.key === activeTab)?.label ?? "All"} Offers`}
          className="flex-1 min-h-0 flex flex-col !rounded-[16px] !border-[#E4D8C3] dark:!border-[#43352A] !bg-[#FFFDF8] dark:!bg-[#251D17] shadow-[0_4px_16px_rgba(59,42,30,0.05)] overflow-hidden"
        >
          {/* Toolbar */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 border-b border-[#EFE5D6] dark:border-[#43352A] bg-[#FAF6EF]/60 dark:bg-[#2B221B]/60">
            <SearchInput
              value={searchQuery}
              onChange={(e) => {
                onSearchChange(e.target.value);
                setPage(1);
              }}
              onClear={() => {
                onSearchChange("");
                setPage(1);
              }}
              placeholder={activeUiMeta.searchPlaceholder}
              aria-label={activeUiMeta.searchPlaceholder}
              fieldSize="sm"
              wrapperClassName="w-full sm:w-[270px]"
              className="!h-9 !pl-10 !rounded-[10px] !bg-white dark:!bg-[#201813] !border-[#E4D8C3] dark:!border-[#43352A] !text-[12.5px] !text-[#3B2A1E] dark:!text-[#F5EEE0]"
            />

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as StatusFilter);
                  setPage(1);
                }}
                className="h-9 rounded-[10px] border border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#201813] px-3 text-[12px] font-semibold text-[#5C3D26] dark:text-[#F5EEE0] outline-none cursor-pointer"
              >
                <option value="ALL">Status: All</option>
                <option value="ACTIVE">Status: Active</option>
                <option value="PAUSED">Status: Paused</option>
              </select>

              <select
                aria-label="Sort offers"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="h-9 rounded-[10px] border border-[#E4D8C3] dark:border-[#43352A] bg-white dark:bg-[#201813] px-3 text-[12px] font-semibold text-[#5C3D26] dark:text-[#F5EEE0] outline-none cursor-pointer"
              >
                <option value="LATEST">Sort: Latest</option>
                <option value="NAME">Sort: A – Z</option>
              </select>

              <Button
                type="button"
                variant="primary"
                size="sm"
                data-testid={primaryAddAction.testId}
                aria-label={primaryAddAction.label}
                disabled={primaryAddAction.kind === "combo" && items.length === 0}
                onClick={() => startCreateOffer(primaryAddAction.kind)}
                leftIcon={<Plus size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />}
                className="!h-9 !px-[16px] !rounded-[10px] !bg-[#5C3D26] hover:!bg-[#49301D] !text-[12.5px] !font-bold shrink-0 whitespace-nowrap cursor-pointer"
              >
                Add
              </Button>
            </div>
          </div>

          {/* Reusable DataTable inside padded card container so cells never touch borders */}
          <div className="flex-1 min-h-0 flex flex-col px-5 py-[16px] overflow-hidden">
            <DataTable<UnifiedOfferRow>
              data={pagedRows}
              columns={tableColumns}
              rowKey={(row) => `${row.kind}-${row.index}`}
              minWidth="860px"
              onRowClick={(row) => openEditOffer(row.kind, row.index)}
              rowClassName={(row) =>
                resolvedSelection?.kind === row.kind && resolvedSelection?.index === row.index
                  ? "!bg-[#FDF5E8]/85 dark:!bg-[#2E241C]"
                  : "hover:!bg-[#FAF6EF]/70 dark:hover:!bg-[#2B221B]/50"
              }
              emptyMessage={
                allRows.length === 0
                  ? `No ${activeUiMeta.countNoun} configured yet — ${activeUiMeta.emptyDescription}`
                  : "No matching offers found"
              }
              emptyIcon={<Tag size={22} strokeWidth={1.85} className="text-[#87451F] shrink-0" />}
              emptyStateClassName="min-h-[240px] w-full"
              className="flex-1 min-h-0 overflow-auto !rounded-[12px] !border-[#E4D8C3] dark:!border-[#43352A] !bg-[#FFFDF8] dark:!bg-[#251D17] shadow-none [&>table]:table-fixed [&>table]:!whitespace-normal [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10 [&_thead]:!bg-[#FAF6EF] dark:[&_thead]:!bg-[#2B221B] [&_th]:!text-[11.5px] [&_th]:!font-bold [&_th]:!text-[#6E5641] dark:[&_th]:!text-[#CBBBA8]"
            />
          </div>

          {/* Dashboard-Style Pagination Footer */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-x-[16px] gap-y-2.5 border-t border-[#EFE5D6] dark:border-[#43352A] bg-[#FAF6EF]/60 dark:bg-[#2B221B]/60 px-6 py-3 text-xs text-[#7A6A5A] dark:text-[#BFAEA0]">
            <div className="whitespace-nowrap">
              {filteredRows.length === 0 ? (
                <>Showing <span className="font-bold text-[#3B2A1E] dark:text-[#F5EEE0]">0</span> {activeUiMeta.countNoun}</>
              ) : (
                <>
                  Showing{" "}
                  <span className="font-bold text-[#3B2A1E] dark:text-[#F5EEE0]">
                    {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredRows.length)}
                  </span>{" "}
                  of{" "}
                  <span className="font-bold text-[#3B2A1E] dark:text-[#F5EEE0]">
                    {filteredRows.length}
                  </span>{" "}
                  {activeUiMeta.countNoun}
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border border-[#E4D8C3] dark:border-[#43352A] bg-[#FAF3E6] dark:bg-[#2E241C] hover:bg-[#FFFDF8] text-[#7A6A5A] dark:text-[#BFAEA0] hover:text-[#3B2A1E] transition-colors cursor-pointer text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Previous
              </button>
              {buildOfferPaginationItems(safePage - 1, totalPages).map((item, idx) => {
                if (item === "ellipsis") {
                  return (
                    <span
                      key={`ellipsis-${idx}`}
                      aria-hidden="true"
                      className="px-1.5 text-xs font-semibold text-[#7A6A5A] select-none"
                    >
                      …
                    </span>
                  );
                }
                const pageNum = item + 1;
                const isActive = pageNum === safePage;
                return (
                  <button
                    key={pageNum}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setPage(pageNum)}
                    className={`min-w-7 h-7 px-1.5 rounded text-xs tabular-nums transition-colors cursor-pointer ${
                      isActive
                        ? "bg-[#5C3D26] text-[#FFFFFF] font-bold shadow-sm"
                        : "border border-[#E4D8C3] dark:border-[#43352A] bg-[#FFFDF8] dark:bg-[#251D17] hover:bg-[#FAF3E6] text-[#3B2A1E] dark:text-[#F5EEE0] font-semibold"
                    }`}
                  >
                    {pageNum}
                  </button>
                );
              })}
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded border border-[#E4D8C3] dark:border-[#43352A] bg-[#FAF3E6] dark:bg-[#2E241C] hover:bg-[#FFFDF8] text-[#7A6A5A] dark:text-[#BFAEA0] hover:text-[#3B2A1E] transition-colors cursor-pointer text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next
              </button>
            </div>
          </div>
        </Card>
      </div>

      {/* Right-Side Add / Edit Sheet with Customer Preview */}
      {resolvedSelection && (
        <OfferEditorDrawer
          kind={resolvedSelection.kind}
          isNew={Boolean(selectedRef?.isNew)}
          allowSwitchKind={Boolean(selectedRef?.isNew && activeTab === "ALL")}
          onSwitchKind={handleSwitchKindInDrawer}
          happyHour={
            resolvedSelection.kind === "happyHour"
              ? promoRules.happyHours[resolvedSelection.index]
              : undefined
          }
          scheduled={
            resolvedSelection.kind === "scheduled"
              ? promoRules.scheduledMenus[resolvedSelection.index]
              : undefined
          }
          combo={
            resolvedSelection.kind === "combo"
              ? promoRules.combos[resolvedSelection.index]
              : undefined
          }
          coupon={
            resolvedSelection.kind === "coupon"
              ? promoRules.coupons[resolvedSelection.index]
              : undefined
          }
          categories={categories}
          items={items}
          isSaving={saveMutation.isPending}
          onUpdateHappyHour={(patch) =>
            setPromoRules((prev) => ({
              ...prev,
              happyHours: prev.happyHours.map((r, idx) =>
                idx === resolvedSelection.index ? { ...r, ...patch } : r,
              ),
            }))
          }
          onUpdateScheduled={(patch) =>
            setPromoRules((prev) => ({
              ...prev,
              scheduledMenus: prev.scheduledMenus.map((r, idx) =>
                idx === resolvedSelection.index ? { ...r, ...patch } : r,
              ),
            }))
          }
          onUpdateCombo={(patch) =>
            setPromoRules((prev) => ({
              ...prev,
              combos: prev.combos.map((c, idx) =>
                idx === resolvedSelection.index ? { ...c, ...patch } : c,
              ),
            }))
          }
          onUpdateCoupon={(patch) =>
            setPromoRules((prev) => ({
              ...prev,
              coupons: prev.coupons.map((c, idx) =>
                idx === resolvedSelection.index ? { ...c, ...patch } : c,
              ),
            }))
          }
          onCancel={() => {
            if (selectedRef?.prevRulesSnapshot) {
              setPromoRules(selectedRef.prevRulesSnapshot);
            }
            setSelectedRef(null);
            setDrawerClosed(true);
          }}
          onSave={() => {
            onSetFeedback(null);
            setSelectedRef((prev) => (prev ? { ...prev, isNew: false, prevRulesSnapshot: promoRules } : null));
            saveMutation.mutate(promoRules);
          }}
        />
      )}
    </div>
  );
}

const KIND_BADGE_INFO: Record<
  OfferKind,
  { label: string; Icon: typeof Utensils }
> = {
  happyHour: { label: "Happy Hour", Icon: Martini },
  scheduled: { label: "Scheduled Menu", Icon: CalendarClock },
  combo: { label: "Combo Meal", Icon: Utensils },
  coupon: { label: "Coupon", Icon: Ticket },
};

function OfferThumbnail({ row }: { row: UnifiedOfferRow }) {
  if (row.kind === "coupon") {
    const shortVal = row.badgeText.replace(/\s*Off$/i, "");
    return (
      <span className="inline-flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-[10px] border border-dashed border-[#D89A58] bg-[#FDF1E4] px-1.5 text-center leading-none">
        <span className="font-mono text-[12.5px] font-extrabold text-[#87451F] tabular-nums truncate max-w-full">
          {shortVal}
        </span>
        <span className="mt-1 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-[#A25B28]">
          OFF
        </span>
      </span>
    );
  }
  const hasPhoto = Boolean(row.imageUrl && row.imageUrl.trim().length > 0);
  if (hasPhoto) {
    return (
      <MenuItemImage
        name={row.imageAlt}
        imageUrl={row.imageUrl}
        className="h-14 w-14 shrink-0 rounded-[10px] border border-[#E4D8C3] object-cover"
      />
    );
  }
  const FallbackIcon = KIND_BADGE_INFO[row.kind].Icon;
  return (
    <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-[10px] border border-[#E7C9A5] bg-[#FDF1E4] text-[#87451F]">
      <FallbackIcon size={24} strokeWidth={1.85} className="shrink-0" aria-hidden="true" />
    </span>
  );
}

function StatusPill({ active }: { active: boolean }) {
  return (
    <span
      className={`${BADGE_BASE} ${
        active ? BADGE_VARIANTS.success : BADGE_VARIANTS.warning
      } ${BADGE_SIZES.sm} !min-h-[26px] !px-2.5 !py-0.5 !text-[11.5px]`}
    >
      {active ? (
        <CheckCircle2 size={14} strokeWidth={2.1} className="shrink-0" aria-hidden="true" />
      ) : (
        <PauseCircle size={14} strokeWidth={2.1} className="shrink-0" aria-hidden="true" />
      )}
      <span>{active ? "Active" : "Paused"}</span>
    </span>
  );
}
