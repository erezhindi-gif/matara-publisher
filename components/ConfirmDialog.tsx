"use client";

import { useEffect } from "react";

// חלון "האם אתה בטוח?" - הגנה מלחיצה בטעות על פעולה שאי אפשר לבטל (מחיקה).
export default function ConfirmDialog({ open, title, lines, confirmText, busy, onConfirm, onCancel }: {
  open: boolean; title: string; lines: string[]; confirmText: string; busy?: boolean;
  onConfirm: () => void; onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onCancel]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-end sm:items-center justify-center p-4" dir="rtl"
      onClick={() => { if (!busy) onCancel(); }}>
      <div role="dialog" aria-modal="true" data-testid="confirm-dialog"
        className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
        <div className="text-lg font-extrabold text-slate-900">{title}</div>
        <ul className="mt-3 space-y-1.5 text-sm text-slate-600">
          {lines.map((l) => <li key={l}>{l}</li>)}
        </ul>
        <div className="flex gap-2 mt-5">
          <button type="button" onClick={onConfirm} disabled={busy} data-testid="confirm-yes"
            className="flex-1 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-xl py-2.5 font-bold">
            {busy ? "מוחק..." : confirmText}
          </button>
          <button type="button" onClick={onCancel} disabled={busy} data-testid="confirm-no" autoFocus
            className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl py-2.5 font-bold">
            ביטול
          </button>
        </div>
      </div>
    </div>
  );
}
