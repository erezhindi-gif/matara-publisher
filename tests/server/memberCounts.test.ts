// מספרי חברים: כל פרופיל סופר ושומר רק בקבוצות שלו, גם כשאותה קבוצה קיימת אצל שניהם.
import { describe, it, expect, beforeEach } from "vitest";
import { loginAs, req, resetDb, makeProfile } from "./setup";
import { prisma } from "@/lib/prisma";
import * as mc from "@/app/api/extension/groups/member-counts/route";
import * as sync from "@/app/api/extension/sync/route";
import * as syncById from "@/app/api/extension/sync/[id]/route";
import { params } from "./setup";

let A: Awaited<ReturnType<typeof makeProfile>>;
let B: Awaited<ReturnType<typeof makeProfile>>;

beforeEach(async () => {
  await resetDb();
  loginAs(null);
  A = await makeProfile("a");
  B = await makeProfile("b");
  // אותה קבוצה אצל שניהם + קבוצות פרטיות
  await prisma.group.create({ data: { fbGroupId: "shared1", name: "משותפת", templateId: A.template.id } });
  await prisma.group.create({ data: { fbGroupId: "shared1", name: "משותפת", templateId: B.template.id } });
  await prisma.group.create({ data: { fbGroupId: "a_known", name: "ידועה", templateId: A.template.id, memberCount: 500 } });
});

const list = async (P: typeof A, q = "") => (await (await mc.GET(req(P.ext(`/api/extension/groups/member-counts${q}`)))).json());
const save = (P: typeof A, fbGroupId: string, memberCount: unknown) =>
  mc.POST(req(P.ext("/api/extension/groups/member-counts"), { method: "POST", body: { fbGroupId, memberCount } }));

describe("מספרי חברים - כל פרופיל רק את שלו", () => {
  it("הרשימה של A כוללת רק קבוצות של A בלי מספר", async () => {
    const r = await list(A);
    expect(r.groups.map((g: { fbGroupId: string }) => g.fbGroupId).sort()).toEqual(["grp_a", "shared1"]);
    const all = await list(A, "?all=1");
    expect(all.groups).toHaveLength(3);
    expect((await list(B)).groups.map((g: { fbGroupId: string }) => g.fbGroupId).sort()).toEqual(["grp_b", "shared1"]);
  });

  it("קבוצות של קמפיין פעיל נספרות ראשונות", async () => {
    await prisma.group.create({ data: { fbGroupId: "zzz_hot", name: "חמה", templateId: A.template.id } });
    await prisma.campaign.create({ data: { title: "פעיל", content: "x", businessId: A.profile.businessId, userId: A.user.id, templateIds: "[]", groupIds: JSON.stringify(["zzz_hot"]), status: "scheduled" } });
    // הקמפיין של makeProfile (approved) משתמש בתבנית כולה, אז כולן "חמות" - נבטל אותו
    await prisma.campaign.update({ where: { id: A.campaign.id }, data: { status: "done" } });
    expect((await list(A)).groups[0].fbGroupId).toBe("zzz_hot");
  });

  it("שמירה אצל A לא משנה את אותה קבוצה אצל B", async () => {
    const r = await save(A, "Shared1", 1234);
    expect((await r.json()).updated).toBe(1);
    expect((await prisma.group.findFirst({ where: { fbGroupId: "shared1", templateId: A.template.id } }))!.memberCount).toBe(1234);
    expect((await prisma.group.findFirst({ where: { fbGroupId: "shared1", templateId: B.template.id } }))!.memberCount).toBeNull();
  });

  it("A לא יכול לשמור מספר בקבוצה שקיימת רק אצל B", async () => {
    expect((await (await save(A, "grp_b", 99)).json()).updated).toBe(0);
    expect((await prisma.group.findFirst({ where: { fbGroupId: "grp_b" } }))!.memberCount).toBeNull();
  });

  it("מספר לא תקין נדחה, וטוקן שגוי נחסם", async () => {
    expect((await save(A, "grp_a", 0)).status).toBe(400);
    expect((await save(A, "grp_a", "12K")).status).toBe(400);
    expect((await save(A, "grp_a", 500_000_000)).status).toBe(400);
    const bad = await mc.GET(req("/api/extension/groups/member-counts?token=nope&deviceId=x"));
    expect(bad.status).toBeGreaterThanOrEqual(401);
  });

  it("משימת ספירה נמסרת רק לתוסף שמכיר אותה, ורק לבעלים", async () => {
    loginAs(A.sessionUser);
    await sync.POST(req("/api/extension/sync", { method: "POST", body: { profileId: A.profile.id, type: "members" } }));
    // תוסף ישן (caps=health בלבד) לא מקבל אותה - אחרת היה מריץ סנכרון מלא במקומה
    expect((await (await sync.GET(req(A.ext("/api/extension/sync?caps=health")))).json()).job).toBeNull();
    expect((await (await sync.GET(req(B.ext("/api/extension/sync?caps=health,members")))).json()).job).toBeNull();
    const j = (await (await sync.GET(req(A.ext("/api/extension/sync?caps=health,members")))).json()).job;
    expect(j.type).toBe("members");
    expect(j.userId).toBe(A.user.id);
  });

  it("משימת ספירה לא מבטלת סנכרון שממתין, ולהפך", async () => {
    loginAs(A.sessionUser);
    const s1 = (await (await sync.POST(req("/api/extension/sync", { method: "POST", body: { profileId: A.profile.id } }))).json()).job;
    const m1 = (await (await sync.POST(req("/api/extension/sync", { method: "POST", body: { profileId: A.profile.id, type: "members" } }))).json()).job;
    expect((await prisma.syncJob.findUnique({ where: { id: s1.id } }))!.status).toBe("pending");
    await sync.POST(req("/api/extension/sync", { method: "POST", body: { profileId: A.profile.id } }));
    expect((await prisma.syncJob.findUnique({ where: { id: m1.id } }))!.status).toBe("pending");
    expect((await prisma.syncJob.findUnique({ where: { id: s1.id } }))!.status).toBe("cancelled");
  });
});

