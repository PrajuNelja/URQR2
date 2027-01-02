import { describe, expect, it } from "vitest";
import {
  buildBatchQrSvgSheet,
  buildQrMatrix,
  buildWifiQrPayload,
  type QrBatchSticker,
} from "../lib/qrSvg";

const signedUrl = "https://order.example/h/H1/t/C-01?qr_token=phase-d-canary-token";
const sticker: QrBatchSticker = {
  tableCode: "C-01",
  label: "Chair A1",
  qrToken: "phase-d-canary-token",
  customerPath: "/h/H1/t/C-01?qr_token=phase-d-canary-token",
  fullUrl: signedUrl,
  revision: "2027-01-01T00:00:00Z",
};

describe("Phase D QR print output", () => {
  it("keeps the signed chair URL inside QR modules, out of SVG text and links", () => {
    const svg = buildBatchQrSvgSheet("Test Property", [sticker], "sticker", null, {
      exportedAt: "2027-01-02T00:00:00.000Z",
      chairs: [{ tableCode: sticker.tableCode, revision: sticker.revision ?? null }],
    });

    expect(svg).not.toContain(signedUrl);
    expect(svg).not.toContain(sticker.customerPath);
    expect(svg).not.toContain(sticker.qrToken);
    expect(svg).not.toMatch(/<a\b|href=/i);
    expect(svg).toContain("2027-01-02T00:00:00.000Z");
    expect(svg).toContain("C-01");
    expect(svg).toContain("Print at 100% / actual size");
  });

  it("escapes Wi-Fi delimiters and encodes a local-only payload", () => {
    const payload = buildWifiQrPayload({
      ssid: 'Guest;Net,Lab:"',
      security: "WPA",
      password: "canary;pass,word:\"value\\tail",
    });

    expect(payload).toBe('WIFI:T:WPA;S:Guest\\;Net\\,Lab\\:\\";P:canary\\;pass\\,word\\:\\"value\\\\tail;;');
    expect(buildQrMatrix(payload ?? "").length).toBeGreaterThan(20);

    const svg = buildBatchQrSvgSheet("Test Property", [], "sticker", payload);
    expect(svg).toContain('Local Wi-Fi (NETWORK)');
    expect(svg).not.toContain("Guest;Net");
    expect(svg).not.toContain("canary");
    expect(svg).not.toContain(payload ?? "");
  });

  it.each(["tent", "standee"] as const)("exports %s fold, reverse and scale guides", (layout) => {
    const svg = buildBatchQrSvgSheet("Test Property", [sticker], layout);
    expect(svg).toContain(`data-layout="${layout}"`);
    expect(svg).toContain("rotate(180");
    expect(svg).toContain("FOLD GUIDE");
    expect(svg).toContain("CUT OUTER SOLID LINE");
    expect(svg).toContain("disable Fit to page");
  });
});
