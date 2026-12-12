import { prisma } from "@/lib/prisma";

// "דופק" של התוסף: מתי התוסף של כל משתמש פנה לשרת לאחרונה, ואם מחכה לו משימת
// סנכרון/בדיקה. נשמר כשורת SyncJob מסוג "heartbeat" (status=done) - בלי לשנות
// את מבנה מסד הנתונים. שאילתה אחת לכל בדיקת עבודות, וכתיבה רק פעם ב-4 דקות.
const HEARTBEAT_WRITE_EVERY_MS = 4 * 60 * 1000;

export async function extensionPulse(userId: string, businessId: string | null) {
  const rows = await prisma.syncJob.findMany({
    where: { userId, OR: [{ status: "pending" }, { type: "heartbeat" }] },
    select: { id: true, type: true, status: true, updatedAt: true },
  });
  const syncPending = rows.some(r => r.status === "pending" && r.type !== "heartbeat");
  const beat = rows.find(r => r.type === "heartbeat");
  const now = Date.now();
  if (!beat) {
    await prisma.syncJob.create({ data: { userId, businessId: businessId || "", type: "heartbeat", status: "done" } });
  } else if (now - beat.updatedAt.getTime() >= HEARTBEAT_WRITE_EVERY_MS) {
    // updatedAt מתעדכן אוטומטית (@updatedAt)
    await prisma.syncJob.update({ where: { id: beat.id }, data: { status: "done" } });
  }
  return { syncPending };
}

// מתי התוסף של כל משתמש פנה לשרת לאחרונה (לדשבורד)
export async function lastSeenByUser(userIds: string[]): Promise<Record<string, Date>> {
  if (userIds.length === 0) return {};
  const rows = await prisma.syncJob.findMany({
    where: { userId: { in: userIds }, type: "heartbeat" },
    select: { userId: true, updatedAt: true },
  });
  const out: Record<string, Date> = {};
  for (const r of rows) if (!out[r.userId] || r.updatedAt > out[r.userId]) out[r.userId] = r.updatedAt;
  return out;
}
