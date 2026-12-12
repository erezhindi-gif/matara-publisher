import { prisma } from "@/lib/prisma";
import { createPostsForCampaign } from "@/lib/campaignPosts";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const isAdmin = (session.user as { role?: string })?.role === "admin";
    const userId = (session.user as { id?: string })?.id;
    // אדמין רואה הכל, משתמש רגיל רואה רק קמפיינים שלו
    // ברירת מחדל היא דחייה (401) כשאין session - לא "הכל" כמו שהיה קודם
    const where = isAdmin ? {} : { userId };

    const campaigns = await prisma.campaign.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: { business: true, posts: true },
    });
    return NextResponse.json(campaigns);
  } catch (e) {
    console.error("GET /api/campaigns error:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sessionUserId = (session.user as { id?: string })?.id;
  const isAdmin = (session.user as { role?: string })?.role === "admin";
  const body = await req.json();
  // ownerUserId (פרופיל שנבחר בסרגל) מכובד רק מאדמין - משתמש רגיל תמיד יוצר לעצמו,
  // אחרת אפשר לגרום לפוסט לצאת מחשבון פייסבוק של משתמש אחר
  const userId = (isAdmin && body.ownerUserId) || sessionUserId;

  // הקמפיין מתפרסם מהפייסבוק של בעל הקמפיין (userId) - לכן רק לתבניות/קבוצות שלו.
  // קודם זה נאכף רק על משתמש רגיל; אדמין שלא בחר פרופיל יכול היה לשייך קמפיין לעצמו
  // עם תבניות של פרופיל אחר - והתוסף של האדמין ניסה לפרסם לקבוצות שהוא לא חבר בהן.
  // תבניות ישנות בלי בעלים (userId ריק) - מותרות לאדמין בלבד.
  let templateIds: string[] = Array.isArray(body.templateIds) ? body.templateIds : [];
  let groupIds: string[] = Array.isArray(body.groupIds) ? body.groupIds : [];
  {
    const own = await prisma.groupTemplate.findMany({
      where: isAdmin ? { OR: [{ userId }, { userId: null }] } : { userId },
      select: { id: true },
    });
    const ownIds = new Set(own.map((t) => t.id));
    templateIds = templateIds.filter((id) => ownIds.has(id));
    if (groupIds.length > 0) {
      const ownGroups = await prisma.group.findMany({ where: { fbGroupId: { in: groupIds }, templateId: { in: Array.from(ownIds) } }, select: { fbGroupId: true } });
      const ok = new Set(ownGroups.map((g) => g.fbGroupId));
      groupIds = groupIds.filter((id) => ok.has(id));
    }
  }

  let business = await prisma.business.findFirst({
    where: { id: body.businessId },
  });

  if (!business) {
    business = await prisma.business.create({
      data: { id: body.businessId, name: body.businessName || body.businessId, type: body.businessId },
    });
  }

  const campaign = await prisma.campaign.create({
    data: {
      title: body.title,
      content: body.content,
      whatsappLink: body.whatsappLink || null,
      whatsappMessage: body.whatsappMessage || null,
      emailLink: body.emailLink || null,
      imageUrls: body.imageUrls || [],
      businessId: business.id,
      templateIds: JSON.stringify(templateIds),
      groupIds: JSON.stringify(groupIds),
      backgroundIndex: body.backgroundIndex ?? null,
      scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : null,
      recurring: !!body.recurring,
      // 2026-09: דילוג על pending_approval + מייל אישור - זה נבנה במקור
      // בשביל תרחיש "סוכן כותב לבד, בן אדם מאשר לפני שיוצא". כרגע אין
      // סוכן - מי שיוצר את הקמפיין כתב את התוכן בעצמו, אין טעם שיאשר
      // לעצמו. הלוגיקה של pending_approval/sendApprovalEmail לא נמחקה
      // (lib/email.ts, campaigns/[id]/page.tsx) - רק לא מופעלת בברירת
      // המחדל, כדי שיהיה קל להחזיר כשיהיה סוכן אמיתי.
      status: "approved",
      userId: userId || null,
    },
  });

  await createPostsForCampaign(campaign.id);

  return NextResponse.json(campaign);
}
