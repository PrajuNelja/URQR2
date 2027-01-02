import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "../../../components/ui/dialog";
import { useAuthStore, isWaiterRole } from "../../../lib/authStore";
import { mergeChairSessions, createChairOperationIdempotencyKey } from "../Services/waiterChairOperationsApi";
import type { LiveTableStatusDto } from "../Types/waiterTablet.types";

export function useChairDragMerge(tables: LiveTableStatusDto[]) {
  const role = useAuthStore(state => state.user?.role);
  const enabled = isWaiterRole(role);
  const queryClient = useQueryClient();
  const [mode, setMode] = useState(false);
  const [source, setSource] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ codes: string[]; target: string; key: string } | null>(null);
  const [reason, setReason] = useState("Customer requested shared billing");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const submitting = useRef(false);
  const pointer = useRef<{ code: string; x: number; y: number } | null>(null);
  const dragged = useRef(false);

  const choose = (from: string, to: string) => {
    if (from === to || submitting.current) return;
    const first = tables.find(t => t.tableCode === from);
    const second = tables.find(t => t.tableCode === to);
    if (!first?.active || !second?.active) return;
    const codes = [...new Set([
      ...(first.billGroupChairCodes?.length ? first.billGroupChairCodes : [from]),
      ...(second.billGroupChairCodes?.length ? second.billGroupChairCodes : [to]),
    ])];
    if (codes.length > 10) { setMessage("Choose at most 10 chairs."); return; }
    if (first.billGroupId && first.billGroupId === second.billGroupId) return;
    setMessage(""); setSource(null);
    setSelection({ codes, target: to, key: createChairOperationIdempotencyKey() });
  };
  const submit = async () => {
    if (!selection || submitting.current || !reason.trim()) return;
    submitting.current = true; setBusy(true); setMessage("");
    try {
      const result = await mergeChairSessions(selection.codes, selection.target, reason, selection.key);
      setMessage(result.state === "EXECUTED" ? "Chairs merged." : "Merge request sent for approval.");
      setSelection(null); setMode(false);
      await queryClient.invalidateQueries();
    } catch (error) {
      const body = (error as { response?: { data?: { detail?: string } } }).response?.data;
      setMessage(body?.detail ?? (error instanceof Error ? error.message : "Could not merge chairs. Try again."));
    } finally { submitting.current = false; setBusy(false); }
  };
  const cardProps = (code: string) => enabled ? {
    "data-merge-chair": code,
    draggable: !busy,
    style: { touchAction: mode ? "none" : "auto" },
    onDragStart: (event: React.DragEvent<HTMLButtonElement>) => {
      dragged.current = true; setSource(code);
      event.dataTransfer.setData("application/x-urqr-chair", code);
      event.dataTransfer.effectAllowed = "link";
    },
    onDragOver: (event: React.DragEvent<HTMLButtonElement>) => {
      if (event.dataTransfer.types.includes("application/x-urqr-chair")) event.preventDefault();
    },
    onDrop: (event: React.DragEvent<HTMLButtonElement>) => {
      event.preventDefault();
      choose(event.dataTransfer.getData("application/x-urqr-chair"), code);
    },
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      dragged.current = false;
      if (!mode || event.pointerType === "mouse") return;
      pointer.current = { code, x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerUp: (event: React.PointerEvent<HTMLButtonElement>) => {
      const start = pointer.current; pointer.current = null;
      if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8) return;
      dragged.current = true;
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-merge-chair]")?.getAttribute("data-merge-chair");
      if (target) choose(start.code, target);
    },
    onPointerCancel: () => { pointer.current = null; },
    onClickCapture: (event: React.MouseEvent<HTMLButtonElement>) => {
      if (dragged.current) { dragged.current = false; event.stopPropagation(); return; }
      if (!mode) return;
      event.stopPropagation();
      if (source) choose(source, code); else setSource(code);
    },
  } : {};
  const controls = enabled ? <>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" aria-pressed={mode} disabled={busy} onClick={() => { setMode(!mode); setSource(null); }}
        className="min-h-11 rounded-xl border border-[#E6DEC8] px-3 text-sm font-semibold text-[#8A5634]">
        {mode ? "Finish selecting" : "Merge chairs"}
      </button>
      <p className="text-sm text-[#78695B]">{mode ? source ? "Select the chair to merge with " + source : "Drag a chair onto another, or select two chairs." : "Drag chairs together to merge."}</p>
      {message && !selection && <p role="status" className="w-full break-words text-sm">{message}</p>}
    </div>
    <Dialog open={Boolean(selection)} onOpenChange={open => { if (!open && !busy) setSelection(null); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogTitle>Merge chairs</DialogTitle>
        <DialogDescription>These chairs will share one bill. Required waiter approvals are requested automatically.</DialogDescription>
        <p className="break-words font-semibold">{selection?.codes.join(" · ")}</p>
        <label htmlFor="drag-merge-reason">Reason</label>
        <input id="drag-merge-reason" value={reason} disabled={busy} onChange={event => setReason(event.target.value)}
          className="min-h-11 min-w-0 rounded-xl border px-3 text-base" maxLength={500} />
        {message && <p role="alert" className="break-words text-sm text-red-700">{message}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => setSelection(null)} className="min-h-11 rounded-xl border px-4">Cancel</button>
          <button type="button" disabled={busy || !reason.trim()} onClick={() => void submit()} className="min-h-11 rounded-xl bg-[#8A5634] px-4 font-semibold text-white disabled:opacity-50">{busy ? "Merging…" : "Confirm merge"}</button>
        </div>
      </DialogContent>
    </Dialog>
  </> : null;
  return { cardProps, controls };
}
