import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Download, Plus, Printer, Upload, X } from "lucide-react";
import { DEFAULT_KITCHEN_STATIONS, type KitchenStation } from "@urqr/types";
import { UnselectedHotelPrompt } from "../components/UnselectedHotelPrompt";
import {
  ConfirmActionModal,
  type ConfirmActionRequest,
} from "../components/ConfirmActionModal";
import { ChairManagementSection } from "../components/operations/ChairManagementSection";
import { useModalFocusTrap } from "../lib/useModalFocusTrap";
import { useAutoDismissNotice } from "../lib/useAutoDismissNotice";
import {
  createMenuCategory,
  createMenuItem,
  fetchChairQrBatchStickers,
  formatAdminApiError,
  formatDeviceLastSeenAge,
  isDeviceStale,
  listAllMenuItems,
  listDevices,
  listKitchenStations,
  listMenuCategories,
  toggleMenuItemAvailability,
  updateMenuItem,
} from "../lib/adminApi";
import { validateMenuCsv, type ParsedMenuCsvRow } from "../lib/menuCsv";
import { adminQueryKeys } from "../lib/queryClient";
import {
  buildBatchQrSvgSheet,
  buildWifiQrPayload,
  buildQrMatrix,
  triggerFileDownload,
  type QrBatchManifest,
  type QrPrintLayout,
} from "../lib/qrSvg";
import { useAdminAuthStore } from "../stores/adminAuthStore";
import { ADMIN_COPY } from "../lib/adminCopy";

export function OperationsPage() {
  const hotelId = useAdminAuthStore((s) => s.hotelId);
  const hotelName =
    useAdminAuthStore((s) => s.activeHotelName) || "Grand Horizon Hotel";
  if (!hotelId) {
    return (
      <div data-testid="layer4-operations-page" className="flex flex-col gap-6">
        <UnselectedHotelPrompt layerLabel="Layer 4 · Operations, Tables & Devices" />
      </div>
    );
  }
  return <OperationsPageContent key={hotelId} hotelId={hotelId} hotelName={hotelName} />;
}

