import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { createPostsForCampaign } from "@/lib/campaignPosts";

// אימות + בעלות - זהה בעקרון לתיקון שכבר נעשה ב-app/api/campaigns/route.ts:
// דחייה כברירת מחדל (401) כשאין session, ובנוסף כאן - וידוא ש-userId תואם
// לבעל הקמפיין (לא רק "יש session כלשהו"), כי זה נגיש דרך מזהה קמפיין ישיר.
// 404 (לא 403) גם כשהקמפיין קיים אך שייך למישהו אחר - כדי לא לחשוף את קיומו.
async function requireOwnedCampaign(id: string) {
  const session = await getServerSession(authOptions);
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const isAdmin = (session.user as { role?: string })?.role === "admin";
  const userId = (session.user as { id?: string })?.id;

  const campaign = await prisma.campaign.findUnique({ where: { id } });
  if (!campaign) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  if (!isAdmin && campaign.userId !== userId) {
    return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  }
  return { campaign, session };
}

const EDITABLE = ["title", "content", "imageUrls", "templateIds", "groupIds", "scheduledAt", "status", "recurring",
  "whatsappLink", "whatsappMessage", "emailLink", "backgroundIndex"] as const;
const STATUSES = ["approved", "paused", "draft", "pending_approval"];

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireOwnedCampaign(id);
  if (auth.error) return auth.error;

  const campaign = await prisma.campaign.findUnique({
    where: { id },
    include: { business: true, posts: true },
  });
  if (!campaign) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(campaign);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireOwnedCampaign(id);
  if (auth.error) return auth.error;

  const body = await req.json();
  // רשימה סגורה של שדות. עד עכשיו כל הגוף נשמר כמו שהוא ({...body}), כך שמשתמש רגיל
  // יכול היה לשלוח userId של פרופיל אחר - והקמפיין שלו היה יוצא מחשבון הפייסבוק
  // של הפרופיל האחר. גם "דחה" שלח rejectNote (לא קיים בסכימה) ונפל בשגיאה.
  const isAdmin = (auth.session?.user as { role?: string })?.role === "admin";
  const data: Record<string, unknown> = {};
  for (const key of EDITABLE) if (key in body) data[key] = body[key];
  if ("status" in data && !STATUSES.includes(String(data.status))) delete data.status;
  if (isAdmin && typeof body.userId === "string" && body.userId) data.userId = body.userId;
  if (body.scheduledAt) data.scheduledAt = new Date(body.scheduledAt);
  if (Array.isArray(body.templateIds)) data.templateIds = JSON.stringify(body.templateIds);
  if (Array.isArray(body.groupIds)) data.groupIds = JSON.stringify(body.groupIds);

  // אפס פוסטים נכשלים אם ביקשו retry
  if (body.retryFailed) {
    await prisma.post.updateMany({
      where: { campaignId: id, status: "failed" },
      data: { status: "pending", claimedBy: null, error: null },
    });
  }

  // ביטול מהדשבורד (כמו ב-API החיצוני): הקמפיין לא יוצא יותר, ומה שממתין בתור מסומן "בוטל".
  // מה שכבר פורסם נשאר כמו שהוא.
  if (body.cancel === true) {
    data.cancelledAt = auth.campaign!.cancelledAt ?? new Date();
    await prisma.post.updateMany({ where: { campaignId: id, status: "pending" }, data: { status: "cancelled" } });
  }

  const campaign = await prisma.campaign.update({ where: { id }, data, include: { posts: true } });

  // כשמאשרים קמפיין - צור Post לכל קבוצה אם עדיין אין
  if (body.status === "approved" && campaign.posts.length === 0) {
    await createPostsForCampaign(id);
  }

  return NextResponse.json(campaign);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireOwnedCampaign(id);
  if (auth.error) return auth.error;

  // מחיקה מלאה, הכול או כלום. מחיקת ה-Post-ים מוציאה אותם מהתור, אז שום פוסט ממתין
  // לא יישלח לתוסף אחרי זה. פוסט שהתוסף כבר באמצע לפרסם (running) אי אפשר לעצור
  // מהשרת; הדיווח שלו אחרי המחיקה יקבל 404 ולא ייכתב לשום מקום.
  await prisma.$transaction([
    prisma.post.deleteMany({ where: { campaignId: id } }),
    prisma.campaignProfile.deleteMany({ where: { campaignId: id } }),
    prisma.campaign.delete({ where: { id } }),
  ]);
  return NextResponse.json({ ok: true });
}
