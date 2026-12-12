// מתי התוסף של פרופיל פנה לשרת לאחרונה. התוסף פונה לפחות פעם ב-5 דקות כשהמחשב דולק
// (מחוץ לשעות הפרסום - עד 15 דקות), אז יותר מ-20 דקות = מחשב כבוי, כרום סגור או תוסף תקוע.
export function extensionStatus(lastSeen?: string | null, now = Date.now()): { ok: boolean | null; text: string; cls: string } {
  if (!lastSeen) return { ok: null, text: "התוסף עוד לא התחבר", cls: "text-gray-400" };
  const min = Math.floor((now - new Date(lastSeen).getTime()) / 60000);
  if (min <= 20) return { ok: true, text: "🟢 התוסף מחובר", cls: "text-green-600" };
  const ago = min < 60 ? `${min} דקות` : min < 48 * 60 ? `${Math.floor(min / 60)} שעות` : `${Math.floor(min / 1440)} ימים`;
  return { ok: false, text: `🔴 התוסף לא פנה כבר ${ago} - מחשב כבוי או כרום סגור?`, cls: "text-red-600" };
}
