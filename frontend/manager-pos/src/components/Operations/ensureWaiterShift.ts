import { useAuthStore } from "../../lib/authStore";
import { getCurrentCashierShift, openCashierShift } from "../../pages/Table_Management/Components/Operations/operationsApi";
const markerPrefix = "urqr-waiter-shift-login:";
const attempts = new Map<string, Promise<unknown>>();
// Closing deliberately must not reopen the drawer during this login.
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id || state.tenantId !== previous.tenantId) {
    attempts.clear();
    if (previous.user && previous.tenantId) sessionStorage.removeItem(markerPrefix + JSON.stringify([previous.tenantId, previous.user.id]));
  }
});
export function ensureWaiterShift(tenantId: string, userId: string): Promise<unknown> {
  const key = JSON.stringify([tenantId, userId]);
  if (sessionStorage.getItem(markerPrefix + key)) return Promise.resolve();
  const prior = attempts.get(key);
  if (prior) return prior;
  const stillSignedIn = () => {
    const state = useAuthStore.getState();
    return state.tenantId === tenantId && state.user?.id === userId;
  };
  const attempt = (async () => {
    const current = await getCurrentCashierShift();
    if (!stillSignedIn()) throw new Error("Sign-in changed. Reopen your cash drawer after signing in.");
    if (current) return current;
    try { return await openCashierShift({ drawerCode: "WAITER-" + userId, openingFloat: 0 }); }
    catch (failure) {
      if (!stillSignedIn()) throw failure;
      const resumed = await getCurrentCashierShift();
      if (resumed) return resumed;
      throw failure;
    }
  })();
  const tracked = attempt.then(value => { if (stillSignedIn()) sessionStorage.setItem(markerPrefix + key, "started"); return value; });
  attempts.set(key, tracked);
  return tracked;
}
