import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import type { PublicMenuItem } from "@urqr/types";
import {
  Bell,
  CakeSlice,
  Check,
  ChevronDown,
  ChevronRight,
  CupSoda,
  Flame,
  Languages,
  Layers,
  LayoutGrid,
  Leaf,
  ShoppingCart,
  SlidersHorizontal,
  Utensils,
  UtensilsCrossed,
  X,
  Zap,
} from "lucide-react";
import {
  OfflineBufferedIcon,
  OrderTrackerIcon,
  QuickSearchIcon,
} from "../components/icons/UrqrCustomerIcons";
import {
  EmptyState,
  ErrorRecoveryState,
  MenuSkeleton,
} from "../components/CustomerStates";
import { ItemDetailSheet } from "../components/ItemDetailSheet";
import { ChairOccupiedDialog } from "../components/ChairOccupiedDialog";
import { StitchMenuCard } from "../components/stitch/StitchMenuCard";
import { StitchStickyCartFooter } from "../components/stitch/StitchStickyCartFooter";
import {
  fetchChairSplitAccess,
  fetchPublicMenu,
  isCustomerApiError,
} from "../lib/customerApi";
import {
  getCustomerUiCopy,
  localizePromoLabel,
} from "../lib/customerUiCopy";
import { formatHappyHourEndsAt, isOrderSettledPaid } from "../lib/money";
import { customerQueryKeys } from "../lib/queryClient";
import { useOnlineStatus } from "../lib/useOnlineStatus";
import { useActiveTableOrders } from "../lib/useActiveTableOrders";
import { computeCartTotals, useCartStore } from "../stores/cartStore";
import {
  CHAIR_ROUTE_SENTINEL,
  formatCustomerSeatLabel,
  useSessionStore,
} from "../stores/sessionStore";

export interface CustomerMenuPageProps {
  hotelCode: string;
  tableCode: string;
}

