"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { getBusinessFilter } from "@/lib/businessFilter";
import { liveInfo } from "@/lib/liveStatus";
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
  posts: { status: string }[];
  userId: string | null;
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

function ScheduleCard({ c, f, color, ownerName, refKey, todayKey, now, continued, limitDays }: {
  c: Campaign; f?: FcResult; color: ProfileColor; ownerName?: string; refKey: string; todayKey: string; now: number; continued?: boolean; limitDays?: string[];
}) {
  const info = liveInfo(c);
  const total = c.posts.length;
  const sent = c.posts.filter((p) => p.status === "published" || p.status === "pending_admin").length;
  const pct = total ? Math.round((sent / total) * 100) : 0;
  const line = forecastLine(c, f, refKey, todayKey, now, limitDays);
  if (continued) {
    return (
      <Link href={`/campaigns/${c.id}`} data-testid="schedule-continued"
        className="block rounded-xl px-2.5 py-1.5 text-[12px] bg-white/70 border border-dashed hover:bg-white transition-colors"
        style={{ borderColor: color.dot }}>
        <span className="font-bold" style={{ color: color.text }}>↪ ממשיך:</span> <span className="text-slate-700">{c.title}</span>
        {line && <div className={`text-[11px] ${line.tone}`}>{line.text}</div>}
      </Link>
    );
  }
  return (
    <Link href={`/campaigns/${c.id}`} data-testid="schedule-card"
      className="block bg-white rounded-xl p-2.5 border border-slate-100 border-r-4 shadow-[0_6px_16px_-10px_rgba(15,23,42,0.3)] hover:shadow-[0_10px_22px_-10px_rgba(79,70,229,0.4)] transition-shadow"
      style={{ borderRightColor: color.dot }}>
      <div className="flex items-center gap-1.5 flex-wrap">
        {ownerName && (
          <span className="w-5 h-5 rounded-full text-white text-[10px] font-bold grid place-items-center flex-shrink-0" style={{ background: color.dot }} title={ownerName}>
            {ownerName.trim().slice(0, 1)}
          </span>
        )}
        {c.scheduledAt && <span className="text-sm font-extrabold text-slate-900">{hhmm(new Date(c.scheduledAt))}</span>}
        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${info.bg} ${info.color}`}>{info.label}</span>
      </div>
      <div className="text-[13px] font-semibold text-slate-800 leading-tight mt-1 line-clamp-2">{c.title}</div>
      {total > 0 && (
        <>
          <div className="h-1 rounded-full bg-slate-100 overflow-hidden mt-1.5">
            <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color.dot }} />
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{sent} מתוך {total} קבוצות</div>
        </>
      )}
      {line && <div className={`text-[11px] leading-snug mt-1 ${line.tone}`} data-testid="forecast">{line.text}</div>}
    </Link>
  );
}

export default function SchedulePage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(0);
  const [businessFilter, setBusinessFilterState] = useState(() => getBusinessFilter());
  const { data: session } = useSession();
  const isAdmin = (session?.user as { role?: string })?.role === "admin";
  const [view, setView] = useState<"week" | "list">("week");
  const [offset, setOffset] = useState(0); // בימים, ביחס להיום
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const handler = () => setBusinessFilterState(getBusinessFilter());
    window.addEventListener("businessFilterChange", handler);
    return () => window.removeEventListener("businessFilterChange", handler);
  }, []);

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

  async function deleteCampaign(id: string) {
    if (!confirm("למחוק את הקמפיין?")) return;
    await fetch(`/api/campaigns/${id}`, { method: "DELETE" });
    setCampaigns((cs) => cs.filter((c) => c.id !== id));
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
  const filtered = campaigns.filter((c) => businessFilter === "all" || c.userId === businessFilter);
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

  const pendingApproval = filtered.filter((c) => c.status === "pending_approval").length;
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
        className={mobile ? "" : `rounded-2xl border overflow-hidden flex flex-col ${isToday ? "border-indigo-400 ring-1 ring-indigo-400" : "border-slate-200"} ${isPast ? "opacity-70" : ""}`}>
        {header}
        <div className={`space-y-2 ${mobile ? "" : "p-2 bg-slate-50/60 flex-1 min-h-[160px]"}`}>
          {full.length > 0 && (
            <div className="text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
              ⚠ עומס: {full.map((p) => p.name).join(", ")} {full.length > 1 ? "מגיעים" : "מגיע/ה"} למכסה היומית - השאר נדחה
            </div>
          )}
          {cont.map((c) => (
            <ScheduleCard key={`cont-${c.id}`} c={c} f={fc.byCampaign[c.id]} limitDays={fc.limitDays[c.userId ?? ""]} color={colorOf(c.userId)} refKey={k} todayKey={todayKey} now={now} continued />
          ))}
          {list.map((c) => (
            <ScheduleCard key={c.id} c={c} f={fc.byCampaign[c.id]} limitDays={fc.limitDays[c.userId ?? ""]} color={colorOf(c.userId)}
              ownerName={isAdmin ? nameOf(c.userId) : undefined} refKey={k} todayKey={todayKey} now={now} />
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
          <div className="flex gap-2">
            <button onClick={() => setView("week")} className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors ${view === "week" ? "bg-indigo-600 text-white" : "bg-white border border-slate-200 hover:border-slate-300"}`}>ימים</button>
            <button onClick={() => setView("list")} className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors ${view === "list" ? "bg-indigo-600 text-white" : "bg-white border border-slate-200 hover:border-slate-300"}`}>רשימה</button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 mb-5">
          {[
            { label: "פוסטים מתוכננים היום", value: plannedPosts(todayKey), color: "text-indigo-600" },
            { label: "קמפיינים ב-7 הימים", value: inRange, color: "text-emerald-600" },
            { label: "ממתינים לאישור", value: pendingApproval, color: "text-amber-600" },
          ].map((s) => (
            <div key={s.label} className="bg-white border rounded-2xl p-3 md:p-4 text-center">
              <div className={`text-2xl font-extrabold ${s.color}`}>{loading ? "…" : s.value}</div>
              <div className="text-xs text-slate-500 mt-1">{s.label}</div>
            </div>
          ))}
        </div>

        <div className="text-xs text-slate-500 bg-white/70 border border-slate-200 rounded-xl px-3 py-2 mb-5 leading-relaxed">
          כל פרופיל מפרסם פוסט אחד בכל פעם, עם המרווח והשעות שנקבעו לו. קמפיינים של אותו פרופיל לא יוצאים ביחד: השני מחכה בתור עד שהראשון מסתיים. השעות כאן הן הערכה לפי ההגדרות האלה.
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
            <div className="hidden md:grid grid-cols-7 gap-2" data-testid="schedule-grid">
              {days.map((k) => renderDay(k))}
            </div>

            {/* טלפון: רשימה לפי ימים */}
            <div className="md:hidden space-y-6" data-testid="schedule-agenda">
              {days.map((k) => renderDay(k, true))}
            </div>
          </>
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
                              <button onClick={() => deleteCampaign(c.id)} className="text-xs bg-red-50 hover:bg-red-100 text-red-600 rounded-lg px-3 py-1.5">מחק</button>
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
    </main>
  );
}
