// בדיקת תקינות: כל פרופיל רואה ומעדכן רק את הבדיקות שלו
import { describe, it, expect, beforeEach } from "vitest";
import { loginAs, req, resetDb, makeProfile } from "./setup";
import { prisma } from "@/lib/prisma";
import * as extHealth from "@/app/api/extension/health/route";
import * as health from "@/app/api/health/route";
import * as sync from "@/app/api/extension/sync/route";

let A: Awaited<ReturnType<typeof makeProfile>>;
let B: Awaited<ReturnType<typeof makeProfile>>;
beforeEach(async () => {
  await resetDb();
  loginAs(null);
  A = await makeProfile("a");
  B = await makeProfile("b");
});

describe("health API", () => {
  it("קבוצה לבדיקה - רק מהקבוצות של בעל הטוקן, עדיפות לקבוצה שפורסם בה", async () => {
    await prisma.post.update({ where: { id: B.post.id }, data: { status: "published", publishedAt: new Date() } });
    const ra = await (await extHealth.GET(req(A.ext("/api/extension/health")))).json();
    const rb = await (await extHealth.GET(req(B.ext("/api/extension/health")))).json();
    expect(ra.groupId).toBe(A.group.fbGroupId);
    expect(rb.groupId).toBe(B.group.fbGroupId);
  });

  it("תוצאה נשמרת לפרופיל של הטוקן, והדשבורד מציג לכל משתמש רק את שלו", async () => {
    await extHealth.POST(req(A.ext("/api/extension/health"), { method: "POST", body: { ok: false, summary: "✗ כפתור", steps: [{ name: "כפתור", ok: false }] } }));
    await extHealth.POST(req(B.ext("/api/extension/health"), { method: "POST", body: { ok: true, summary: "✓", steps: [{ name: "כפתור", ok: true }] } }));
    loginAs(A.sessionUser);
    const rows = await (await health.GET()).json();
    expect(rows).toHaveLength(1);
    expect(rows[0].profileId).toBe(A.profile.id);
    expect(rows[0].ok).toBe(false);
    expect(rows[0].summary).toBe("✗ כפתור");
  });

  it("טוקן של A לא יכול לעדכן משימת בדיקה של B", async () => {
    const jobB = await prisma.syncJob.create({ data: { userId: B.user.id, businessId: "x", type: "healthcheck", status: "running" } });
    const res = await extHealth.POST(req(A.ext("/api/extension/health"), { method: "POST", body: { ok: true, jobId: jobB.id } }));
    expect(res.status).toBe(404);
    expect((await prisma.syncJob.findUnique({ where: { id: jobB.id } }))!.status).toBe("running");
  });

  it("בדיקה ידנית לא מבטלת סנכרון שרץ, ותוסף ישן לא מקבל אותה", async () => {
    const running = await prisma.syncJob.create({ data: { userId: A.user.id, businessId: "x", type: "sync", status: "running" } });
    loginAs(A.sessionUser);
    await sync.POST(req("/api/extension/sync", { method: "POST", body: { businessId: "x", profileId: A.profile.id, type: "healthcheck" } }));
    expect((await prisma.syncJob.findUnique({ where: { id: running.id } }))!.status).toBe("running");
    const old = await (await sync.GET(req(A.ext("/api/extension/sync")))).json();
    expect(old.job).toBeNull();
    const fresh = await (await sync.GET(req(A.ext("/api/extension/sync?caps=health")))).json();
    expect(fresh.job.type).toBe("healthcheck");
  });
});
