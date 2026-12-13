import { prisma } from "@/lib/prisma";
import { validateApiToken, extToken, extDeviceId } from "@/lib/apiToken";
import { NextRequest, NextResponse } from "next/server";

// עדכון מספרי חברים (משימת "members" מדף סנכרון הקבוצות): התוסף פותח את עמוד כל קבוצה
// ושומר כמה חברים יש בה. תמיד רק הקבוצות של בעל הטוקן - לא נוגעים בקבוצות של פרופיל אחר,
// גם כשאותה קבוצה קיימת אצל שניהם (לכל אחד רשומה משלו).
const MAX_PER_RUN = 50; // מנה של כ-8 דקות; המשימה ממשיכה לבד למנה הבאה (ראה sync/[id])

// GET: אילו קבוצות לבדוק - קודם קבוצות בלי מספר שמשמשות קמפיינים שעוד לא הסתיימו,
// אחר כך שאר הקבוצות בלי מספר. ?all=1 - גם קבוצות שכבר יש להן מספר (רענון).
export async function GET(req: NextRequest) {
  const auth = await validateApiToken(extToken(req), extDeviceId(req));
  if ("error" in auth) return auth.error;
  const user = auth.user;
  const refreshAll = req.nextUrl.searchParams.get("all") === "1";

  const groups = await prisma.group.findMany({
    where: { template: { userId: user.id }, ...(refreshAll ? {} : { memberCount: null }) },
    select: { fbGroupId: true, name: true, templateId: true },
  });
  if (groups.length === 0) return NextResponse.json({ groups: [] });

  const live = await prisma.campaign.findMany({
    where: { userId: user.id, cancelledAt: null, status: { notIn: ["done", "partial", "failed", "cancelled"] } },
    select: { groupIds: true, templateIds: true },
  });
  const hotIds = new Set<string>();
  const hotTemplates = new Set<string>();
  for (const c of live) {
    try { for (const id of JSON.parse(c.groupIds || "[]")) hotIds.add(String(id)); } catch { /* */ }
    try { for (const id of JSON.parse(c.templateIds || "[]")) hotTemplates.add(String(id)); } catch { /* */ }
  }
  const seen = new Set<string>();
  const unique = groups.filter((g) => (seen.has(g.fbGroupId) ? false : (seen.add(g.fbGroupId), true)));
  const hot = (g: (typeof unique)[number]) => hotIds.has(g.fbGroupId) || hotTemplates.has(g.templateId);
  // בתוך כל קבוצה (חמות / שאר) - סדר אקראי, כדי שקבוצות שלא הצליחו להיקרא (פרטיות,
  // נחסמו) לא יתפסו את ראש התור בכל מנה ויעצרו את ההמשך האוטומטי
  const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const ordered = [...shuffle(unique.filter(hot)), ...shuffle(unique.filter((g) => !hot(g)))];
  return NextResponse.json({
    groups: ordered.slice(0, MAX_PER_RUN).map((g) => ({ fbGroupId: g.fbGroupId, name: g.name })),
    total: ordered.length,
  });
}

// POST { fbGroupId, memberCount }: שומר בכל הרשומות של הקבוצה הזו אצל בעל הטוקן בלבד
export async function POST(req: NextRequest) {
  const auth = await validateApiToken(extToken(req), extDeviceId(req));
  if ("error" in auth) return auth.error;
  const user = auth.user;
  const { fbGroupId, memberCount } = await req.json().catch(() => ({}));
  if (typeof fbGroupId !== "string" || !fbGroupId) return NextResponse.json({ error: "Missing fbGroupId" }, { status: 400 });
  if (!Number.isInteger(memberCount) || memberCount < 1 || memberCount > 100_000_000) {
    return NextResponse.json({ error: "Bad memberCount" }, { status: 400 });
  }
  const r = await prisma.group.updateMany({
    where: { fbGroupId: fbGroupId.trim().toLowerCase(), template: { userId: user.id } },
    data: { memberCount },
  });
  return NextResponse.json({ ok: true, updated: r.count });
}
