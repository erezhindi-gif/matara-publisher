// בדיקות בידוד בין פרופילים: כל בדיקה יוצרת שני פרופילים (A, B) ומוודאת
// שאחד לא יכול לראות/לשנות/לקבל עבודה של השני - דרך הטוקן של התוסף ודרך
// הדשבורד. בדיקה של פרופיל אחד לבד תמיד נראית תקינה - לכן תמיד שניים.
import { describe, it, expect, beforeEach } from "vitest";
import { loginAs, req, params, resetDb, makeProfile } from "./setup";
import { prisma } from "@/lib/prisma";

import * as jobs from "@/app/api/extension/jobs/route";
import * as jobById from "@/app/api/extension/jobs/[id]/route";
import * as sync from "@/app/api/extension/sync/route";
import * as syncById from "@/app/api/extension/sync/[id]/route";
import * as campaignById from "@/app/api/campaigns/[id]/route";
import * as campaigns from "@/app/api/campaigns/route";
import * as settings from "@/app/api/settings/route";

let A: Awaited<ReturnType<typeof makeProfile>>;
let B: Awaited<ReturnType<typeof makeProfile>>;

beforeEach(async () => {
  await resetDb();
  loginAs(null);
  A = await makeProfile("a", { whatsappPhone: "0501111111" });
  B = await makeProfile("b", { whatsappPhone: "0502222222" });
});

