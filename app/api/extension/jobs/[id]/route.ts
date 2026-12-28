import { prisma } from "@/lib/prisma";
import { validateApiToken, extToken, extDeviceId } from "@/lib/apiToken";
import { incrementPostsToday } from "@/lib/profileLimit";
import { maybeAlertFailure, ALERT_STATUSES } from "@/lib/failureAlert";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = extToken(req);
  const deviceId = extDeviceId(req);

  const auth = await validateApiToken(token, deviceId);
  if ("error" in auth) return auth.error;
  const user = auth.user;

  // בעלות: פוסט מתעדכן רק ע"י התוסף של בעל הקמפיין. בלי זה, טוקן של פרופיל
  // אחד יכול היה לסמן "פורסם" פוסט של פרופיל אחר (ולהעלות לעצמו את המכסה).
  // 404 ולא 403 - לא מאשרים שהפוסט קיים.
  const owned = await prisma.post.findFirst({ where: { id, campaign: { userId: user.id } }, select: { id: true, fbGroupId: true, groupName: true, campaign: { select: { id: true, title: true, businessId: true } } } });
  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { status, error, note, memberCount } = await req.json();

  // note בלבד - שמור ב-error field לצורך דיאגנוסטיקה, ללא שינוי סטטוס
  if (note && !status) {
    await prisma.post.update({ where: { id }, data: { error: note } });
    return NextResponse.json({ ok: true });
  }

  // removed: רק מעבר published -> removed (בדיקה חוזרת של התוסף). לא נוגע במכסה,
  // ב-publishedAt או בתור. pending_admin וכל סטטוס אחר נשארים כמו שהם.
  if (status === "removed") {
    const r = await prisma.post.updateMany({ where: { id, status: "published" }, data: { status: "removed", error: error || null } });
    return NextResponse.json({ ok: true, changed: r.count });
  }
  // rejected: רק מעבר pending_admin -> rejected (מנהל דחה). סטטוס סופי, בלי מכסה/תור.
  if (status === "rejected") {
    const r = await prisma.post.updateMany({ where: { id, status: "pending_admin" }, data: { status: "rejected", error: error || null } });
    return NextResponse.json({ ok: true, changed: r.count });
  }

  const post = await prisma.post.update({
    where: { id },
    data: {
      status,
      error: error || null,
      publishedAt: status === "published" || status === "pending_admin" ? new Date() : undefined,
    },
  });

  // 2026-12-28: פייסבוק הגבילה את החשבון => משביתים את הפרופיל. חזרה רק ידנית ("הפעל" בדף הפרופילים)
  if (status === "failed" && typeof error === "string" && error.includes("פייסבוק הגבילה")) {
    await prisma.profile.updateMany({ where: { userId: user.id }, data: { isActive: false } });
  }

  // עדכן מכסה יומית רק על פרסום שהצליח בפועל - לא על failed/group_suspended/וכו'
  // pending_admin = נשלח לקבוצה (ממתין לאישור מנהל) - נספר במכסה כמו פרסום
  if (status === "published" || status === "pending_admin") await incrementPostsToday(user.id);

  // מספר חברים שהתוסף קרא בעמוד הקבוצה. נשמר רק בקבוצות של בעל הקמפיין (או בתבניות
  // ישנות בלי בעלים באותו עסק, שהוא ממילא משתמש בהן) - לעולם לא בתבנית של פרופיל אחר.
  if (Number.isInteger(memberCount) && memberCount > 0 && memberCount <= 100_000_000) {
    await prisma.group.updateMany({
      where: {
        fbGroupId: owned.fbGroupId,
        template: { businessId: owned.campaign.businessId, OR: [{ userId: user.id }, { userId: null }] },
      },
      data: { memberCount },
    });
  }

  // התראה על כישלון לבעל/ת הפרופיל בלבד (ראה lib/failureAlert.ts). לא זורקת שגיאה.
  if (ALERT_STATUSES.includes(status)) {
    const prof = await prisma.profile.findFirst({ where: { userId: user.id }, select: { name: true } });
    await maybeAlertFailure({
      toEmail: user.email || null,
      userId: user.id, businessId: owned.campaign.businessId, profileName: prof?.name || user.name || "",
      campaignId: owned.campaign.id, campaignTitle: owned.campaign.title, groupName: owned.groupName,
      status, error: error || null,
    });
  }

  return NextResponse.json({ ok: true, post });
}
