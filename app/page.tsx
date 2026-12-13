"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useSession } from "next-auth/react";
import HealthPanel from "@/components/HealthPanel";
import CampaignCard, { type CampaignCardData } from "@/components/CampaignCard";
import ImageViewer from "@/components/ImageViewer";
import { forecastAll, israelDayKey } from "@/lib/scheduleForecast";
import { todayPosts } from "@/lib/todayPosts";
import { extensionStatus } from "@/lib/extensionStatus";
import { profileColorMap } from "@/lib/profileColors";
import { useProfileFilter } from "@/lib/useProfileFilter";

type Posting = { startHour: number; endHour: number; minGapMin: number; maxGapMin: number };
type ProfileRow = {
  id: string; name: string; userId: string | null; isActive: boolean;
  dailyLimit: number; postsToday: number; nextPostAt: string | null;
  extensionLastSeenAt?: string | null; posting?: Posting;
};
type CampaignLite = CampaignCardData & {
  createdAt: string;
  posts: { status: string; publishedAt?: string | null; createdAt?: string }[];
};

const hh = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
const QUEUE_PAUSED = ["paused", "draft", "pending_approval", "rejected"];

// מתי הפוסט הבא באמת יוצא: אותה תחזית של לוח התזמונים (מועד הקמפיין, שעות הפרסום,
// המרווח והמכסה). קודם הוצג "בדקות הקרובות" גם כשהקמפיין הבא מתוזמן ל-17:00.
function nextPostText(p: ProfileRow, queued: number, nextStart: Date | null, nowMs: number): string {
  if (!p.isActive) return "הפרופיל מושבת";
  if (queued === 0) return "אין פוסטים בתור";
  if (!nextStart) return p.postsToday >= p.dailyLimit ? "הגיע למכסה היומית - ימשיך מחר" : "אין פוסטים בתור";
  const min = Math.round((nextStart.getTime() - nowMs) / 60000);
  if (min <= 2) return "הפוסט הבא בדקות הקרובות";
  if (min < 60) return `הפוסט הבא בעוד ${min} דקות`;
  const time = nextStart.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jerusalem" });
  const day = israelDayKey(nextStart), today = israelDayKey(new Date(nowMs));
  const tomorrow = israelDayKey(new Date(nowMs + 86400000));
  const prefix = day === today ? "" : day === tomorrow ? "מחר " : `${nextStart.toLocaleDateString("he-IL", { day: "numeric", month: "numeric", timeZone: "Asia/Jerusalem" })} `;
  return `הפוסט הבא ${prefix}ב-${time}${p.postsToday >= p.dailyLimit && day !== today ? " (הגיע למכסה היומית)" : ""}`;
}

// הברכה לפי השעה בדפדפן (שעון ישראל). השרת רץ בשעון אחר, אז בזמן הטעינה מציגים "שלום"
// ורק בדפדפן מחליפים - אחרת הברכה של השרת לא תאמה לדפדפן (שגיאת React 418 בדף הבית).
const noSubscribe = () => () => {};
function useGreeting() { return useSyncExternalStore(noSubscribe, greeting, () => "שלום"); }

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "לילה טוב" : h < 12 ? "בוקר טוב" : h < 17 ? "צהריים טובים" : h < 21 ? "ערב טוב" : "לילה טוב";
}

