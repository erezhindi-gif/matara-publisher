// שעות פרסום ומרווחים בין פוסטים - לכל פרופיל בנפרד.
// נשמר כ-JSON בשדה Profile.edgeProfile (שדה ישן שלא היה בשימוש - פרופילי Edge בוטלו),
// כי שינוי מבנה מסד הנתונים דורש גישה ישירה למסד האמיתי. ערך ישן ("Default") = ברירת מחדל.
export type PostingSettings = {
  startHour: number; // 0-23, שעון ישראל
  endHour: number;   // 1-24; endHour < startHour = חוצה חצות (למשל 20 עד 2)
  minGapMin: number; // מרווח מינימלי בין פוסטים, בדקות
  maxGapMin: number;
  shortWaLink?: boolean; // קישור וואטסאפ מקוצר בפוסטים (lib/waShort.ts). ברירת מחדל: פועל (כמו EZPost); false רק אם כובה במפורש
};

export const DEFAULT_POSTING: PostingSettings = { startHour: 0, endHour: 24, minGapMin: 3, maxGapMin: 6, shortWaLink: true };

const clamp = (n: unknown, lo: number, hi: number, dflt: number) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt;
};

export function normalizePosting(raw: Partial<Record<keyof PostingSettings, unknown>>): PostingSettings {
  const startHour = clamp(raw.startHour, 0, 23, DEFAULT_POSTING.startHour);
  let endHour = clamp(raw.endHour, 1, 24, DEFAULT_POSTING.endHour);
  if (endHour === startHour) endHour = 24; // חלון ריק = כל היום (לא "אף פעם")
  const minGapMin = clamp(raw.minGapMin, 2, 120, DEFAULT_POSTING.minGapMin);
  const maxGapMin = Math.max(minGapMin, clamp(raw.maxGapMin, 2, 180, DEFAULT_POSTING.maxGapMin));
  const out: PostingSettings = { startHour, endHour, minGapMin, maxGapMin };
  // מופעל לכולם כברירת מחדל (2026-12-13, אחרי שבדקנו ש-EZPost עושים בדיוק כך:
  // app.ezpost.co.il/wa/<קוד>). כבוי רק אם בעל הפרופיל הוריד את הסימון.
  out.shortWaLink = (raw as { shortWaLink?: unknown }).shortWaLink !== false;
  return out;
}

export function parsePosting(stored: string | null | undefined): PostingSettings {
  if (!stored || stored[0] !== "{") return { ...DEFAULT_POSTING };
  try { return normalizePosting(JSON.parse(stored).posting || {}); } catch { return { ...DEFAULT_POSTING }; }
}

export function serializePosting(p: PostingSettings): string {
  return JSON.stringify({ posting: p });
}

// דקות מתחילת היום בשעון ישראל
function israelMinutes(d: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === "hour")?.value) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value);
  return h * 60 + m;
}

// 0 = מותר לפרסם עכשיו; אחרת - כמה שניות עד תחילת החלון
export function secondsUntilWindow(p: PostingSettings, now: Date): number {
  if (p.startHour === 0 && p.endHour === 24) return 0;
  const cur = israelMinutes(now);
  const start = p.startHour * 60;
  const end = p.endHour * 60;
  const inside = start < end ? cur >= start && cur < end : cur >= start || cur < end;
  if (inside) return 0;
  const wait = (start - cur + 24 * 60) % (24 * 60);
  return wait * 60 - now.getUTCSeconds();
}

export function randomGapMs(p: PostingSettings): number {
  return (p.minGapMin + Math.random() * (p.maxGapMin - p.minGapMin)) * 60 * 1000;
}
