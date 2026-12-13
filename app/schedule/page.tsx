"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useProfileFilter } from "@/lib/useProfileFilter";
import { liveInfo, liveStatus } from "@/lib/liveStatus";
import ImageViewer from "@/components/ImageViewer";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useSession } from "next-auth/react";
import { profileColorMap, type ProfileColor } from "@/lib/profileColors";
import { forecastAll, israelDayKey, type FcResult } from "@/lib/scheduleForecast";
import type { PostingSettings } from "@/lib/postingWindow";

type Campaign = {
  id: string;
  title: string;
  status: string;
  scheduledAt: string | null;
  createdAt: string;
  cancelledAt?: string | null;
  templateIds: string;
  groupIds: string;
  business: { name: string; type: string };
  posts: { id?: string; status: string; groupName?: string; error?: string | null; publishedAt?: string | null }[];
  userId: string | null;
  imageUrls?: string[] | null;
};
type Template = { id: string; groups: { id: string }[] };
type Profile = {
  id: string; name: string; userId: string | null; isActive: boolean; dailyLimit: number; postsToday: number;
  lastReset?: string | null; nextPostAt?: string | null; posting?: PostingSettings;
};

const DAY_FULL = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const DEFAULT_COLOR: ProfileColor = { dot: "#6366f1", soft: "#e0e7ff", text: "#4338ca" };

// יום לפי שעון ישראל: "2026-12-14". צהריים - כדי שמעבר שעון/חצות לא יזיז יום
const keyToNoon = (key: string) => new Date(`${key}T12:00:00Z`);
const addDaysKey = (key: string, n: number) => israelDayKey(new Date(keyToNoon(key).getTime() + n * 86400000));
const weekdayOf = (key: string) => keyToNoon(key).getUTCDay();
const dm = (key: string) => `${Number(key.slice(8, 10))}/${Number(key.slice(5, 7))}`;
const hhmm = (d: Date) => d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jerusalem" });

// צבע לכל מצב - כדי שיהיה ברור במבט מה פורסם, מה מתוזמן ומה נתקע
type Cat = "done" | "scheduled" | "queued" | "waiting" | "problem" | "cancelled";
const CAT_OF: Record<string, Cat> = {
  done: "done", scheduled: "scheduled", queued: "queued",
  pending_approval: "waiting", paused: "waiting", draft: "waiting", no_groups: "waiting",
  failed: "problem", partial: "problem", cancelled: "cancelled",
};
const CATS: { key: Cat; label: string; bar: string; tint: string }[] = [
  { key: "done", label: "פורסם", bar: "#10b981", tint: "#ecfdf5" },
  { key: "scheduled", label: "מתוזמן", bar: "#3b82f6", tint: "#eff6ff" },
  { key: "queued", label: "בתהליך", bar: "#8b5cf6", tint: "#f5f3ff" },
  { key: "waiting", label: "מושהה / טיוטה", bar: "#f59e0b", tint: "#fffbeb" },
  { key: "problem", label: "נכשל / תקלה", bar: "#ef4444", tint: "#fef2f2" },
  { key: "cancelled", label: "בוטל", bar: "#94a3b8", tint: "#f1f5f9" },
];
const catOf = (c: Campaign): Cat => CAT_OF[liveStatus(c)] || "waiting";
const catStyle = (k: Cat) => CATS.find((x) => x.key === k)!;
// אפשר להזיז רק מה שעוד לא התחיל לצאת
const MOVABLE = ["scheduled", "draft", "pending_approval", "paused", "no_groups"];
const canMove = (c: Campaign) => !c.cancelledAt && MOVABLE.includes(liveStatus(c)) && !c.posts.some((p) => p.status !== "pending");

// אותה שעה ביום אחר (לפי שעון ישראל, כולל מעבר שעון)
function moveToDay(iso: string, toKey: string): Date {
  const d = new Date(iso);
  const diff = Math.round((keyToNoon(toKey).getTime() - keyToNoon(israelDayKey(d)).getTime()) / 86400000);
  let n = new Date(d.getTime() + diff * 86400000);
  for (const adj of [0, -3600000, 3600000]) {
    const t = new Date(n.getTime() + adj);
    if (hhmm(t) === hhmm(d) && israelDayKey(t) === toKey) { n = t; break; }
  }
  return n;
}
// תאריך+שעה (שעון ישראל) לערך של datetime-local ובחזרה
function toIsraelLocal(iso: string) {
  const d = new Date(iso);
  return `${israelDayKey(d)}T${hhmm(d)}`;
}
function fromIsraelLocal(v: string): Date | null {
  const m = v.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  // מנחשים UTC+2/+3 ובודקים מה יוצא בשעון ישראל
  for (const off of [2, 3]) {
    const t = new Date(`${m[1]}T${m[2]}:${m[3]}:00+0${off}:00`);
    if (israelDayKey(t) === m[1] && hhmm(t) === `${m[2]}:${m[3]}`) return t;
  }
  return new Date(`${m[1]}T${m[2]}:${m[3]}:00+02:00`);
}

function dayLabel(key: string, todayKey: string) {
  if (key === todayKey) return "היום";
  if (key === addDaysKey(todayKey, 1)) return "מחר";
  if (key === addDaysKey(todayKey, -1)) return "אתמול";
  return `יום ${DAY_FULL[weekdayOf(key)]}`;
}

// "ב-10:30", "מחר ב-10:30", "ביום שלישי ב-10:30" - יחסית ליום של הכרטיס
function whenText(d: Date, refKey: string, todayKey: string) {
  const k = israelDayKey(d);
  if (k === refKey) return `ב-${hhmm(d)}`;
  if (k === addDaysKey(refKey, 1)) return `${refKey === todayKey ? "מחר" : "למחרת"} ב-${hhmm(d)}`;
  return `ב${dayLabel(k, todayKey)} ${dm(k)} ב-${hhmm(d)}`;
}