function QrBatchPrintCard({
  hotelName,
  label,
  code,
  qrValue,
  layout,
  wifi = false,
}: {
  hotelName: string;
  label: string;
  code: string;
  qrValue: string;
  layout: QrPrintLayout;
  wifi?: boolean;
}) {
  const matrix = buildQrMatrix(qrValue);
  const matrixSize = matrix.length || 21;
  const qrViewSize = matrixSize + 8;
  const qrSize = layout === "sticker" ? 126 : layout === "tent" ? 168 : 220;
  const panel = (side: "front" | "reverse") => (
    <div
      key={side}
      data-testid={wifi ? `wifi-panel-${side}` : undefined}
      className={`urqr-qr-print-panel urqr-qr-print-panel-${side} flex flex-col items-center justify-center text-center gap-2 ${side === "reverse" ? "urqr-qr-reverse" : ""}`}
    >
      <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--urqr-primary)]">{hotelName}</p>
      <p className="text-sm font-bold">{label} ({code})</p>
      <svg
        width={qrSize}
        height={qrSize}
        viewBox={`0 0 ${qrViewSize} ${qrViewSize}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={wifi ? "Local Wi-Fi QR code" : `QR code for ${code}`}
      >
        <rect width={qrViewSize} height={qrViewSize} fill="#FFFFFF" />
        {matrix.map((row, r) => row.map((filled, c) => filled ? (
          <rect key={`${r}-${c}`} x={c + 4} y={r + 4} width="1" height="1" fill="#3B2A1E" />
        ) : null))}
      </svg>
    </div>
  );

  return layout === "sticker" ? (
    <>
      {panel("front")}
      <span className="urqr-qr-cut-label">Cut guide · 60 × 72.5 mm</span>
    </>
  ) : (
    <div className={`urqr-qr-two-sided urqr-qr-two-sided-${layout}`}>
      {panel("front")}
      {panel("reverse")}
      <span className="urqr-qr-fold-label">Fold guide at center</span>
      <span className="urqr-qr-cut-label">Cut outer guide · {layout === "tent" ? "125 × 87.5 mm" : "180 × 140 mm"} flat</span>
    </div>
  );
}

function OperationsPageContent({
  hotelId,
  hotelName,
}: {
  hotelId: string;
  hotelName: string;
}) {
  const queryClient = useQueryClient();

  const categoriesQuery = useQuery({
    queryKey: adminQueryKeys.categories(hotelId),
    queryFn: listMenuCategories,
  });

  const menuQuery = useQuery({
    queryKey: adminQueryKeys.menuItems(hotelId),
    queryFn: listAllMenuItems,
  });

  const devicesQuery = useQuery({
    queryKey: adminQueryKeys.devices(hotelId),
    queryFn: listDevices,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const stationsQuery = useQuery({
    queryKey: adminQueryKeys.kitchenStations(hotelId, false),
    queryFn: () => listKitchenStations(false),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });

  const stationOptions = useMemo(() => {
    const activeCodes = (stationsQuery.data ?? [])
      .filter((station) => station.active && station.includedInPlan)
      .map((station) => station.code);
    return activeCodes.length > 0
      ? Array.from(new Set(["ALL", ...activeCodes]))
      : stationsQuery.data == null ? [...DEFAULT_KITCHEN_STATIONS] : ["ALL"];
  }, [stationsQuery.data]);
  const stationSelectOptions = useMemo(() => {
    const configured = stationsQuery.data;
    const activeStations = configured?.filter((station) => station.active || !station.includedInPlan) ?? [];
    const selectableStations = configured == null
      ? stationOptions.filter((code) => code !== "ALL").map((code) => ({ code, disabled: true }))
      : activeStations.map((station) => ({
          code: station.code,
          disabled: !station.includedInPlan,
        }));
    return [
      { code: "ALL", disabled: false },
      ...selectableStations,
    ];
  }, [stationOptions, stationsQuery.data]);

  const stationOptionsFor = (currentCode: string) => (
    stationSelectOptions.some((station) => station.code === currentCode)
      ? stationSelectOptions
      : [...stationSelectOptions, { code: currentCode, disabled: true }]
  );

  const knownStationCodes = useMemo(
    () => new Set(stationOptions),
    [stationOptions],
  );

  const isManager = useAdminAuthStore((s) => s.isManager());
  const isPropertyAdmin = useAdminAuthStore((s) => s.isPropertyAdmin());
  const isPlatformAdmin = useAdminAuthStore((s) => s.isPlatformAdmin());
  const canManageChairs = isManager || isPropertyAdmin || isPlatformAdmin;
  const [csvText, setCsvText] = useState("");
  const [csvNotice, setCsvNotice] = useState<string | null>(null);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [categoryNotice, setCategoryNotice] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchExportNotice, setBatchExportNotice] = useState<string | null>(null);
  const [qrPrintLayout, setQrPrintLayout] = useState<QrPrintLayout>("sticker");
  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiSecurity, setWifiSecurity] = useState<"WPA" | "WEP" | "nopass">("WPA");
  const [wifiPassword, setWifiPassword] = useState("");
  const [lastQrManifest, setLastQrManifest] = useState<QrBatchManifest | null>(null);
  useAutoDismissNotice(csvNotice, () => setCsvNotice(null));
  useAutoDismissNotice(
    categoryNotice?.kind === "success" ? categoryNotice.text : null,
    () => setCategoryNotice(null),
  );
  useAutoDismissNotice(batchExportNotice, () => setBatchExportNotice(null));
  const [pendingConfirm, setPendingConfirm] =
    useState<ConfirmActionRequest | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const batchModalRef = useRef<HTMLDivElement>(null);

  useModalFocusTrap(batchModalOpen, batchModalRef, () => {
    setWifiSsid("");
    setWifiSecurity("WPA");
    setWifiPassword("");
    setBatchModalOpen(false);
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const qrBatchQuery = useQuery({
    queryKey: adminQueryKeys.qrBatch(hotelId),
    enabled: batchModalOpen,
    queryFn: () => fetchChairQrBatchStickers(),
  });

  const batchSnapshot = batchModalOpen && !qrBatchQuery.isError
    ? qrBatchQuery.data ?? null
    : null;
  const batchStickers = batchSnapshot?.included ?? [];
  const wifiPayload = useMemo(
    () => buildWifiQrPayload({ ssid: wifiSsid, security: wifiSecurity, password: wifiPassword }),
    [wifiPassword, wifiSecurity, wifiSsid],
  );
  const closeBatchStickerSheet = () => {
    setWifiSsid("");
    setWifiSecurity("WPA");
    setWifiPassword("");
    setBatchModalOpen(false);
  };

  const currentManifestDiff = useMemo(() => {
    if (!lastQrManifest || !batchSnapshot) return null;
    const previous = new Map(lastQrManifest.chairs.map((chair) => [chair.tableCode, chair.revision]));
    const currentIncluded = new Map(batchSnapshot.included.map((chair) => [chair.tableCode, chair.revision ?? null]));
    const currentExcluded = new Map(batchSnapshot.excluded.map((chair) => [chair.tableCode, chair]));
    const added = [...currentIncluded.keys()].filter((code) => !previous.has(code));
    const changed = [...previous].filter(([code, revision]) =>
      currentIncluded.has(code) && currentIncluded.get(code) !== revision,
    ).map(([code]) => code);
    const unavailable = [...previous.keys()].filter((code) => currentExcluded.has(code));
    const missing = [...previous.keys()].filter((code) => !currentIncluded.has(code) && !currentExcluded.has(code));
    return {
      added,
      changed,
      unavailable,
      missing,
      hasChanges: added.length + changed.length + unavailable.length + missing.length > 0,
    };
  }, [batchSnapshot, lastQrManifest]);

  const knownCategoryIds = useMemo(
    () => new Set((categoriesQuery.data ?? []).map((cat) => cat.id)),
    [categoriesQuery.data],
  );

  const csvValidation = useMemo(
    () => validateMenuCsv(csvText, knownCategoryIds, knownStationCodes),
    [csvText, knownCategoryIds, knownStationCodes],
  );

  const toggle86Mutation = useMutation({
    mutationFn: ({ id, available }: { id: string; available: boolean }) =>
      toggleMenuItemAvailability(id, available),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: adminQueryKeys.menuItems(hotelId),
      });
    },
  });

  const updateStationMutation = useMutation({
    mutationFn: ({
      item,
      station,
    }: {
      item: NonNullable<typeof menuQuery.data>[number];
      station: KitchenStation;
    }) =>
      updateMenuItem(item.id, {
        categoryId: item.categoryId,
        name: item.name,
        price: item.price,
        discountPercent: item.discountPercent,
        cgstRate: item.cgstRate,
        sgstRate: item.sgstRate,
        vatRate: item.vatRate,
        kitchenStation: station,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: adminQueryKeys.menuItems(hotelId),
      });
    },
  });

  const bulkCsvMutation = useMutation({
    mutationFn: async (rows: ParsedMenuCsvRow[]) => {
      let imported = 0;
      for (const row of rows) {
        await createMenuItem({
          categoryId: row.categoryId,
          name: row.name,
          price: row.price,
          cgstRate: row.cgstRate,
          sgstRate: row.sgstRate,
          vatRate: 0,
          kitchenStation: row.kitchenStation,
        });
        imported += 1;
      }
      return imported;
    },
    onSuccess: (count) => {
      setCsvText("");
      setCsvNotice(`Imported ${count} menu item(s) successfully.`);
      void queryClient.invalidateQueries({
        queryKey: adminQueryKeys.menuItems(hotelId),
      });
    },
    onError: () => {
      setCsvNotice("CSV import failed. Verify category IDs and item names.");
    },
  });

  const createCategoryMutation = useMutation({
    mutationFn: (name: string) => createMenuCategory({ name }),
    onSuccess: (created) => {
      setNewCategoryName("");
      setCategoryNotice({
        kind: "success",
        text: `Created category "${created.name}" (${created.id}).`,
      });
      void queryClient.invalidateQueries({
        queryKey: adminQueryKeys.categories(hotelId),
      });
    },
    onError: (err) => {
      setCategoryNotice({
        kind: "error",
        text: formatAdminApiError(err, "Failed to create category."),
      });
    },
  });

  const openBatchStickerSheet = () => {
    setBatchExportNotice(null);
    setWifiSsid("");
    setWifiSecurity("WPA");
    setWifiPassword("");
    setBatchModalOpen(true);
    void queryClient.invalidateQueries({
      queryKey: adminQueryKeys.qrBatch(hotelId),
    });
  };

  const handleCsvFileUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    void file.text().then((content) => setCsvText(content));
  };

  const handleDownloadSvgSheet = () => {
    if (qrBatchQuery.isPending || !batchSnapshot || (batchStickers.length === 0 && !wifiPayload)) return;
    const manifest: QrBatchManifest = {
      exportedAt: new Date().toISOString(),
      chairs: batchStickers.map(({ tableCode, revision }) => ({ tableCode, revision: revision ?? null })),
    };
    setLastQrManifest(manifest);
    const svg = buildBatchQrSvgSheet(hotelName, batchStickers, qrPrintLayout, wifiPayload, manifest);
    triggerFileDownload(
      `urqr-qr-sheet-${hotelId.toLowerCase()}.svg`,
      svg,
      "image/svg+xml;charset=utf-8",
    );
    setBatchExportNotice(
      `Exported ${qrPrintLayout} sheet for ${batchStickers.length} chair(s)${wifiPayload ? " and a local Wi-Fi QR" : ""}.`,
    );
  };

  const handleExportPdfSheet = () => {
    if (qrBatchQuery.isPending || !batchSnapshot || (batchStickers.length === 0 && !wifiPayload)) return;
    const manifest: QrBatchManifest = {
      exportedAt: new Date().toISOString(),
      chairs: batchStickers.map(({ tableCode, revision }) => ({ tableCode, revision: revision ?? null })),
    };
    setLastQrManifest(manifest);
    setBatchExportNotice(
      `Prepared ${qrPrintLayout} PDF sheet for ${batchStickers.length} chair(s)${wifiPayload ? " and a local Wi-Fi QR" : ""}.`,
    );
    if (typeof window !== "undefined" && typeof window.print === "function") {
      window.setTimeout(() => window.print(), 0);
    }
  };

  const search = useAdminAuthStore((s) => s.globalSearch).trim().toLowerCase();
  const allMenuItems = menuQuery.data ?? [];
  const allDevices = (devicesQuery.data ?? []).filter(
    (d) => !d.hotelId || d.hotelId === hotelId,
  );
  const menuItems = search
    ? allMenuItems.filter(
        (item) =>
          item.name.toLowerCase().includes(search) ||
          (item.categoryName?.toLowerCase().includes(search) ?? false) ||
          item.categoryId.toLowerCase().includes(search) ||
          (item.kitchenStation?.toLowerCase().includes(search) ?? false),
      )
    : allMenuItems;
  const devices = search
    ? allDevices.filter(
        (d) =>
          d.label.toLowerCase().includes(search) ||
          d.deviceType.toLowerCase().includes(search),
      )
    : allDevices;
  const queryError = menuQuery.error ?? devicesQuery.error;

  return (
    <div data-testid="layer4-operations-page" className="flex flex-col gap-6">
      <header className="no-print flex flex-col gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--urqr-primary)]">
            Layer 4 · Operations, Tables &amp; Devices
          </p>
          <h1 className="text-2xl font-bold text-[var(--urqr-text)]">
            Menu Bulk CSV / Toggles, Table QR Batch &amp; Bridge Health
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="#l4-menu-section"
            className="h-8 px-3 rounded-full border border-[var(--urqr-border)] bg-[var(--urqr-surface)] hover:border-[var(--urqr-primary)] text-xs font-semibold text-[var(--urqr-text)] inline-flex items-center gap-1.5"
          >
            <span>Menu Toggles &amp; CSV</span>
            <span className="font-mono text-[11px] text-[var(--urqr-text-muted)]">
              ({menuItems.length})
            </span>
          </a>
          <a
            href="#l4-chairs-section"
            className="h-8 px-3 rounded-full border border-[var(--urqr-border)] bg-[var(--urqr-surface)] hover:border-[var(--urqr-primary)] text-xs font-semibold text-[var(--urqr-text)] inline-flex items-center gap-1.5"
          >
            <span>Dining Chairs &amp; QR</span>
          </a>
          <a
            href="#l4-devices-section"
            className="h-8 px-3 rounded-full border border-[var(--urqr-border)] bg-[var(--urqr-surface)] hover:border-[var(--urqr-primary)] text-xs font-semibold text-[var(--urqr-text)] inline-flex items-center gap-1.5"
          >
            <span>Device Health</span>
            <span className="font-mono text-[11px] text-[var(--urqr-text-muted)]">
              ({devices.length})
            </span>
          </a>
        </div>
      </header>

      {queryError && (
        <div
          role="alert"
          data-testid="operations-query-error-banner"
          className="no-print rounded-lg border border-[var(--urqr-error)]/30 bg-[var(--urqr-error-bg)] px-4 py-3 text-xs font-semibold text-[var(--urqr-error)]"
        >
          {formatAdminApiError(queryError, "Failed to load operations data.")}
        </div>
      )}

      {/* Menu Bulk CSV & Availability Toggles */}
      <section
        id="l4-menu-section"
        className="no-print scroll-mt-20 rounded-xl border border-[var(--urqr-border)] bg-[var(--urqr-surface)] p-5 flex flex-col gap-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-sm font-bold">{ADMIN_COPY.operations.menuTogglesImport}</h2>
          <span className="font-mono text-[11px] text-[var(--urqr-text-muted)]">
            Format: categoryId,name,price,cgstRate,sgstRate,kitchenStation
          </span>
        </div>

        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            setCategoryNotice(null);
            const trimmed = newCategoryName.trim();
            if (!trimmed) {
              setCategoryNotice({
                kind: "error",
                text: "Enter a category name.",
              });
              return;
            }
            createCategoryMutation.mutate(trimmed);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            aria-label="New menu category name"
            data-testid="create-category-input"
            value={newCategoryName}
            onChange={(e) => setNewCategoryName(e.target.value)}
            placeholder="New category name (e.g. Starters)"
            className="h-9 w-full sm:w-64 rounded-lg border border-[var(--urqr-border-strong)] bg-white px-3 text-xs"
          />
          <button
            type="submit"
            data-testid="create-category-btn"
            disabled={createCategoryMutation.isPending}
            className="h-9 px-3.5 rounded-lg border border-[var(--urqr-primary)] text-[var(--urqr-primary)] bg-white hover:bg-[var(--urqr-surface-alt)] text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{createCategoryMutation.isPending ? "Adding..." : "Add Category"}</span>
          </button>
          {categoryNotice && (
            <span
              role={categoryNotice.kind === "error" ? "alert" : "status"}
              data-testid="create-category-notice"
              className={`text-xs font-semibold ${
                categoryNotice.kind === "error"
                  ? "text-[var(--urqr-error)]"
                  : "text-[var(--urqr-success)]"
              }`}
            >
              {categoryNotice.text}
            </span>
          )}
        </form>

        {(categoriesQuery.data ?? []).length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--urqr-text-secondary)]">
            <span className="font-semibold">Available Category IDs:</span>
            {(categoriesQuery.data ?? []).map((cat) => (
              <span
                key={cat.id}
                className="rounded-md border border-[var(--urqr-border)] bg-[var(--urqr-surface-alt)] px-2 py-0.5 font-mono"
              >
                {cat.id} ({cat.name})
              </span>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-3">
          <textarea
            rows={3}
            aria-label={ADMIN_COPY.operations.csvInputAria}
            data-testid="menu-csv-textarea"
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={ADMIN_COPY.operations.csvPlaceholder}
            className="w-full rounded-lg border border-[var(--urqr-border-strong)] bg-white p-3 text-xs font-mono"
          />
          <div className="flex flex-wrap items-center justify-end gap-3">
            <label className="h-9 px-3.5 rounded-lg border border-[var(--urqr-border-strong)] bg-white hover:bg-[var(--urqr-surface-alt)] inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--urqr-primary)] cursor-pointer">
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{ADMIN_COPY.operations.loadCsv}</span>
              <input
                type="file"
                accept=".csv,text/csv"
                data-testid="menu-csv-file-input"
                onChange={handleCsvFileUpload}
                className="sr-only"
              />
            </label>
            <button
              type="button"
              data-testid="import-menu-csv-btn"
              disabled={
                bulkCsvMutation.isPending ||
                csvValidation.errors.length > 0 ||
                csvValidation.validRows.length === 0
              }
              onClick={() => bulkCsvMutation.mutate(csvValidation.validRows)}
              className="h-9 px-4 rounded-lg bg-[var(--urqr-primary)] disabled:opacity-50 text-white text-xs font-bold shrink-0 whitespace-nowrap cursor-pointer"
            >
              {bulkCsvMutation.isPending
                ? "Importing..."
                : `Import Menu CSV (${csvValidation.validRows.length})`}
            </button>
          </div>
        </div>

        {/* Client-side row-by-row CSV validation preview */}
        {csvText.trim().length > 0 && (
          <div
            data-testid="csv-validation-preview"
            className="rounded-lg border border-[var(--urqr-border)] bg-[var(--urqr-surface-alt)] p-3 text-xs flex flex-col gap-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[var(--urqr-text)]">
                CSV Pre-Upload Validation: {csvValidation.validRows.length} valid row(s),{" "}
                {csvValidation.errors.length} error(s)
              </span>
            </div>

            {csvValidation.errors.length > 0 && (
              <ul
                role="alert"
                data-testid="csv-validation-errors"
                className="rounded-lg border border-[var(--urqr-error)]/30 bg-[var(--urqr-error-bg)] px-3 py-2 text-[var(--urqr-error)] flex flex-col gap-1"
              >
                {csvValidation.errors.map((err) => (
                  <li key={err.lineNumber} className="font-mono font-semibold">
                    Line {err.lineNumber}: {err.messages.join("; ")}
                  </li>
                ))}
              </ul>
            )}

            {csvValidation.validRows.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[var(--urqr-text-secondary)] border-b border-[var(--urqr-border)]">
                    <tr>
                      <th className="py-1.5 pr-3">{ADMIN_COPY.operations.line}</th>
                      <th className="py-1.5 pr-3">{ADMIN_COPY.operations.category}</th>
                      <th className="py-1.5 pr-3">{ADMIN_COPY.operations.name}</th>
                      <th className="py-1.5 pr-3">{ADMIN_COPY.operations.price}</th>
                      <th className="py-1.5 pr-3">{ADMIN_COPY.operations.gst}</th>
                      <th className="py-1.5">{ADMIN_COPY.operations.station}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {csvValidation.validRows.slice(0, 5).map((row) => (
                      <tr key={row.lineNumber}>
                        <td className="py-1.5 pr-3 font-mono">{row.lineNumber}</td>
                        <td className="py-1.5 pr-3 font-mono">{row.categoryId}</td>
                        <td className="py-1.5 pr-3 font-semibold">{row.name}</td>
                        <td className="py-1.5 pr-3 font-mono">₹{row.price.toFixed(2)}</td>
                        <td className="py-1.5 pr-3 font-mono">
                          {row.cgstRate}%+{row.sgstRate}%
                        </td>
                        <td className="py-1.5 font-mono">{row.kitchenStation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {csvNotice && (
          <p
            role="status"
            data-testid="menu-csv-notice"
            className="text-xs font-semibold text-[var(--urqr-success)]"
          >
            {csvNotice}
          </p>
        )}

        <div className="max-h-[380px] overflow-y-auto overflow-x-auto no-scrollbar rounded-lg border border-[var(--urqr-border)]">
          <table className="w-full table-fixed text-left text-sm">
            <thead className="sticky top-0 z-10 bg-[var(--urqr-surface-alt)] text-[11px] uppercase tracking-wider text-[var(--urqr-text-secondary)] border-b border-[var(--urqr-border)]">
              <tr>
                <th className="w-[28%] px-3 py-2.5">{ADMIN_COPY.operations.dish}</th>
                <th className="w-[18%] px-3 py-2.5">Category ID</th>
                <th className="w-[14%] px-3 py-2.5">{ADMIN_COPY.operations.price}</th>
                <th className="w-[22%] px-3 py-2.5">{ADMIN_COPY.operations.kitchenStation}</th>
                <th className="w-[18%] px-3 py-2.5 text-right">{ADMIN_COPY.operations.availability}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--urqr-border)]">
              {menuItems.map((item) => (
                <tr key={item.id} data-testid={`menu-item-row-${item.id}`}>
                  <td className="px-3 py-2.5">
                    <p className="font-semibold">{item.name}</p>
                    <p className="text-[11px] text-[var(--urqr-text-muted)]">
                      {item.categoryName ?? item.categoryId}
                    </p>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-xs text-[var(--urqr-text-secondary)]">
                    {item.categoryId}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-xs">
                    ₹{item.price.toFixed(2)}
                  </td>
                  <td className="px-3 py-2.5">
                    <select
                      aria-label={`Station for ${item.name}`}
                      data-testid={`menu-station-${item.id}`}
                      value={item.kitchenStation ?? "ALL"}
                      onChange={(e) =>
                        updateStationMutation.mutate({
                          item,
                          station: e.target.value as KitchenStation,
                        })
                      }
                      className="h-8 rounded-lg border border-[var(--urqr-border-strong)] bg-white px-2 text-xs font-mono"
                    >
                      {stationOptionsFor(item.kitchenStation ?? "ALL").map((station) => (
                        <option key={station.code} value={station.code} disabled={station.disabled}>
                          {station.code}{station.disabled && station.code !== "ALL" ? " · Not in plan" : ""}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      data-testid={`toggle-86-${item.id}`}
                      onClick={() =>
                        setPendingConfirm({
                          title: item.available
                            ? `Mark "${item.name}" as Unavailable?`
                            : `Restore "${item.name}" to In Stock?`,
                          description: item.available
                            ? `Marking "${item.name}" as Unavailable will immediately hide it from customer QR ordering and POS/waiter menus.`
                            : `Restoring "${item.name}" to In Stock will make it orderable again across QR, POS, and waiter apps.`,
                          confirmLabel: item.available
                            ? "Mark Unavailable"
                            : "Restore In Stock",
                          variant: item.available ? "danger" : "success",
                          onConfirm: () =>
                            toggle86Mutation.mutate({
                              id: item.id,
                              available: !item.available,
                            }),
                        })
                      }
                      className={`h-8 min-w-[120px] px-3 rounded-full text-xs font-bold inline-flex items-center justify-center whitespace-nowrap cursor-pointer ${
                        item.available
                          ? "bg-[var(--urqr-success-bg)] text-[var(--urqr-success)]"
                          : "bg-[var(--urqr-error-bg)] text-[var(--urqr-error)]"
                      }`}
                    >
                      {item.available ? "In Stock" : "Unavailable"}
                    </button>
                  </td>
                </tr>
              ))}
              {menuItems.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-3 py-6 text-center text-xs text-[var(--urqr-text-muted)]"
                  >
                    No menu items configured for this hotel yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Dining Chairs, QR Rotation & Batch QR PDF/SVG Sheet */}
      <ChairManagementSection
        hotelId={hotelId}
        isManager={canManageChairs}
        search={search}
        onOpenBatchStickerSheet={openBatchStickerSheet}
      />

      {/* Device & urqr-bridge Health View */}
      <section
        id="l4-devices-section"
        className="no-print scroll-mt-20 rounded-xl border border-[var(--urqr-border)] bg-[var(--urqr-surface)] p-5 flex flex-col gap-3"
      >
        <h2 className="text-sm font-bold">{ADMIN_COPY.operations.deviceHealth}</h2>
        <div className="overflow-x-auto">
          <table
            data-testid="device-health-table"
            className="w-full text-left text-sm"
          >
            <thead className="bg-[var(--urqr-surface-alt)] text-[11px] uppercase tracking-wider text-[var(--urqr-text-secondary)] border-b border-[var(--urqr-border)]">
              <tr>
                <th className="px-3 py-2.5">{ADMIN_COPY.operations.terminal}</th>
                <th className="px-3 py-2.5">{ADMIN_COPY.operations.terminalType}</th>
                <th className="px-3 py-2.5">{ADMIN_COPY.operations.bridgeWebSocket}</th>
                <th className="px-3 py-2.5">{ADMIN_COPY.operations.lastSeen}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--urqr-border)]">
              {devices.map((device) => {
                const stale = isDeviceStale(device.lastSeenAt, nowMs);
                return (
                  <tr
                    key={device.id}
                    data-testid={`device-row-${device.id}`}
                    className={stale ? "bg-[var(--urqr-error-bg)]/45" : ""}
                  >
                    <td className="px-3 py-2.5 font-semibold">{device.label}</td>
                    <td className="px-3 py-2.5 font-mono text-xs">
                      {device.deviceType}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          device.bridgeOnline && !stale
                            ? "bg-[var(--urqr-success-bg)] text-[var(--urqr-success)]"
                            : "bg-[var(--urqr-error-bg)] text-[var(--urqr-error)]"
                        }`}
                      >
                        {device.bridgeOnline ? "ONLINE" : "OFFLINE"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[var(--urqr-text-muted)]">
                          {formatDeviceLastSeenAge(device.lastSeenAt, nowMs)}
                        </span>
                        {stale && (
                          <span
                            data-testid={`device-stale-badge-${device.id}`}
                            className="inline-flex items-center gap-1 rounded-full bg-[var(--urqr-error-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--urqr-error)]"
                          >
                            <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                            STALE (&gt; 2m)
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Batch Printable QR Sticker PDF/SVG Sheet Modal */}
      {batchModalOpen && createPortal(
        <div
          ref={batchModalRef}
          role="dialog"
          aria-modal="true"
          aria-label={ADMIN_COPY.operations.batchQr}
          data-testid="batch-qr-sheet-modal"
          className="urqr-qr-print-dialog fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="urqr-qr-print-sheet flex w-full max-w-4xl max-h-[90vh] flex-col overflow-hidden rounded-2xl border border-[var(--urqr-border)] bg-[var(--urqr-surface)] p-0 shadow-xl">
            <div className="no-print flex flex-none flex-wrap items-center justify-between gap-3 border-b border-[var(--urqr-border)] bg-[var(--urqr-surface)] px-6 py-4">
              <div>
                <h2 className="text-lg font-bold">
                  Batch QR Print Sheet
                </h2>
                <p className="text-xs text-[var(--urqr-text-secondary)]">
                  {batchStickers.length} included chair{batchStickers.length === 1 ? "" : "s"}; {batchSnapshot?.excluded.length ?? 0} excluded.
                </p>
              </div>
              <div className="flex items-center gap-2">
              <button
                  type="button"
                  data-testid="download-qr-svg-btn"
                  onClick={handleDownloadSvgSheet}
                disabled={qrBatchQuery.isFetching || !batchSnapshot || (batchStickers.length === 0 && !wifiPayload)}
                  className="h-9 px-3 rounded-lg border border-[var(--urqr-border)] bg-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{ADMIN_COPY.operations.downloadSvg}</span>
                </button>
                <button
                  type="button"
                  data-testid="export-qr-pdf-btn"
                  onClick={handleExportPdfSheet}
                  disabled={qrBatchQuery.isFetching || !batchSnapshot || (batchStickers.length === 0 && !wifiPayload)}
                  className="h-9 px-3 rounded-lg bg-[var(--urqr-primary)] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{ADMIN_COPY.operations.exportPdf}</span>
                </button>
                <button
                  type="button"
                  aria-label={ADMIN_COPY.operations.closeQrModal}
                  onClick={closeBatchStickerSheet}
                  className="p-1.5 rounded-lg hover:bg-[var(--urqr-surface-alt)] cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="urqr-qr-print-body min-h-0 flex-1 overflow-y-auto no-scrollbar px-6 pt-5 pb-6">
            {batchExportNotice && (
              <p
                role="status"
                data-testid="batch-qr-export-notice"
                className="no-print mb-4 rounded-lg bg-[var(--urqr-success-bg)] px-3 py-2 text-xs font-semibold text-[var(--urqr-success)]"
              >
                {batchExportNotice}
              </p>
            )}

            {qrBatchQuery.isFetching && (
              <p role="status" data-testid="batch-qr-loading" className="no-print py-8 text-center text-sm">
                Loading this property&apos;s chairs...
              </p>
            )}
            {qrBatchQuery.isError && (
              <p role="alert" data-testid="batch-qr-error" className="no-print rounded-lg bg-[var(--urqr-error-bg)] p-3 text-sm">
                {formatAdminApiError(qrBatchQuery.error, "Could not load chair QR codes.")}
              </p>
            )}

            {batchSnapshot && (
              <>
                <div className="no-print mb-4 grid gap-4 rounded-xl border border-[var(--urqr-border)] bg-white p-4 md:grid-cols-2">
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    Print layout
                    <select
                      data-testid="qr-print-layout"
                      value={qrPrintLayout}
                      onChange={(event) => setQrPrintLayout(event.target.value as QrPrintLayout)}
                      className="h-10 rounded-lg border border-[var(--urqr-border)] bg-white px-3 text-sm"
                    >
                      <option value="sticker">Sticker sheet · 60 × 72.5 mm each</option>
                      <option value="tent">Tent card · 125 × 87.5 mm flat</option>
                      <option value="standee">Standee · 180 × 140 mm flat</option>
                    </select>
                  </label>
                  <div className="rounded-lg bg-[var(--urqr-warning-bg)] p-3 text-xs">
                    Cut on solid outlines. Tent and standee reverse panels are rotated 180° for folding.
                    Print at 100% / actual size and disable “Fit to page”.
                  </div>
                </div>

                <section data-testid="local-wifi-qr-form" className="no-print mb-4 rounded-xl border border-[var(--urqr-border)] bg-white p-4">
                  <h3 className="text-sm font-bold">Optional local Wi-Fi QR</h3>
                  <p className="mb-3 mt-1 text-xs text-[var(--urqr-text-secondary)]">
                    Generated in this page only. The network password is not sent to the server or included as visible print text.
                  </p>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Network name
                      <input data-testid="wifi-ssid" value={wifiSsid} onChange={(event) => setWifiSsid(event.target.value)} autoComplete="off" className="h-10 rounded-lg border border-[var(--urqr-border)] px-3 text-sm" />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Security
                      <select data-testid="wifi-security" value={wifiSecurity} onChange={(event) => setWifiSecurity(event.target.value as "WPA" | "WEP" | "nopass")} className="h-10 rounded-lg border border-[var(--urqr-border)] px-3 text-sm">
                        <option value="WPA">WPA / WPA2</option>
                        <option value="WEP">WEP</option>
                        <option value="nopass">Open network</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Network password
                      <input data-testid="wifi-password" type="password" value={wifiPassword} onChange={(event) => setWifiPassword(event.target.value)} autoComplete="new-password" disabled={wifiSecurity === "nopass"} className="h-10 rounded-lg border border-[var(--urqr-border)] px-3 text-sm disabled:opacity-50" />
                    </label>
                  </div>
                  <button type="button" data-testid="remove-wifi-qr" onClick={() => { setWifiSsid(""); setWifiPassword(""); setWifiSecurity("WPA"); }} className="mt-3 rounded-lg border border-[var(--urqr-border)] px-3 py-2 text-xs font-bold">
                    Remove Wi-Fi QR and clear fields
                  </button>
                </section>

                {lastQrManifest && (
                  <section data-testid="qr-manifest-review" className="no-print mb-4 rounded-xl border border-[var(--urqr-border)] bg-white p-4 text-xs">
                    <p className="font-bold">Last export: {new Date(lastQrManifest.exportedAt).toLocaleString()}</p>
                    <p className="mt-1 break-words">Manifest chairs: {lastQrManifest.chairs.map((chair) => chair.tableCode).join(", ") || "none"}</p>
                    {currentManifestDiff?.hasChanges && (
                      <p data-testid="qr-manifest-diff" className="mt-2">
                        Since export: {currentManifestDiff.added.length} added, {currentManifestDiff.changed.length} rotated/updated, {currentManifestDiff.unavailable.length} inactive or missing QR, {currentManifestDiff.missing.length} removed.
                        {currentManifestDiff.unavailable.length > 0 && ` Unavailable: ${currentManifestDiff.unavailable.join(", ")}.`}
                        {currentManifestDiff.missing.length > 0 && ` Removed: ${currentManifestDiff.missing.join(", ")}.`}
                      </p>
                    )}
                  </section>
                )}

                <section className="no-print mb-4 rounded-xl border border-[var(--urqr-border)] bg-white p-4" data-testid="batch-qr-review">
                  <h3 className="text-sm font-bold">Chair selection review</h3>
                  <p data-testid="batch-qr-included-count" className="mt-1 text-xs">Included: {batchStickers.length}</p>
                  <p data-testid="batch-qr-excluded-count" className="text-xs">Excluded: {batchSnapshot.excluded.length}</p>
                  {batchSnapshot.excluded.length > 0 ? (
                    <ul className="mt-2 grid gap-1 text-xs">
                      {batchSnapshot.excluded.map((chair) => (
                        <li key={chair.tableCode} data-testid={`batch-qr-excluded-${chair.tableCode}`}>
                          <span className="font-mono font-bold">{chair.tableCode}</span>: {chair.reasons.join(", ")}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-2 text-xs text-[var(--urqr-text-muted)]">No chairs excluded.</p>}
                  {batchStickers.length === 0 && <p data-testid="batch-qr-empty" className="mt-2 text-xs">No active chairs with QR links are available for export.</p>}
                </section>
              </>
            )}

            {batchSnapshot && (batchStickers.length > 0 || wifiPayload) && (
            <div className={`urqr-qr-print-grid urqr-qr-layout-${qrPrintLayout} grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4`}>
              {batchStickers.map((sticker) => {
                return (
                  <div
                    key={sticker.tableCode}
                    data-testid={`batch-qr-card-${sticker.tableCode}`}
                    data-layout={qrPrintLayout}
                    className={`urqr-qr-print-card urqr-qr-card-${qrPrintLayout} rounded-xl border border-[var(--urqr-border)] bg-white p-4 flex flex-col items-center text-center gap-2`}
                  >
                    <QrBatchPrintCard hotelName={hotelName} label={sticker.label} code={sticker.tableCode} qrValue={sticker.fullUrl} layout={qrPrintLayout} />
                  </div>
                );
              })}
              {wifiPayload && (
                <div data-testid="batch-qr-wifi-card" data-layout={qrPrintLayout} className={`urqr-qr-print-card urqr-qr-card-${qrPrintLayout} rounded-xl border border-[var(--urqr-border)] bg-white p-4 flex flex-col items-center text-center gap-2`}>
                  <QrBatchPrintCard hotelName={hotelName} label="Local Wi-Fi" code="NETWORK" qrValue={wifiPayload} layout={qrPrintLayout} wifi />
                </div>
              )}
            </div>
            )}
            {batchSnapshot && (batchStickers.length > 0 || wifiPayload) && lastQrManifest && (
              <p data-testid="qr-print-manifest" className="urqr-qr-print-manifest mt-4 text-[10px] text-[var(--urqr-text-muted)]">
                Exported {new Date(lastQrManifest.exportedAt).toLocaleString()} - Chair manifest: {lastQrManifest.chairs.map((chair) => chair.tableCode).join(", ") || "none"}
              </p>
            )}
            </div>
          </div>
        </div>,
        document.body,
      )}
      <ConfirmActionModal
        request={pendingConfirm}
        onClose={() => setPendingConfirm(null)}
        testId="operations-confirm-modal"
      />
    </div>
  );
}
