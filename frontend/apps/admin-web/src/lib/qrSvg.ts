import QRCode from "qrcode";

export interface QrBatchSticker {
  tableCode: string;
  label: string;
  qrToken: string | null;
  customerPath: string;
  fullUrl: string;
  revision?: string | null;
}

export interface QrBatchExcludedChair {
  tableCode: string;
  label: string;
  reasons: string[];
}

export interface QrBatchSnapshot {
  included: QrBatchSticker[];
  excluded: QrBatchExcludedChair[];
}

export type QrPrintLayout = "sticker" | "tent" | "standee";

export interface QrBatchManifest {
  exportedAt: string;
  chairs: Array<{ tableCode: string; revision: string | null }>;
}

export interface LocalWifiQr {
  ssid: string;
  security: "WPA" | "WEP" | "nopass";
  password: string;
}

export function escapeWifiValue(value: string): string {
  return value.replace(/[\\;,:"]/g, "\\$&");
}

export function buildWifiQrPayload(config: LocalWifiQr): string | null {
  const ssid = config.ssid.trim();
  if (!ssid || (config.security !== "nopass" && !config.password)) return null;
  const password = config.security === "nopass" ? "" : escapeWifiValue(config.password);
  return `WIFI:T:${config.security};S:${escapeWifiValue(ssid)};P:${password};;`;
}

/**
 * Generates an ISO/IEC 18004 QR code module matrix for preview & batch sticker sheets.
 */
export function buildQrMatrix(text: string): boolean[][] {
  const qr = QRCode.create(text || " ", { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const grid: boolean[][] = [];
  for (let r = 0; r < size; r += 1) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c += 1) {
      row.push(Boolean(qr.modules.get(r, c)));
    }
    grid.push(row);
  }
  return grid;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildBatchQrSvgSheet(
  hotelName: string,
  stickers: QrBatchSticker[],
  layout: QrPrintLayout = "sticker",
  wifiPayload: string | null = null,
  manifest?: QrBatchManifest,
): string {
  const cols = layout === "sticker" ? 3 : 1;
  const cardWidth = layout === "sticker" ? 240 : layout === "tent" ? 500 : 720;
  const cardHeight = layout === "sticker" ? 290 : layout === "tent" ? 350 : 560;
  const gap = 20;
  const padding = 24;
  const allCount = stickers.length + (wifiPayload ? 1 : 0);
  const rows = Math.max(1, Math.ceil(allCount / cols));
  const width = 840;
  const contentWidth = padding * 2 + cols * cardWidth + (cols - 1) * gap;
  const offsetX = Math.round((width - contentWidth) / 2);
  const footerHeight = 54;
  const height = padding * 2 + rows * cardHeight + (rows - 1) * gap + footerHeight;

  const renderCard = (
    index: number,
    title: string,
    code: string,
    qrValue: string,
  ) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x = offsetX + padding + col * (cardWidth + gap);
      const y = padding + row * (cardHeight + gap);
      const matrix = buildQrMatrix(qrValue);
      const size = matrix.length || 21;
      const qrBoxSize = layout === "sticker" ? 126 : layout === "tent" ? 168 : 220;
      const cellSize = Number((qrBoxSize / (size + 8)).toFixed(3));
      const panelWidth = layout === "sticker" ? cardWidth : cardWidth / 2;
      const qrBoxX = x + (layout === "sticker" ? (cardWidth - qrBoxSize) / 2 : (panelWidth - qrBoxSize) / 2);
      const qrBoxY = y + (cardHeight - qrBoxSize) / 2;
      const qrOriginX = qrBoxX + 4 * cellSize;
      const qrOriginY = qrBoxY + 4 * cellSize;

      const rects = matrix
        .flatMap((line, r) =>
          line.map((filled, c) =>
            filled
              ? `<rect x="${(qrOriginX + c * cellSize).toFixed(2)}" y="${(qrOriginY + r * cellSize).toFixed(2)}" width="${cellSize}" height="${cellSize}" fill="#3B2A1E"/>`
              : "",
          ),
        )
        .join("");

      const titleSvg = (panelX: number, upsideDown = false) => `
        <g transform="${upsideDown ? `rotate(180 ${panelX + panelWidth / 2} ${y + cardHeight / 2})` : ""}">
          <text x="${panelX + panelWidth / 2}" y="${y + 32}" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="700" fill="#8B5E3C">${escapeXml(hotelName.toUpperCase())}</text>
          <text x="${panelX + panelWidth / 2}" y="${y + 58}" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="700" fill="#3B2A1E">${escapeXml(title)} (${escapeXml(code)})</text>
          <rect x="${panelX + (panelWidth - qrBoxSize) / 2}" y="${qrBoxY}" width="${qrBoxSize}" height="${qrBoxSize}" rx="8" fill="#FFFFFF" stroke="#E4D8C3"/>
          <g transform="translate(${panelX + (panelWidth - qrBoxSize) / 2 - qrOriginX} 0)">${rects}</g>
          <text x="${panelX + panelWidth / 2}" y="${y + cardHeight - 34}" text-anchor="middle" font-family="sans-serif" font-size="10" font-weight="600" fill="#5E4F42">SCAN TO VIEW MENU &amp; ORDER</text>
        </g>`;

      if (layout !== "sticker") {
        return `
          <g data-layout="${layout}">
            <rect x="${x}" y="${y}" width="${cardWidth}" height="${cardHeight}" fill="#FFFDF8" stroke="#222" stroke-width="1.5"/>
            ${titleSvg(x)}
            ${titleSvg(x + panelWidth, true)}
            <line x1="${x + panelWidth}" y1="${y}" x2="${x + panelWidth}" y2="${y + cardHeight}" stroke="#555" stroke-dasharray="8 5"/>
            <text x="${x + panelWidth}" y="${y + cardHeight - 8}" text-anchor="middle" font-family="sans-serif" font-size="8" fill="#555">FOLD GUIDE</text>
          </g>`;
      }

      return `
        <g>
          <rect x="${x}" y="${y}" width="${cardWidth}" height="${cardHeight}" rx="12" fill="#FFFDF8" stroke="#E4D8C3" stroke-width="2"/>
          <rect x="${qrBoxX}" y="${qrBoxY}" width="${qrBoxSize}" height="${qrBoxSize}" rx="8" fill="#FFFFFF" stroke="#E4D8C3"/>
          ${rects}
          <text x="${x + cardWidth / 2}" y="${y + 28}" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="700" fill="#8B5E3C">${escapeXml(hotelName.toUpperCase())}</text>
          <text x="${x + cardWidth / 2}" y="${y + 52}" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="700" fill="#3B2A1E">${escapeXml(title)} (${escapeXml(code)})</text>
          <text x="${x + cardWidth / 2}" y="${y + 236}" text-anchor="middle" font-family="sans-serif" font-size="10" font-weight="600" fill="#5E4F42">SCAN TO VIEW MENU &amp; ORDER</text>
          <rect x="${x + 5}" y="${y + 5}" width="${cardWidth - 10}" height="${cardHeight - 10}" fill="none" stroke="#B7A890" stroke-dasharray="4 3"/>
        </g>
      `;
  };

  const cardsSvg = stickers
    .map((sticker, index) => renderCard(index, sticker.label, sticker.tableCode, sticker.fullUrl))
    .join("");
  const wifiSvg = wifiPayload ? renderCard(stickers.length, "Local Wi-Fi", "NETWORK", wifiPayload) : "";
  const manifestText = manifest
    ? `Exported ${escapeXml(manifest.exportedAt)} UTC - Chairs: ${escapeXml(manifest.chairs.map((chair) => chair.tableCode).join(", ") || "none")}`
    : "Chair QR print sheet";
  const cutGuide = layout === "sticker"
    ? `<text x="${padding}" y="${height - 17}" font-family="sans-serif" font-size="9" fill="#444">CUT ALONG DASHED OUTLINES - Print at 100% / actual size; disable Fit to page.</text>`
    : `<text x="${padding}" y="${height - 17}" font-family="sans-serif" font-size="9" fill="#444">CUT OUTER SOLID LINE - Fold at dashed center guide - Print at 100% / actual size; disable Fit to page.</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="${Math.ceil(height / 4)}mm" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#F5EEE0"/>
  ${cardsSvg}
  ${wifiSvg}
  <text x="${padding}" y="${height - 34}" font-family="sans-serif" font-size="9" fill="#444">${manifestText}</text>
  ${cutGuide}
</svg>`;
}

export function triggerFileDownload(
  filename: string,
  content: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let str = String(value);
  const numericCell = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(str);
  // eslint-disable-next-line no-control-regex -- Match ASCII controls that can precede a spreadsheet formula.
  if (!numericCell && /^[\s\u0000-\u001f\u007f\ufeff]*[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
