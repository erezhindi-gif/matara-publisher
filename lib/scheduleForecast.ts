// תחזית: מתי כל קמפיין יתחיל ויסתיים בפועל, לכל פרופיל בנפרד.
//
// מדמה בדיוק את מה שהשרת עושה ב-/api/extension/jobs:
// - פוסט אחד בכל פעם לכל פרופיל, עם מרווח (ממוצע של המרווח שנקבע לפרופיל) - משותף
//   לכל הקמפיינים שלו. לכן שני קמפיינים של אותו פרופיל אף פעם לא יוצאים ביחד:
//   השני מחכה בתור עד שהראשון מסתיים.
// - הסדר בתור: לפי מועד יצירת הקמפיין (הפוסטים נשלפים לפי createdAt).
// - שעות הפרסום של הפרופיל (מחוץ לשעות - מחכים לתחילת החלון).
// - מכסה יומית: postsToday מתאפס 24 שעות אחרי lastReset (ראה lib/profileLimit).
// - קמפיין מושהה / טיוטה / ממתין לאישור / בוטל - לא יוצא, אז לא נכנס לתחזית.
// פרופילים שונים = חשבונות פייסבוק שונים = רצים במקביל, ולכן כל פרופיל מחושב לבד.
import { DEFAULT_POSTING, secondsUntilWindow, type PostingSettings } from "./postingWindow";

export type FcProfile = {
  dailyLimit: number;
  postsToday: number;
  lastReset?: string | Date | null;
  nextPostAt?: string | Date | null;
  isActive?: boolean;
  posting?: PostingSettings | null;
};

export type FcCampaign = {
  id: string;
  title: string;
  status: string;
  scheduledAt: string | Date | null;
  createdAt: string | Date;
  cancelledAt?: string | Date | null;
  remaining: number; // פוסטים שעוד לא יצאו (pending + running)
};

export type DelayReason = "queue" | "window" | "limit" | null;

export type FcResult = {
  start: Date | null;
  end: Date | null;
  posts: number;          // כמה פוסטים נכנסו לתחזית
  delayMin: number;       // כמה דקות אחרי המועד שנקבע הוא יתחיל בפועל
  delayReason: DelayReason;
  waitedFor: string | null; // שם הקמפיין שלפניו בתור (כש-delayReason = "queue")
  notRunning: "inactive" | "paused" | "approval" | "draft" | "cancelled" | "noProfile" | null;
  truncated: boolean;     // התחזית נעצרה לפני שהסתיים (יותר מ-21 יום)
};

const NOT_RUNNING: Record<string, FcResult["notRunning"]> = {
  paused: "paused", draft: "draft", pending_approval: "approval", rejected: "cancelled",
};
const HORIZON_MS = 21 * 86400000;
const MAX_POSTS = 6000;
const toDate = (d: string | Date | null | undefined) => (d ? new Date(d) : null);

// "2026-12-13" לפי שעון ישראל - כדי שיום יחושב אותו דבר בשרת, בדפדפן ובבדיקות
export function israelDayKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export function meanGapMs(p: PostingSettings): number {
  return ((p.minGapMin + p.maxGapMin) / 2) * 60000;
}