describe("תוסף: כל פרופיל מקבל רק את העבודות שלו", () => {
  it("שני פרופילים במקביל - כל אחד תופס רק את הפוסט שלו", async () => {
    const [ra, rb] = await Promise.all([jobs.GET(req(A.ext("/api/extension/jobs"))), jobs.GET(req(B.ext("/api/extension/jobs")))]);
    const [ja, jb] = [await ra.json(), await rb.json()];
    expect(ja.posts.map((p: { id: string }) => p.id)).toEqual([A.post.id]);
    expect(jb.posts.map((p: { id: string }) => p.id)).toEqual([B.post.id]);
    expect(ja.posts[0].campaign.content).toBe("content of a");
    expect(jb.posts[0].campaign.content).toBe("content of b");
  });

  it("טוקן של A לא יכול לעדכן סטטוס של פוסט של B", async () => {
    const res = await jobById.POST(req(A.ext(`/api/extension/jobs/${B.post.id}`), { method: "POST", body: { status: "published" } }), params(B.post.id));
    expect(res.status).toBe(404);
    const post = await prisma.post.findUnique({ where: { id: B.post.id } });
    expect(post!.status).toBe("pending");
    // והמכסה היומית של A לא עלתה בגלל פוסט של מישהו אחר
    const pa = await prisma.profile.findUnique({ where: { id: A.profile.id } });
    expect(pa!.postsToday).toBe(0);
  });

  it("טוקן של A לא יכול לכתוב הערה על פוסט של B", async () => {
    const res = await jobById.POST(req(A.ext(`/api/extension/jobs/${B.post.id}`), { method: "POST", body: { note: "hack" } }), params(B.post.id));
    expect(res.status).toBe(404);
    const post = await prisma.post.findUnique({ where: { id: B.post.id } });
    expect(post!.error).toBeNull();
  });

  it("הבעלים כן יכול לעדכן את הפוסט שלו", async () => {
    const res = await jobById.POST(req(A.ext(`/api/extension/jobs/${A.post.id}`), { method: "POST", body: { status: "published" } }), params(A.post.id));
    expect(res.status).toBe(200);
    expect((await prisma.post.findUnique({ where: { id: A.post.id } }))!.status).toBe("published");
    expect((await prisma.profile.findUnique({ where: { id: A.profile.id } }))!.postsToday).toBe(1);
  });

  it("מספר חברים נשמר רק בקבוצה של בעל הפוסט - לא אצל פרופיל אחר עם אותה קבוצה", async () => {
    // אותה קבוצת פייסבוק נמצאת גם אצל B, וגם אצל C שבאותו עסק כמו A
    const C = await makeProfile("c", { businessId: A.user.businessId! });
    const bCopy = await prisma.group.create({ data: { fbGroupId: A.group.fbGroupId, name: "copy", templateId: B.template.id } });
    const cCopy = await prisma.group.create({ data: { fbGroupId: A.group.fbGroupId, name: "copy", templateId: C.template.id } });

    const res = await jobById.POST(req(A.ext(`/api/extension/jobs/${A.post.id}`), { method: "POST", body: { status: "published", memberCount: 55300 } }), params(A.post.id));
    expect(res.status).toBe(200);
    expect((await prisma.group.findUnique({ where: { id: A.group.id } }))!.memberCount).toBe(55300);
    expect((await prisma.group.findUnique({ where: { id: bCopy.id } }))!.memberCount).toBeNull();
    expect((await prisma.group.findUnique({ where: { id: cCopy.id } }))!.memberCount).toBeNull();
  });

  it("מספר חברים לא תקין לא נשמר", async () => {
    for (const bad of [0, -5, 1.5, "55300", 500_000_000]) {
      await jobById.POST(req(A.ext(`/api/extension/jobs/${A.post.id}`), { method: "POST", body: { status: "failed", memberCount: bad } }), params(A.post.id));
    }
    expect((await prisma.group.findUnique({ where: { id: A.group.id } }))!.memberCount).toBeNull();
  });

  it("טוקן של B לא יכול לשנות מספר חברים דרך פוסט של A", async () => {
    const res = await jobById.POST(req(B.ext(`/api/extension/jobs/${A.post.id}`), { method: "POST", body: { status: "failed", memberCount: 7 } }), params(A.post.id));
    expect(res.status).toBe(404);
    expect((await prisma.group.findUnique({ where: { id: A.group.id } }))!.memberCount).toBeNull();
  });

  it("טוקן של A לא יכול לכתוב קבוצות לתוך משימת סנכרון של B", async () => {
    const jobB = await prisma.syncJob.create({ data: { userId: B.user.id, businessId: B.profile.businessId, status: "running" } });
    const res = await syncById.POST(
      req(A.ext(`/api/extension/sync/${jobB.id}`), { method: "POST", body: { status: "done", groups: [{ fbGroupId: "leak123", name: "Leaked" }] } }),
      params(jobB.id),
    );
    expect(res.status).toBe(404);
    expect(await prisma.group.count({ where: { fbGroupId: "leak123" } })).toBe(0);
    expect((await prisma.syncJob.findUnique({ where: { id: jobB.id } }))!.status).toBe("running");
  });

  it("סנכרון של A נשמר רק בתבנית של A", async () => {
    const jobA = await prisma.syncJob.create({ data: { userId: A.user.id, businessId: A.profile.businessId, status: "running" } });
    const res = await syncById.POST(
      req(A.ext(`/api/extension/sync/${jobA.id}`), { method: "POST", body: { status: "done", groups: [{ fbGroupId: "999", name: "New A" }] } }),
      params(jobA.id),
    );
    expect(res.status).toBe(200);
    const g = await prisma.group.findFirst({ where: { fbGroupId: "999" }, include: { template: true } });
    expect(g!.template.userId).toBe(A.user.id);
  });

  it("סטטוס משימת סנכרון לא נגיש בלי התחברות, ולא נגיש למשתמש אחר", async () => {
    const jobB = await prisma.syncJob.create({ data: { userId: B.user.id, businessId: B.profile.businessId, status: "running" } });
    expect((await syncById.GET(req(`/api/extension/sync/${jobB.id}`), params(jobB.id))).status).toBe(401);
    loginAs(A.sessionUser);
    expect((await syncById.GET(req(`/api/extension/sync/${jobB.id}`), params(jobB.id))).status).toBe(404);
    loginAs(B.sessionUser);
    expect((await syncById.GET(req(`/api/extension/sync/${jobB.id}`), params(jobB.id))).status).toBe(200);
  });

  it("משימת סנכרון שנוצרה עבור פרופיל B נתפסת רק ע\"י התוסף של B", async () => {
    loginAs(B.sessionUser);
    await sync.POST(req("/api/extension/sync", { method: "POST", body: { businessId: B.profile.businessId, profileId: B.profile.id } }));
    const ja = await (await sync.GET(req(A.ext("/api/extension/sync")))).json();
    const jb = await (await sync.GET(req(B.ext("/api/extension/sync")))).json();
    expect(ja.job).toBeNull();
    expect(jb.job.userId).toBe(B.user.id);
  });
});

