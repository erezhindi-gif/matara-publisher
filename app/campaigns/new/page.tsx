"use client";

import MemberCount from "@/components/MemberCount";
import { useState, useEffect, useMemo, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { useProfileFilter } from "@/lib/useProfileFilter";
import { getBusinessFilter } from "@/lib/businessFilter";
import { pickOwnerProfile, waLinkFromPhone } from "@/lib/ownerProfile";
import { IPhoneFrame, PostPreview } from "@/components/PostPreview";
import { forecastProfile, remainingPosts } from "@/lib/scheduleForecast";
import type { PostingSettings } from "@/lib/postingWindow";


const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי"];

type ContactLink = {
  id: string;
  label: string;
  type: string;
  value: string;
  businessId: string;
  isDefault: boolean;
};

type Template = {
  id: string;
  name: string;
  businessId: string;
  groups: { id: string }[];
};

type ProfileOption = {
  id: string;
  name: string;
  businessId: string;
  userId: string | null;
  whatsappPhone: string | null;
  // לתחזית התזמון (מגיע מ-/api/profiles)
  dailyLimit?: number;
  postsToday?: number;
  lastReset?: string | null;
  nextPostAt?: string | null;
  isActive?: boolean;
  posting?: PostingSettings;
};


type ScheduleMode = "now" | "once" | "weekly";
type ExistingCampaign = {
  id: string; title: string; status: string; userId: string | null; scheduledAt: string | null; createdAt: string;
  cancelledAt?: string | null; templateIds: string; groupIds?: string; posts: { status: string }[];
};

const pad2 = (n: number) => String(n).padStart(2, "0");
const localDateKey = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const hhmmOf = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const atOf = (dateKey: string, time: string) => new Date(`${dateKey}T${time || "10:00"}:00`);
// היום הקרוב (כולל היום) שבו יוצא קמפיין שבועי ביום dayIdx
function nextWeekday(fromKey: string, dayIdx: number) {
  const d = new Date(`${fromKey}T12:00:00`);
  d.setDate(d.getDate() + ((dayIdx - d.getDay() + 7) % 7));
  return localDateKey(d);
}

// ניתוח זמן אחד: מתי הקמפיין החדש יתחיל ויסתיים בפועל, לפי התור של הפרופיל הזה בלבד
// (אותה תחזית כמו בלוח התזמונים - lib/scheduleForecast)
function useSlotPlanner(profile: ProfileOption | null, existing: ExistingCampaign[], groupCount: number,
  plannedGroups: (c: ExistingCampaign) => number, now: number) {
  return useMemo(() => {
    const mine = profile?.userId ? existing.filter((c) => c.userId === profile.userId) : [];
    const base = mine.map((c) => ({ ...c, remaining: remainingPosts(c.posts, plannedGroups(c)) }));
    const fcProfile = profile ? { ...profile, dailyLimit: profile.dailyLimit ?? 150, postsToday: profile.postsToday ?? 0 } : null;
    const nowD = new Date(now);
    const analyze = (at: Date) => {
      if (!fcProfile) return null;
      const r = forecastProfile(fcProfile, [...base, {
        id: "__new", title: "הקמפיין החדש", status: "approved", scheduledAt: at,
        createdAt: new Date(now + 365 * 86400000), remaining: Math.max(1, groupCount),
      }], nowD);
      return r.byCampaign.__new;
    };
    // מתי הפרופיל כבר עסוק בכל שעה של היום (מהקמפיינים הקיימים שלו)
    const existingFc = fcProfile ? forecastProfile(fcProfile, base, nowD).byCampaign : {};
    const busyOn = (dateKey: string) => {
      const hours: Record<number, string> = {};
      for (const c of mine) {
        const f = existingFc[c.id];
        if (!f?.start || !f.end) continue;
        for (let h = 0; h < 24; h++) {
          const hs = atOf(dateKey, `${pad2(h)}:00`).getTime();
          if (f.start.getTime() < hs + 3600000 && f.end.getTime() >= hs) hours[h] = c.title;
        }
      }
      return hours;
    };
    const gapMs = profile?.posting ? ((profile.posting.minGapMin + profile.posting.maxGapMin) / 2) * 60000 : 270000;
    // השעה הראשונה ביום שבה הקמפיין יתחיל בזמן (בלי תור), בתוך שעות הפרסום, ויסתיים באותו יום
    const nextFree = (dateKey: string, from?: string) => {
      for (let m = 0; m < 24 * 60; m += 15) {
        const at = atOf(dateKey, `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`);
        if (at.getTime() < now) continue;
        if (from && hhmmOf(at) < from) continue;
        const r = analyze(at);
        if (r?.start && !r.delayReason && r.start.getTime() - at.getTime() <= gapMs * 1.5 && r.end && localDateKey(r.end) === dateKey && !r.truncated) return hhmmOf(at);
      }
      return null;
    };
    return { analyze, busyOn, nextFree };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- plannedGroups תלוי ב-templates שכבר בתוך existing
  }, [profile, existing, groupCount, now]);
}

function SlotAdvice({ planner, at, dateKey, onPick, profile }: {
  planner: ReturnType<typeof useSlotPlanner>; at: Date; dateKey: string; onPick: (t: string) => void; profile: ProfileOption | null;
}) {
  const r = planner.analyze(at);
  if (!r || !profile) return null;
  const fmt = (d: Date) => {
    const k = localDateKey(d);
    const today = localDateKey(new Date());
    const day = k === dateKey ? "" : k === today ? "היום " : `ב-${Number(k.slice(8))}/${Number(k.slice(5, 7))} `;
    return `${day}ב-${hhmmOf(d)}`;
  };
  if (!r.start || !r.end) return null;
  const problem = r.delayReason || localDateKey(r.end) !== dateKey || r.truncated;
  const free = problem ? planner.nextFree(dateKey) : null;
  const w = profile.posting;
  return (
    <div className={`rounded-xl p-3 text-sm mt-2 border ${problem ? "bg-amber-50 border-amber-200 text-amber-900" : "bg-emerald-50 border-emerald-200 text-emerald-800"}`} data-testid="slot-advice">
      {r.delayReason === "queue" && (
        <div className="font-bold">⚠ באותה שעה {profile.name} כבר מפרסם/ת את &quot;{r.waitedFor}&quot;. קמפיינים של אותו פרופיל לא יוצאים ביחד - הקמפיין הזה יחכה בתור.</div>
      )}
      {r.delayReason === "window" && w && (
        <div className="font-bold">⚠ השעה מחוץ לשעות הפרסום של {profile.name} ({pad2(w.startHour)}:00-{pad2(w.endHour % 24)}:00).</div>
      )}
      {r.delayReason === "limit" && <div className="font-bold">⚠ {profile.name} כבר הגיע/ה למכסה היומית ({profile.dailyLimit}) - הקמפיין יידחה.</div>}
      {!r.delayReason && localDateKey(r.end) !== dateKey && (
        <div className="font-bold">⚠ עומס: הקמפיין לא יספיק להסתיים באותו יום (מכסה יומית / שעות פרסום).</div>
      )}
      <div className={problem ? "mt-1" : ""}>
        {problem ? "" : "✓ השעה פנויה. "}יתחיל {fmt(r.start)} ויסתיים בערך {fmt(r.end)}.
      </div>
      {problem && free && (
        <button type="button" onClick={() => onPick(free)} className="mt-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg px-3 py-1.5 text-xs font-bold">
          ⚡ להעביר לשעה הפנויה הבאה: {free}
        </button>
      )}
      {problem && !free && <div className="mt-1 text-xs">אין ביום הזה שעה פנויה שבה הקמפיין יסתיים באותו יום - כדאי לבחור יום אחר.</div>}
    </div>
  );
}

function HourChips({ planner, dateKey, value, onPick, profile }: {
  planner: ReturnType<typeof useSlotPlanner>; dateKey: string; value: string; onPick: (t: string) => void; profile: ProfileOption | null;
}) {
  const w = profile?.posting;
  const allDay = !w || (w.startHour === 0 && w.endHour === 24);
  const hours = allDay ? Array.from({ length: 17 }, (_, i) => i + 6)
    : Array.from({ length: ((w.endHour - w.startHour + 24) % 24) || 24 }, (_, i) => (w.startHour + i) % 24);
  const busy = planner.busyOn(dateKey);
  const sel = Number(value.split(":")[0]);
  return (
    <div>
      <div className="flex gap-0.5 overflow-x-auto pb-1">
        {hours.map((h) => (
          <button key={h} type="button" onClick={() => onPick(`${pad2(h)}:00`)} title={busy[h] ? `תפוס: ${busy[h]}` : "פנוי"}
            className={`flex-1 min-w-[30px] text-xs py-2 rounded font-medium transition-colors ${
              h === sel ? (busy[h] ? "bg-amber-500 text-white" : "bg-indigo-600 text-white")
              : busy[h] ? "bg-amber-100 text-amber-700 hover:bg-amber-200" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
            {h}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3 mt-1 text-[11px] text-slate-500">
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-indigo-600 inline-block" /> נבחר</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-100 border border-amber-300 inline-block" /> {profile?.name || "הפרופיל"} כבר מפרסם/ת</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-slate-100 inline-block" /> פנוי</span>
      </div>
    </div>
  );
}

function ScheduleStep({
  form, profileName, imagePreviews, mode, setMode, onceDate, setOnceDate, scheduleDays, setScheduleDays, scheduleTime, setScheduleTime,
  scheduleStartDate, setScheduleStartDate, existingCampaigns, plannedGroups, groupCount, ownerProfile, loading, onBack, onSave,
  dayTimes, setDayTimes, backgroundIndex,
}: {
  form: { content: string; whatsappLink: string; whatsappMessage?: string; emailLink?: string };
  profileName?: string;
  imagePreviews: string[];
  mode: ScheduleMode;
  setMode: (m: ScheduleMode) => void;
  onceDate: string;
  setOnceDate: (d: string) => void;
  scheduleDays: number[];
  setScheduleDays: (fn: (prev: number[]) => number[]) => void;
  scheduleTime: string;
  setScheduleTime: (t: string) => void;
  scheduleStartDate: string;
  setScheduleStartDate: (d: string) => void;
  existingCampaigns: ExistingCampaign[];
  plannedGroups: (c: ExistingCampaign) => number;
  groupCount: number;
  ownerProfile: ProfileOption | null;
  loading: boolean;
  onBack: () => void;
  onSave: () => void;
  dayTimes: Record<number, string>;
  setDayTimes: (fn: (prev: Record<number, string>) => Record<number, string>) => void;
  backgroundIndex: number | null;
}) {
  const [now] = useState(() => Date.now());
  const planner = useSlotPlanner(ownerProfile, existingCampaigns, groupCount, plannedGroups, now);
  const todayKey = localDateKey(new Date(now));
  const tab = (m: ScheduleMode, label: string, hint: string) => (
    <button type="button" onClick={() => setMode(m)} data-testid={`mode-${m}`}
      className={`flex-1 rounded-2xl p-3 text-right border transition-colors ${mode === m ? "bg-indigo-600 text-white border-indigo-600 shadow-md shadow-indigo-500/30" : "bg-white border-slate-200 hover:border-indigo-300"}`}>
      <div className="font-bold text-sm">{label}</div>
      <div className={`text-[11px] mt-0.5 ${mode === m ? "text-indigo-100" : "text-slate-500"}`}>{hint}</div>
    </button>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
      <div className="space-y-5">
        <div className="flex gap-2">
          {tab("now", "⚡ עכשיו", "מתחיל מיד")}
          {tab("once", "📅 פעם אחת", "בתאריך ושעה")}
          {tab("weekly", "🔁 כל שבוע", "בימים קבועים")}
        </div>
        {groupCount > 0 && (
          <div className="text-xs text-slate-500">
            {groupCount} קבוצות · פוסט אחד בכל פעם, כל {ownerProfile?.posting ? `${ownerProfile.posting.minGapMin}-${ownerProfile.posting.maxGapMin}` : "3-6"} דקות
          </div>
        )}

        {mode === "now" && (
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <SlotAdvice planner={planner} at={new Date(now)} dateKey={todayKey} profile={ownerProfile}
              onPick={(t) => { setMode("once"); setOnceDate(todayKey); setScheduleTime(t); }} />
          </div>
        )}

        {mode === "once" && (
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm text-slate-700">תאריך
                <input type="date" data-testid="once-date" className="mt-1 w-full bg-white border border-slate-300 rounded-xl p-2.5"
                  value={onceDate} min={todayKey} onChange={(e) => setOnceDate(e.target.value)} />
              </label>
              <label className="text-sm text-slate-700">שעה
                <input type="time" data-testid="once-time" className="mt-1 w-full bg-white border border-slate-300 rounded-xl p-2.5"
                  value={scheduleTime} onChange={(e) => setScheduleTime(e.target.value)} />
              </label>
            </div>
            {onceDate && <HourChips planner={planner} dateKey={onceDate} value={scheduleTime} onPick={setScheduleTime} profile={ownerProfile} />}
            {onceDate && <SlotAdvice planner={planner} at={atOf(onceDate, scheduleTime)} dateKey={onceDate} onPick={setScheduleTime} profile={ownerProfile} />}
            {onceDate && atOf(onceDate, scheduleTime).getTime() < now && <div className="text-xs text-red-600">השעה שבחרת כבר עברה</div>}
          </div>
        )}

        {mode === "weekly" && (
          <>
            <div>
              <label className="block text-sm text-slate-700 mb-2">באילו ימים?</label>
              <div className="flex flex-wrap gap-2">
                {DAY_NAMES.map((day, i) => (
                  <button key={i} type="button"
                    onClick={() => setScheduleDays((prev) => prev.includes(i) ? prev.filter((d) => d !== i) : [...prev, i])}
                    className={`px-3 py-2 rounded-xl text-sm font-medium transition-colors ${scheduleDays.includes(i) ? "bg-indigo-600 text-white" : "bg-white border border-slate-300 text-slate-700 hover:border-indigo-400"}`}>
                    {day}
                  </button>
                ))}
              </div>
            </div>
            {scheduleDays.length > 0 && (
              <label className="block text-sm text-slate-700">החל מתאריך
                <input type="date" className="mt-1 w-full bg-white border border-slate-300 rounded-xl p-2.5"
                  value={scheduleStartDate} onChange={(e) => setScheduleStartDate(e.target.value)} min={todayKey} />
              </label>
            )}
            {scheduleDays.length > 0 && [...scheduleDays].sort((a, b) => a - b).map((dayIdx) => {
              const timeStr = dayTimes[dayIdx] || scheduleTime;
              const dk = nextWeekday(scheduleStartDate || todayKey, dayIdx);
              const pick = (t: string) => setDayTimes((prev) => ({ ...prev, [dayIdx]: t }));
              return (
                <div key={dayIdx} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-sm">יום {DAY_NAMES[dayIdx]} <span className="text-slate-400 font-normal">(הראשון: {Number(dk.slice(8))}/{Number(dk.slice(5, 7))})</span></div>
                    <input type="time" className="border border-slate-300 rounded-lg p-1.5 text-sm" value={timeStr} onChange={(e) => pick(e.target.value)} />
                  </div>
                  <HourChips planner={planner} dateKey={dk} value={timeStr} onPick={pick} profile={ownerProfile} />
                  <SlotAdvice planner={planner} at={atOf(dk, timeStr)} dateKey={dk} onPick={pick} profile={ownerProfile} />
                </div>
              );
            })}
            {scheduleDays.length > 0 && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-sm text-emerald-700">
                יווצרו {scheduleDays.length} קמפיינים - אחד לכל יום שנבחר, כל אחד בשעה שלו. כל קמפיין יחזור על עצמו כל שבוע באותו יום, עד שתבטל אותו ידנית.
              </div>
            )}
          </>
        )}

        <div className="flex gap-3">
          <button onClick={onBack} className="flex-1 bg-slate-200 hover:bg-slate-300 rounded-xl p-3 transition-colors">חזרה</button>
          <button
            onClick={onSave}
            data-testid="save-campaign"
            disabled={loading || (mode === "weekly" && (scheduleDays.length === 0 || !scheduleStartDate)) || (mode === "once" && (!onceDate || atOf(onceDate, scheduleTime).getTime() < now))}
            className="flex-1 bg-gradient-to-l from-cyan-400 to-purple-500 hover:opacity-90 disabled:opacity-40 text-white rounded-xl p-3 font-bold transition-opacity shadow-lg shadow-purple-500/30"
          >
            {loading ? "שומר..." : "✓ שמור קמפיין"}
          </button>
        </div>
      </div>

      <div className="lg:sticky lg:top-8 lg:self-start">
        <div className="text-sm text-slate-500 mb-3 font-medium text-center">תצוגה מקדימה</div>
        <IPhoneFrame>
          <PostPreview profileName={profileName} content={form.content} whatsappLink={form.whatsappLink} whatsappMessage={form.whatsappMessage} emailLink={form.emailLink} shortWa={ownerProfile?.posting?.shortWaLink ? SHORT_WA_SAMPLE : null} images={imagePreviews} backgroundIndex={backgroundIndex} />
        </IPhoneFrame>
      </div>
    </div>
  );
}

// הלוח שולח לכאן ?date=YYYY-MM-DD. קוראים את זה עם useSearchParams בתוך Suspense,
// כי state שמאותחל מ-window בצד השרת נשאר ריק גם אחרי hydration.
// בתצוגה המקדימה: הקישור האמיתי מקבל את מזהה הקמפיין רק אחרי השמירה
const SHORT_WA_SAMPLE = "https://matara-publisher.vercel.app/w/a1b2c3d4";

export default function NewCampaignPage() {
  return (
    <Suspense fallback={null}>
      <NewCampaignFromLink />
    </Suspense>
  );
}

function NewCampaignFromLink() {
  const date = useSearchParams().get("date");
  return <NewCampaignForm linkDate={date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null} />;
}

function NewCampaignForm({ linkDate }: { linkDate: string | null }) {
  const router = useRouter();
  const { data: session } = useSession();
  const isAdmin = (session?.user as { role?: string })?.role === "admin";
  const userBusinessId = (session?.user as { businessId?: string })?.businessId || "recruitment";
  const [step, setStep] = useState<"form" | "templates" | "schedule">("form");
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [contactLinks, setContactLinks] = useState<ContactLink[]>([]);
  const [profileOptions, setProfileOptions] = useState<ProfileOption[]>([]);
  const sidebarFilter = useProfileFilter(); // userId של הפרופיל הנבחר בסיידבר, או "all"
  // אדמין בלי פרופיל בסרגל בוחר בטופס בשם איזה פרופיל הקמפיין יוצא (userId). קודם הבחירה
  // שינתה רק את העסק: הקמפיין שויך לאדמין, והוצגו תבניות של כל הפרופילים - כך שהתוסף
  // של האדמין ניסה לפרסם לקבוצות של פרופיל אחר.
  const [chosenOwner, setChosenOwner] = useState<string>("");
  type RawTemplate = Template & { userId: string | null; groups: { id: string; fbGroupId: string; name: string; memberCount: number | null }[] };
  const [rawTemplates, setRawTemplates] = useState<RawTemplate[]>([]);
  const [selectedTemplates, setSelectedTemplates] = useState<string[]>([]);
  const [templateMode, setTemplateMode] = useState<"template" | "groups">("template");
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [groupSearch, setGroupSearch] = useState("");
  const [backgroundIndex, setBackgroundIndex] = useState<number | null>(null);

  useEffect(() => {
    fetch("/api/settings").then((r) => r.json()).then(setContactLinks);
    fetch("/api/profiles").then((r) => r.json()).then((data) => {
      if (Array.isArray(data)) {
        setProfileOptions(data);
        // אם יש פרופיל נבחר בסיידבר, הגדר את businessId שלו
        // קוראים ישירות מ-localStorage: בריצה הראשונה אחרי hydration ה-hook עוד מחזיר "all"
        const picked = getBusinessFilter();
        if (picked !== "all") {
          const selected = data.find((p: ProfileOption) => (p.userId || p.id) === picked);
          if (selected) setForm((f) => ({ ...f, businessId: selected.businessId }));
        }
      }
    });
    fetch("/api/templates").then((r) => r.json()).then((data) => { if (Array.isArray(data)) setRawTemplates(data); });
    fetch("/api/campaigns").then((r) => r.json()).then((data) => {
      // כל הקמפיינים (התחזית עצמה מסננת מושהים/ממתינים לאישור) - רק של הפרופיל שנבחר נכנסים לחישוב
      if (Array.isArray(data)) setExistingCampaigns(data);
    });
  }, []);

  const [form, setForm] = useState({
    businessId: userBusinessId,
    jobTitle: "",
    location: "",
    whatsappLink: "",
    whatsappMessage: "",
    emailLink: "",
    content: "",
  });

  // עדכן whatsappLink אוטומטי כשמשתנה הפרופיל/עסק שנבחר.
  // 2026-09: תוקן באג דליפה בין פרופילים - הקוד הקודם נפל חזרה על "כל קישור
  // וואטסאפ שנמצא" (contactLinks.find(l => l.type==="whatsapp") בלי סינון
  // עסק) כשלא היה ContactLink מדויק לעסק הנבחר. זה קרה בפועל לאפרת (עסק
  // "מטרה" חדש, בלי ContactLink משלו) - היא קיבלה את המספר של נועה
  // (הקישור הראשון ברשימה). המקור הנכון הוא whatsappPhone של הפרופיל עצמו
  // (יש לכל פרופיל אחד משלו), לא טבלת ContactLink המשותפת לפי עסק.
  //
  // 2026-12: עדיין דלף - הפרופיל נבחר לפי businessId (שני פרופילים באותו עסק => תמיד
  // הראשון), ועם גיבוי של profileOptions[0] (פרופיל אקראי) כשאין התאמה. עכשיו: הפרופיל
  // של מי שהקמפיין ישויך אליו בפועל - אותו כלל כמו ownerUserId ב-saveCampaign.
  const sessionUserId = (session?.user as { id?: string })?.id;
  // ברירת מחדל לאדמין בלי פרופיל בסרגל: הפרופיל שלו עצמו, אחרת הראשון שיש לו משתמש
  const defaultOwner = (profileOptions.find((p) => p.userId === sessionUserId) || profileOptions.find((p) => p.userId))?.userId || "";
  const adminPicks = isAdmin && sidebarFilter === "all";
  const effectiveFilter = sidebarFilter !== "all" ? sidebarFilter : (adminPicks && (chosenOwner || defaultOwner) ? (chosenOwner || defaultOwner) : "all");

  // תבניות וקבוצות: רק של הפרופיל שהקמפיין יוצא בשמו (+ תבניות ישנות בלי בעלים)
  const templates: Template[] = useMemo(
    () => effectiveFilter === "all" ? rawTemplates : rawTemplates.filter((t) => t.userId === effectiveFilter || t.userId === null),
    [rawTemplates, effectiveFilter],
  );
  const allGroups = useMemo(() => {
    const seen = new Set<string>();
    const groups: { id: string; fbGroupId: string; name: string; memberCount: number | null }[] = [];
    for (const t of templates as RawTemplate[]) {
      for (const g of t.groups || []) {
        if (!seen.has(g.fbGroupId)) { seen.add(g.fbGroupId); groups.push(g); }
      }
    }
    return groups;
  }, [templates]);

  const ownerProfile = pickOwnerProfile(profileOptions, { isAdmin, sidebarFilter: effectiveFilter, sessionUserId });
  const profileName = ownerProfile?.name;
  useEffect(() => {
    const fromProfile = waLinkFromPhone(ownerProfile?.whatsappPhone);
    if (fromProfile) {
      setForm((f) => ({ ...f, whatsappLink: fromProfile }));
      return;
    }
    // גיבוי: ContactLink לפי עסק מדויק בלבד - לעולם לא "כל קישור שנמצא"
    const waLink = contactLinks.find((l) => l.type === "whatsapp" && l.businessId === form.businessId);
    setForm((f) => ({ ...f, whatsappLink: waLink?.value || "" }));
  }, [form.businessId, ownerProfile, contactLinks]);

  const [images, setImages] = useState<File[]>([]);
  const [imagePreviews, setImagePreviews] = useState<string[]>([]);
  const [uploadingImages, setUploadingImages] = useState(false);

  function handleImageSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setImages((prev) => [...prev, ...files]);
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (ev) => setImagePreviews((prev) => [...prev, ev.target?.result as string]);
      reader.readAsDataURL(file);
    });
  }

  function removeImage(i: number) {
    setImages((prev) => prev.filter((_, idx) => idx !== i));
    setImagePreviews((prev) => prev.filter((_, idx) => idx !== i));
  }

  // Multi-day scheduling
  const [scheduleDays, setScheduleDays] = useState<number[]>([]);
  const [scheduleTime, setScheduleTime] = useState("10:00");
  const [scheduleStartDate, setScheduleStartDate] = useState("");
  const [dayTimes, setDayTimes] = useState<Record<number, string>>({});
  const [existingCampaigns, setExistingCampaigns] = useState<ExistingCampaign[]>([]);
  // "+ לתזמן כאן" בלוח התזמונים פותח את הטופס עם ?date=YYYY-MM-DD - קמפיין חד-פעמי באותו יום
  const validLinkDate = linkDate;
  const [mode, setMode] = useState<ScheduleMode>(validLinkDate ? "once" : "now");
  const [onceDate, setOnceDate] = useState(validLinkDate || "");

  const selectedProfile = ownerProfile;

  async function generateWithAI() {
    if (!form.jobTitle) return;
    setAiLoading(true);
    try {
      const res = await fetch("/api/ai/generate-post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobTitle: form.jobTitle,
          location: form.location,
          whatsappLink: form.whatsappLink,
          emailLink: form.emailLink,
          businessType: selectedProfile?.businessId || form.businessId,
          businessName: selectedProfile?.name || "",
        }),
      });
      const data = await res.json();
      if (data.versionA) {
        setForm((f) => ({ ...f, content: data.versionA }));
      }
    } catch {
      alert("שגיאה ביצירת תוכן AI");
    } finally {
      setAiLoading(false);
    }
  }

  // Build scheduled dates from selected days
  function buildScheduledDates(): string[] {
    if (mode === "now") return [new Date().toISOString()];
    if (mode === "once") return [atOf(onceDate, scheduleTime).toISOString()];
    if (scheduleDays.length === 0 || !scheduleStartDate) return [new Date().toISOString()];

    const dates: string[] = [];
    const start = new Date(scheduleStartDate);
    scheduleDays.forEach((day) => {
      const d = new Date(start);
      const diff = (day - d.getDay() + 7) % 7;
      d.setDate(d.getDate() + diff);
      // שעה ספציפית לכל יום, או ברירת מחדל
      const timeStr = dayTimes[day] || scheduleTime;
      const [h, m] = timeStr.split(":").map(Number);
      d.setHours(h, m, 0, 0);
      dates.push(d.toISOString());
    });
    return dates.sort();
  }

  async function saveCampaign() {
    setLoading(true);
    try {
      // Upload images first
      let imageUrls: string[] = [];
      if (images.length > 0) {
        setUploadingImages(true);
        const fd = new FormData();
        images.forEach((img) => fd.append("files", img));
        const uploadRes = await fetch("/api/upload", { method: "POST", body: fd });
        const uploadData = await uploadRes.json();
        imageUrls = uploadData.urls || [];
        setUploadingImages(false);
      }

      const scheduledDates = buildScheduledDates();
      // אם אדמין בחר פרופיל ספציפי בסרגל - הקמפיין ישויך לאותו פרופיל
      const ownerUserId = (isAdmin && effectiveFilter !== "all") ? effectiveFilter : undefined;
      // אדמין שבחר פרופיל בטופס: העסק של הפרופיל הזה (גם כשלא שינה את ברירת המחדל)
      const campaignBusinessId = adminPicks && ownerProfile ? ownerProfile.businessId : form.businessId;
      for (const scheduledAt of scheduledDates) {
        await fetch("/api/campaigns", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessId: campaignBusinessId,
            title: form.jobTitle,
            content: form.content,
            whatsappLink: form.whatsappLink,
            whatsappMessage: form.whatsappMessage || null,
            emailLink: form.emailLink,
            imageUrls,
            scheduledAt,
            templateIds: templateMode === "template" ? selectedTemplates : [],
            groupIds: templateMode === "groups" ? selectedGroupIds : [],
            backgroundIndex,
            ownerUserId,
            // 2026-09: בחירת ימים = "כל שלישי ורביעי עד שאבטל" - לא רק פעם
            // אחת. הקמפיין חוזר על עצמו כל שבוע (cron מקדם את scheduledAt
            // ומאפס את הפוסטים) עד שמישהו יבטל דרך הכפתור בעמוד הקמפיין.
            recurring: mode === "weekly" && scheduleDays.length > 0,
          }),
        });
      }
      router.push("/campaigns");
    } catch {
      alert("שגיאה בשמירת הקמפיין");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen text-slate-900 px-4 md:px-8 pt-2 md:pt-8 pb-8" dir="rtl">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center gap-4 mb-8">
          <button onClick={() => router.back()} className="text-gray-500 hover:text-gray-900">← חזרה</button>
          <h1 className="text-2xl md:text-3xl font-extrabold">קמפיין חדש</h1>
        </div>

        {/* Step indicator */}
        <div className="flex gap-2 mb-8">
          {["פרטים ותוכן", "תבניות", "תזמון"].map((s, i) => {
            const stepIdx = ["form", "templates", "schedule"].indexOf(step);
            return (
              <div key={i} className={`flex-1 h-1 rounded-full ${i === stepIdx ? "bg-blue-500" : i < stepIdx ? "bg-green-500" : "bg-gray-300"}`} />
            );
          })}
        </div>

        {/* Step 1: Form + Preview */}
        {step === "form" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            {/* Form */}
            <div className="space-y-5">
              {isAdmin && profileOptions.length > 0 && sidebarFilter === "all" && (
                <div>
                  <label className="block text-sm text-gray-700 mb-1">פרופיל</label>
                  <select
                    className="w-full bg-white border border-gray-300 rounded-xl p-3 text-gray-900"
                    value={chosenOwner || defaultOwner}
                    onChange={(e) => {
                      const p = profileOptions.find((x) => x.userId === e.target.value);
                      setChosenOwner(e.target.value);
                      if (p) setForm({ ...form, businessId: p.businessId });
                      // קבוצות שנבחרו שייכות לפרופיל הקודם
                      setSelectedTemplates([]);
                      setSelectedGroupIds([]);
                    }}
                  >
                    {profileOptions.filter((p) => p.userId).map((p) => <option key={p.id} value={p.userId!}>{p.name}</option>)}
                  </select>
                  <p className="text-xs text-gray-400 mt-1">הקמפיין יתפרסם מהפייסבוק של הפרופיל הזה, רק לקבוצות שלו</p>
                </div>
              )}
              {isAdmin && sidebarFilter !== "all" && (
                <div>
                  <label className="block text-sm text-gray-700 mb-1">פרופיל</label>
                  <div className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-gray-700">
                    {profileOptions.find((p) => (p.userId || p.id) === sidebarFilter)?.name || ""}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-sm text-gray-700 mb-1">
                  תיאור / שם תפקיד
                </label>
                <input
                  className="w-full bg-white border border-gray-300 rounded-xl p-3 text-gray-900"
                  placeholder="למשל: מנהל/ת חשבונות, מטבח בנתניה..."
                  value={form.jobTitle}
                  onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
                />
              </div>

              <div>
                <label className="block text-sm text-gray-700 mb-1">מיקום</label>
                <input
                  className="w-full bg-white border border-gray-300 rounded-xl p-3 text-gray-900"
                  placeholder="למשל: נתניה"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                />
              </div>

              <div>
                <label className="block text-sm text-gray-700 mb-1">📱 כפתור וואטסאפ בפוסט</label>
                <textarea
                  className="w-full bg-white border border-gray-300 rounded-xl p-3 text-gray-900 text-sm resize-none"
                  rows={2}
                  placeholder={'היי, אשמח לפרטים בנוגע למודעת מנהל/ת חשבונות'}
                  value={form.whatsappMessage}
                  onChange={(e) => setForm({ ...form, whatsappMessage: e.target.value })}
                />
                <p className="text-xs text-gray-400 mt-1">הטקסט שיישלח אוטומטית כשמישהו לוחץ על קישור הוואטסאפ בפוסט. מספר הטלפון נלקח מהפרופיל. אם משאירים ריק - הקישור קצר (ישר לוואטסאפ, בלי הודעה מוכנה).</p>
              </div>

              <div>
                <label className="block text-sm text-gray-700 mb-1">מייל (אופציונלי)</label>
                {contactLinks.filter((l) => l.type === "email" && true).length > 0 ? (
                  <select
                    className="w-full bg-white border border-gray-300 rounded-xl p-3 text-gray-900"
                    value={form.emailLink}
                    onChange={(e) => setForm({ ...form, emailLink: e.target.value })}
                  >
                    <option value="">ללא מייל</option>
                    {contactLinks.filter((l) => l.type === "email" && true)
                      .map((l) => <option key={l.id} value={l.value}>{l.label}</option>)}
                  </select>
                ) : (
                  <input
                    className="w-full bg-white border border-gray-300 rounded-xl p-3 text-gray-900"
                    placeholder="jobs@example.com"
                    value={form.emailLink}
                    onChange={(e) => setForm({ ...form, emailLink: e.target.value })}
                  />
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-sm text-gray-700">תוכן הפוסט</label>
                  <button
                    onClick={generateWithAI}
                    disabled={!form.jobTitle || aiLoading}
                    className="flex items-center gap-1.5 bg-purple-600 hover:bg-purple-700 disabled:bg-gray-300 disabled:text-gray-400 text-white text-xs px-3 py-1.5 rounded-lg transition-colors font-medium"
                  >
                    {aiLoading ? (
                      <><span className="animate-spin">⟳</span> יוצר...</>
                    ) : (
                      <>✨ כתוב עם AI</>
                    )}
                  </button>
                </div>
                <textarea
                  className="w-full bg-white border border-gray-300 rounded-xl p-3 text-gray-900 min-h-[220px] font-sans text-sm"
                  placeholder="כתוב כאן את תוכן הפוסט, או לחץ 'כתוב עם AI'..."
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                />
              </div>

              {/* Image Upload */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm text-gray-700">תמונות (אופציונלי)</label>
                  <a
                    href="https://www.canva.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-white brand-gradient hover:opacity-90 rounded-full px-3 py-1.5 transition-opacity"
                  >
                    🎨 עצב ב-Canva
                  </a>
                </div>
                <p className="text-xs text-gray-400 mb-2 -mt-1">
                  נפתח בטאב חדש - עצב תמונה, הורד אותה, ואז העלה אותה כאן למטה.
                </p>
                <label className="flex flex-col items-center justify-center w-full h-28 border-2 border-dashed border-gray-300 rounded-xl cursor-pointer hover:border-blue-400 hover:bg-blue-50 transition-colors">
                  <span className="text-2xl mb-1">🖼️</span>
                  <span className="text-sm text-gray-500">לחץ להעלאת תמונות</span>
                  <span className="text-xs text-gray-400">JPG, PNG, GIF עד 10MB</span>
                  <input type="file" multiple accept="image/*" className="hidden" onChange={handleImageSelect} />
                </label>
                {imagePreviews.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-3">
                    {imagePreviews.map((src, i) => (
                      <div key={i} className="relative">
                        <img src={src} className="w-20 h-20 object-cover rounded-lg border border-gray-200" />
                        <button
                          onClick={() => removeImage(i)}
                          className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-5 h-5 text-xs flex items-center justify-center hover:bg-red-600"
                        >✕</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>


              <button
                onClick={() => setStep("templates")}
                disabled={!form.jobTitle || !form.content}
                className="w-full brand-gradient hover:opacity-90 disabled:opacity-40 disabled:bg-gray-300 text-white rounded-full p-4 font-semibold transition-opacity brand-glow"
              >
                המשך לתבניות →
              </button>
            </div>

            {/* Preview */}
            <div className="lg:sticky lg:top-8 lg:self-start">
              <div className="text-sm text-gray-500 mb-3 font-medium text-center">תצוגה מקדימה</div>
              <IPhoneFrame>
                <PostPreview profileName={profileName} content={form.content} whatsappLink={form.whatsappLink} whatsappMessage={form.whatsappMessage} emailLink={form.emailLink} shortWa={ownerProfile?.posting?.shortWaLink ? SHORT_WA_SAMPLE : null} images={imagePreviews} backgroundIndex={backgroundIndex} />
              </IPhoneFrame>
            </div>
          </div>
        )}

        {/* Step 2: Templates / Groups */}
        {step === "templates" && (
          <div className="max-w-2xl space-y-5">
            {/* טאבים */}
            <div className="flex bg-gray-100 rounded-xl p-1">
              <button
                onClick={() => setTemplateMode("template")}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition-colors ${templateMode === "template" ? "bg-white shadow text-gray-900" : "text-gray-500 hover:text-gray-700"}`}
              >תבנית קבוצות</button>
              <button
                onClick={() => setTemplateMode("groups")}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition-colors ${templateMode === "groups" ? "bg-white shadow text-gray-900" : "text-gray-500 hover:text-gray-700"}`}
              >בחירת קבוצות ידנית</button>
            </div>

            {/* מצב תבנית */}
            {templateMode === "template" && (
              <>
                <p className="text-gray-700">בחר תבניות קבוצות לפרסום:</p>
                {templates.filter((t) => true).length === 0 ? (
                  <div className="text-center text-gray-500 bg-white rounded-2xl p-8 border border-gray-200">
                    <p>אין תבניות לעסק זה עדיין</p>
                    <a href="/templates" target="_blank" className="text-blue-500 hover:underline text-sm mt-2 inline-block">צור תבנית חדשה</a>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {templates.filter((t) => true).map((t) => (
                      <div
                        key={t.id}
                        onClick={() => setSelectedTemplates((prev) => prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id])}
                        className={`border rounded-xl p-4 cursor-pointer transition-all ${selectedTemplates.includes(t.id) ? "border-blue-500 bg-blue-50" : "border-gray-200 bg-white hover:border-gray-400"}`}
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="font-medium">{t.name}</div>
                            <div className="text-xs text-gray-500">{t.groups.length} קבוצות</div>
                          </div>
                          <div className={`w-5 h-5 rounded border-2 flex items-center justify-center ${selectedTemplates.includes(t.id) ? "border-blue-500 bg-blue-500" : "border-gray-400"}`}>
                            {selectedTemplates.includes(t.id) && <span className="text-white text-xs">✓</span>}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* מצב קבוצות ידנית */}
            {templateMode === "groups" && (
              <>
                <div className="flex items-center gap-3">
                  <input
                    className="flex-1 border border-gray-300 rounded-xl px-4 py-2 text-sm"
                    placeholder="חפש קבוצה..."
                    value={groupSearch}
                    onChange={(e) => setGroupSearch(e.target.value)}
                  />
                  {selectedGroupIds.length > 0 && (
                    <div className="text-sm text-blue-600 font-medium whitespace-nowrap">{selectedGroupIds.length} נבחרו</div>
                  )}
                </div>
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {allGroups.length === 0 ? (
                    <div className="text-center text-gray-500 bg-white rounded-2xl p-8 border border-gray-200">
                      אין קבוצות - <a href="/templates" target="_blank" className="text-blue-500 hover:underline">הוסף קבוצות לתבנית</a>
                    </div>
                  ) : allGroups.filter((g) => !groupSearch.trim() || g.name.toLowerCase().includes(groupSearch.toLowerCase())).map((g) => (
                    <div
                      key={g.fbGroupId}
                      onClick={() => setSelectedGroupIds((prev) => prev.includes(g.fbGroupId) ? prev.filter((id) => id !== g.fbGroupId) : [...prev, g.fbGroupId])}
                      className={`border rounded-xl p-3 cursor-pointer transition-all flex items-center gap-3 ${selectedGroupIds.includes(g.fbGroupId) ? "border-blue-500 bg-blue-50" : "border-gray-200 bg-white hover:border-gray-400"}`}
                    >
                      <div className={`w-5 h-5 rounded border-2 flex-shrink-0 flex items-center justify-center ${selectedGroupIds.includes(g.fbGroupId) ? "border-blue-500 bg-blue-500" : "border-gray-400"}`}>
                        {selectedGroupIds.includes(g.fbGroupId) && <span className="text-white text-xs">✓</span>}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium">{g.name}</div>
                        <MemberCount n={g.memberCount} className="mt-0.5" />
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            <div className="flex gap-3">
              <button onClick={() => setStep("form")} className="flex-1 bg-gray-200 hover:bg-gray-300 rounded-full p-3 transition-colors">חזרה</button>
              <button
                onClick={() => setStep("schedule")}
                disabled={templateMode === "template" ? selectedTemplates.length === 0 : selectedGroupIds.length === 0}
                className="flex-1 brand-gradient hover:opacity-90 disabled:opacity-40 disabled:bg-gray-300 text-white rounded-full p-3 font-semibold transition-opacity brand-glow"
              >
                המשך לתזמון →
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Schedule */}
        {step === "schedule" && (
          <ScheduleStep
            form={form}
            profileName={profileName}
            imagePreviews={imagePreviews}
            scheduleDays={scheduleDays}
            setScheduleDays={setScheduleDays}
            scheduleTime={scheduleTime}
            setScheduleTime={setScheduleTime}
            scheduleStartDate={scheduleStartDate}
            setScheduleStartDate={setScheduleStartDate}
            existingCampaigns={existingCampaigns}
            plannedGroups={(c) => {
              try {
                const ids: string[] = JSON.parse(c.templateIds || "[]");
                const n = ids.reduce((sum, tid) => sum + (rawTemplates.find((t) => t.id === tid)?.groups.length || 0), 0);
                return n || (JSON.parse(c.groupIds || "[]") as string[]).length;
              } catch { return 0; }
            }}
            groupCount={templateMode === "groups" ? selectedGroupIds.length : selectedTemplates.reduce((sum, tid) => sum + (templates.find((t) => t.id === tid)?.groups.length || 0), 0)}
            ownerProfile={ownerProfile ?? null}
            mode={mode}
            setMode={setMode}
            onceDate={onceDate}
            setOnceDate={setOnceDate}
            loading={loading}
            onBack={() => setStep("templates")}
            onSave={saveCampaign}
            dayTimes={dayTimes}
            setDayTimes={setDayTimes}
            backgroundIndex={backgroundIndex}
          />
        )}
      </div>
    </main>
  );
}
