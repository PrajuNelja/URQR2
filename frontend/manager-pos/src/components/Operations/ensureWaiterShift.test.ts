import { beforeEach, describe, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ current: vi.fn(), open: vi.fn(), auth: vi.fn() }));
vi.mock("../../pages/Table_Management/Components/Operations/operationsApi", () => ({
  getCurrentCashierShift: api.current, openCashierShift: api.open,
}));
vi.mock("../../lib/authStore", () => ({ useAuthStore: { subscribe: vi.fn(), getState: api.auth } }));
import { ensureWaiterShift } from "./ensureWaiterShift";

beforeEach(() => { vi.resetAllMocks(); sessionStorage.clear(); api.auth.mockReturnValue({ tenantId: "hotel", user: { id: "waiter1" } }); });
describe("automatic waiter drawer", () => {
  it("shares simultaneous header requests and opens a personal drawer with zero float", async () => {
    api.current.mockResolvedValue(null); api.open.mockResolvedValue({ id: "shift1" });
    await Promise.all([ensureWaiterShift("hotel", "waiter1"), ensureWaiterShift("hotel", "waiter1")]);
    expect(api.open).toHaveBeenCalledTimes(1);
    expect(api.open).toHaveBeenCalledWith({ drawerCode: "WAITER-waiter1", openingFloat: 0 });
    await ensureWaiterShift("hotel", "waiter1");
    expect(api.open).toHaveBeenCalledTimes(1);
  });
  it("resumes an existing shift without changing its float", async () => {
    api.auth.mockReturnValue({ tenantId: "hotel", user: { id: "waiter2" } });
    api.current.mockResolvedValue({ id: "existing", openingFloat: 1000 });
    await ensureWaiterShift("hotel", "waiter2");
    expect(api.open).not.toHaveBeenCalled();
  });
  it("recovers a concurrent open from another tab", async () => {
    api.auth.mockReturnValue({ tenantId: "hotel", user: { id: "waiter3" } });
    api.current.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "other-tab" });
    api.open.mockRejectedValue(new Error("Drawer open"));
    await expect(ensureWaiterShift("hotel", "waiter3")).resolves.toEqual({ id: "other-tab" });
  });
  it("reports a failed open instead of pretending cash can be accepted", async () => {
    api.auth.mockReturnValue({ tenantId: "hotel", user: { id: "waiter4" } });
    api.current.mockResolvedValue(null); api.open.mockRejectedValue(new Error("Offline"));
    await expect(ensureWaiterShift("hotel", "waiter4")).rejects.toThrow("Offline");
  });
});
