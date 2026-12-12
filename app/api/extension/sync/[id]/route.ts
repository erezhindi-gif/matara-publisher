import { prisma } from "@/lib/prisma";
import { validateApiToken } from "@/lib/apiToken";
import { requireUser, canAccess, notFound } from "@/lib/session";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = req.nextUrl.searchParams.get("token");
  const deviceId = req.nextUrl.searchParams.get("deviceId");

  const auth = await validateApiToken(token, deviceId);
  if ("error" in auth) return auth.error;
  const user = auth.user;

  // בעלות: רק התוסף של בעל המשימה מעדכן אותה. בלי זה, טוקן של פרופיל א'
  // יכול היה לסמן משימה של פרופיל ב' כגמורה ולשתול קבוצות בתבנית (עם businessId של ב').
  const job = await prisma.syncJob.findUnique({ where: { id } });
  if (!job || job.userId !== user.id) return notFound();

  const { status, error, groups, groupsFound } = await req.json();

  await prisma.syncJob.update({
    where: { id },
    data: {
      status,
      error: error || null,
      groupCount: groups?.length ?? null,
      groupsFound: groupsFound ?? groups?.length ?? undefined,
    },
  });

  if (groups && groups.length > 0) {
    // Find or create a template scoped to THIS user (not shared across users)
    let template = await prisma.groupTemplate.findFirst({
      where: { businessId: job.businessId, userId: user.id },
    });
    if (!template) {
      template = await prisma.groupTemplate.create({
        data: { name: "קבוצות מסונכרנות", businessId: job.businessId, userId: user.id },
      });
    }

    const now = new Date();
    let newCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    for (const g of groups) {
      if (!g.fbGroupId || !g.name) { skippedCount++; continue; }
      const normalized = g.fbGroupId.trim().toLowerCase();
      if (!normalized.match(/^[\w.-]{2,}$/)) { skippedCount++; continue; }
      if (!g.name || g.name.length < 2 || g.name.length > 200) { skippedCount++; continue; }

      // Unique per (fbGroupId, templateId) - same group can exist in multiple users' templates
      const existing = await prisma.group.findUnique({
        where: { fbGroupId_templateId: { fbGroupId: normalized, templateId: template.id } },
      });
      if (existing) {
        await prisma.group.update({
          where: { fbGroupId_templateId: { fbGroupId: normalized, templateId: template.id } },
          data: { name: g.name, lastSeenAt: now },
        });
        updatedCount++;
      } else {
        await prisma.group.create({
          data: { fbGroupId: normalized, name: g.name, templateId: template.id, lastSeenAt: now },
        });
        newCount++;
      }
    }

    await prisma.syncJob.update({
      where: { id },
      data: { groupCount: newCount + updatedCount },
    });

    return NextResponse.json({ ok: true, summary: { new: newCount, updated: updatedCount, skipped: skippedCount } });
  }

  return NextResponse.json({ ok: true });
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