export function CustomerMenuPage({
  hotelCode,
  tableCode,
}: CustomerMenuPageProps) {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategoryId, setActiveCategoryId] = useState<string>("all");
  const [foodFilter, setFoodFilter] = useState<"all" | "veg" | "egg" | "jain" | "non-veg">("all");
  const [excludedAllergens, setExcludedAllergens] = useState<string[]>([]);
  const [mildOnly, setMildOnly] = useState(false);
  const [offersOnly, setOffersOnly] = useState(false);
  const [isFoodFilterOpen, setIsFoodFilterOpen] = useState(false);
  const [isLangMenuOpen, setIsLangMenuOpen] = useState(false);
  const foodFilterRef = useRef<HTMLDivElement | null>(null);
  const langMenuRef = useRef<HTMLDivElement | null>(null);
  const guestLocale = useSessionStore((state) => state.guestLocale);
  const setGuestLocale = useSessionStore((state) => state.setGuestLocale);

  useEffect(() => {
    const handleOutsideClick = (event: PointerEvent) => {
      if (
        foodFilterRef.current &&
        !foodFilterRef.current.contains(event.target as Node)
      ) {
        setIsFoodFilterOpen(false);
      }
      if (
        langMenuRef.current &&
        !langMenuRef.current.contains(event.target as Node)
      ) {
        setIsLangMenuOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsFoodFilterOpen(false);
        setIsLangMenuOpen(false);
      }
    };

    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  const [selectedMode, setSelectedMode] = useState<"add" | "edit">("add");

  const items = useCartStore((state) => state.items);
  const appliedCoupon = useCartStore((state) => state.appliedCoupon);
  const syncMenuItemPrices = useCartStore((state) => state.syncMenuItemPrices);
  const addItem = useCartStore((state) => state.addItem);
  const replaceMenuItemLines = useCartStore((state) => state.replaceMenuItemLines);
  const decrementItem = useCartStore((state) => state.decrementItem);

  const setTableMetadata = useSessionStore((state) => state.setTableMetadata);
  const clearSession = useSessionStore((state) => state.clearSession);
  const activeOrder = useSessionStore((state) => state.activeOrder);
  const orderHistory = useSessionStore((state) => state.orderHistory);
  const settledOrderIds = useSessionStore((state) => state.settledOrderIds);
  const qrToken = useSessionStore((state) => state.qrToken);
  const clearCart = useCartStore((state) => state.clearCart);

  const totals = useMemo(
    () => computeCartTotals(items, appliedCoupon),
    [items, appliedCoupon],
  );

  const {
    activeOrders,
    cancelledOrderIds,
    isChairOccupied: isActiveOrdersChairOccupied,
  } = useActiveTableOrders(hotelCode, tableCode, undefined, {
    redirectOnSettlement: true,
  });

  const previousOrdersTotalPaise = useMemo(() => {
    let total = 0;
    for (const { order } of activeOrders) {
      if (
        isOrderSettledPaid(order) ||
        order.kitchenStatus === "CANCELLED" ||
        settledOrderIds.includes(order.orderId)
      ) {
        continue;
      }
      total += order.totalPaise;
    }
    return total;
  }, [activeOrders, settledOrderIds]);

  const activeTrackTarget = useMemo(() => {
    const unpaidActive = activeOrders.filter(
      (entry) =>
        !isOrderSettledPaid(entry.order) &&
        entry.order.kitchenStatus !== "CANCELLED" &&
        !settledOrderIds.includes(entry.order.orderId),
    );
    if (unpaidActive.length > 0) {
      return {
        orderId: unpaidActive[0].order.orderId,
        trackingToken: unpaidActive[0].trackingToken,
        count: unpaidActive.length,
      };
    }
    if (
      activeOrder &&
      activeOrder.hotelCode === hotelCode &&
      activeOrder.tableCode === tableCode &&
      !settledOrderIds.includes(activeOrder.orderId) &&
      !cancelledOrderIds.includes(activeOrder.orderId)
    ) {
      return {
        orderId: activeOrder.orderId,
        trackingToken: activeOrder.trackingToken,
        count: 1,
      };
    }
    const historyFallback = orderHistory.find(
      (entry) =>
        entry.hotelCode === hotelCode &&
        entry.tableCode === tableCode &&
        !settledOrderIds.includes(entry.orderId) &&
        !cancelledOrderIds.includes(entry.orderId),
    );
    if (historyFallback) {
      return {
        orderId: historyFallback.orderId,
        trackingToken: historyFallback.trackingToken,
        count: 1,
      };
    }
    return null;
  }, [activeOrder, activeOrders, cancelledOrderIds, hotelCode, orderHistory, settledOrderIds, tableCode]);

  const previousOrderQuantities = useMemo(() => {
    const quantities = new Map<string, number>();

    for (const { order } of activeOrders) {
      if (
        isOrderSettledPaid(order) ||
        order.kitchenStatus === "CANCELLED" ||
        settledOrderIds.includes(order.orderId)
      ) {
        continue;
      }
      for (const orderItem of order.items) {
        quantities.set(
          orderItem.menuItemId,
          (quantities.get(orderItem.menuItemId) ?? 0) + orderItem.quantity,
        );
      }
    }

    return quantities;
  }, [activeOrders, settledOrderIds]);

  const {
    data: menu,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: customerQueryKeys.menu(hotelCode, tableCode, qrToken, guestLocale),
    queryFn: ({ signal }) =>
      fetchPublicMenu(hotelCode, tableCode, {
        signal,
        qrToken: qrToken ?? undefined,
        lang: guestLocale,
      }),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 10_000,
  });

  useEffect(() => {
    if (menu) {
      if (menu.activeLocale && menu.activeLocale !== guestLocale && typeof document !== "undefined") {
        document.documentElement.lang = menu.activeLocale;
      }
      syncMenuItemPrices(menu.items);
      setTableMetadata(
        menu.hotelName,
        formatCustomerSeatLabel({
          hotelCode,
          tableCode: menu.tableCode || tableCode,
          tableLabel: menu.tableLabel,
        }),
      );
    }
  }, [guestLocale, hotelCode, menu, setTableMetadata, syncMenuItemPrices, tableCode]);

  const activeUiLocale = menu?.activeLocale ?? guestLocale;
  const uiCopy = useMemo(
    () => getCustomerUiCopy(activeUiLocale),
    [activeUiLocale],
  );

  const categoryTabs = useMemo(() => {
    if (!menu) return [];
    const sorted = [...menu.categories].sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
    );
    return [{ id: "all", name: uiCopy.allCategory }, ...sorted];
  }, [menu, uiCopy.allCategory]);

  const filteredItems = useMemo(() => {
    if (!menu) return [];
    const needle = searchQuery.trim().toLowerCase();
    return menu.items.filter((item) => {
      if (activeCategoryId !== "all" && item.categoryId !== activeCategoryId) {
        return false;
      }
      const itemType = item.dietaryType?.trim().toUpperCase();
      if (foodFilter === "veg") {
        if (itemType === "ALL" || itemType === "NON_VEG" || itemType === "EGG") return false;
        if (itemType !== "VEG" && itemType !== "JAIN" && !item.veg) return false;
      }
      if (foodFilter === "egg") {
        if (itemType !== "EGG") return false;
      }
      if (foodFilter === "jain") {
        if (itemType !== "JAIN") return false;
      }
      if (foodFilter === "non-veg") {
        if (itemType === "ALL" || itemType === "VEG" || itemType === "JAIN") return false;
        if (itemType !== "NON_VEG" && item.veg) return false;
      }
      if (excludedAllergens.length > 0 && item.allergens?.length) {
        if (excludedAllergens.some((a) => item.allergens!.includes(a))) {
          return false;
        }
      }
      if (mildOnly && item.spiceLevel === "SPICY") {
        return false;
      }
      if (offersOnly && !(item.promo?.promoApplied)) {
        return false;
      }
      if (needle) {
        const haystack = `${item.name} ${item.englishName ?? ""} ${item.description ?? ""}`.toLowerCase();
        if (!haystack.includes(needle)) {
          return false;
        }
      }
      return true;
    });
  }, [menu, activeCategoryId, foodFilter, excludedAllergens, mildOnly, offersOnly, searchQuery]);

  const isPackageDisabled =
    isError &&
    isCustomerApiError(error) &&
    error.code === "FORBIDDEN" &&
    error.message.includes("PACKAGE_MODULE_DISABLED");

  const isExpiredOrInvalidQr =
    !isPackageDisabled &&
    isError &&
    isCustomerApiError(error) &&
    (error.code === "NOT_FOUND" || error.code === "FORBIDDEN");

  const isChairOccupiedError =
    (isError && isCustomerApiError(error) && error.code === "CONFLICT") ||
    (!isExpiredOrInvalidQr &&
      (isActiveOrdersChairOccupied ||
        (Boolean(menu?.vacatePending) && activeOrders.length === 0)));

  const { data: splitAccess } = useQuery({
    queryKey: customerQueryKeys.splitAccess(tableCode, qrToken),
    queryFn: ({ signal }) => fetchChairSplitAccess(tableCode, qrToken, signal),
    enabled: Boolean(
      isChairOccupiedError &&
        hotelCode === CHAIR_ROUTE_SENTINEL &&
        tableCode.trim().length > 0,
    ),
    retry: false,
    staleTime: 10_000,
  });

  useEffect(() => {
    if (isExpiredOrInvalidQr) {
      clearCart();
      clearSession();
    }
  }, [clearCart, clearSession, isExpiredOrInvalidQr]);

  if (isPackageDisabled) {
    return (
      <div
        data-testid="customer-package-disabled"
        className="min-h-screen flex items-center justify-center p-6 bg-[#FAF7F2]"
      >
        <div className="max-w-sm w-full rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
            Nelja Tech URQR
          </p>
          <h1 className="mt-2 text-lg font-bold text-stone-900">
            QR Ordering Not Enabled
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            Contactless Customer QR ordering is not included in this hotel&apos;s active plan.
          </p>
        </div>
      </div>
    );
  }

  if (isExpiredOrInvalidQr) {
    return <Navigate to="/invalid-qr" replace />;
  }

  if (isChairOccupiedError) {
    return (
      <ChairOccupiedDialog
        chairCode={hotelCode === CHAIR_ROUTE_SENTINEL ? tableCode : null}
        message={
          error instanceof Error
            ? error.message
            : "Chair is occupied, please move to another chair."
        }
        splitAccess={splitAccess}
        onJoinSplitPay={
          splitAccess?.splitAvailable && splitAccess.splitJoinToken
            ? () => {
                void navigate({
                  to: "/c/$chairCode/split",
                  params: { chairCode: tableCode },
                  search: {
                    ...(qrToken ? { t: qrToken } : {}),
                    st: splitAccess.splitJoinToken!,
                  },
                });
              }
            : undefined
        }
      />
    );
  }

  const getCartQuantityForMenuItem = (menuItemId: string): number =>
    items.reduce(
      (sum, entry) =>
        entry.menuItemId === menuItemId ? sum + entry.quantity : sum,
      0,
    );

  const getCartCustomizationForMenuItem = (menuItemId: string) => {
    const matching = items.filter((entry) => entry.menuItemId === menuItemId);
    const addonCounts: Record<string, number> = {};
    let notes = "";
    let spiceLevel: string | undefined;
    let comboSelections: Record<string, string> | undefined;
    for (const entry of matching) {
      if (!notes && entry.notes) notes = entry.notes;
      if (!spiceLevel && entry.spiceLevel) spiceLevel = entry.spiceLevel;
      if (!comboSelections && entry.comboSelections) {
        comboSelections = entry.comboSelections;
      }
      for (const label of entry.addons ?? []) {
        addonCounts[label] = (addonCounts[label] ?? 0) + entry.quantity;
      }
    }
    return {
      quantity: getCartQuantityForMenuItem(menuItemId),
      addonCounts,
      comboSelections,
      activeAddonKinds: Object.keys(addonCounts).length,
      notes,
      spiceLevel,
    };
  };

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (categoryTabs.length === 0) return;
    let nextIndex: number;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % categoryTabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + categoryTabs.length) % categoryTabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = categoryTabs.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    setActiveCategoryId(categoryTabs[nextIndex].id);
  };

  const trackActiveOrderLink = activeTrackTarget ? (
    <Link
      to="/order/$orderId"
      params={{ orderId: activeTrackTarget.orderId }}
      search={
        activeTrackTarget.trackingToken
          ? { token: activeTrackTarget.trackingToken }
          : {}
      }
      aria-label="Track order"
      data-testid="customer-track-order"
      className="urqr-focus relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--urqr-success-border)] bg-[var(--urqr-success-bg)] text-[var(--urqr-on-success-container)] transition-colors hover:bg-[var(--urqr-success-bg)]/80"
    >
      <OrderTrackerIcon size={18} />
      <span
        aria-hidden="true"
        className="absolute -right-1 -top-1 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--urqr-on-success-container)] px-1 text-[11px] font-semibold text-white"
      >
        {activeTrackTarget.count}
      </span>
    </Link>
  ) : null;

  return (
    <div className="h-dvh w-full overflow-hidden bg-[var(--urqr-bg)] text-[var(--urqr-text)] antialiased">
      <div
        data-testid="customer-menu-page"
        className="relative mx-auto flex h-dvh w-full max-w-[var(--urqr-shell-max-width)] flex-col overflow-hidden overflow-x-hidden bg-[var(--urqr-bg)]"
      >
        <a
          href="#main-content"
          className="urqr-visually-hidden rounded bg-[var(--urqr-primary)] px-3 py-2 text-sm font-medium text-[var(--urqr-on-primary)]"
        >
          Skip to content
        </a>

        <div className="urqr-visually-hidden" aria-live="polite" role="status">
          {totals.itemCount === 0
            ? "Cart is currently empty."
            : `Cart updated: ${totals.itemCount} ${totals.itemCount === 1 ? "dish" : "dishes"} selected.`}
        </div>

        {/* Clean Single-Row Hospitality Header: Full Hotel Name + Seat Subtitle on left, Language + Call Waiter on right */}
        <header className="z-20 flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--urqr-border)] bg-[var(--urqr-surface-alt)] px-2.5 py-2 min-[360px]:gap-2 min-[360px]:px-3.5 min-[360px]:py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
            {hotelCode === CHAIR_ROUTE_SENTINEL ? (
              <Link
                to="/c/$chairCode/welcome"
                params={{ chairCode: tableCode }}
                search={qrToken ? { t: qrToken } : {}}
                aria-label="Back to welcome"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#5C3D26] text-white shadow-2xs transition-colors hover:bg-[#49301D] min-[390px]:h-9 min-[390px]:w-9"
              >
                <Leaf className="h-4 w-4 min-[390px]:h-4.5 min-[390px]:w-4.5" aria-hidden="true" />
              </Link>
            ) : (
              <Link
                to="/h/$hotelCode/t/$tableCode/welcome"
                params={{ hotelCode, tableCode }}
                aria-label="Back to welcome"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#5C3D26] text-white shadow-2xs transition-colors hover:bg-[#49301D] min-[390px]:h-9 min-[390px]:w-9"
              >
                <Leaf className="h-4 w-4 min-[390px]:h-4.5 min-[390px]:w-4.5" aria-hidden="true" />
              </Link>
            )}
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="block truncate whitespace-nowrap font-[var(--urqr-font-display)] text-[13px] font-bold leading-tight text-[#3B2A1E] min-[390px]:text-[14.5px]">
                {menu?.hotelName ?? (hotelCode === CHAIR_ROUTE_SENTINEL ? "URQR" : hotelCode)}
              </span>
              <span className="truncate text-[11px] font-semibold leading-tight text-[#7A6A5A]">
                {formatCustomerSeatLabel({
                  hotelCode,
                  tableCode,
                  tableLabel: menu?.tableLabel,
                })}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 min-[360px]:gap-1.5">
            {menu?.multilingualEnabled && (menu.enabledLocales?.length ?? 0) > 1 ? (
              <div ref={langMenuRef} className="relative shrink-0">
                <button
                  type="button"
                  data-testid="customer-lang-switcher"
                  aria-label="Switch menu language"
                  aria-haspopup="menu"
                  aria-expanded={isLangMenuOpen}
                  onClick={() => setIsLangMenuOpen((open) => !open)}
                  className="urqr-focus inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-[#D8C9B0] bg-[#FFFDF8] px-2 text-[11px] font-bold text-[#3B2A1E] shadow-2xs transition hover:border-[#8B5E3C] min-[390px]:h-9"
                >
                  <Languages className="h-3.5 w-3.5 text-[#8B5E3C]" aria-hidden="true" />
                  <span>
                    {(menu.activeLocale ?? guestLocale ?? "en").trim().slice(0, 2).toUpperCase() || "EN"}
                  </span>
                  <ChevronDown className="h-3 w-3 text-[#7A6A5A]" aria-hidden="true" />
                </button>

                {isLangMenuOpen ? (
                  <div
                    role="menu"
                    aria-label="Menu languages"
                    className="absolute right-0 top-full z-50 mt-1.5 w-[156px] rounded-xl border border-[#E4D8C3] bg-[#FFFDF8] p-1 shadow-xl"
                  >
                    {(menu.enabledLocales ?? ["en"]).map((loc) => {
                      const active = (menu.activeLocale ?? guestLocale) === loc;
                      const label =
                        loc === "hi"
                          ? "हिन्दी (Hindi)"
                          : loc === "kn"
                            ? "ಕನ್ನಡ (Kannada)"
                            : loc === "ta"
                              ? "தமிழ் (Tamil)"
                              : "English (EN)";
                      return (
                        <button
                          key={loc}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          data-testid={`lang-btn-${loc}`}
                          onClick={() => {
                            setGuestLocale(loc);
                            setIsLangMenuOpen(false);
                          }}
                          className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] font-semibold transition ${
                            active
                              ? "bg-[#5C3D26] text-white"
                              : "text-[#3B2A1E] hover:bg-[#FAF3E6]"
                          }`}
                        >
                          <span>{label}</span>
                          {active ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}

            {hotelCode === CHAIR_ROUTE_SENTINEL ? (
              <Link
                to="/c/$chairCode/assistance"
                params={{ chairCode: tableCode }}
                search={qrToken ? { t: qrToken } : {}}
                aria-label="Call waiter"
                title="Call waiter"
                data-testid="customer-call-waiter"
                className="urqr-focus inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E4D8C3] bg-[#FFFDF8] text-[#5C3D26] shadow-2xs transition-colors hover:bg-[#FAF3E6] min-[390px]:h-9 min-[390px]:w-9"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
              </Link>
            ) : (
              <Link
                to="/h/$hotelCode/t/$tableCode/assistance"
                params={{ hotelCode, tableCode }}
                search={qrToken ? { qr_token: qrToken } : {}}
                aria-label="Call waiter"
                title="Call waiter"
                data-testid="customer-call-waiter"
                className="urqr-focus inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E4D8C3] bg-[#FFFDF8] text-[#5C3D26] shadow-2xs transition-colors hover:bg-[#FAF3E6] min-[390px]:h-9 min-[390px]:w-9"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
              </Link>
            )}
          </div>
        </header>

        {!isOnline ? (
          <div
            role="status"
            data-testid="offline-banner"
            className="flex shrink-0 items-center gap-2 border-b border-[var(--urqr-warning-border)] bg-[var(--urqr-warning-bg)] px-4 py-2 text-xs font-medium text-[var(--urqr-warning)]"
          >
            <OfflineBufferedIcon size={16} className="shrink-0" />
            <span>
              You are offline. Viewing cached menu; reconnect to place an order.
            </span>
          </div>
        ) : null}

        {/* Main Mobile Content */}
        <main
          id="main-content"
          tabIndex={-1}
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain bg-[var(--urqr-bg)] px-2.5 pb-5 pt-3 min-[360px]:px-3.5 [&>*]:shrink-0"
        >
          <h1 className="urqr-visually-hidden">Restaurant Menu</h1>

          {isLoading ? <MenuSkeleton /> : null}

          {isError && !menu ? (
            <ErrorRecoveryState
              title={!isOnline ? "You're offline" : "Couldn't load menu"}
              message={
                isCustomerApiError(error)
                  ? error.message
                  : "Unable to fetch the menu right now. Please try again."
              }
              isOffline={!isOnline}
              onRetry={() => {
                void refetch();
              }}
            />
          ) : null}

          {menu ? (
            <>
              {menu.vacatePending ? (
                <ChairOccupiedDialog
                  chairCode={hotelCode === CHAIR_ROUTE_SENTINEL ? tableCode : null}
                  message="Chair is occupied, please move to another chair."
                  splitAccess={splitAccess}
                  onJoinSplitPay={
                    splitAccess?.splitAvailable && splitAccess.splitJoinToken
                      ? () => {
                          void navigate({
                            to: "/c/$chairCode/split",
                            params: { chairCode: tableCode },
                            search: {
                              ...(qrToken ? { t: qrToken } : {}),
                              st: splitAccess.splitJoinToken!,
                            },
                          });
                        }
                      : undefined
                  }
                />
              ) : null}
              {/* Search, Filter, Track Order & Cart Row */}
              <section aria-label="Filter menu items" className="flex flex-col gap-2">
                <div role="search">
                  <form
                    onSubmit={(event) => event.preventDefault()}
                    className="flex items-center gap-1.5"
                  >
                    <div className="relative min-w-0 flex-1">
                      <label htmlFor="customer-menu-search" className="urqr-visually-hidden">
                        Search dishes
                      </label>
                      <QuickSearchIcon
                        size={16}
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--urqr-text-muted)]"
                      />
                      <input
                        id="customer-menu-search"
                        name="q"
                        type="search"
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        placeholder={uiCopy.searchPlaceholder}
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        className="h-[40px] w-full rounded-[12px] border border-[#E4D8C3] bg-[#FFFDF8] pl-9 pr-8 text-[13.5px] leading-[20px] text-[#3B2A1E] placeholder:text-[#8C7D6E] focus:border-[#8B5E3C] focus:outline-none focus:ring-1 focus:ring-[#8B5E3C]"
                      />
                      {searchQuery ? (
                        <button
                          type="button"
                          aria-label="Clear search"
                          onClick={() => setSearchQuery("")}
                          className="urqr-focus absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[var(--urqr-text-muted)] hover:bg-[var(--urqr-surface-alt)]"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>

                    <div ref={foodFilterRef} className="relative shrink-0">
  {(() => {
    const activeExtraFilterCount =
      excludedAllergens.length + (mildOnly ? 1 : 0);
    const hasAnyFilter = foodFilter !== "all" || activeExtraFilterCount > 0;
    return (
  <button
    type="button"
    aria-label="Food filter"
    aria-haspopup="menu"
    aria-expanded={isFoodFilterOpen}
    aria-controls="customer-food-filter-menu"
    onClick={() => setIsFoodFilterOpen((open) => !open)}
    className={`urqr-focus relative inline-flex h-[40px] w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-[12px] border transition-colors ${
      foodFilter === "veg"
        ? "border-[var(--urqr-veg)] bg-[var(--urqr-veg-bg)] text-[var(--urqr-veg)]"
        : foodFilter === "non-veg"
          ? "border-[var(--urqr-nonveg)] bg-[var(--urqr-nonveg-bg)] text-[var(--urqr-nonveg)]"
          : hasAnyFilter
            ? "border-[#5C3D26] bg-[#FAF3E6] text-[#5C3D26]"
            : "border-[#E4D8C3] bg-[#FFFDF8] text-[#5C3D26] hover:bg-[#FAF3E6]"
    }`}
  >
    {foodFilter === "all" ? (
      <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
    ) : (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <rect
          x="3"
          y="3"
          width="18"
          height="18"
          rx="4"
          stroke="currentColor"
          strokeWidth="2"
        />
        <circle cx="12" cy="12" r="4.5" fill="currentColor" />
      </svg>
    )}
    {activeExtraFilterCount > 0 ? (
      <span
        aria-hidden="true"
        className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#5C3D26] px-1 text-[9.5px] font-bold text-white"
      >
        {activeExtraFilterCount}
      </span>
    ) : null}
  </button>
    );
  })()}

  {isFoodFilterOpen ? (
    <div
      id="customer-food-filter-menu"
      role="menu"
      aria-label="Filter dishes"
      className="absolute right-0 top-full z-50 mt-2 w-[232px] rounded-[14px] border border-[#E4D8C3] bg-[#FFFDF8] p-2.5 shadow-xl"
    >
      <div className="mb-1.5 flex items-center justify-between px-1">
        <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#7A6A5A]">
          {uiCopy.dietaryPreference}
        </span>
        {foodFilter !== "all" || excludedAllergens.length > 0 || mildOnly ? (
          <button
            type="button"
            onClick={() => {
              setFoodFilter("all");
              setExcludedAllergens([]);
              setMildOnly(false);
            }}
            className="cursor-pointer text-[10.5px] font-bold text-[#8B5E3C] hover:underline"
          >
            {uiCopy.reset}
          </button>
        ) : null}
      </div>

      {([
        { value: "all", label: uiCopy.allCategory },
        { value: "veg", label: uiCopy.veg },
        { value: "egg", label: uiCopy.egg },
        { value: "jain", label: uiCopy.jain },
        { value: "non-veg", label: uiCopy.nonVeg },
      ] as const).map((option) => {
        const selected = foodFilter === option.value;

        const indicatorColor =
          option.value === "veg"
            ? "border-[var(--urqr-veg)] text-[var(--urqr-veg)]"
            : option.value === "non-veg"
              ? "border-[var(--urqr-nonveg)] text-[var(--urqr-nonveg)]"
              : "border-[var(--urqr-primary)] text-[var(--urqr-primary)]";

        return (
          <button
            key={option.value}
            type="button"
            role="menuitemradio"
            aria-checked={selected}
            onClick={() => {
              setFoodFilter(option.value);
              if (option.value === "all") {
                setExcludedAllergens([]);
                setMildOnly(false);
              }
              setIsFoodFilterOpen(false);
            }}
            className={`flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left text-xs transition-colors ${
              selected
                ? "bg-[#FAF3E6] font-semibold text-[#3B2A1E]"
                : "text-[#5E4F42] hover:bg-[#FAF3E6]/70"
            }`}
          >
            <span
              className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border ${indicatorColor}`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  option.value === "all"
                    ? "bg-[var(--urqr-primary)]"
                    : option.value === "veg"
                      ? "bg-[var(--urqr-veg)]"
                      : "bg-[var(--urqr-nonveg)]"
                }`}
              />
            </span>

            <span className="flex-1">{option.label}</span>

            {selected ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-[#5C3D26]" aria-hidden="true" />
            ) : null}
          </button>
        );
      })}

      {foodFilter !== "all" ? (
        <>
          <div className="my-2 border-t border-[#E4D8C3]" />

          <p className="mb-1.5 px-1 text-[10.5px] font-bold uppercase tracking-wider text-[#7A6A5A]">
            {uiCopy.allergensAndSpice}
          </p>
          <div className="flex flex-wrap gap-1.5 px-0.5">
            {[
              { code: "GLUTEN", label: uiCopy.glutenFree },
              { code: "DAIRY", label: uiCopy.dairyFree },
              { code: "NUTS", label: uiCopy.nutFree },
            ].map((al) => {
              const active = excludedAllergens.includes(al.code);
              return (
                <button
                  key={al.code}
                  type="button"
                  onClick={() =>
                    setExcludedAllergens((prev) =>
                      prev.includes(al.code)
                        ? prev.filter((x) => x !== al.code)
                        : [...prev, al.code],
                    )
                  }
                  className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    active
                      ? "border-[#3F6B3A] bg-[#EEF6EC] text-[#3F6B3A]"
                      : "border-[#E4D8C3] bg-white text-[#5E4F42] hover:bg-[#FAF3E6]"
                  }`}
                >
                  {al.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMildOnly((v) => !v)}
              className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                mildOnly
                  ? "border-[#3F6B3A] bg-[#EEF6EC] text-[#3F6B3A]"
                  : "border-[#E4D8C3] bg-white text-[#5E4F42] hover:bg-[#FAF3E6]"
              }`}
            >
              {uiCopy.mildOnly}
            </button>
          </div>
        </>
      ) : null}
    </div>
  ) : null}
</div>

                    {trackActiveOrderLink}

                    <Link
                      to="/cart"
                      aria-label="View cart items"
                      title="View cart items"
                      className="urqr-focus relative inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-[12px] border border-[#E4D8C3] bg-[#FFFDF8] text-[#5C3D26] shadow-2xs transition-colors hover:bg-[#FAF3E6]"
                    >
                      <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                      {totals.itemCount > 0 ? (
                        <span
                          role="status"
                          className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#B91C1C] px-1 text-[10px] font-bold text-white"
                        >
                          {totals.itemCount}
                        </span>
                      ) : null}
                    </Link>
                  </form>
                </div>

                {/* Contextual Allergen & Spice Strip: shown when guest picks a Diet filter or Allergen/Spice preference inside Filter menu */}
                {foodFilter !== "all" || excludedAllergens.length > 0 || mildOnly ? (
                  <div
                    data-testid="active-allergen-filter-strip"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setFoodFilter("all");
                        setExcludedAllergens([]);
                        setMildOnly(false);
                      }}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[#5C3D26] bg-[#5C3D26] px-2.5 py-1 text-[11px] font-bold text-white"
                    >
                      <span>
                        {foodFilter === "veg"
                          ? "Veg"
                          : foodFilter === "non-veg"
                            ? "Non-Veg"
                            : foodFilter === "egg"
                              ? "Egg"
                              : foodFilter === "jain"
                                ? "Jain"
                                : "All"}
                      </span>
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                    {[
                      { code: "GLUTEN", label: "Gluten-Free" },
                      { code: "DAIRY", label: "Dairy-Free" },
                      { code: "NUTS", label: "Nut-Free" },
                    ].map((al) => {
                      const active = excludedAllergens.includes(al.code);
                      return (
                        <button
                          key={al.code}
                          type="button"
                          onClick={() =>
                            setExcludedAllergens((prev) =>
                              prev.includes(al.code)
                                ? prev.filter((x) => x !== al.code)
                                : [...prev, al.code],
                            )
                          }
                          className={`shrink-0 cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                            active
                              ? "border-[#3F6B3A] bg-[#EEF6EC] text-[#3F6B3A]"
                              : "border-[#E4D8C3] bg-[#FFFDF8] text-[#5E4F42] hover:bg-[#FAF3E6]"
                          }`}
                        >
                          {al.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setMildOnly((v) => !v)}
                      className={`shrink-0 cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                        mildOnly
                          ? "border-[#3F6B3A] bg-[#EEF6EC] text-[#3F6B3A]"
                          : "border-[#E4D8C3] bg-[#FFFDF8] text-[#5E4F42] hover:bg-[#FAF3E6]"
                      }`}
                    >
                      Mild Only
                    </button>
                  </div>
                ) : null}

                {/* Category Pills Row (compact content-width pills with unclipped 4-side borders across all mobile widths) */}
                <div
                  role="tablist"
                  aria-label="Menu categories"
                  className="urqr-no-scrollbar -mx-0.5 flex shrink-0 items-center gap-1.5 overflow-x-auto px-1 py-1"
                >
                  {categoryTabs.map((category, index) => {
                    const selected = activeCategoryId === category.id;
                    const lowerName = category.name.toLowerCase();
                    const CategoryIcon =
                      category.id === "all"
                        ? LayoutGrid
                        : /combo|कॉम्बो|ಕಾಂಬೋ|காம்போ/.test(lowerName)
                          ? Layers
                          : /starter|स्टार्टर|ಸ್ಟಾರ್ಟರ್|தொடக்க/.test(lowerName)
                            ? Flame
                            : /main|मुख्य|ಮುಖ್ಯ|பிரதான/.test(lowerName)
                              ? UtensilsCrossed
                              : /beverage|drink|पेय|ಪಾನೀಯ|பான/.test(lowerName)
                                ? CupSoda
                                : /dessert|sweet|मिठाई|ಸಿಹಿ|இனிப்பு/.test(lowerName)
                                  ? CakeSlice
                                  : Utensils;
                    return (
                      <button
                        key={category.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => {
                          setActiveCategoryId(category.id);
                          setOffersOnly(false);
                        }}
                        onKeyDown={(event) => handleTabKeyDown(event, index)}
                        className={`urqr-focus inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[11.5px] font-bold leading-none transition ${
                          selected
                            ? "border-[1.5px] border-[#5C3D26] bg-[#5C3D26] text-white shadow-2xs"
                            : "border border-[#DFCFB8] bg-[#FFFDF8] text-[#5E4F42] hover:border-[#8B5E3C] hover:text-[#3B2A1E]"
                        }`}
                      >
                        <CategoryIcon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            selected ? "text-white" : "text-[#8B5E3C]"
                          }`}
                          aria-hidden="true"
                        />
                        <span>{category.name}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Live Happy Hour / Active Offer Spotlight Banner */}
                {(() => {
                  if (menu?.combosHappyHourEnabled === false) return null;
                  const activeHappyHourItem = menu?.items.find(
                    (it) => it.promo?.promoApplied && it.promo.promoSource === "HAPPY_HOUR",
                  );
                  const activeComboItem = menu?.items.find(
                    (it) => it.promo?.promoApplied && it.promo.isCombo,
                  );
                  const spotlight = activeHappyHourItem ?? activeComboItem;
                  if (!spotlight?.promo) return null;
                  const endsLabel = spotlight.promo.happyHourEndsAt
                    ? formatHappyHourEndsAt(spotlight.promo.happyHourEndsAt, undefined, activeUiLocale)
                    : null;
                  return (
                    <button
                      type="button"
                      data-testid="menu-offer-banner"
                      onClick={() => {
                        setActiveCategoryId("all");
                        setOffersOnly((prev) => !prev);
                      }}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-[14px] border px-3.5 py-2.5 text-left transition ${
                        offersOnly
                          ? "border-[#87451F] bg-[#FDF1E1] shadow-xs"
                          : "border-[#F3D9A4] bg-[#FEF6E7]/90 hover:bg-[#FDF1E1]"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FDE6BF] text-[#B45309]">
                          <Zap className="h-4 w-4 fill-current" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[12.5px] font-extrabold text-[#3B2A1E]">
                            {spotlight.promo.promoSource === "HAPPY_HOUR"
                              ? uiCopy.happyHourLiveNow
                              : uiCopy.combosAndSpecialOffers}
                          </p>
                          <p className="truncate text-[11px] font-medium text-[#7A5B40]">
                            {localizePromoLabel(spotlight.promo.promoBadge, activeUiLocale) || spotlight.name}
                            {endsLabel ? ` · ${endsLabel}` : ""}
                            {offersOnly ? ` · ${uiCopy.showingOffersTapAll}` : ""}
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#8B5E3C]" aria-hidden="true" />
                    </button>
                  );
                })()}
              </section>

              {filteredItems.length === 0 ? (
                <EmptyState
                  title={uiCopy.noMatchingDishes}
                  description={uiCopy.noMatchingDishesDesc}
                  actionLabel={uiCopy.resetFilters}
                  onAction={() => {
                    setSearchQuery("");
                    setActiveCategoryId("all");
                    setFoodFilter("all");
                    setExcludedAllergens([]);
                    setMildOnly(false);
                    setOffersOnly(false);
                  }}
                />
              ) : (
                <ul
                  aria-label="Menu items"
                  className="grid grid-cols-2 items-stretch gap-2.5 sm:gap-3"
                >
                  {filteredItems.map((item) => {
                    const qtyInCart = getCartQuantityForMenuItem(item.id);
                    return (
                      <StitchMenuCard
                        key={item.id}
                        item={item}
                        qtyInCart={qtyInCart}
                        previousOrderQuantity={previousOrderQuantities.get(item.id) ?? 0}
                        allergenLabels={menu?.allergenLabels}
                        spiceLabels={menu?.spiceLabels}
                        locale={activeUiLocale}
                        onOpenDetail={(target) => {
                          const hasAvailableAddons = (target.addons ?? []).some(
                            (addon) => addon.available !== false,
                          );
                          const isCombo = Boolean(target.promo?.isCombo);
                          const requiresSpice = Boolean(target.spiceRequired);
                          const isOrderable =
                            target.available && (target.promo?.orderable ?? true);
                          if (!isOrderable) return;
                          if (hasAvailableAddons || isCombo || requiresSpice) {
                            const existingQty = getCartQuantityForMenuItem(target.id);
                            setSelectedMode(existingQty > 0 ? "edit" : "add");
                            setSelectedItem(target);
                          } else {
                            addItem(target, { quantity: 1 });
                          }
                        }}
                        onDecrement={(id) => decrementItem(id)}
                      />
                    );
                  })}
                </ul>
              )}
            </>
          ) : null}
        </main>

        {totals.itemCount > 0 ? (
          <footer className="z-20 shrink-0 border-t border-[var(--urqr-border)] bg-[var(--urqr-bg)]/95 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur-sm">
            <StitchStickyCartFooter
              itemCount={totals.itemCount}
              totalPaise={totals.totalPaise}
              previousOrdersTotalPaise={previousOrdersTotalPaise}
              locale={activeUiLocale}
            />
          </footer>
        ) : null}

        {(() => {
          const existing = selectedItem
            ? getCartCustomizationForMenuItem(selectedItem.id)
            : null;
          const isEdit =
            selectedMode === "edit" && Boolean(existing && existing.quantity > 0);
          return (
            <ItemDetailSheet
              item={selectedItem}
              initialQuantity={isEdit && existing ? existing.quantity : 1}
              initialAddonCounts={isEdit && existing ? existing.addonCounts : undefined}
              initialComboSelections={
                isEdit && existing ? existing.comboSelections : undefined
              }
              initialNotes={isEdit && existing ? existing.notes : ""}
              initialSpiceLevel={isEdit && existing ? existing.spiceLevel : undefined}
              allergenLabels={menu?.allergenLabels}
              spiceLabels={menu?.spiceLabels}
              crossContactDisclaimer={menu?.crossContactDisclaimer}
              submitLabel={isEdit ? uiCopy.update : uiCopy.add}
              onClose={() => setSelectedItem(null)}
              onAddToCart={(target, customization) => {
                addItem(target, customization);
              }}
              onReplaceInCart={
                isEdit
                  ? (target, entries) => {
                      replaceMenuItemLines(target, entries);
                    }
                  : undefined
              }
            />
          );
        })()}
      </div>
    </div>
  );
}
