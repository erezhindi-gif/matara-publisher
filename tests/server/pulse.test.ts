// חיסכון בפניות ו"דופק" התוסף: /jobs מחזיר syncPending ו-nextCheckSec, שומר מתי
// התוסף פנה לאחרונה (לכל פרופיל בנפרד), והטוקן מתקבל גם בכותרות.
import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { loginAs, req, resetDb, makeProfile } from "./setup";
import { prisma } from "@/lib/prisma";
import * as jobs from "@/app/api/extension/jobs/route";
import * as sync from "@/app/api/extension/sync/route";
import * as profiles from "@/app/api/profiles/route";

let A: Awaited<ReturnType<typeof makeProfile>>;
let B: Awaited<ReturnType<typeof makeProfile>>;
beforeEach(async () => {
  await resetDb();
  loginAs(null);
  A = await makeProfile("a");
  B = await makeProfile("b");
});

const headerReq = (path: string, token: string, deviceId: string) =>
  new NextRequest(new URL(path, "http://localhost"), { headers: { "x-api-token": token, "x-device-id": deviceId } });

describe("טוקן בכותרות", () => {
  it("תוסף חדש שולח בכותרות - עובד; כותרת של B לא מקבלת את הפוסט של A", async () => {
    const ja = await (await jobs.GET(headerReq("/api/extension/jobs", A.token, A.deviceId))).json();
    expect(ja.posts.map((p: { id: string }) => p.id)).toEqual([A.post.id]);
    const jb = await (await jobs.GET(headerReq("/api/extension/jobs", B.token, B.deviceId))).json();
    expect(jb.posts.map((p: { id: string }) => p.id)).toEqual([B.post.id]);
  });
  it("טוקן נכון עם מכשיר אחר בכותרת - נדחה", async () => {
    expect((await jobs.GET(headerReq("/api/extension/jobs", A.token, "device_other"))).status).toBe(401);
  });
  it("תוסף ישן (טוקן בכתובת) עדיין עובד", async () => {
    expect((await jobs.GET(req(A.ext("/api/extension/jobs")))).status).toBe(200);
  });
});

describe("syncPending / nextCheckSec", () => {
  it("משימת סנכרון של A מסומנת רק ל-A", async () => {
    await prisma.syncJob.create({ data: { userId: A.user.id, businessId: "biz_a", type: "sync", status: "pending" } });
    // קודם תופסים את הפוסטים כדי שהתשובה תהיה "ריקה"
    const ja = await (await jobs.GET(req(A.ext("/api/extension/jobs")))).json();
    const jb = await (await jobs.GET(req(B.ext("/api/extension/jobs")))).json();
    expect(ja.syncPending).toBe(true);
    expect(jb.syncPending).toBe(false);
  });

  it("אחרי פוסט - השרת אומר בעוד כמה שניות מותר הבא (3-6 דקות)", async () => {
    await jobs.GET(req(A.ext("/api/extension/jobs")));
    await prisma.post.create({ data: { campaignId: A.campaign.id, fbGroupId: "grp_a2", groupName: "g2", status: "pending" } });
    const j = await (await jobs.GET(req(A.ext("/api/extension/jobs")))).json();
    expect(j.posts).toEqual([]);
    expect(j.nextCheckSec).toBeGreaterThan(170);
    expect(j.nextCheckSec).toBeLessThanOrEqual(360);
  });

  it("שורת הדופק לא מתבלבלת עם משימות סנכרון", async () => {
    await jobs.GET(req(A.ext("/api/extension/jobs")));
    const s = await (await sync.GET(req(A.ext("/api/extension/sync")))).json();
    expect(s.job).toBeNull();
    // יצירת סנכרון מהדשבורד לא מבטלת את שורת הדופק
    loginAs(A.sessionUser);
    await sync.POST(req("/api/extension/sync", { method: "POST", body: { businessId: "biz_a", profileId: A.profile.id } }));
    const beat = await prisma.syncJob.findFirst({ where: { userId: A.user.id, type: "heartbeat" } });
    expect(beat?.status).toBe("done");
  });
});

describe("מתי התוסף פנה לאחרונה", () => {
  it("כל פרופיל עם הזמן שלו; פרופיל שהתוסף שלו לא פנה - ריק", async () => {
    await jobs.GET(req(A.ext("/api/extension/jobs")));
    expect(await prisma.syncJob.count({ where: { type: "heartbeat" } })).toBe(1);
    // פנייה שנייה מיד - לא כותבים שוב (חיסכון)
    const before = (await prisma.syncJob.findFirst({ where: { type: "heartbeat" } }))!.updatedAt;
    await jobs.GET(req(A.ext("/api/extension/jobs")));
    expect((await prisma.syncJob.findFirst({ where: { type: "heartbeat" } }))!.updatedAt).toEqual(before);
    // דופק ישן מתעדכן
    await prisma.$executeRawUnsafe(`UPDATE "SyncJob" SET "updatedAt" = now() - interval '1 hour' WHERE type = 'heartbeat'`);
    await jobs.GET(req(A.ext("/api/extension/jobs")));
    const fresh = (await prisma.syncJob.findFirst({ where: { type: "heartbeat" } }))!.updatedAt;
    expect(Date.now() - fresh.getTime()).toBeLessThan(60000);

    const admin = await makeProfile("admin", { role: "admin" });
    loginAs(admin.sessionUser);
    const list = await (await profiles.GET()).json();
    const byName = Object.fromEntries(list.map((p: { name: string; extensionLastSeenAt: string | null }) => [p.name, p.extensionLastSeenAt]));
    expect(byName["Profile a"]).toBeTruthy();
    expect(byName["Profile b"]).toBeNull();
  });
});
