import { describe, expect, it } from "vitest";
import { classifyChairQrBatch, type AdminChair } from "../lib/adminApi";

const chair = (chairCode: string, active: boolean, qrUrl?: string | null): AdminChair => ({
  id: `id-${chairCode}`,
  hotelId: "hotel-1",
  chairCode,
  active,
  qrUrl,
  updatedAt: "2027-01-01T00:00:00Z",
});

describe("chair QR batch classification", () => {
  it("includes active signed chairs and reports inactive and missing URL reasons", () => {
    const result = classifyChairQrBatch([
      chair("ABC-A1", true, "/order/ABC-A1?t=signed-value"),
      chair("ABC-A2", false, "/order/ABC-A2?t=old-value"),
      chair("ABC-A3", true, " "),
      chair("ABC-A4", false, null),
    ], "https://customer.example/");

    expect(result.included).toHaveLength(1);
    expect(result.included[0]).toMatchObject({
      tableCode: "ABC-A1",
      fullUrl: "https://customer.example/order/ABC-A1?t=signed-value",
      revision: "2027-01-01T00:00:00Z",
    });
    expect(result.excluded).toEqual([
      { tableCode: "ABC-A2", label: "Chair ABC-A2", reasons: ["Inactive"] },
      { tableCode: "ABC-A3", label: "Chair ABC-A3", reasons: ["QR URL missing"] },
      { tableCode: "ABC-A4", label: "Chair ABC-A4", reasons: ["Inactive", "QR URL missing"] },
    ]);
  });

  it("returns a valid empty snapshot when no chairs exist", () => {
    expect(classifyChairQrBatch([], "https://customer.example")).toEqual({
      included: [],
      excluded: [],
    });
  });
});
