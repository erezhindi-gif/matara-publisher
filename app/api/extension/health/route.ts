import { prisma } from "@/lib/prisma";
import { validateApiToken } from "@/lib/apiToken";
import { NextRequest, NextResponse } from "next/server";

// בדיקת תקינות יומית של התוסף (ראה healthCheck ב-extension/background.js).
// GET: איזו קבוצה לבדוק - קבוצה שבה הפרופיל הזה כבר פרסם בהצלחה (ידוע שהיא תקינה),
//      אחרת קבוצה כלשהי מהתבניות שלו. תמיד רק של בעל הטוקן.
// POST: שמירת התוצאה כ-SyncJob מסוג "healthcheck" (בלי שינוי סכימה).
export async function GET(req: NextRequest) {
  const auth = await validateApiToken(req.nextUrl.searchParams.get("token"), req.nextUrl.searchParams.get("deviceId"));
  if ("error" in auth) return auth.error;
  const user = auth.user;

  const lastGood = await prisma.post.findFirst({
    where: { status: "published", campaign: { userId: user.id } },
    orderBy: { publishedAt: "desc" },
    select: { fbGroupId: true },
  });
  const anyGroup = lastGood ? null : await prisma.group.findFirst({ where: { template: { userId: user.id } }, select: { fbGroupId: true } });
  return NextResponse.json({ groupId: lastGood?.fbGroupId || anyGroup?.fbGroupId || null, user: { name: user.name, email: user.email } });
}

export async function POST(req: NextRequest) {
  const auth = await validateApiToken(req.nextUrl.searchParams.get("token"), req.nextUrl.searchParams.get("deviceId"));
  if ("error" in auth) return auth.error;
  const user = auth.user;

  const body = await req.json().catch(() => ({}));
  const steps = Array.isArray(body.steps) ? body.steps.slice(0, 20) : [];
  const report = JSON.stringify({ summary: String(body.summary || "").slice(0, 1000), steps, groupId: body.groupId || null, version: body.version || null }).slice(0, 4000);
  const status = body.ok ? "done" : "failed";
  const passed = steps.filter((s: { ok?: boolean }) => s?.ok).length;

  // משימה ידנית מהדשבורד - מעדכנים אותה (רק אם היא של בעל הטוקן)
  if (body.jobId) {
    const job = await prisma.syncJob.findUnique({ where: { id: String(body.jobId) } });
    if (!job || job.userId !== user.id || job.type !== "healthcheck") return NextResponse.json({ error: "Not found" }, { status: 404 });
    await prisma.syncJob.update({ where: { id: job.id }, data: { status, error: report, groupsFound: passed } });
    return NextResponse.json({ ok: true });
  }

  const profile = await prisma.profile.findFirst({ where: { userId: user.id }, select: { businessId: true } });
  await prisma.syncJob.create({
    data: { userId: user.id, businessId: profile?.businessId || user.businessId || "", type: "healthcheck", status, error: report, groupsFound: passed },
  });
  return NextResponse.json({ ok: true });
}
