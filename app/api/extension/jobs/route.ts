import { prisma } from "@/lib/prisma";
import { validateApiToken, extToken, extDeviceId } from "@/lib/apiToken";
import { getProfileWithRollingReset } from "@/lib/profileLimit";
import { NextRequest, NextResponse } from "next/server";
import { extensionPulse } from "@/lib/extensionPulse";
import { tooSoon } from "@/lib/rateGate";
import { parsePosting, secondsUntilWindow, randomGapMs } from "@/lib/postingWindow";
import { isWhatsappUrl, shortWaLink } from "@/lib/waShort";

export async function GET(req: NextRequest) {
  const token = extToken(req);
  const deviceId = extDeviceId(req);
  // תוסף ישן שפונה מהר מדי - תשובה ריקה בלי לגעת ב-DB
  if (tooSoon(`jobs:${deviceId || token}`, 50_000)) return NextResponse.json({ posts: [], throttled: true });

  const auth = await validateApiToken(token, deviceId);
  if ("error" in auth) return auth.error;
  const user = auth.user;

  const now = new Date();
  // דופק + האם מחכה משימת סנכרון/בדיקה - כך התוסף לא צריך לשאול את /sync כל 5 דקות
  const { syncPending } = await extensionPulse(user.id, user.businessId);

  // התאוששות מעבודות תקועות: אם ה-service worker של התוסף נהרג באמצע ריצה
  // (Chrome MV3 - ראה project-map.md), פוסט יכול להישאר "running" לצמיתות.
  // כל פוסט "running" של המשתמש הזה שנתפס לפני יותר מ-10 דקות מוחזר ל-"pending"
  // אוטומטית - לא נדרשת התערבות ידנית יותר.
  const STALE_THRESHOLD_MS = 10 * 60 * 1000;
  await prisma.post.updateMany({
    where: {
      status: "running",
      campaign: { userId: user.id },
      // claimedAt: null תופס גם פוסטים שנתפסו לפני שהשדה הזה נוצר (2026-07-08) -
      // SQL "NULL < x" הוא NULL (לא true), אז lt לבד לא תופס אותם
      OR: [{ claimedAt: { lt: new Date(now.getTime() - STALE_THRESHOLD_MS) } }, { claimedAt: null }],
    },
    data: { status: "pending", claimedBy: null, claimedAt: null },
  });

  // מכסה יומית (חלון מתגלגל 24 שעות, לא איפוס-חצות) - נבדק לפני שתופסים
  // עבודות בכלל, כדי לא לתפוס פוסט ואז לנטוש אותו ב-status="running"
  const profile = await getProfileWithRollingReset(user.id);
  const remaining = profile ? Math.max(0, profile.dailyLimit - profile.postsToday) : 3;
  const profileInfo = profile
    ? { dailyLimit: profile.dailyLimit, postsToday: profile.postsToday, remaining }
    : null;
  // nextCheckSec: רמז לתוסף מתי שווה לשאול שוב (חוסך פניות ל-Vercel). תוסף ישן מתעלם.
  const reply = (posts: unknown[], nextCheckSec: number | null = null) =>
    NextResponse.json({ posts, user: { name: user.name, email: user.email }, profile: profileInfo, syncPending, nextCheckSec });

  // פרופיל שהושבת בדשבורד ("השבת") - לא מקבל עבודות. עד עכשיו ההשבתה לא עצרה כלום.
  if (profile && !profile.isActive) return reply([], 10 * 60);

  if (remaining <= 0) return reply([], 15 * 60);

  // פיזור לאורך היום: פוסט אחד בכל פעם, ומרווח אקראי בין פוסטים לאותו פרופיל
  // (משותף לכל הקמפיינים שלו). שעות הפרסום והמרווח נקבעים לכל פרופיל בדף הפרופילים
  // (ברירת מחדל: כל היום, 3-6 דקות). מחוץ לשעות - התוסף מקבל "חזור בעוד X" ולא שואל בינתיים.
  const posting = parsePosting(profile?.edgeProfile);
  const untilWindow = secondsUntilWindow(posting, now);
  if (untilWindow > 0) return reply([], untilWindow);
  if (profile?.nextPostAt && profile.nextPostAt > now) {
    return reply([], Math.ceil((profile.nextPostAt.getTime() - now.getTime()) / 1000));
  }

  // מצא פוסט ממתין ותפוס אותו אטומית - לא יותר מהמכסה שנותרה היום
  const posts = await prisma.$transaction(async (tx) => {
    const pending = await tx.post.findMany({
      where: {
        status: "pending",
        campaign: {
          userId: user.id,
          OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
          // "⏸ השהה קמפיין" בדשבורד משנה רק את Campaign.status - עד עכשיו התוסף
          // המשיך לקבל את הפוסטים שלו כרגיל, כלומר ההשהיה לא עצרה כלום.
          // גם קמפיין שבוטל (cancelledAt) או שעדיין לא אושר לא יוצא.
          status: { notIn: ["paused", "draft", "pending_approval", "rejected"] },
          cancelledAt: null,
        },
      },
      include: {
        campaign: {
          select: { title: true, content: true, imageUrls: true, whatsappLink: true, whatsappMessage: true, emailLink: true },
        },
      },
      orderBy: { createdAt: "asc" },
      take: 1,
    });

    if (pending.length === 0) return [];

    // שריון חלון הזמן אטומית - שתי בקשות במקביל לא יקבלו שתיהן פוסט
    if (profile) {
      const gap = randomGapMs(posting);
      const reserved = await tx.profile.updateMany({
        where: { id: profile.id, OR: [{ nextPostAt: null }, { nextPostAt: { lte: now } }] },
        data: { nextPostAt: new Date(now.getTime() + gap) },
      });
      if (reserved.count === 0) return [];
    }

    // תפוס רק אם עדיין pending (מניעת כפל)
    const claimed = [];
    for (const post of pending) {
      const result = await tx.post.updateMany({
        where: { id: post.id, status: "pending" },
        data: { status: "running", claimedBy: deviceId || "unknown", claimedAt: now },
      });
      if (result.count > 0) claimed.push(post);
    }
    return claimed;
  });

  // קישור וואטסאפ מקוצר (אם הופעל לפרופיל): התוסף מדביק את whatsappLink כמו שהוא,
  // ולכן מספיק להחליף אותו כאן - בלי עדכון לתוסף.
  if (posting.shortWaLink) {
    // הכתובת שהתוסף פנה אליה (matara-publisher.vercel.app) - זו גם הכתובת שתופיע בפוסט
    const origin = req.nextUrl.origin;
    for (const p of posts) {
      if (p.campaign.whatsappLink && isWhatsappUrl(p.campaign.whatsappLink)) {
        p.campaign.whatsappLink = shortWaLink(origin, p.campaignId);
        p.campaign.whatsappMessage = null;
      }
    }
  }

  return reply(posts);
}
