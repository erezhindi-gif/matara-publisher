// צבע קבוע לכל פרופיל (לפי המזהה שלו - לא משתנה כשמוסיפים/מוחקים פרופילים אחרים).
// משמש במסכי האדמין: תפריט, כרטיסי קמפיין ולוח תזמונים - כדי לראות מיד של מי כל דבר.
const PALETTE = [
  { dot: "#2563eb", soft: "#dbeafe", text: "#1d4ed8" }, // כחול
  { dot: "#db2777", soft: "#fce7f3", text: "#be185d" }, // ורוד
  { dot: "#059669", soft: "#d1fae5", text: "#047857" }, // ירוק
  { dot: "#d97706", soft: "#fef3c7", text: "#b45309" }, // כתום
  { dot: "#7c3aed", soft: "#ede9fe", text: "#6d28d9" }, // סגול
  { dot: "#0891b2", soft: "#cffafe", text: "#0e7490" }, // טורקיז
  { dot: "#dc2626", soft: "#fee2e2", text: "#b91c1c" }, // אדום
  { dot: "#4d7c0f", soft: "#ecfccb", text: "#3f6212" }, // זית
];

export type ProfileColor = (typeof PALETTE)[number];

export function profileColor(key: string | null | undefined): ProfileColor {
  if (!key) return { dot: "#9ca3af", soft: "#f3f4f6", text: "#4b5563" };
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

// צבעים לרשימת פרופילים: כל אחד מתחיל מהצבע "שלו" (לפי המזהה), ואם הצבע כבר תפוס
// ע"י פרופיל אחר ברשימה - עובר לפנוי הבא. כך שני פרופילים לא מקבלים אותו צבע
// (עד 8 פרופילים; מעבר לזה צבעים חוזרים).
export function profileColorMap(keys: (string | null | undefined)[]): Record<string, ProfileColor> {
  const out: Record<string, ProfileColor> = {};
  const used = new Set<number>();
  for (const key of [...new Set(keys.filter((k): k is string => !!k))].sort()) {
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    let idx = h % PALETTE.length;
    for (let tries = 0; tries < PALETTE.length && used.has(idx); tries++) idx = (idx + 1) % PALETTE.length;
    used.add(idx);
    out[key] = PALETTE[idx];
  }
  return out;
}
