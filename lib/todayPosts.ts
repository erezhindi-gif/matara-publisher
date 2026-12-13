import { israelDayKey } from "./scheduleForecast";

// כמה פוסטים יצאו היום (שעון ישראל) - הגדרה אחת לדף הבית וללוח התזמונים.
// לפי הסטטוס הנוכחי ולא רק לפי publishedAt: פוסט שסומן "פורסם" ואחר כך התברר כנכשל
// שומר את publishedAt, וקודם נספר בטעות. "ממתין לאישור מנהל הקבוצה" נספר בנפרד -
// הוא נשלח, אבל עוד לא מופיע בקבוצה.
export function todayPosts(posts: { status: string; publishedAt?: string | Date | null }[], nowMs: number) {
  const today = israelDayKey(new Date(nowMs));
  const isToday = (p: { publishedAt?: string | Date | null }) => !!p.publishedAt && israelDayKey(new Date(p.publishedAt)) === today;
  const published = posts.filter((p) => p.status === "published" && isToday(p)).length;
  const waitingAdmin = posts.filter((p) => p.status === "pending_admin" && isToday(p)).length;
  return { published, waitingAdmin };
}