describe("קמפיין מושהה / מבוטל לא מתפרסם", () => {
  it("קמפיין שהושהה בדשבורד - התוסף לא מקבל את הפוסטים שלו", async () => {
    await prisma.campaign.update({ where: { id: A.campaign.id }, data: { status: "paused" } });
    const ja = await (await jobs.GET(req(A.ext("/api/extension/jobs")))).json();
    expect(ja.posts).toEqual([]);
    expect((await prisma.post.findUnique({ where: { id: A.post.id } }))!.status).toBe("pending");
  });

  it("קמפיין שבוטל (cancelledAt) - לא מתפרסם", async () => {
    await prisma.campaign.update({ where: { id: A.campaign.id }, data: { cancelledAt: new Date() } });
    const ja = await (await jobs.GET(req(A.ext("/api/extension/jobs")))).json();
    expect(ja.posts).toEqual([]);
  });

  it("אחרי 'המשך פרסום' הפוסט חוזר לתור", async () => {
    await prisma.campaign.update({ where: { id: A.campaign.id }, data: { status: "paused" } });
    await prisma.campaign.update({ where: { id: A.campaign.id }, data: { status: "approved" } });
    const ja = await (await jobs.GET(req(A.ext("/api/extension/jobs")))).json();
    expect(ja.posts.map((p: { id: string }) => p.id)).toEqual([A.post.id]);
  });
});

describe("דשבורד: משתמש רגיל לא יכול להעביר קמפיין לפרופיל אחר", () => {
  it("PATCH עם userId של B נדחה בשקט - הקמפיין נשאר של A", async () => {
    loginAs(A.sessionUser);
    const res = await campaignById.PATCH(req(`/api/campaigns/${A.campaign.id}`, { method: "PATCH", body: { userId: B.user.id, content: "new" } }), params(A.campaign.id));
    expect(res.status).toBe(200);
    const c = await prisma.campaign.findUnique({ where: { id: A.campaign.id } });
    expect(c!.userId).toBe(A.user.id);
    expect(c!.content).toBe("new");
    // והתוסף של B לא מקבל אותו
    const jb = await (await jobs.GET(req(B.ext("/api/extension/jobs")))).json();
    expect(jb.posts.map((p: { id: string }) => p.id)).toEqual([B.post.id]);
  });

  it("כפתור 'דחה' (status=draft + rejectNote) לא נופל בשגיאה", async () => {
    loginAs(A.sessionUser);
    const res = await campaignById.PATCH(req(`/api/campaigns/${A.campaign.id}`, { method: "PATCH", body: { status: "draft", rejectNote: "לא טוב" } }), params(A.campaign.id));
    expect(res.status).toBe(200);
    expect((await prisma.campaign.findUnique({ where: { id: A.campaign.id } }))!.status).toBe("draft");
  });

  it("A לא יכול לערוך קמפיין של B", async () => {
    loginAs(A.sessionUser);
    const res = await campaignById.PATCH(req(`/api/campaigns/${B.campaign.id}`, { method: "PATCH", body: { content: "x" } }), params(B.campaign.id));
    expect(res.status).toBe(404);
  });

  it("A לא יכול למחוק קמפיין של B - והקמפיין והפוסטים של B נשארים", async () => {
    loginAs(A.sessionUser);
    const res = await campaignById.DELETE(req(`/api/campaigns/${B.campaign.id}`, { method: "DELETE" }), params(B.campaign.id));
    expect(res.status).toBe(404);
    expect(await prisma.campaign.findUnique({ where: { id: B.campaign.id } })).not.toBeNull();
    expect(await prisma.post.count({ where: { campaignId: B.campaign.id } })).toBe(1);
  });

  it("מחיקת קמפיין פעיל עוצרת אותו: הפוסט הממתין כבר לא נשלח לתוסף", async () => {
    loginAs(A.sessionUser);
    const res = await campaignById.DELETE(req(`/api/campaigns/${A.campaign.id}`, { method: "DELETE" }), params(A.campaign.id));
    expect(res.status).toBe(200);
    expect(await prisma.campaign.findUnique({ where: { id: A.campaign.id } })).toBeNull();
    expect(await prisma.post.count({ where: { campaignId: A.campaign.id } })).toBe(0);
    const ja = await (await jobs.GET(req(A.ext("/api/extension/jobs")))).json();
    expect(ja.posts).toEqual([]);
    // ושל B ממשיך כרגיל
    const jb = await (await jobs.GET(req(B.ext("/api/extension/jobs")))).json();
    expect(jb.posts.map((p: { id: string }) => p.id)).toEqual([B.post.id]);
  });

  it("משתמש רגיל לא יכול ליצור קמפיין עם תבנית של פרופיל אחר", async () => {
    loginAs(A.sessionUser);
    const res = await campaigns.POST(req("/api/campaigns", { method: "POST", body: {
      businessId: A.profile.businessId, title: "t", content: "c", templateIds: [B.template.id, A.template.id] } }));
    const c = await res.json();
    const posts = await prisma.post.findMany({ where: { campaignId: c.id } });
    expect(posts.map((p) => p.fbGroupId)).toEqual([A.group.fbGroupId]);
  });

  it("אדמין יוצר קמפיין עבור B - הקמפיין שייך ל-B", async () => {
    const admin = await makeProfile("admin", { role: "admin" });
    loginAs(admin.sessionUser);
    const res = await campaigns.POST(req("/api/campaigns", { method: "POST", body: {
      businessId: B.profile.businessId, title: "t", content: "c", templateIds: [B.template.id], ownerUserId: B.user.id } }));
    const c = await res.json();
    expect(c.userId).toBe(B.user.id);
    expect(await prisma.post.count({ where: { campaignId: c.id } })).toBe(1);
  });
});

