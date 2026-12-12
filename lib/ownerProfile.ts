// איזה פרופיל "מפרסם" קמפיין שנוצר עכשיו בדשבורד - אותו כלל כמו ownerUserId
// ב-POST /api/campaigns: אדמין שבחר פרופיל בסרגל => הפרופיל הזה; אחרת => המשתמש
// המחובר עצמו. משמש למילוי מספר הוואטסאפ, כדי שלא ייכנס מספר של פרופיל אחר.
export type OwnerProfileCandidate = { id: string; userId: string | null; businessId: string; whatsappPhone: string | null };

export function pickOwnerProfile<T extends OwnerProfileCandidate>(
  profiles: T[],
  opts: { isAdmin: boolean; sidebarFilter: string; sessionUserId: string | undefined },
): T | undefined {
  const ownerKey = opts.isAdmin && opts.sidebarFilter !== "all" ? opts.sidebarFilter : opts.sessionUserId;
  if (!ownerKey) return undefined;
  // ערכי הסרגל הם userId, או id של פרופיל שאין לו משתמש מקושר
  return profiles.find((p) => p.userId === ownerKey || (!p.userId && p.id === ownerKey));
}

export function waLinkFromPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  const intl = digits.startsWith("0") ? `972${digits.slice(1)}` : digits;
  return `https://wa.me/${intl}`;
}
