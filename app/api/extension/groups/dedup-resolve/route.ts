import { prisma } from "@/lib/prisma";
import { validateApiToken, extToken, extDeviceId } from "@/lib/apiToken";
import { NextRequest, NextResponse } from "next/server";
import { rememberAlias } from "@/lib/groupAliases";

// מפעיל את המיזוג רק אם התוסף אימת בפועל (מספר חברים זהה בשני עמודי הקבוצה) -
// verified=false פירושו "לא הצלחתי לאמת" ואז לא נוגעים בנתונים בכלל (ברירת
// המחדל הבטוחה, בדיוק כמו המצב היום). ראה project-map.md להסבר המלא.
export async function POST(req: NextRequest) {
  const token = extToken(req);
  const deviceId = extDeviceId(req);

  const auth = await validateApiToken(token, deviceId);
  if ("error" in auth) return auth.error;
  const user = auth.user;

  const { templateId, keepFbGroupId, removeFbGroupId, verified, reason } = await req.json();
  if (!templateId || !keepFbGroupId || !removeFbGroupId) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  const template = await prisma.groupTemplate.findUnique({ where: { id: templateId } });
  if (!template || template.userId !== user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (!verified) {
    // שומרים את הסיבה על שתי הרשומות - "timeout" (כנראה כן כפול, טאב-רקע לא
    // הספיק להיטען) לעומת "mismatch" (מספר חברים שונה בפועל, כנראה לא כפול)
    // כדי שבדיקה ידנית תדע להבדיל בלי לפתוח כל זוג מחדש.
    await prisma.group.updateMany({
      where: { templateId, fbGroupId: { in: [keepFbGroupId, removeFbGroupId] } },
      data: { dedupSkipReason: reason || "לא אומת" },
    });
    return NextResponse.json({ ok: true, merged: false });
  }

  const keep = await prisma.group.findUnique({
    where: { fbGroupId_templateId: { fbGroupId: keepFbGroupId, templateId } },
  });
  const remove = await prisma.group.findUnique({
    where: { fbGroupId_templateId: { fbGroupId: removeFbGroupId, templateId } },
  });
  if (!keep || !remove) return NextResponse.json({ ok: true, merged: false });

  // הכול או כלום: מחיקת הכפילות, זיכרון שהיא כינוי (כדי שהסנכרון הבא לא יחזיר אותה),
  // והחלפת המזהה בקמפיינים של אותו משתמש שבחרו את הקבוצה ישירות - אחרת קמפיין
  // חוזר שבחר את ה-slug היה מאבד את הקבוצה בשקט בהרצה הבאה (היא כבר לא בתבנית).
  const ownerId = template.userId!;
  const quoted = JSON.stringify(removeFbGroupId);
  await prisma.$transaction(async (tx) => {
    await tx.group.delete({ where: { id: remove.id } });
    await tx.group.update({ where: { id: keep.id }, data: { lastSeenAt: new Date(), dedupSkipReason: null } });
    await rememberAlias(tx, { userId: ownerId, businessId: template.businessId, templateId, alias: removeFbGroupId, keep: keepFbGroupId });
    const camps = await tx.campaign.findMany({
      where: { userId: ownerId, groupIds: { contains: quoted } },
      select: { id: true, groupIds: true },
    });
    for (const c of camps) {
      let ids: string[] = [];
      try { ids = JSON.parse(c.groupIds || "[]"); } catch { continue; }
      if (!Array.isArray(ids) || !ids.includes(removeFbGroupId)) continue;
      const next = Array.from(new Set(ids.map((x) => (x === removeFbGroupId ? keepFbGroupId : x))));
      await tx.campaign.update({ where: { id: c.id }, data: { groupIds: JSON.stringify(next) } });
    }
  });

  return NextResponse.json({ ok: true, merged: true });
}
