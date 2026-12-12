// עזרים לבדיקות צד השרת: מסד נתונים זמני (לא ה-DB האמיתי!), session מדומה,
// ויצירת שני פרופילים מלאים (משתמש + פרופיל + תבנית + קמפיין + פוסט) לכל בדיקה.
import { vi } from "vitest";
import { NextRequest } from "next/server";

if (!process.env.DATABASE_URL?.includes("localhost")) {
  throw new Error("בדיקות רצות רק מול מסד נתונים מקומי זמני. הרץ: npm run test:db");
}

export const session: { current: null | { user: { id: string; role: string; businessId?: string | null; name?: string; email?: string } } } = { current: null };

vi.mock("next-auth", async (orig) => {
  const real = await orig<typeof import("next-auth")>();
  return { ...real, getServerSession: async () => session.current };
});

export function loginAs(user: { id: string; role: string; businessId?: string | null } | null) {
  session.current = user ? { user: { ...user } } : null;
}

export function req(url: string, init?: { method?: string; body?: unknown }) {
  return new NextRequest(new URL(url, "http://localhost"), {
    method: init?.method || "GET",
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    headers: { "Content-Type": "application/json" },
  });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });

export async function resetDb() {
  const { prisma } = await import("@/lib/prisma");
  await prisma.$executeRawUnsafe(`TRUNCATE "Post","Campaign","Group","GroupTemplate","SyncJob","Profile","User","ContactLink","ApiKey","Business" CASCADE`);
}

// פרופיל מלא: User (עם טוקן תוסף + מכשיר), Profile, תבנית עם קבוצה, קמפיין ופוסט ממתין
export async function makeProfile(tag: string, opts: { businessId?: string; role?: string; whatsappPhone?: string } = {}) {
  const { prisma } = await import("@/lib/prisma");
  const businessId = opts.businessId || `biz_${tag}`;
  await prisma.business.upsert({ where: { id: businessId }, update: {}, create: { id: businessId, name: businessId, type: businessId } });
  const user = await prisma.user.create({
    data: { name: `User ${tag}`, email: `${tag}@test.local`, password: "x", role: opts.role || "user", businessId,
      apiToken: `token_${tag}`, apiTokenDeviceId: `device_${tag}` },
  });
  const profile = await prisma.profile.create({
    data: { name: `Profile ${tag}`, fbUsername: tag, businessId, userId: user.id, whatsappPhone: opts.whatsappPhone || null, dailyLimit: 200 },
  });
  const template = await prisma.groupTemplate.create({ data: { name: `T ${tag}`, businessId, userId: user.id } });
  const group = await prisma.group.create({ data: { fbGroupId: `grp_${tag}`, name: `Group ${tag}`, templateId: template.id } });
  const campaign = await prisma.campaign.create({
    data: { title: `C ${tag}`, content: `content of ${tag}`, businessId, templateIds: JSON.stringify([template.id]), status: "approved", userId: user.id },
  });
  const post = await prisma.post.create({ data: { campaignId: campaign.id, fbGroupId: group.fbGroupId, groupName: group.name, status: "pending" } });
  const token = `token_${tag}`;
  const deviceId = `device_${tag}`;
  const ext = (path: string) => `${path}${path.includes("?") ? "&" : "?"}token=${token}&deviceId=${deviceId}`;
  return { tag, user, profile, template, group, campaign, post, token, deviceId, ext, sessionUser: { id: user.id, role: user.role, businessId } };
}