// לפי שעה, ובשעה זהה - מי שנוצר קודם (זה גם הסדר שבו הם יוצאים בפועל)
function bySchedule(a: Campaign, b: Campaign) {
  return new Date(a.scheduledAt!).getTime() - new Date(b.scheduledAt!).getTime()
    || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
}

function forecastLine(c: Campaign, f: FcResult | undefined, refKey: string, todayKey: string, now: number, limitDays: string[] = []): { text: string; tone: string } | null {
  if (!f) return null;
  const nr: Record<string, string> = {
    paused: "⏸ מושהה - לא יוצא עד שימשיכו אותו",
    approval: "🔔 ממתין לאישור - לא יוצא עד שיאושר",
    draft: "טיוטה - לא יוצא",
    cancelled: "בוטל",
    inactive: "הפרופיל מושבת - לא יוצא",
    noProfile: "לא משויך לפרופיל - לא יוצא",
  };
  if (f.notRunning) return { text: nr[f.notRunning], tone: "text-slate-500" };
  if (!f.start) return null; // אין מה לפרסם - הסתיים
  if (f.truncated) return { text: "⚠ עומס: יסתיים רק בעוד יותר מ-3 שבועות", tone: "text-red-600" };
  const parts: string[] = [];
  let tone = "text-slate-600";
  if (f.start.getTime() > now + 60000 && f.delayReason) {
    const reasons = {
      queue: `⏳ מחכה שיסתיים "${f.waitedFor}" - יתחיל ${whenText(f.start, refKey, todayKey)}`,
      window: `🌙 מחוץ לשעות הפרסום - יתחיל ${whenText(f.start, refKey, todayKey)}`,
      limit: `📈 המכסה היומית מלאה - יתחיל ${whenText(f.start, refKey, todayKey)}`,
    };
    parts.push(reasons[f.delayReason]);
    tone = f.delayReason === "limit" ? "text-red-600" : "text-amber-700";
  }
  if (f.end) {
    const spills = israelDayKey(f.end) !== refKey;
    parts.push(`🏁 יסתיים בערך ${whenText(f.end, refKey, todayKey)}`);
    if (spills && tone === "text-slate-600") tone = "text-amber-700";
    // המכסה היומית נגמרה באמצע הקמפיין - ההמשך נדחה ליום הבא
    const sk = f.start ? israelDayKey(f.start) : refKey;
    const ek = israelDayKey(f.end);
    if (limitDays.some((d) => d >= sk && d < ek)) {
      parts.push("📈 המכסה היומית מתמלאת באמצע - ההמשך עובר ליום הבא");
      tone = "text-red-600";
    }
  }
  return { text: parts.join(" · "), tone };
}