describe("קישורי וואטסאפ/מייל (הגדרות) - כל עסק רואה רק את שלו", () => {
  it("משתמש רגיל רואה רק את הקישורים של העסק שלו, ולא יכול למחוק של אחר", async () => {
    const la = await prisma.contactLink.create({ data: { label: "a", type: "whatsapp", value: "https://wa.me/972501111111", businessId: A.profile.businessId } });
    const lb = await prisma.contactLink.create({ data: { label: "b", type: "whatsapp", value: "https://wa.me/972502222222", businessId: B.profile.businessId } });
    loginAs(A.sessionUser);
    const list = await (await settings.GET()).json();
    expect(list.map((l: { id: string }) => l.id)).toEqual([la.id]);
    const del = await settings.DELETE(req("/api/settings", { method: "DELETE", body: { id: lb.id } }));
    expect(del.status).toBe(404);
    expect(await prisma.contactLink.count({ where: { id: lb.id } })).toBe(1);
  });
});

describe("אדמין: קמפיין מתפרסם רק לקבוצות של בעל הקמפיין", () => {
  it("אדמין בלי פרופיל נבחר שולח תבנית של B - לא נכנסת לקמפיין שלו", async () => {
    const admin = await makeProfile("admin", { role: "admin" });
    loginAs(admin.sessionUser);
    const res = await campaigns.POST(req("/api/campaigns", { method: "POST", body: {
      businessId: admin.profile.businessId, title: "t", content: "c", templateIds: [B.template.id, admin.template.id] } }));
    const c = await res.json();
    expect(c.userId).toBe(admin.user.id);
    const posts = await prisma.post.findMany({ where: { campaignId: c.id } });
    expect(posts.map((p) => p.fbGroupId)).toEqual([admin.group.fbGroupId]);
  });

  it("אדמין יוצר עבור A עם תבנית של B - רק הקבוצות של A", async () => {
    const admin = await makeProfile("admin", { role: "admin" });
    loginAs(admin.sessionUser);
    const res = await campaigns.POST(req("/api/campaigns", { method: "POST", body: {
      businessId: A.profile.businessId, title: "t", content: "c", templateIds: [B.template.id, A.template.id], ownerUserId: A.user.id } }));
    const c = await res.json();
    const posts = await prisma.post.findMany({ where: { campaignId: c.id } });
    expect(posts.map((p) => p.fbGroupId)).toEqual([A.group.fbGroupId]);
  });
});