export function forecastProfile(profile: FcProfile, campaigns: FcCampaign[], now: Date):
  { byCampaign: Record<string, FcResult>; perDay: Record<string, number>; limitDays: string[] } {
  const posting = profile.posting || DEFAULT_POSTING;
  const gap = meanGapMs(posting);
  const byCampaign: Record<string, FcResult> = {};
  const perDay: Record<string, number> = {};
  const limitDays = new Set<string>(); // ימים שבהם הפרופיל מגיע למכסה והשאר נדחה
  const blank = (notRunning: FcResult["notRunning"] = null): FcResult =>
    ({ start: null, end: null, posts: 0, delayMin: 0, delayReason: null, waitedFor: null, notRunning, truncated: false });

  const queue: (FcCampaign & { left: number; at: number })[] = [];
  for (const c of campaigns) {
    const nr = c.cancelledAt ? "cancelled" : NOT_RUNNING[c.status] ?? null;
    if (profile.isActive === false) { byCampaign[c.id] = blank("inactive"); continue; }
    if (nr) { byCampaign[c.id] = blank(nr); continue; }
    byCampaign[c.id] = blank();
    if (c.remaining > 0) queue.push({ ...c, left: c.remaining, at: toDate(c.scheduledAt)?.getTime() ?? -Infinity });
  }
  // אותו סדר כמו השרת: הקמפיין שנוצר קודם - יוצא קודם
  queue.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  // מכסה יומית
  let count = profile.postsToday;
  const lastReset = toDate(profile.lastReset);
  let resetAt = lastReset ? lastReset.getTime() + 86400000 : now.getTime() + 86400000;
  if (resetAt <= now.getTime()) { count = 0; resetAt = now.getTime() + 86400000; }

  const nextPostAt = toDate(profile.nextPostAt)?.getTime() ?? 0;
  let t = Math.max(now.getTime(), nextPostAt);
  const horizon = now.getTime() + HORIZON_MS;
  let lastPosted: { id: string; title: string; t: number } | null = null;
  let lastLimitWait = -Infinity, lastWindowWait = -Infinity; // מתי הסתיימה ההמתנה האחרונה
  let total = 0;

  while (queue.some((q) => q.left > 0) && total < MAX_POSTS && t < horizon) {
    // מחכים למכסה ולשעות הפרסום (עד שגם וגם מתקיימים)
    for (let i = 0; i < 4; i++) {
      if (t >= resetAt) { count = 0; resetAt = t + 86400000; }
      if (count >= profile.dailyLimit) { limitDays.add(israelDayKey(new Date(t))); t = resetAt; lastLimitWait = t; count = 0; resetAt = t + 86400000; continue; }
      const w = secondsUntilWindow(posting, new Date(t));
      if (w > 0) { t += w * 1000; lastWindowWait = t; continue; }
      break;
    }
    const next = queue.find((q) => q.left > 0 && q.at <= t);
    if (!next) {
      // אף קמפיין עוד לא הגיע לזמן שלו - קופצים לקמפיין הבא בתור
      const upcoming = Math.min(...queue.filter((q) => q.left > 0).map((q) => q.at));
      t = Math.max(t + 1, upcoming);
      continue;
    }
    const r = byCampaign[next.id];
    if (!r.start) {
      r.start = new Date(t);
      const due = Number.isFinite(next.at) ? Math.max(next.at, now.getTime()) : now.getTime();
      r.delayMin = Math.max(0, Math.round((t - due) / 60000));
      if (r.delayMin * 60000 > gap * 1.5) {
        if (lastPosted && lastPosted.id !== next.id && lastPosted.t >= due - gap) { r.delayReason = "queue"; r.waitedFor = lastPosted.title; }
        // המתנה (למכסה / לשעות) שהסתיימה אחרי המועד שנקבע - היא הסיבה לעיכוב
        else if (lastLimitWait > due) r.delayReason = "limit";
        else if (lastWindowWait > due) r.delayReason = "window";
      }
    }
    r.end = new Date(t);
    r.posts++;
    next.left--;
    count++;
    total++;
    const day = israelDayKey(new Date(t));
    perDay[day] = (perDay[day] || 0) + 1;
    lastPosted = { id: next.id, title: next.title, t };
    t += gap;
  }
  for (const q of queue) if (q.left > 0) byCampaign[q.id].truncated = true;
  return { byCampaign, perDay, limitDays: [...limitDays] };
}

// כמה פוסטים עוד צריכים לצאת בקמפיין. לפני שנוצרו פוסטים - לפי מספר הקבוצות שנבחרו.
export function remainingPosts(posts: { status: string }[] | null | undefined, plannedGroups = 0): number {
  if (!posts || posts.length === 0) return plannedGroups;
  return posts.filter((p) => p.status === "pending" || p.status === "running").length;
}

// תחזית לכל הפרופילים: כל פרופיל מחושב לבד, רק עם הקמפיינים שלו (חשבונות פייסבוק נפרדים
// רצים במקביל, ושום קמפיין של פרופיל אחד לא מעכב או "תופס שעה" לפרופיל אחר).
export type FcCampaignInput = {
  id: string; title: string; status: string; userId: string | null;
  scheduledAt: string | Date | null; createdAt: string | Date; cancelledAt?: string | Date | null;
  posts?: { status: string }[] | null;
};

export function forecastAll(
  profiles: (FcProfile & { userId: string | null })[],
  campaigns: FcCampaignInput[],
  plannedGroups: (c: FcCampaignInput) => number,
  now: Date,
) {
  const byCampaign: Record<string, FcResult> = {};
  const perDay: Record<string, Record<string, number>> = {};
  const limitDays: Record<string, string[]> = {};
  for (const p of profiles) {
    if (!p.userId) continue;
    const mine = campaigns.filter((c) => c.userId === p.userId);
    const r = forecastProfile(p, mine.map((c) => ({ ...c, remaining: remainingPosts(c.posts, plannedGroups(c)) })), now);
    Object.assign(byCampaign, r.byCampaign);
    perDay[p.userId] = r.perDay;
    limitDays[p.userId] = r.limitDays;
  }
  // קמפיין בלי פרופיל (ישן) - אף תוסף לא שולף אותו, אז הוא לא יוצא
  for (const c of campaigns) if (!byCampaign[c.id]) {
    byCampaign[c.id] = { start: null, end: null, posts: 0, delayMin: 0, delayReason: null, waitedFor: null, notRunning: "noProfile", truncated: false };
  }
  return { byCampaign, perDay, limitDays };
}