// טבעת התקדמות: כמה פורסמו היום מתוך המכסה היומית
function Ring({ value, max, color, size = 104 }: { value: number; max: number; color: string; size?: number }) {
  const pct = Math.min(100, Math.round((value / Math.max(1, max)) * 100));
  return (
    <div className="rounded-full grid place-items-center flex-shrink-0" style={{ width: size, height: size, background: `conic-gradient(${color} ${pct}%, #eef0f6 0)` }}>
      <div className="rounded-full bg-white grid place-items-center text-center leading-tight" style={{ width: size - 24, height: size - 24 }}>
        <div>
          <div className="text-2xl font-extrabold text-slate-900">{value}</div>
          <div className="text-[11px] text-slate-500">מתוך {max}</div>
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  const { data: session } = useSession();
  const [allProfiles, setProfiles] = useState<ProfileRow[]>([]);
  const [allCampaigns, setCampaigns] = useState<CampaignLite[]>([]);
  const [fullImage, setFullImage] = useState<string | null>(null);
  const greet = useGreeting();
  const pick = useProfileFilter();
  const [loaded, setLoaded] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0); // זמן הטעינה - לא Date.now() בזמן ציור

  useEffect(() => {
    const load = () => Promise.all([
      fetch("/api/profiles").then((r) => r.json()).catch(() => []),
      fetch("/api/campaigns").then((r) => r.json()).catch(() => []),
    ]).then(([p, c]) => {
      setProfiles(Array.isArray(p) ? p : []);
      setCampaigns(Array.isArray(c) ? c : []);
      setLoaded(true);
      setLoadedAt(Date.now());
    });
    load();
    // רענון כל 2 דקות ורק כשהדף מוצג (חיסכון בפניות לשרת)
    const t = setInterval(() => { if (!document.hidden) load(); }, 120000);
    return () => clearInterval(t);
  }, []);

  const isAdmin = (session?.user as { role?: string })?.role === "admin";
  // אדמין שבחר פרופיל בבורר "מציג את" - רואה רק אותו (כותרת, כרטיסים, קמפיינים אחרונים).
  // משתמש רגיל ממילא מקבל מהשרת רק את שלו.
  const picked = isAdmin && pick !== "all" ? pick : null;
  const profiles = picked ? allProfiles.filter((p) => (p.userId || p.id) === picked) : allProfiles;
  const campaigns = picked ? allCampaigns.filter((c) => c.userId === picked) : allCampaigns;
  const weekAgo = loadedAt - 7 * 86400000;
  const posts = campaigns.flatMap((c) => c.posts || []);
  const { published: publishedToday, waitingAdmin: waitingAdminToday } = todayPosts(posts, loadedAt || 0);
  // אחוז הצלחה השבוע: מתוך פוסטים שהסתיימו (יצאו או נכשלו) ב-7 הימים האחרונים
  const weekDone = posts.filter((p) => p.createdAt && new Date(p.createdAt).getTime() >= weekAgo && ["published", "pending_admin", "failed"].includes(p.status));
  const weekOk = weekDone.filter((p) => p.status !== "failed").length;
  const successPct = weekDone.length ? Math.round((weekOk / weekDone.length) * 100) : null;
  const queuedFor = (uid: string | null) =>
    campaigns.filter((c) => c.userId === uid && !QUEUE_PAUSED.includes(c.status))
      .reduce((n, c) => n + (c.posts || []).filter((p) => p.status === "pending" || p.status === "running").length, 0);
  const totalQueued = campaigns.filter((c) => !QUEUE_PAUSED.includes(c.status))
    .reduce((n, c) => n + (c.posts || []).filter((p) => p.status === "pending" || p.status === "running").length, 0);
  const activeCampaigns = campaigns.filter((c) => (c.posts || []).some((p) => p.status === "pending" || p.status === "running") && !QUEUE_PAUSED.includes(c.status)).length;
  const pendingApproval = campaigns.filter((c) => c.status === "pending_approval").length;
  const recent = [...campaigns].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 3);
  const colors = profileColorMap(allProfiles.map((p) => p.userId || p.id));
  // משתמש רגיל: שם הפרופיל שלו (לא שם הכניסה הישן מה-session). אדמין: השם שלו.
  const ownProfileName = !isAdmin ? allProfiles.find((p) => p.userId === (session?.user as { id?: string })?.id)?.name || allProfiles[0]?.name : null;
  const pickedName = picked ? allProfiles.find((p) => (p.userId || p.id) === picked)?.name || null : null;
  const displayName = (ownProfileName || session?.user?.name || "").trim();
  // "שירה AI" -> "שירה AI" (שם קצר נשאר שלם; רק שם ארוך מקוצר לשם הפרטי)
  const firstName = displayName.split(/\s+/).length <= 2 ? displayName : displayName.split(/\s+/)[0];

  // תחזית לכל פרופיל (רק הקמפיינים שלו) - הפוסט הבא = ההתחלה המוקדמת מבין הקמפיינים שלו
  const fc = loadedAt ? forecastAll(profiles, campaigns, () => 0, new Date(loadedAt)) : null;
  const nextStartFor = (uid: string | null) => {
    if (!fc || !uid) return null;
    const starts = campaigns.filter((c) => c.userId === uid).map((c) => fc.byCampaign[c.id]?.start).filter((d): d is Date => !!d);
    return starts.length ? new Date(Math.min(...starts.map((d) => d.getTime()))) : null;
  };

  const kpis = [
    { v: publishedToday, l: "פורסמו היום" },
    { v: totalQueued, l: "ממתינים בתור" },
    { v: successPct === null ? "—" : `${successPct}%`, l: "הצלחה השבוע" },
    { v: activeCampaigns, l: "קמפיינים פעילים" },
  ];

  return (
    <div className="min-h-screen text-slate-900 px-4 md:px-8 pt-2 md:pt-8 pb-8 max-w-6xl" dir="rtl">
      {/* כותרת צבעונית עם המספרים החשובים */}
      <div className="relative overflow-hidden rounded-3xl p-5 md:p-7 text-white bg-gradient-to-l from-pink-600 via-purple-600 to-indigo-600 shadow-xl shadow-indigo-500/20 mb-5">
        <div className="absolute -left-16 -top-20 w-64 h-64 rounded-full bg-white/10" />
        <div className="absolute left-24 -bottom-24 w-48 h-48 rounded-full bg-white/5" />
        <div className="relative">
          {/* אדמין שבחר פרופיל: הכותרת היא הפרופיל שמוצג (הנתונים כולם שלו), והברכה למנהל בשורה קטנה */}
          {pickedName ? (
            <>
              <div className="text-white/80 text-sm" data-testid="viewer-line">{greet}{firstName ? `, ${firstName}` : ""} · מציג את הפרופיל</div>
              <h1 className="text-2xl md:text-3xl font-extrabold" data-testid="picked-title">{pickedName}</h1>
            </>
          ) : (
            <h1 className="text-2xl md:text-3xl font-extrabold">{greet}{firstName ? `, ${firstName}` : ""} 👋</h1>
          )}
          <p className="text-white/85 mt-1 text-sm md:text-base">
            {!loaded ? "טוען..." : publishedToday + waitingAdminToday > 0 ? `המערכת עובדת. היום ${publishedToday === 1 ? "פוסט אחד פורסם" : `${publishedToday} פוסטים פורסמו`} בקבוצות${waitingAdminToday ? ` ועוד ${waitingAdminToday} ממתינים לאישור מנהל הקבוצה` : ""}.` : totalQueued > 0 ? `${totalQueued} פוסטים מחכים בתור.` : "אין כרגע פוסטים בתור."}
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 md:gap-3 mt-5">
            {kpis.map((k) => (
              <div key={k.l} className="bg-white/15 backdrop-blur-sm rounded-2xl px-4 py-3">
                <div className="text-2xl md:text-3xl font-extrabold">{loaded ? k.v : "…"}</div>
                <div className="text-xs md:text-sm text-white/85">{k.l}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <HealthPanel compact onlyUserId={picked} />

      {pendingApproval > 0 && (
        <Link href="/campaigns" className="flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-5 hover:bg-amber-100 transition-colors">
          <span className="text-xl">🔔</span>
          <div className="flex-1 font-bold text-amber-900">יש {pendingApproval} קמפיין{pendingApproval > 1 ? "ים" : ""} שממתינים לאישורך</div>
          <span className="bg-amber-500 text-white rounded-xl px-4 py-2 text-sm font-bold">לאישור</span>
        </Link>
      )}

      {/* כרטיס לכל פרופיל. משתמש רגיל מקבל מהשרת רק את הפרופיל שלו */}
      <div className="grid md:grid-cols-2 gap-4 mb-6" data-testid="profile-rows">
        {loaded && profiles.length === 0 && (
          <div className="bg-white rounded-2xl p-5 text-sm text-slate-500 shadow-sm">
            אין עדיין פרופיל. <Link href="/profiles" className="text-indigo-600 underline">להוספת פרופיל</Link>
          </div>
        )}
        {profiles.map((p) => {
          const ext = extensionStatus(p.extensionLastSeenAt);
          const queued = queuedFor(p.userId);
          const color = colors[p.userId || p.id];
          const w = p.posting;
          return (
            <div key={p.id} data-testid="profile-row"
              className="bg-white rounded-2xl p-4 md:p-5 flex items-center gap-4 border-t-[5px] shadow-[0_8px_24px_-14px_rgba(15,23,42,0.25)]"
              style={{ borderTopColor: color?.dot }}>
              <Ring value={p.postsToday} max={p.dailyLimit} color={color?.dot || "#6366f1"} size={84} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5">
                  <span className="w-10 h-10 rounded-full flex-shrink-0 grid place-items-center text-white font-extrabold" style={{ background: color?.dot }}>
                    {p.name.trim().slice(0, 1)}
                  </span>
                  <div className="min-w-0">
                    <div className="font-extrabold text-lg truncate">{p.name}</div>
                    {!p.isActive
                      ? <span className="inline-block text-[11px] font-bold rounded-full px-2.5 py-0.5 bg-slate-100 text-slate-500">מושבת</span>
                      : <span className={`inline-block text-[11px] font-bold rounded-full px-2.5 py-0.5 ${ext.ok ? "bg-green-100 text-green-700" : ext.ok === false ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-500"}`}>
                          ● {ext.ok ? "התוסף מחובר" : ext.text.replace(/^🔴\s*/, "").replace(/\s*-.*$/, "").replace("התוסף לא פנה כבר", "התוסף לא פנה")}
                        </span>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-4 mt-2.5 text-[13px] text-slate-600">
                  <span>בתור: <b className="text-slate-900">{queued}</b></span>
                  {w && !(w.startHour === 0 && w.endHour === 24) && <span>שעות: <b className="text-slate-900">{hh(w.startHour)}-{hh(w.endHour)}</b></span>}
                </div>
                <div className="mt-2 text-[13px] bg-slate-50 rounded-lg px-2.5 py-1.5 text-slate-700">
                  {p.isActive && ext.ok === false ? "💡 כנראה המחשב כבוי או כרום סגור" : `⏱ ${nextPostText(p, queued, nextStartFor(p.userId), loadedAt)}`}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {recent.length > 0 && (
        <>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-extrabold text-lg">קמפיינים אחרונים</h2>
            <Link href="/campaigns" className="text-sm text-indigo-600 font-bold">לכל הקמפיינים ←</Link>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {recent.map((c) => (
              <CampaignCard key={c.id} c={c} onImage={setFullImage}
                color={c.userId ? colors[c.userId] : undefined}
                ownerName={isAdmin && !picked && c.userId ? allProfiles.find((p) => p.userId === c.userId)?.name : undefined} />
            ))}
          </div>
        </>
      )}
      <ImageViewer src={fullImage} onClose={() => setFullImage(null)} />
    </div>
  );
}
