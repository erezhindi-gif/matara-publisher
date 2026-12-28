// תצוגת תוצאות פרסום לכל קבוצה: תווית, צבע, סיבה קצרה וקישור לפייסבוק.
export type PostRow = { id: string; groupName: string; fbGroupId: string; status: string; publishedAt: string | null; error?: string | null };

export const STATUS_META: Record<string, { label: string; color: string; group: "ok" | "waiting" | "problem" | "queue" }> = {
  published: { label: "✓ פורסם", color: "text-green-600", group: "ok" },
  pending_admin: { label: "⏸ ממתין לאישור מנהל הקבוצה", color: "text-amber-600", group: "waiting" },
  failed: { label: "✗ נכשל", color: "text-red-600", group: "problem" },
  needs_membership_answer: { label: "🔒 דורש מענה על שאלות הצטרפות", color: "text-orange-600", group: "problem" },
  group_suspended: { label: "🛑 הקבוצה מושהית", color: "text-orange-600", group: "problem" },
  pending_limit: { label: "⛔ הקבוצה במגבלת פוסטים ממתינים", color: "text-orange-600", group: "problem" },
  removed: { label: "🗑️ הוסר מהקבוצה", color: "text-red-600", group: "problem" },
  rejected: { label: "🚫 נדחה ע\"י מנהל הקבוצה", color: "text-red-600", group: "problem" },
  running: { label: "⏳ מפרסם עכשיו...", color: "text-purple-600", group: "queue" },
  pending: { label: "בתור", color: "text-gray-400", group: "queue" },
  cancelled: { label: "⊘ בוטל", color: "text-gray-400", group: "queue" },
};

export function statusMeta(status: string) {
  return STATUS_META[status] || { label: status, color: "text-gray-400", group: "queue" as const };
}

// הסיבה בשפה קצרה: החלק הראשון של הודעת השגיאה (אחריו באה דיאגנוסטיקה טכנית של התמונה)
export function shortReason(row: PostRow): string | null {
  if (!["failed", "pending_limit", "needs_membership_answer", "group_suspended", "removed", "rejected"].includes(row.status)) return null;
  const first = String(row.error || "").split(" | ")[0].trim();
  if (!first) return null;
  return first.length > 120 ? first.slice(0, 117) + "..." : first;
}

// הקישור הכי שימושי לכל מצב: פוסט שפורסם => "התוכן שלך" בקבוצה (שם הפוסט מופיע ראשון),
// ממתין לאישור => "ממתין לאישור" שלך בקבוצה. אחרת - דף הקבוצה.
export function facebookLink(row: PostRow): { href: string; text: string } {
  const base = `https://www.facebook.com/groups/${encodeURIComponent(row.fbGroupId)}`;
  if (row.status === "published") return { href: `${base}/my_posted_content`, text: "לפוסט בקבוצה" };
  if (row.status === "pending_admin") return { href: `${base}/my_pending_content`, text: "לפוסט הממתין" };
  if (row.status === "rejected") return { href: `${base}/my_pending_content`, text: "לפוסט שנדחה" };
  if (row.status === "removed") return { href: `${base}/my_removed_content`, text: "לפוסט שהוסר" };
  return { href: base, text: "לקבוצה" };
}

export function summarize(rows: PostRow[]) {
  const out = { ok: 0, waiting: 0, problem: 0, queue: 0, withImage: 0 };
  for (const r of rows) {
    out[statusMeta(r.status).group]++;
    if ((r.status === "published" || r.status === "pending_admin") && r.error?.includes("blob-preview בדיאלוג: כן")) out.withImage++;
  }
  return out;
}
