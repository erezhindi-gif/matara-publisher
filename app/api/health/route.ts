import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";

// הדשבורד: תוצאת בדיקת התקינות האחרונה לכל פרופיל שהמשתמש רשאי לראות
// (משתמש רגיל - רק את שלו; אדמין - את כולם).
export async function GET() {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const profiles = await prisma.profile.findMany({
    where: user.isAdmin ? { userId: { not: null } } : { userId: user.id },
    select: { id: true, name: true, userId: true },
    orderBy: { name: "asc" },
  });
  const out = [];
  for (const p of profiles) {
    const last = await prisma.syncJob.findFirst({
      where: { userId: p.userId!, type: "healthcheck", status: { in: ["done", "failed"] } },
      orderBy: { updatedAt: "desc" },
    });
    let report: { summary?: string; steps?: { name: string; ok: boolean; detail?: string }[]; version?: string } = {};
    try { report = last?.error ? JSON.parse(last.error) : {}; } catch { report = { summary: last?.error || "" }; }
    out.push({ profileId: p.id, userId: p.userId, profileName: p.name, checkedAt: last?.updatedAt || null, ok: last ? last.status === "done" : null, summary: report.summary || null, steps: report.steps || [], version: report.version || null });
  }
  return NextResponse.json(out);
}
