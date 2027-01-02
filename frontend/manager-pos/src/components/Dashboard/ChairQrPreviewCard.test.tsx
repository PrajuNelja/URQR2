// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/useHotelProfile", () => ({
  useHotelProfile: () => ({ hotelName: "Phase D Test Property" }),
}));
vi.mock("../../lib/bridge/bridgeClient", () => ({
  isTauriRuntime: () => true,
}));

import { ChairQrPreviewCard } from "./ChairQrPreviewCard";

afterEach(cleanup);

describe("ChairQrPreviewCard QR privacy", () => {
  it("keeps the signed URL out of visible DOM text, links and SVG metadata", () => {
    const signedUrl = "https://customer.example/order/ABC-A1?t=phase-d-canary-token";
    const { container } = render(
      <ChairQrPreviewCard
        chairCode="ABC-A1"
        absoluteQrUrl={signedUrl}
        hotelCode="ABC"
        onFeedback={() => undefined}
      />,
    );

    expect(container.textContent).not.toContain(signedUrl);
    expect(container.textContent).not.toContain("phase-d-canary-token");
    expect(container.querySelector("a[href]" )).toBeNull();
    expect(container.innerHTML).not.toContain(signedUrl);
    expect(container.innerHTML).not.toContain("phase-d-canary-token");
    expect(container.querySelector("svg[role='img']")).toHaveAttribute("aria-label", "QR code for ABC-A1");
  });
});
