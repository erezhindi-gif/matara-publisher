import { prisma } from "@/lib/prisma";
import { validateApiToken, extToken, extDeviceId } from "@/lib/apiToken";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { tooSoon } from "@/lib/rateGate";

export async function GET(req: NextRequest) {
  const token = extToken(req);
  const deviceId = extDeviceId(req);
  // תוסף ישן שפונה מהר מדי - תשובה ריקה בלי לגעת ב-DB
  if (tooSoon(`sync:${deviceId || token}`, 4 * 60_000)) return NextResponse.json({ job: null, throttled: true });

  const auth = await validateApiToken(token, deviceId);
  if ("error" in auth) return auth.error;
  const user = auth.user;

  // התאוששות מ-SyncJob תקוע - אותה עקרון כמו Post.claimedAt (project-map.md).
  // syncGroups() יכול לקחת עד ~20 דקות על חשבון גדול; אם ה-service worker
  // נהרג באמצע, updatedAt (שמתעדכן בכל דיווח התקדמות) פשוט מפסיק לזוז.
  const STALE_SYNC_THRESHOLD_MS = 20 * 60 * 1000;
  await prisma.syncJob.updateMany({
    where: {
      userId: user.id,
      status: "running",
      updatedAt: { lt: new Date(Date.now() - STALE_SYNC_THRESHOLD_MS) },
    },
    data: { status: "failed", error: "תקוע יותר מ-20 דקות - התאושש אוטומטית" },
  });

  // תפוס משימה אטומית
  const job = await prisma.$transaction(async (tx) => {
    // תוסף ישן לא מכיר "healthcheck" (היה מריץ במקומה סנכרון מלא) - מקבל משימה כזו
    // רק תוסף שמצהיר שהוא תומך (caps=health, מגרסה 2.60.0)
    // וכך גם "members" (עדכון מספרי חברים, מגרסה 2.63.0) - תוסף ישן היה מריץ במקומה סנכרון מלא
    const caps = (req.nextUrl.searchParams.get("caps") || "").split(",");
    const unsupported = [...(caps.includes("health") ? [] : ["healthcheck"]), ...(caps.includes("members") ? [] : ["members"])];
    const pending = await tx.syncJob.findFirst({
      where: { userId: user.id, status: "pending", ...(unsupported.length ? { type: { notIn: unsupported } } : {}) },
      orderBy: { createdAt: "asc" },
    });
    if (!pending) return null;

    await tx.syncJob.update({
      where: { id: pending.id },
      data: { status: "running", claimedBy: deviceId || "unknown" },
    });
    return pending;
  });

  return NextResponse.json({ job, user: { name: user.name, email: user.email } });
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sessionUserId = (session.user as { id: string }).id;
  const isAdmin = (session.user as { role?: string })?.role === "admin";
  const { businessId, profileId, type } = await req.json();

  // userId חייב להיות בעל הפרופיל שנבחר - לא המשתמש המחובר לדשבורד.
  // באג שגרם לג'וב תמיד לרוץ תחת זהות המנהל (session), גם כשנבחר פרופיל
  // אחר בתפריט - התוסף שהריץ את זה תמיד היה זה שמחזיק בטוקן של אותו
  // session.user.id, בלי שום קשר לפרופיל שהוצג ב-UI.
  let userId = sessionUserId;
  let jobBusinessId: string | undefined = businessId;
  if (profileId) {
    const profile = await prisma.profile.findUnique({ where: { id: profileId } });
    if (!profile) return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    if (!profile.userId) return NextResponse.json({ error: "Profile has no linked user" }, { status: 400 });
    // רק המנהל, או בעל הפרופיל עצמו, יכולים להפעיל סנכרון בשם הפרופיל הזה
    if (!isAdmin && profile.userId !== sessionUserId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    userId = profile.userId;
    // העסק נלקח מהפרופיל עצמו, לא ממה שהדפדפן שלח - אחרת אפשר היה להכניס את
    // הקבוצות המסונכרנות לתבנית תחת עסק של מישהו אחר
    jobBusinessId = profile.businessId;
  }

  if (!jobBusinessId) return NextResponse.json({ error: "Missing businessId" }, { status: 400 });

  const jobType = type === "dedup" ? "dedup" : type === "healthcheck" ? "healthcheck" : type === "members" ? "members" : "sync";
  // בדיקת תקינות / עדכון מספרי חברים לא מבטלים סנכרון שרץ (ולהפך) - רק משימה מאותו סוג.
  // סנכרון וניקוי כפילויות מבטלים זה את זה (שניהם עובדים על אותה רשימת קבוצות).
  const SEPARATE = ["healthcheck", "members"];
  await prisma.syncJob.updateMany({
    where: { userId, status: { in: ["pending", "running"] }, type: SEPARATE.includes(jobType) ? jobType : { notIn: [...SEPARATE, "heartbeat", "failure_alert", "group_alias"] } },
    data: { status: "cancelled" },
  });

  const job = await prisma.syncJob.create({
    data: { userId, businessId: jobBusinessId, status: "pending", type: jobType },
  });

  return NextResponse.json({ job });
}