function ScheduleCard({ c, f, color, ownerName, refKey, todayKey, now, continued, limitDays, onOpen, draggable, onDragStart }: {
  c: Campaign; f?: FcResult; color: ProfileColor; ownerName?: string; refKey: string; todayKey: string; now: number; continued?: boolean; limitDays?: string[];
  onOpen: () => void; draggable?: boolean; onDragStart?: (e: React.DragEvent) => void;
}) {
  const info = liveInfo(c);
  const cat = catStyle(catOf(c));
  const total = c.posts.length;
  const sent = c.posts.filter((p) => p.status === "published" || p.status === "pending_admin").length;
  const pct = total ? Math.round((sent / total) * 100) : 0;
  const line = forecastLine(c, f, refKey, todayKey, now, limitDays);
  const image = c.imageUrls?.[0];
  if (continued) {
    return (
      <button type="button" onClick={onOpen} data-testid="schedule-continued" data-cat={catOf(c)}
        className="block w-full text-right rounded-xl px-2.5 py-1.5 text-[12px] border border-dashed hover:brightness-95 transition"
        style={{ borderColor: cat.bar, background: cat.tint }}>
        <span className="font-bold" style={{ color: cat.bar }}>↪ ממשיך:</span> <span className="text-slate-700">{c.title}</span>
        {line && <div className={`text-[11px] ${line.tone}`}>{line.text}</div>}
      </button>
    );
  }
  return (
    <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}
      draggable={draggable} onDragStart={onDragStart}
      data-testid="schedule-card" data-cat={catOf(c)} data-id={c.id}
      title={draggable ? "אפשר לגרור ליום אחר" : undefined}
      className={`block text-right rounded-xl p-2 md:p-2.5 border border-r-4 shadow-[0_6px_16px_-10px_rgba(15,23,42,0.3)] hover:shadow-[0_10px_22px_-10px_rgba(79,70,229,0.4)] transition-shadow ${draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
      style={{ borderRightColor: cat.bar, borderColor: `${cat.bar}33`, borderRightWidth: 4, background: cat.tint }}>
      <div className="flex items-center gap-1.5">
        {ownerName && (
          <span className="w-5 h-5 rounded-full text-white text-[10px] font-bold grid place-items-center flex-shrink-0" style={{ background: color.dot }} title={ownerName}>
            {ownerName.trim().slice(0, 1)}
          </span>
        )}
        {c.scheduledAt && <span className="text-sm font-extrabold text-slate-900">{hhmm(new Date(c.scheduledAt))}</span>}
        {image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" loading="lazy" data-testid="card-thumb"
            className="w-7 h-7 md:w-8 md:h-8 rounded-md object-cover flex-shrink-0 border border-white shadow-sm mr-auto" />
        )}
      </div>
      <span className={`inline-block mt-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full ${info.bg} ${info.color}`}>{info.label}</span>
      <div className="text-[13px] font-semibold text-slate-800 leading-tight mt-1 line-clamp-2">{c.title}</div>
      {total > 0 && (
        <>
          <div className="h-1 rounded-full bg-white overflow-hidden mt-1.5">
            <div className="h-full rounded-full" style={{ width: `${pct}%`, background: cat.bar }} />
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{sent} מתוך {total} קבוצות</div>
        </>
      )}
      {line && <div className={`text-[11px] leading-snug mt-1 ${line.tone}`} data-testid="forecast">{line.text}</div>}
    </div>
  );
}

const POST_ICON: Record<string, { t: string; c: string }> = {
  published: { t: "✓ פורסם", c: "text-emerald-700" }, pending_admin: { t: "⏸ ממתין למנהל הקבוצה", c: "text-amber-700" },
  pending: { t: "⏳ בתור", c: "text-indigo-600" }, running: { t: "… מפרסם עכשיו", c: "text-purple-700" },
  failed: { t: "✗ נכשל", c: "text-red-600" }, cancelled: { t: "⊘ בוטל", c: "text-slate-500" },
  group_suspended: { t: "✗ הקבוצה מושעית", c: "text-red-600" }, needs_membership_answer: { t: "✗ צריך לענות על שאלות הצטרפות", c: "text-red-600" },
  pending_limit: { t: "✗ הגבלת פייסבוק", c: "text-red-600" },
};

// חלון מהיר: מה פורסם בכל קבוצה, ופעולות בלי לצאת מהלוח
function QuickView({ c, line, ownerName, todayKey, onClose, onChanged, onDeleted, nowMs }: {
  c: Campaign; line: { text: string; tone: string } | null; ownerName?: string; todayKey: string; nowMs: number;
  onClose: () => void; onChanged: () => void; onDeleted: (id: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [when, setWhen] = useState(c.scheduledAt ? toIsraelLocal(c.scheduledAt) : "");
  const [askDelete, setAskDelete] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const [askCancel, setAskCancel] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const info = liveInfo(c);
  const live = liveStatus(c);
  const finished = ["done", "partial", "failed", "cancelled"].includes(live);
  const pending = c.posts.filter((p) => p.status === "pending").length;
  const image = c.imageUrls?.[0];
  const sent = c.posts.filter((p) => p.status === "published" || p.status === "pending_admin").length;
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !askDelete && !askCancel) onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose, askDelete, askCancel]);

  async function patch(body: Record<string, unknown>, label: string) {
    setBusy(label); setErr(null);
    const r = await fetch(`/api/campaigns/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(null);
    if (!r || !r.ok) { setErr("השמירה לא הצליחה, נסה שוב"); return false; }
    onChanged();
    return true;
  }
  async function saveWhen() {
    const d = fromIsraelLocal(when);
    if (!d) return;
    if (d.getTime() < nowMs) { setErr("השעה שבחרת כבר עברה"); return; }
    await patch({ scheduledAt: d.toISOString() }, "when");
  }
  async function doDelete() {
    setBusy("delete");
    const r = await fetch(`/api/campaigns/${c.id}`, { method: "DELETE" }).catch(() => null);
    setBusy(null); setAskDelete(false);
    if (!r || !r.ok) { setErr("המחיקה לא הצליחה"); return; }
    onDeleted(c.id);
  }

  return (
    <>
    <ImageViewer src={zoom} onClose={() => setZoom(null)} />
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end md:items-center justify-center md:p-6" dir="rtl" onClick={onClose}>
      <div role="dialog" aria-modal="true" data-testid="quick-view" onClick={(e) => e.stopPropagation()}
        className="bg-white w-full md:max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl md:rounded-3xl shadow-2xl">
        <div className="p-5 border-b border-slate-100 flex gap-3 items-start">
          {image && (
            <button type="button" onClick={() => setZoom(image)} title="פתיחת התמונה בגודל מלא" data-testid="quick-image"
              className="flex-shrink-0 cursor-zoom-in">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image} alt="" className="w-24 h-24 rounded-xl object-cover" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${info.bg} ${info.color}`}>{info.label}</span>
              {ownerName && <span className="text-[11px] font-bold text-slate-500">{ownerName}</span>}
            </div>
            <div className="font-extrabold text-lg leading-tight mt-1">{c.title}</div>
            {c.scheduledAt && <div className="text-sm text-slate-500 mt-0.5">🗓️ {dayLabel(israelDayKey(new Date(c.scheduledAt)), todayKey)} {dm(israelDayKey(new Date(c.scheduledAt)))} ב-{hhmm(new Date(c.scheduledAt))}</div>}
            {line && <div className={`text-xs mt-1 ${line.tone}`}>{line.text}</div>}
          </div>
          <button type="button" onClick={onClose} aria-label="סגירה" className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex-shrink-0">✕</button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <div className="text-sm font-bold mb-2">קבוצות · {sent} מתוך {c.posts.length} פורסמו</div>
            {c.posts.length === 0 && <div className="text-sm text-slate-500">עוד לא נוצרו פוסטים (הקמפיין ממתין לאישור או בלי קבוצות)</div>}
            <ul className="divide-y divide-slate-100 text-sm max-h-56 overflow-y-auto" data-testid="quick-groups">
              {c.posts.map((p, i) => {
                const st = POST_ICON[p.status] || { t: p.status, c: "text-slate-500" };
                return (
                  <li key={p.id || i} className="py-1.5 flex justify-between gap-3">
                    <span className="truncate text-slate-700">{p.groupName || "קבוצה"}</span>
                    <span className={`whitespace-nowrap text-xs font-bold ${st.c}`} title={p.error || undefined}>{st.t}</span>
                  </li>
                );
              })}
            </ul>
          </div>

          {canMove(c) && (
            <div className="bg-slate-50 rounded-2xl p-3">
              <div className="text-sm font-bold mb-2">להעביר למועד אחר</div>
              <div className="flex gap-2">
                <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} data-testid="quick-when"
                  className="flex-1 min-w-0 bg-white border border-slate-300 rounded-xl px-2 py-2 text-sm" />
                <button type="button" onClick={saveWhen} disabled={!!busy} data-testid="quick-save-when"
                  className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl px-4 text-sm font-bold">{busy === "when" ? "שומר..." : "שמור"}</button>
              </div>
            </div>
          )}

          {err && <div className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</div>}

          <div className="grid grid-cols-2 gap-2 text-sm font-bold">
            <Link href={`/campaigns/${c.id}`} className="col-span-2 text-center bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-xl py-2.5">פתח את הקמפיין המלא ←</Link>
            {!finished && c.status !== "paused" && c.status === "approved" && (
              <button type="button" disabled={!!busy} onClick={() => patch({ status: "paused" }, "pause")} data-testid="quick-pause"
                className="bg-amber-50 text-amber-800 hover:bg-amber-100 rounded-xl py-2.5">⏸ השהה</button>
            )}
            {c.status === "paused" && !c.cancelledAt && (
              <button type="button" disabled={!!busy} onClick={() => patch({ status: "approved" }, "resume")} data-testid="quick-resume"
                className="bg-emerald-50 text-emerald-800 hover:bg-emerald-100 rounded-xl py-2.5">▶ המשך</button>
            )}
            {pending > 0 && !c.cancelledAt && (
              <button type="button" disabled={!!busy} onClick={() => setAskCancel(true)} data-testid="quick-cancel"
                className="bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-xl py-2.5">⊘ בטל פרסום</button>
            )}
            <Link href={`/campaigns/${c.id}?duplicate=1`} data-testid="quick-duplicate"
              className="text-center bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-xl py-2.5">⧉ שכפל</Link>
            <button type="button" disabled={!!busy} onClick={() => setAskDelete(true)} data-testid="quick-delete"
              className="bg-red-50 text-red-700 hover:bg-red-100 rounded-xl py-2.5">🗑 מחק</button>
          </div>
        </div>
      </div>
      <ConfirmDialog open={askCancel} busy={busy === "cancel"} title={`לבטל את הפרסום של "${c.title}"?`}
        lines={[`${pending} פוסטים שממתינים בתור לא ייצאו.`, "מה שכבר פורסם נשאר בפייסבוק.", "הקמפיין נשאר במערכת ומסומן כבוטל."]}
        confirmText="כן, לבטל" onCancel={() => setAskCancel(false)}
        onConfirm={async () => { if (await patch({ cancel: true }, "cancel")) setAskCancel(false); }} />
      <ConfirmDialog open={askDelete} busy={busy === "delete"} title={`למחוק את "${c.title}"?`}
        lines={["המחיקה היא מהמערכת בלבד ואי אפשר לבטל אותה.", "פוסטים שכבר פורסמו נשארים בפייסבוק.",
          ...(!finished && pending > 0 ? ["הקמפיין פעיל - הפרסום ייעצר וכל מה שממתין בתור לא ייצא."] : [])]}
        confirmText="כן, למחוק" onCancel={() => setAskDelete(false)} onConfirm={doDelete} />
    </div>
    </>
  );
}

export default function SchedulePage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(0);
  const businessFilter = useProfileFilter();
  const { data: session } = useSession();
  const isAdmin = (session?.user as { role?: string })?.role === "admin";
  const [view, setView] = useState<"week" | "month" | "list">("week");
  const [monthOffset, setMonthOffset] = useState(0);
  const [catFilter, setCatFilter] = useState<Cat | "all">("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [moveMsg, setMoveMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [offset, setOffset] = useState(0); // בימים, ביחס להיום
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState("");
  const [saving, setSaving] = useState(false);


  const reload = () => fetch("/api/campaigns").then((r) => r.json()).then((c) => { if (Array.isArray(c)) { setCampaigns(c); setNow(Date.now()); } }).catch(() => {});

  // גרירה ליום אחר: אותה שעה, יום אחר. רק קמפיין שעוד לא התחיל לצאת, ולא לעבר.
  async function dropOn(key: string) {
    const c = campaigns.find((x) => x.id === dragId);
    setDragId(null); setDropKey(null);
    if (!c || !c.scheduledAt || israelDayKey(new Date(c.scheduledAt)) === key) return;
    const to = moveToDay(c.scheduledAt, key);
    if (to.getTime() < now) { setMoveMsg({ text: "אי אפשר להזיז לזמן שכבר עבר", ok: false }); return; }
    const prev = c.scheduledAt;
    setCampaigns((cs) => cs.map((x) => (x.id === c.id ? { ...x, scheduledAt: to.toISOString() } : x)));
    const r = await fetch(`/api/campaigns/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scheduledAt: to.toISOString() }) }).catch(() => null);
    if (!r || !r.ok) {
      setCampaigns((cs) => cs.map((x) => (x.id === c.id ? { ...x, scheduledAt: prev } : x)));
      setMoveMsg({ text: "ההזזה לא נשמרה, נסה שוב", ok: false });
      return;
    }
    setMoveMsg({ text: `"${c.title}" הועבר ל${dayLabel(key, israelDayKey(new Date(now)))} ${dm(key)} ב-${hhmm(to)}`, ok: true });
    reload();
  }

  useEffect(() => {
    // הפרופילים נחוצים לתחזית (שעות, מרווחים, מכסה). משתמש רגיל מקבל רק את הפרופיל שלו
    const load = () => Promise.all([
      fetch("/api/campaigns").then((r) => r.json()).catch(() => []),
      fetch("/api/profiles").then((r) => r.json()).catch(() => []),
    ]).then(([c, p]) => {
      setCampaigns(Array.isArray(c) ? c : []);
      setProfiles(Array.isArray(p) ? p : []);
      setNow(Date.now());
      setLoading(false);
    });
    load();
    fetch("/api/templates").then((r) => r.json()).then((d) => setTemplates(Array.isArray(d) ? d : [])).catch(() => {});
    // רענון כל דקה, רק כשהלשונית גלויה (חוסך פניות לשרת)
    const interval = setInterval(() => { if (!document.hidden) load(); }, 60000);
    return () => clearInterval(interval);
  }, []);

  function plannedGroups(c: { templateIds?: string; groupIds?: string }) {
    try {
      const ids: string[] = JSON.parse(c.templateIds || "[]");
      const fromTemplates = ids.reduce((sum, tid) => sum + (templates.find((t) => t.id === tid)?.groups.length || 0), 0);
      return fromTemplates || (JSON.parse(c.groupIds || "[]") as string[]).length;
    } catch { return 0; }
  }

  const fc = useMemo(
    () => forecastAll(profiles, campaigns, (c) => plannedGroups(c as Campaign), new Date(now || 0)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- plannedGroups תלוי רק ב-templates
    [profiles, campaigns, templates, now],
  );

  async function saveEdit(id: string) {
    setSaving(true);
    await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scheduledAt: editDate ? new Date(editDate).toISOString() : null }),
    });
    setSaving(false);
    setEditingId(null);
    const c = await fetch("/api/campaigns").then((r) => r.json()).catch(() => null);
    if (Array.isArray(c)) setCampaigns(c);
  }


  function startEdit(c: Campaign) {
    setEditingId(c.id);
    if (c.scheduledAt) {
      const d = new Date(c.scheduledAt);
      const pad = (n: number) => String(n).padStart(2, "0");
      setEditDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
    } else setEditDate("");
  }

  const colors = profileColorMap(profiles.map((p) => p.userId));
  const colorOf = (uid: string | null) => (uid && colors[uid]) || DEFAULT_COLOR;
  const nameOf = (uid: string | null) => profiles.find((p) => p.userId && p.userId === uid)?.name;
  // הבורר "מציג את" (פרופיל) + סינון לפי מצב
  const byProfile = campaigns.filter((c) => businessFilter === "all" || c.userId === businessFilter);
  const catCount = (k: Cat) => byProfile.filter((c) => catOf(c) === k).length;
  const filtered = byProfile.filter((c) => catFilter === "all" || catOf(c) === catFilter);
  const opened = campaigns.find((c) => c.id === openId) || null;
  const shownProfiles = profiles.filter((p) => p.userId && (businessFilter === "all" || p.userId === businessFilter));

  const todayKey = israelDayKey(new Date(now || 0));
  const startKey = addDaysKey(todayKey, offset);
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(startKey, i));

  const dayKeyOf = (c: Campaign) => (c.scheduledAt ? israelDayKey(new Date(c.scheduledAt)) : null);
  const scheduledOn = (key: string) => filtered
    .filter((c) => dayKeyOf(c) === key)
    .sort(bySchedule);
  // קמפיין שנקבע ליום קודם ועדיין ירוץ ביום הזה (גלש בגלל תור/מכסה/שעות)
  const continuingOn = (key: string) => filtered.filter((c) => {
    const f = fc.byCampaign[c.id];
    const k = dayKeyOf(c);
    if (!f?.start || !f.end || !k || k >= key) return false;
    return israelDayKey(f.end) >= key && israelDayKey(f.start) <= key;
  });
  const plannedPosts = (key: string) => shownProfiles.reduce((n, p) => n + (fc.perDay[p.userId!]?.[key] || 0), 0);
  const limitProfiles = (key: string) => shownProfiles.filter((p) => fc.limitDays[p.userId!]?.includes(key));

  // שלב "ממתין לאישור" בוטל (2026-09) - במקומו: כמה פוסטים כבר יצאו היום
  const publishedToday = byProfile.reduce((n, c) => n + c.posts.filter((p) => p.publishedAt && israelDayKey(new Date(p.publishedAt)) === israelDayKey(new Date(now || 0))).length, 0);
  const inRange = days.reduce((n, k) => n + scheduledOn(k).length, 0);
  const scheduledList = filtered.filter((c) => c.scheduledAt).sort(bySchedule);
  const unscheduled = filtered.filter((c) => !c.scheduledAt);

  function renderDay(k: string, mobile = false) {
    const isToday = k === todayKey;
    const list = scheduledOn(k);
    const cont = continuingOn(k);
    const posts = plannedPosts(k);
    const full = limitProfiles(k);
    const empty = list.length === 0 && cont.length === 0;
    const isPast = k < todayKey;
    const header = (
      <div className={`flex items-center justify-between gap-2 ${mobile ? "mb-2" : "px-3 py-2 border-b " + (isToday ? "bg-indigo-600 border-indigo-500 text-white" : "bg-white border-slate-100")}`}>
        <div className={mobile ? "flex items-baseline gap-2" : "text-center w-full"}>
          <div className={`font-extrabold ${mobile ? "text-lg" : "text-sm"} ${isToday && !mobile ? "text-white" : isToday ? "text-indigo-600" : "text-slate-800"}`}>{dayLabel(k, todayKey)}</div>
          <div className={`text-xs ${isToday && !mobile ? "text-indigo-100" : "text-slate-400"}`}>{dm(k)}</div>
          {!mobile && posts > 0 && <div className={`text-[11px] ${isToday ? "text-indigo-100" : "text-slate-500"}`}>{posts} פוסטים מתוכננים</div>}
        </div>
        {mobile && posts > 0 && <div className="text-xs text-slate-500 whitespace-nowrap">{posts} פוסטים מתוכננים</div>}
      </div>
    );
    return (
      <div key={k} data-testid="schedule-day" data-day={k}
        onDragOver={!mobile && dragId && !isPast ? (e) => { e.preventDefault(); if (dropKey !== k) setDropKey(k); } : undefined}
        onDragLeave={!mobile ? () => setDropKey((d) => (d === k ? null : d)) : undefined}
        onDrop={!mobile && dragId && !isPast ? (e) => { e.preventDefault(); dropOn(k); } : undefined}
        className={mobile ? "" : `rounded-2xl border overflow-hidden flex flex-col transition-colors ${dropKey === k ? "border-indigo-500 ring-2 ring-indigo-400" : isToday ? "border-indigo-400 ring-1 ring-indigo-400" : "border-slate-200"} ${isPast ? "opacity-70" : ""}`}>
        {header}
        <div className={`space-y-2 ${mobile ? "" : "p-2 bg-slate-50/60 flex-1 min-h-[160px]"}`}>
          {full.length > 0 && (
            <div className="text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
              ⚠ עומס: {full.map((p) => p.name).join(", ")} {full.length > 1 ? "מגיעים" : "מגיע/ה"} למכסה היומית - השאר נדחה
            </div>
          )}
          {cont.map((c) => (
            <ScheduleCard key={`cont-${c.id}`} c={c} f={fc.byCampaign[c.id]} limitDays={fc.limitDays[c.userId ?? ""]} color={colorOf(c.userId)} refKey={k} todayKey={todayKey} now={now} continued onOpen={() => setOpenId(c.id)} />
          ))}
          {list.map((c) => (
            <ScheduleCard key={c.id} c={c} f={fc.byCampaign[c.id]} limitDays={fc.limitDays[c.userId ?? ""]} color={colorOf(c.userId)}
              ownerName={isAdmin ? nameOf(c.userId) : undefined} refKey={k} todayKey={todayKey} now={now}
              onOpen={() => setOpenId(c.id)}
              draggable={!mobile && canMove(c)}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.id); setDragId(c.id); setMoveMsg(null); }} />
          ))}
          {!isPast && (
            <Link href={`/campaigns/new?date=${k}`} data-testid="schedule-add"
              className={`block text-center rounded-xl border-2 border-dashed border-slate-200 text-slate-400 hover:text-indigo-600 hover:border-indigo-300 hover:bg-white transition-colors ${empty ? "py-5 text-sm" : "py-1.5 text-xs"}`}>
              + לתזמן כאן
            </Link>
          )}
          {isPast && empty && <div className="text-xs text-slate-300 text-center pt-3">—</div>}
        </div>
      </div>
    );
  }

  return (
    <main className="min-h-screen text-slate-900" dir="rtl">
      <div className="max-w-7xl mx-auto px-4 md:px-8 pt-2 md:pt-8 pb-8">
        <div className="flex items-center justify-between gap-3 mb-5">
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold">לוח תזמונים</h1>
            <p className="text-sm text-slate-500 mt-1">מתי כל קמפיין יתחיל ויסתיים בפועל</p>
          </div>
          <div className="flex gap-1.5 md:gap-2 flex-shrink-0">
            <button onClick={() => setView("week")} className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors ${view === "week" ? "bg-indigo-600 text-white" : "bg-white border border-slate-200 hover:border-slate-300"}`}>שבוע</button>
            <button onClick={() => setView("month")} data-testid="view-month" className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors ${view === "month" ? "bg-indigo-600 text-white" : "bg-white border border-slate-200 hover:border-slate-300"}`}>חודש</button>
            <button onClick={() => setView("list")} className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors ${view === "list" ? "bg-indigo-600 text-white" : "bg-white border border-slate-200 hover:border-slate-300"}`}>רשימה</button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 mb-5">
          {[
            { label: "פוסטים מתוכננים היום", value: plannedPosts(todayKey), color: "text-indigo-600" },
            { label: "קמפיינים ב-7 הימים", value: inRange, color: "text-emerald-600" },
            { label: "פורסמו היום", value: publishedToday, color: "text-amber-600" },
          ].map((s) => (
            <div key={s.label} className="bg-white border rounded-2xl p-3 md:p-4 text-center">
              <div className={`text-2xl font-extrabold ${s.color}`}>{loading ? "…" : s.value}</div>
              <div className="text-xs text-slate-500 mt-1">{s.label}</div>
            </div>
          ))}
        </div>

        {/* מקרא הצבעים, וגם סינון: לחיצה על צבע מציגה רק אותו */}
        <div className="flex gap-1.5 overflow-x-auto pb-1 mb-3 -mx-1 px-1" data-testid="status-filter">
          <button type="button" onClick={() => setCatFilter("all")}
            className={`flex-shrink-0 rounded-full px-3 py-1.5 text-xs font-bold border transition-colors ${catFilter === "all" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-slate-200"}`}>
            הכול {byProfile.length}
          </button>
          {CATS.map((x) => (
            <button key={x.key} type="button" data-cat={x.key} onClick={() => setCatFilter(catFilter === x.key ? "all" : x.key)}
              className={`flex-shrink-0 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold border transition-colors ${catFilter === x.key ? "text-white" : "bg-white text-slate-700 border-slate-200"}`}
              style={catFilter === x.key ? { background: x.bar, borderColor: x.bar } : undefined}>
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: catFilter === x.key ? "#fff" : x.bar }} />
              {x.label} <span className={catFilter === x.key ? "text-white/80" : "text-slate-400"}>{catCount(x.key)}</span>
            </button>
          ))}
        </div>

        {moveMsg && (
          <div className={`text-sm rounded-xl px-3 py-2 mb-3 flex justify-between gap-2 ${moveMsg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`} data-testid="move-msg">
            <span>{moveMsg.ok ? "✓ " : "⚠ "}{moveMsg.text}</span>
            <button type="button" onClick={() => setMoveMsg(null)} aria-label="סגירה">✕</button>
          </div>
        )}

        <div className="text-xs text-slate-500 bg-white/70 border border-slate-200 rounded-xl px-3 py-2 mb-5 leading-relaxed">
          כל פרופיל מפרסם פוסט אחד בכל פעם, עם המרווח והשעות שנקבעו לו. קמפיינים של אותו פרופיל לא יוצאים ביחד: השני מחכה בתור עד שהראשון מסתיים. השעות כאן הן הערכה לפי ההגדרות האלה. <span className="hidden md:inline">אפשר לגרור קמפיין מתוזמן ליום אחר, </span>ולחיצה על קמפיין פותחת את הפרטים והפעולות.
        </div>

        {loading ? (
          <div className="text-center text-slate-400 py-20">טוען...</div>
        ) : view === "week" ? (
          <>
            <div className="flex items-center justify-between mb-4 gap-2">
              <button onClick={() => setOffset((o) => o - 7)} className="bg-white border border-slate-200 hover:border-slate-300 rounded-xl px-3 md:px-4 py-2 text-sm transition-colors">→ 7 ימים קודמים</button>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-700">{dm(days[0])} – {dm(days[6])}</span>
                {offset !== 0 && <button onClick={() => setOffset(0)} className="text-xs bg-indigo-50 text-indigo-700 font-bold rounded-lg px-2 py-1">להיום</button>}
              </div>
              <button onClick={() => setOffset((o) => o + 7)} className="bg-white border border-slate-200 hover:border-slate-300 rounded-xl px-3 md:px-4 py-2 text-sm transition-colors">7 ימים הבאים ←</button>
            </div>

            {/* מחשב: 7 עמודות, מתחילות מהיום */}
            <div className="hidden md:grid grid-cols-7 gap-2" data-testid="schedule-grid" onDragEnd={() => { setDragId(null); setDropKey(null); }}>
              {days.map((k) => renderDay(k))}
            </div>

            {/* טלפון: רשימה לפי ימים */}
            <div className="md:hidden space-y-6" data-testid="schedule-agenda">
              {days.map((k) => renderDay(k, true))}
            </div>
          </>
        ) : view === "month" ? (
          <MonthView monthOffset={monthOffset} setMonthOffset={setMonthOffset} todayKey={todayKey}
            itemsOn={(k) => [...continuingOn(k), ...scheduledOn(k)]} limitOn={(k) => limitProfiles(k).length > 0}
            onPickDay={(k) => { setOffset(Math.round((keyToNoon(k).getTime() - keyToNoon(todayKey).getTime()) / 86400000)); setView("week"); }} />
        ) : (
          <div className="space-y-6">
            {scheduledList.length === 0 && unscheduled.length === 0 && (
              <div className="text-center text-slate-500 py-20">
                <div className="text-5xl mb-4">📅</div>
                <p>אין קמפיינים</p>
                <Link href="/campaigns/new" className="text-indigo-600 hover:underline mt-2 inline-block text-sm">צור קמפיין חדש</Link>
              </div>
            )}
            {[{ title: "מתוזמנים", list: scheduledList }, { title: "ללא תזמון", list: unscheduled }].filter((g) => g.list.length > 0).map((g) => (
              <div key={g.title}>
                <div className="text-sm font-bold text-slate-500 mb-3">{g.title}</div>
                <div className="space-y-2">
                  {g.list.map((c) => {
                    const k = dayKeyOf(c);
                    const line = forecastLine(c, fc.byCampaign[c.id], k || todayKey, todayKey, now, fc.limitDays[c.userId ?? ""]);
                    const info = liveInfo(c);
                    const col = colorOf(c.userId);
                    return (
                      <div key={c.id} className="bg-white border rounded-2xl p-4 border-r-4" style={{ borderRightColor: col.dot }}>
                        {editingId === c.id ? (
                          <div className="space-y-3">
                            <div className="font-semibold text-sm">{c.title}</div>
                            <input type="datetime-local" className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2 text-sm" value={editDate} onChange={(e) => setEditDate(e.target.value)} />
                            <div className="flex gap-2">
                              <button onClick={() => setEditingId(null)} className="flex-1 bg-slate-100 hover:bg-slate-200 rounded-xl p-2 text-sm">ביטול</button>
                              <button onClick={() => saveEdit(c.id)} disabled={saving} className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl p-2 text-sm font-bold">{saving ? "שומר..." : "שמור"}</button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-3 flex-wrap">
                            {k && (
                              <div className="text-center bg-slate-50 rounded-xl px-3 py-1.5 flex-shrink-0">
                                <div className="text-[11px] text-slate-500">{dayLabel(k, todayKey)}</div>
                                <div className="text-lg font-extrabold">{dm(k)}</div>
                              </div>
                            )}
                            <div className="flex-1 min-w-[180px]">
                              <div className="flex items-center gap-2 flex-wrap">
                                {c.scheduledAt && <span className="font-extrabold">{hhmm(new Date(c.scheduledAt))}</span>}
                                <span className="font-semibold text-sm">{c.title}</span>
                                <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${info.bg} ${info.color}`}>{info.label}</span>
                                {isAdmin && nameOf(c.userId) && <span className="text-[11px] font-bold" style={{ color: col.text }}>{nameOf(c.userId)}</span>}
                              </div>
                              {line && <div className={`text-xs mt-1 ${line.tone}`}>{line.text}</div>}
                            </div>
                            <div className="flex gap-2 flex-shrink-0">
                              <button onClick={() => startEdit(c)} className="text-xs bg-slate-100 hover:bg-slate-200 rounded-lg px-3 py-1.5">✏️ {c.scheduledAt ? "שנה זמן" : "קבע זמן"}</button>
                              <button onClick={() => setOpenId(c.id)} className="text-xs bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg px-3 py-1.5">פרטים ופעולות</button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {opened && (
        <QuickView key={opened.id} c={opened} todayKey={todayKey} nowMs={now}
          ownerName={isAdmin ? nameOf(opened.userId) : undefined}
          line={forecastLine(opened, fc.byCampaign[opened.id], opened.scheduledAt ? israelDayKey(new Date(opened.scheduledAt)) : todayKey, todayKey, now, fc.limitDays[opened.userId ?? ""])}
          onClose={() => setOpenId(null)}
          onChanged={() => { reload(); }}
          onDeleted={(id) => { setOpenId(null); setCampaigns((cs) => cs.filter((x) => x.id !== id)); }} />
      )}
    </main>
  );
}

// תצוגת חודש: כל החודש במבט אחד. לחיצה על יום פותחת את השבוע שמתחיל בו.
function MonthView({ monthOffset, setMonthOffset, todayKey, itemsOn, limitOn, onPickDay }: {
  monthOffset: number; setMonthOffset: (fn: (n: number) => number) => void; todayKey: string;
  itemsOn: (k: string) => Campaign[]; limitOn: (k: string) => boolean; onPickDay: (k: string) => void;
}) {
  const [y0, m0] = todayKey.split("-").map(Number);
  const total = (y0 * 12 + (m0 - 1)) + monthOffset;
  const y = Math.floor(total / 12), m = (total % 12) + 1;
  const first = `${y}-${String(m).padStart(2, "0")}-01`;
  const startKey = addDaysKey(first, -weekdayOf(first)); // מתחילים ביום ראשון
  const cells = Array.from({ length: 42 }, (_, i) => addDaysKey(startKey, i));
  const weeks = cells[35].slice(0, 7) === first.slice(0, 7) ? 6 : 5;
  const monthName = new Date(`${first}T12:00:00Z`).toLocaleDateString("he-IL", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div data-testid="schedule-month">
      <div className="flex items-center justify-between mb-4 gap-2">
        <button onClick={() => setMonthOffset((o) => o - 1)} className="bg-white border border-slate-200 hover:border-slate-300 rounded-xl px-3 md:px-4 py-2 text-sm">→ חודש קודם</button>
        <div className="flex items-center gap-2">
          <span className="text-sm md:text-base font-extrabold text-slate-800">{monthName}</span>
          {monthOffset !== 0 && <button onClick={() => setMonthOffset(() => 0)} className="text-xs bg-indigo-50 text-indigo-700 font-bold rounded-lg px-2 py-1">החודש</button>}
        </div>
        <button onClick={() => setMonthOffset((o) => o + 1)} className="bg-white border border-slate-200 hover:border-slate-300 rounded-xl px-3 md:px-4 py-2 text-sm">חודש הבא ←</button>
      </div>
      <div className="grid grid-cols-7 gap-1 md:gap-2 text-center text-[11px] md:text-xs font-bold text-slate-500 mb-1">
        {DAY_FULL.map((d) => <div key={d}><span className="md:hidden">{d.slice(0, 1)}</span><span className="hidden md:inline">{d}</span></div>)}
      </div>
      <div className="grid grid-cols-7 gap-1 md:gap-2">
        {cells.slice(0, weeks * 7).map((k) => {
          const inMonth = k.slice(0, 7) === first.slice(0, 7);
          const items = itemsOn(k);
          const isToday = k === todayKey;
          return (
            <button key={k} type="button" onClick={() => onPickDay(k)} data-testid="month-day" data-day={k}
              className={`text-right rounded-xl border p-1 md:p-1.5 min-h-[58px] md:min-h-[104px] flex flex-col gap-0.5 transition-colors hover:border-indigo-300 ${inMonth ? "bg-white" : "bg-slate-50 opacity-60"} ${isToday ? "border-indigo-500 ring-1 ring-indigo-400" : "border-slate-200"}`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-extrabold ${isToday ? "bg-indigo-600 text-white rounded-full w-5 h-5 grid place-items-center" : "text-slate-700"}`}>{Number(k.slice(8))}</span>
                {limitOn(k) && <span title="יום עמוס - מגיעים למכסה היומית" className="text-[10px]">⚠</span>}
              </div>
              {/* טלפון: נקודות צבע. מחשב: עד 3 שמות */}
              <div className="flex flex-wrap gap-0.5 md:hidden">
                {items.slice(0, 6).map((c) => <span key={c.id} className="w-2 h-2 rounded-full" style={{ background: catStyle(catOf(c)).bar }} />)}
              </div>
              <div className="hidden md:flex flex-col gap-0.5">
                {items.slice(0, 3).map((c) => (
                  <span key={c.id} className="truncate text-[11px] rounded px-1 py-0.5 border-r-2"
                    style={{ background: catStyle(catOf(c)).tint, borderRightColor: catStyle(catOf(c)).bar }}>
                    {c.scheduledAt && israelDayKey(new Date(c.scheduledAt)) === k ? `${hhmm(new Date(c.scheduledAt))} ` : "↪ "}{c.title}
                  </span>
                ))}
                {items.length > 3 && <span className="text-[10px] text-slate-500">+{items.length - 3} עוד</span>}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
