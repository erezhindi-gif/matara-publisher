// 2026-12: הגנה מתוסף ישן שפונה בתדירות גבוהה מדי. בקשה מאותו מכשיר מוקדם מדי
// מקבלת תשובה ריקה לפני כל שאילתה ל-DB. הזיכרון הוא ברמת המופע (Fluid משתף אותו
// בין בקשות), אז ברוב המקרים זה תופס. מופע חדש פשוט מתחיל מאפס - לא מזיק.
const last = new Map<string, number>();

export function tooSoon(key: string | null | undefined, minMs: number): boolean {
  // בבדיקות האוטומטיות פונים לשרת שוב ושוב בכוונה
  if (!key || process.env.VITEST || process.env.NODE_ENV === "test") return false;
  const now = Date.now();
  const prev = last.get(key);
  if (prev && now - prev < minMs) return true;
  last.set(key, now);
  if (last.size > 5000) last.clear();
  return false;
}
