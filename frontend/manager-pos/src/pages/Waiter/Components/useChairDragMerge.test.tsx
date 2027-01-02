// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useChairDragMerge } from "./useChairDragMerge";
import type { LiveTableStatusDto } from "../Types/waiterTablet.types";
const api = vi.hoisted(() => ({ merge: vi.fn() }));
vi.mock("../../../lib/authStore", () => ({
  useAuthStore: (select: (s: { user: { role: string } }) => unknown) => select({ user: { role: "WAITER" } }),
  isWaiterRole: (role: string) => role === "WAITER",
}));
vi.mock("../Services/waiterChairOperationsApi", () => ({
  mergeChairSessions: (...args: unknown[]) => api.merge(...args),
  createChairOperationIdempotencyKey: () => "stable-command",
}));
function Harness() {
  const tables = [{ tableCode: "C01", active: true }, { tableCode: "C02", active: true }] as LiveTableStatusDto[];
  const merge = useChairDragMerge(tables);
  return <>{merge.controls}{tables.map(t => <button key={t.tableCode} {...merge.cardProps(t.tableCode)}>{t.tableCode}</button>)}</>;
}
function setup() {
  api.merge.mockReset();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Harness /></QueryClientProvider>);
}
function selectChairs() {
  fireEvent.click(screen.getByRole("button", { name: "Merge chairs" }));
  fireEvent.click(screen.getByRole("button", { name: "C01" }));
  fireEvent.click(screen.getByRole("button", { name: "C02" }));
}
describe("chair merge confirmation", () => {
  it("allows keyboard/tap selection and requests approvals through the existing API", async () => {
    setup(); api.merge.mockResolvedValue({ state: "PENDING" }); selectChairs();
    fireEvent.click(screen.getByRole("button", { name: "Confirm merge" }));
    await screen.findByText("Merge request sent for approval.");
    expect(api.merge).toHaveBeenCalledWith(["C01", "C02"], "C02", "Customer requested shared billing", "stable-command");
  });
  it("retains the command key after an uncertain response", async () => {
    setup(); api.merge.mockRejectedValueOnce(new Error("Connection lost")).mockResolvedValueOnce({ state: "EXECUTED" });
    selectChairs(); fireEvent.click(screen.getByRole("button", { name: "Confirm merge" }));
    await screen.findByText("Connection lost");
    fireEvent.click(screen.getByRole("button", { name: "Confirm merge" }));
    await screen.findByText("Chairs merged.");
    expect(api.merge.mock.calls[0][3]).toBe(api.merge.mock.calls[1][3]);
  });
  it("prevents duplicate submissions while awaiting the server", async () => {
    setup(); let finish: (v: { state: string }) => void = () => {};
    api.merge.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    selectChairs(); const button = screen.getByRole("button", { name: "Confirm merge" });
    fireEvent.click(button); fireEvent.click(button);
    expect(api.merge).toHaveBeenCalledTimes(1);
    finish({ state: "EXECUTED" }); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
