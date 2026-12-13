import { prisma } from "@/lib/prisma";
import { validateApiToken, extToken, extDeviceId } from "@/lib/apiToken";
import { requireUser, canAccess, notFound } from "@/lib/session";
import { NextRequest, NextResponse } from "next/server";
import { aliasesFor } from "@/lib/groupAliases";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = extToken(req);
  const deviceId = extDeviceId(req);

  const auth = await validateApiToken(token, deviceId);
  if ("error" in auth) return auth.error;
  const user = auth.user;

  // בעלות: רק התוסף של בעל המשימה מעדכן אותה. בלי זה, טוקן של פרופיל א'
  // יכול היה לסמן משימה של פרופיל ב' כגמורה ולשתול קבוצות בתבנית (עם businessId של ב').
  const job = await prisma.syncJob.findUnique({ where: { id } });
  if (!job || job.userId !== user.id) return notFound();

  const { status, error, groups, groupsFound } = await req.json();

  // משימה שבוטלה (כי הופעלה משימה חדשה מאותו סוג) נשארת מבוטלת - דיווח "running"
  // מתוסף שעוד לא שם לב לא מחיה אותה, אחרת שתי משימות נראות רצות במסך הסנכרון.
  // הקבוצות שהיא כן מצאה עדיין נשמרות למטה - הן אמיתיות ושייכות לאותו פרופיל.
  const keepStatus = job.status === "cancelled";

  // עדכון מספרי חברים: התוסף סופר מנה של עד 50 קבוצות בכל ריצה (כ-8 דקות), כדי שפוסטים
  // ימשיכו לצאת בין המנות. כשמנה מסתיימת ועדיין יש קבוצות בלי מספר, אותה משימה חוזרת
  // לתור (pending) - בלי לחיצה נוספת - כל עוד המנה הקודמת התקדמה. groupsFound מצטבר
  // בין המנות כדי שהמונה בדף הסנכרון ימשיך לעלות. המצב נשמר ב-error (בלי שינוי DB).
  if (job.type === "members" && !keepStatus) {
    let meta: { base?: number; rounds?: number; lastMissing?: number } = {};
    try { meta = job.error ? JSON.parse(job.error) : {}; } catch { meta = {}; }
    const base = meta.base || 0;
    const n = typeof groupsFound === "number" ? groupsFound : 0;
    if (status === "done") {
      const missing = await prisma.group.count({ where: { template: { userId: user.id }, memberCount: null } });
      const progressed = missing < (meta.lastMissing ?? Number.POSITIVE_INFINITY);
      const rounds = (meta.rounds || 0) + 1;
      if (missing > 0 && progressed && rounds < MAX_MEMBER_ROUNDS) {
        await prisma.syncJob.update({
          where: { id },
          data: { status: "pending", claimedBy: null, groupsFound: base + n, error: JSON.stringify({ base: base + n, rounds, lastMissing: missing }) },
        });
        return NextResponse.json({ ok: true, continues: true, missing });
      }
      await prisma.syncJob.update({ where: { id }, data: { status: "done", error: null, groupsFound: base + n } });
      return NextResponse.json({ ok: true, continues: false, missing });
    }
    await prisma.syncJob.update({
      where: { id },
      data: status === "failed" ? { status, error: error || null, groupsFound: base + n } : { status, groupsFound: base + n },
    });
    return NextResponse.json({ ok: true });
  }

  await prisma.syncJob.update({
    where: { id },
    data: {
      ...(keepStatus ? {} : { status, error: error || null }),
      groupCount: groups?.length ?? null,
      groupsFound: groupsFound ?? groups?.length ?? undefined,
    },
  });

  if (Array.isArray(groups) && groups.length > 0) {
    const template = await syncedTemplate(job.businessId, user.id);

    // ניקוי ואיחוד הקלט: מזהה באותיות קטנות, שם סביר, בלי כפילות בתוך אותה הרצה
    let skippedCount = 0;
    const incoming = new Map<string, string>();
    for (const g of groups as { fbGroupId?: unknown; name?: unknown }[]) {
      const rawId = typeof g?.fbGroupId === "string" ? g.fbGroupId : "";
      const name = typeof g?.name === "string" ? g.name : "";
      const normalized = rawId.trim().toLowerCase();
      if (!normalized.match(/^[\w.-]{2,}$/) || name.length < 2 || name.length > 200) { skippedCount++; continue; }
      incoming.set(normalized, name);
    }

    // כפילויות שכבר אומתו ומוזגו בעבר (ניקוי כפילויות) - לא מחזירים את הכינוי כרשומה
    // נפרדת כל עוד הקבוצה שנשמרה קיימת. רק התבנית של הפרופיל הזה.
    const aliases = await aliasesFor(user.id, template.id);
    const existingRows = await prisma.group.findMany({
      where: { templateId: template.id, fbGroupId: { in: Array.from(new Set([...incoming.keys(), ...aliases.values()])) } },
      select: { fbGroupId: true, name: true },
    });
    const existing = new Map(existingRows.map((r) => [r.fbGroupId, r.name]));
    let mergedCount = 0;
    for (const id of Array.from(incoming.keys())) {
      const keep = aliases.get(id);
      if (keep && existing.has(keep) && !existing.has(id)) {
        incoming.delete(id);
        mergedCount++;
        if (!incoming.has(keep)) incoming.set(keep, existing.get(keep)!);
      }
    }

    // שאילתות מרוכזות במקום 2 שאילתות לכל קבוצה: בחשבון עם 2,500 קבוצות הדיווח הסופי
    // היה 5,000 שאילתות ברצף, וכישלון שלו (זמן קצוב) היה מאבד סנכרון של 20 דקות.
    const now = new Date();
    const ids = Array.from(incoming.keys());
    const toCreate = ids.filter((id) => !existing.has(id));
    const renamed = ids.filter((id) => existing.has(id) && existing.get(id) !== incoming.get(id));
    for (let i = 0; i < toCreate.length; i += 1000) {
      await prisma.group.createMany({
        data: toCreate.slice(i, i + 1000).map((id) => ({ fbGroupId: id, name: incoming.get(id)!, templateId: template.id, lastSeenAt: now })),
        skipDuplicates: true,
      });
    }
    for (const id of renamed) {
      await prisma.group.update({
        where: { fbGroupId_templateId: { fbGroupId: id, templateId: template.id } },
        data: { name: incoming.get(id)! },
      });
    }
    for (let i = 0; i < ids.length; i += 1000) {
      await prisma.group.updateMany({
        where: { templateId: template.id, fbGroupId: { in: ids.slice(i, i + 1000) } },
        data: { lastSeenAt: now },
      });
    }

    const newCount = toCreate.length;
    const updatedCount = ids.length - newCount;
    await prisma.syncJob.update({
      where: { id },
      data: { groupCount: newCount + updatedCount },
    });

    return NextResponse.json({ ok: true, summary: { new: newCount, updated: updatedCount, skipped: skippedCount, merged: mergedCount } });
  }

  return NextResponse.json({ ok: true });
}

// התבנית שאליה נכנסות הקבוצות המסונכרנות של המשתמש הזה בעסק הזה. לפי השם הקבוע
// ולא "התבנית הראשונה שנמצאה": למשתמש יכולות להיות גם תבניות שהוא בנה בעצמו
// (למשל "נדל\"ן"), וסנכרון שנופל לתוכן היה ממלא אותן בכל הקבוצות שלו.
const MAX_MEMBER_ROUNDS = 80; // 80 מנות x 50 = עד 4,000 קבוצות
const SYNCED_TEMPLATE_NAME = "קבוצות מסונכרנות";
async function syncedTemplate(businessId: string, userId: string) {
  const found = await prisma.groupTemplate.findFirst({
    where: { businessId, userId, name: SYNCED_TEMPLATE_NAME },
    orderBy: { id: "asc" },
  });
  return found || prisma.groupTemplate.create({ data: { name: SYNCED_TEMPLATE_NAME, businessId, userId } });
}

// מסך הסנכרון בדשבורד (session) - רק בעל המשימה או אדמין
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { id } = await params;
  const job = await prisma.syncJob.findUnique({ where: { id } });
  if (!job || !canAccess(auth.user, job.userId)) return notFound();
  return NextResponse.json({ job });
}