describe("ספירה ממשיכה לבד במנות עד שכל הקבוצות נספרו", () => {
  const report = (P: typeof A, id: string, body: Record<string, unknown>) =>
    syncById.POST(req(P.ext(`/api/extension/sync/${id}`), { method: "POST", body }), params(id));

  it("מנה שהתקדמה ועדיין חסרות קבוצות - המשימה חוזרת לתור, והמונה מצטבר", async () => {
    for (let i = 0; i < 120; i++) await prisma.group.create({ data: { fbGroupId: `g${i}`, name: `ק ${i}`, templateId: A.template.id } });
    const job = await prisma.syncJob.create({ data: { userId: A.user.id, businessId: A.profile.businessId, type: "members", status: "running" } });
    expect((await list(A)).groups).toHaveLength(50); // מנה של 50
    // סופרים 50 מתוך ה-122 שחסרות
    for (let i = 0; i < 50; i++) await save(A, `g${i}`, 100 + i);
    await report(A, job.id, { status: "running", groupsFound: 50 });
    const r = await (await report(A, job.id, { status: "done", groupsFound: 50 })).json();
    expect(r.continues).toBe(true);
    let j = (await prisma.syncJob.findUnique({ where: { id: job.id } }))!;
    expect(j.status).toBe("pending");
    expect(j.groupsFound).toBe(50);
    // המנה הבאה: המונה ממשיך מ-50
    await prisma.syncJob.update({ where: { id: job.id }, data: { status: "running" } });
    await report(A, job.id, { status: "running", groupsFound: 10 });
    j = (await prisma.syncJob.findUnique({ where: { id: job.id } }))!;
    expect(j.groupsFound).toBe(60);
    // B לא הושפע
    expect(await prisma.syncJob.count({ where: { userId: B.user.id } })).toBe(0);
  });

  it("מנה שלא התקדמה (קבוצות שאי אפשר לקרוא) - נעצרת, לא רצה לנצח", async () => {
    const job = await prisma.syncJob.create({ data: { userId: A.user.id, businessId: A.profile.businessId, type: "members", status: "running" } });
    expect((await (await report(A, job.id, { status: "done", groupsFound: 2 })).json()).continues).toBe(true); // סיבוב ראשון: אין עדיין נקודת השוואה
    await prisma.syncJob.update({ where: { id: job.id }, data: { status: "running" } });
    expect((await (await report(A, job.id, { status: "done", groupsFound: 2 })).json()).continues).toBe(false);
    const j = (await prisma.syncJob.findUnique({ where: { id: job.id } }))!;
    expect(j.status).toBe("done");
    expect(j.groupsFound).toBe(4);
  });

  it("כשהכול נספר - מסתיימת", async () => {
    await prisma.group.updateMany({ where: { template: { userId: A.user.id } }, data: { memberCount: 10 } });
    const job = await prisma.syncJob.create({ data: { userId: A.user.id, businessId: A.profile.businessId, type: "members", status: "running" } });
    expect((await (await report(A, job.id, { status: "done", groupsFound: 3 })).json()).continues).toBe(false);
    expect((await prisma.syncJob.findUnique({ where: { id: job.id } }))!.status).toBe("done");
  });
});
