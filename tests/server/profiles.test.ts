// הקמת פרופילים בלי הגבלה: כל פרופיל חדש = משתמש נפרד עם כניסה וטוקן משלו,
// ואף פעולה על פרופיל אחד לא נוגעת במשתמש/פרופיל אחר.
import { describe, it, expect, beforeEach } from "vitest";
import { loginAs, req, params, resetDb, makeProfile } from "./setup";
import { prisma } from "@/lib/prisma";
import * as profiles from "@/app/api/profiles/route";
import * as profileById from "@/app/api/profiles/[id]/route";
import * as jobs from "@/app/api/extension/jobs/route";

let admin: Awaited<ReturnType<typeof makeProfile>>;
let A: Awaited<ReturnType<typeof makeProfile>>;

beforeEach(async () => {
  await resetDb();
  admin = await makeProfile("admin", { role: "admin" });
  A = await makeProfile("a");
  loginAs(admin.sessionUser);
});

const newProfile = (i: number, extra: Record<string, unknown> = {}) => ({
  name: `עובד ${i}`, fbUsername: `fb${i}`, workerEmail: `Worker${i}@Test.Local`, workerPassword: "password123",
  businessId: "biz_a", ...extra,
});

describe("הקמת פרופילים", () => {
  it("מנהל מקים 12 פרופילים - כל אחד עם משתמש נפרד, בלי הגבלה", async () => {
    for (let i = 1; i <= 12; i++) {
      const r = await profiles.POST(req("/api/profiles", { method: "POST", body: newProfile(i) }));
      expect(r.status).toBe(200);
    }
    const created = await prisma.profile.findMany({ where: { fbUsername: { startsWith: "fb" } } });
    expect(created).toHaveLength(12);
    const userIds = new Set(created.map(p => p.userId));
    expect(userIds.size).toBe(12);
    expect(userIds.has(null)).toBe(false);
    const u = await prisma.user.findFirst({ where: { email: "worker1@test.local" } });
    expect(u?.role).toBe("user");
    expect(u?.apiToken).toBeNull(); // טוקן נוצר רק כשהתוסף של העובד מתחבר
  });

  it("אימייל שכבר קיים נדחה ולא דורס את הסיסמה של המשתמש הקיים", async () => {
    const before = await prisma.user.findUnique({ where: { id: A.user.id } });
    const r = await profiles.POST(req("/api/profiles", { method: "POST", body: newProfile(1, { workerEmail: "A@TEST.local" }) }));
    expect(r.status).toBe(409);
    const after = await prisma.user.findUnique({ where: { id: A.user.id } });
    expect(after?.password).toBe(before?.password);
    expect(await prisma.profile.count({ where: { userId: A.user.id } })).toBe(1);
  });

  it("בלי אימייל או עם סיסמה קצרה - נדחה", async () => {
    expect((await profiles.POST(req("/api/profiles", { method: "POST", body: newProfile(1, { workerEmail: "" }) }))).status).toBe(400);
    expect((await profiles.POST(req("/api/profiles", { method: "POST", body: newProfile(1, { workerPassword: "123" }) }))).status).toBe(400);
    expect(await prisma.user.count({ where: { email: "worker1@test.local" } })).toBe(0);
  });

  it("משתמש רגיל לא יכול להקים פרופיל", async () => {
    loginAs(A.sessionUser);
    const r = await profiles.POST(req("/api/profiles", { method: "POST", body: newProfile(1) }));
    expect(r.status).toBe(403);
  });

  it("עסק חדש לפי שם, ושם קיים לא יוצר עסק כפול", async () => {
    const r1 = await profiles.POST(req("/api/profiles", { method: "POST", body: newProfile(1, { businessId: "", businessName: "Shop One" }) }));
    const r2 = await profiles.POST(req("/api/profiles", { method: "POST", body: newProfile(2, { businessId: "", businessName: "shop one " }) }));
    const [p1, p2] = [await r1.json(), await r2.json()];
    expect(p1.businessId).toBe(p2.businessId);
    expect(await prisma.business.count({ where: { name: { equals: "Shop One", mode: "insensitive" } } })).toBe(1);
  });
});

describe("פרופיל מושבת או מחוק לא מפרסם", () => {
  it("פרופיל מושבת לא מקבל פוסטים", async () => {
    await prisma.profile.update({ where: { id: A.profile.id }, data: { isActive: false } });
    const j = await (await jobs.GET(req(A.ext("/api/extension/jobs")))).json();
    expect(j.posts).toEqual([]);
    const post = await prisma.post.findUnique({ where: { id: A.post.id } });
    expect(post?.status).toBe("pending"); // לא נתפס ולא אבד
  });

  it("מחיקת פרופיל מבטלת את הטוקן של המשתמש שלו בלבד", async () => {
    const B = await makeProfile("b");
    const r = await profileById.DELETE(req(`/api/profiles/${A.profile.id}`, { method: "DELETE" }), params(A.profile.id));
    expect(r.status).toBe(200);
    expect((await jobs.GET(req(A.ext("/api/extension/jobs")))).status).toBe(401);
    const jb = await (await jobs.GET(req(B.ext("/api/extension/jobs")))).json();
    expect(jb.posts.map((p: { id: string }) => p.id)).toEqual([B.post.id]);
    const adminUser = await prisma.user.findUnique({ where: { id: admin.user.id } });
    expect(adminUser?.apiToken).toBe("token_admin");
  });

  it("משתמש רגיל לא יכול למחוק פרופיל של אחר", async () => {
    const B = await makeProfile("b");
    loginAs(A.sessionUser);
    const r = await profileById.DELETE(req(`/api/profiles/${B.profile.id}`, { method: "DELETE" }), params(B.profile.id));
    expect(r.status).toBe(404);
    expect(await prisma.profile.count({ where: { id: B.profile.id } })).toBe(1);
  });
});

describe("שינוי שם פרופיל", () => {
  it("משנה גם את שם המשתמש המקושר - ורק שלו, לא של המנהל ולא של פרופיל אחר", async () => {
    const r = await profileById.PATCH(req(`/api/profiles/${A.profile.id}`, { method: "PATCH", body: { name: "שירה AI" } }), params(A.profile.id));
    expect(r.status).toBe(200);
    expect((await prisma.user.findUnique({ where: { id: A.user.id } }))!.name).toBe("שירה AI");
    expect((await prisma.user.findUnique({ where: { id: admin.user.id } }))!.name).toBe("User admin");
    await profileById.PATCH(req(`/api/profiles/${admin.profile.id}`, { method: "PATCH", body: { name: "פרופיל המנהל" } }), params(admin.profile.id));
    expect((await prisma.user.findUnique({ where: { id: admin.user.id } }))!.name).toBe("User admin");
  });
});
