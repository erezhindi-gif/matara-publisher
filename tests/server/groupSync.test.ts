// סנכרון קבוצות וניקוי כפילויות - תמיד עם שני פרופילים (A, B) שחברים בחלק מאותן
// קבוצות, כי בדיקה של פרופיל אחד לבד תמיד נראית תקינה.
import { describe, it, expect, beforeEach } from "vitest";
import { loginAs, req, params, resetDb, makeProfile } from "./setup";
import { prisma } from "@/lib/prisma";
import { createPostsForCampaign } from "@/lib/campaignPosts";

import * as sync from "@/app/api/extension/sync/route";
import * as syncById from "@/app/api/extension/sync/[id]/route";
import * as suspects from "@/app/api/extension/groups/dedup-suspects/route";
import * as resolve from "@/app/api/extension/groups/dedup-resolve/route";

let A: Awaited<ReturnType<typeof makeProfile>>;
let B: Awaited<ReturnType<typeof makeProfile>>;

beforeEach(async () => {
  await resetDb();
  loginAs(null);
  A = await makeProfile("a");
  B = await makeProfile("b");
});

type G = { fbGroupId: string; name: string };
async function runSync(P: typeof A, groups: G[], status = "done") {
  const job = await prisma.syncJob.create({ data: { userId: P.user.id, businessId: P.profile.businessId, status: "running" } });
  const res = await syncById.POST(req(P.ext(`/api/extension/sync/${job.id}`), { method: "POST", body: { status, groups, groupsFound: groups.length } }), params(job.id));
  return { job, res, body: await res.json() };
}
const synced = (P: typeof A) => prisma.group.findMany({
  where: { template: { userId: P.user.id, name: "קבוצות מסונכרנות" } }, orderBy: { fbGroupId: "asc" },
});

describe("סנכרון: כל פרופיל והקבוצות שלו בלבד", () => {
  it("שני פרופילים מסנכרנים במקביל, עם קבוצות משותפות - כל אחד מקבל בדיוק את שלו", async () => {
    const shared = [{ fbGroupId: "111", name: "משותפת 1" }, { fbGroupId: "222", name: "משותפת 2" }];
    const onlyA = Array.from({ length: 30 }, (_, i) => ({ fbGroupId: `a${i}00`, name: `רק של A ${i}` }));
    const onlyB = Array.from({ length: 45 }, (_, i) => ({ fbGroupId: `b${i}00`, name: `רק של B ${i}` }));
    const [ra, rb] = await Promise.all([runSync(A, [...shared, ...onlyA]), runSync(B, [...shared, ...onlyB])]);
    expect(ra.res.status).toBe(200);
    expect(rb.res.status).toBe(200);

    const ga = await synced(A), gb = await synced(B);
    expect(ga).toHaveLength(32);
    expect(gb).toHaveLength(47);
    expect(ga.some((g) => g.fbGroupId.startsWith("b"))).toBe(false);
    expect(gb.some((g) => g.fbGroupId.startsWith("a"))).toBe(false);
    // הקבוצה המשותפת קיימת פעמיים - פעם אצל כל אחד, לא רשומה אחת שמשותפת לשניהם
    expect(await prisma.group.count({ where: { fbGroupId: "111" } })).toBe(2);
    expect(ra.body.summary).toMatchObject({ new: 32, updated: 0 });
    expect(rb.body.summary).toMatchObject({ new: 47, updated: 0 });
  });

  it("סנכרון חוזר מעדכן שם ו-lastSeenAt, לא מוסיף כפולים, ולא נוגע בפרופיל השני", async () => {
    await runSync(A, [{ fbGroupId: "111", name: "שם ישן" }, { fbGroupId: "222", name: "שתיים" }]);
    await runSync(B, [{ fbGroupId: "111", name: "השם אצל B" }]);
    const before = (await synced(A)).find((g) => g.fbGroupId === "222")!.lastSeenAt!;
    await new Promise((r) => setTimeout(r, 20));
    const r2 = await runSync(A, [{ fbGroupId: "111", name: "שם חדש" }, { fbGroupId: "222", name: "שתיים" }, { fbGroupId: "333", name: "שלוש" }]);
    expect(r2.body.summary).toMatchObject({ new: 1, updated: 2 });
    const ga = await synced(A);
    expect(ga.map((g) => g.name)).toEqual(["שם חדש", "שתיים", "שלוש"]);
    expect(ga.find((g) => g.fbGroupId === "222")!.lastSeenAt!.getTime()).toBeGreaterThan(before.getTime());
    expect((await synced(B)).map((g) => g.name)).toEqual(["השם אצל B"]);
  });

  it("מזהה עם אותיות גדולות / רווחים / קלט פגום - מאוחד ומסונן", async () => {
    const r = await runSync(A, [
      { fbGroupId: " JobsModiin ", name: "דרושים מודיעין" },
      { fbGroupId: "jobsmodiin", name: "דרושים מודיעין" },
      { fbGroupId: "x", name: "קצר מדי" },
      { fbGroupId: "ok_1", name: "a" },
      { fbGroupId: "bad id!", name: "רווח" },
    ]);
    expect(r.body.summary).toMatchObject({ new: 1, skipped: 3 });
    expect((await synced(A)).map((g) => g.fbGroupId)).toEqual(["jobsmodiin"]);
  });

  it("תבנית שהמשתמש בנה בעצמו לא מתמלאת בכל הקבוצות המסונכרנות", async () => {
    // makeProfile כבר יצר ל-A תבנית ידנית "T a" באותו עסק, עם קבוצה אחת
    await runSync(A, [{ fbGroupId: "111", name: "אחת" }, { fbGroupId: "222", name: "שתיים" }]);
    expect(await prisma.group.count({ where: { templateId: A.template.id } })).toBe(1);
    expect(await synced(A)).toHaveLength(2);
    // וסנכרון שני נכנס לאותה תבנית מסונכרנת - לא יוצר עוד אחת
    await runSync(A, [{ fbGroupId: "333", name: "שלוש" }]);
    expect(await prisma.groupTemplate.count({ where: { userId: A.user.id, name: "קבוצות מסונכרנות" } })).toBe(1);
    expect(await synced(A)).toHaveLength(3);
  });

  it("משימה שבוטלה לא חוזרת ל'רצה' בגלל דיווח מאוחר, אבל הקבוצות שנמצאו נשמרות", async () => {
    const job = await prisma.syncJob.create({ data: { userId: A.user.id, businessId: A.profile.businessId, status: "cancelled" } });
    await syncById.POST(req(A.ext(`/api/extension/sync/${job.id}`), { method: "POST", body: { status: "running", groupsFound: 5 } }), params(job.id));
    expect((await prisma.syncJob.findUnique({ where: { id: job.id } }))!.status).toBe("cancelled");
    await syncById.POST(req(A.ext(`/api/extension/sync/${job.id}`), { method: "POST", body: { status: "done", groups: [{ fbGroupId: "111", name: "אחת" }] } }), params(job.id));
    expect((await prisma.syncJob.findUnique({ where: { id: job.id } }))!.status).toBe("cancelled");
    expect(await synced(A)).toHaveLength(1);
  });

  it("העסק של משימת סנכרון נלקח מהפרופיל, לא ממה שהדפדפן שלח", async () => {
    loginAs(A.sessionUser);
    const res = await sync.POST(req("/api/extension/sync", { method: "POST", body: { businessId: B.profile.businessId, profileId: A.profile.id } }));
    const { job } = await res.json();
    expect(job.userId).toBe(A.user.id);
    expect(job.businessId).toBe(A.profile.businessId);
  });

  it("משתמש רגיל לא יכול להפעיל סנכרון לפרופיל של מישהו אחר", async () => {
    loginAs(A.sessionUser);
    const res = await sync.POST(req("/api/extension/sync", { method: "POST", body: { businessId: B.profile.businessId, profileId: B.profile.id } }));
    expect(res.status).toBe(403);
    expect(await prisma.syncJob.count({ where: { userId: B.user.id } })).toBe(0);
  });

  it("סנכרון ובדיקת כפילויות של A לא מבטלים את המשימה של B", async () => {
    const jobB = await prisma.syncJob.create({ data: { userId: B.user.id, businessId: B.profile.businessId, status: "pending" } });
    loginAs(A.sessionUser);
    await sync.POST(req("/api/extension/sync", { method: "POST", body: { profileId: A.profile.id } }));
    await sync.POST(req("/api/extension/sync", { method: "POST", body: { profileId: A.profile.id, type: "dedup" } }));
    expect((await prisma.syncJob.findUnique({ where: { id: jobB.id } }))!.status).toBe("pending");
  });
});

describe("ניקוי כפילויות: רק אצל הפרופיל עצמו, ורק אחרי אימות", () => {
  async function withPair(P: typeof A, extra: G[] = []) {
    await runSync(P, [{ fbGroupId: "397244177004343", name: "דרום השרון" }, { fbGroupId: "dsharon", name: "דרום השרון" }, ...extra]);
    const t = await prisma.groupTemplate.findFirst({ where: { userId: P.user.id, name: "קבוצות מסונכרנות" } });
    return t!;
  }
  const getSuspects = async (P: typeof A) => (await (await suspects.GET(req(P.ext("/api/extension/groups/dedup-suspects")))).json()).suspects as { templateId: string; numericFbGroupId: string; slugFbGroupId: string; name: string }[];
  const merge = (P: typeof A, templateId: string, verified = true, reason?: string) =>
    resolve.POST(req(P.ext("/api/extension/groups/dedup-resolve"), { method: "POST", body: { templateId, keepFbGroupId: "397244177004343", removeFbGroupId: "dsharon", verified, reason } }));

  it("רשימת החשודים של A כוללת רק את התבניות של A", async () => {
    const ta = await withPair(A);
    await withPair(B);
    const sa = await getSuspects(A);
    expect(sa).toHaveLength(1);
    expect(sa[0].templateId).toBe(ta.id);
    // שמות גנריים שכולם מספריים - לא חשודים (קבוצות שונות באמת)
    await runSync(A, [{ fbGroupId: "5551", name: "דרושים" }, { fbGroupId: "5552", name: "דרושים" }]);
    expect(await getSuspects(A)).toHaveLength(1);
  });

  it("A לא יכול למזג/למחוק בתבנית של B", async () => {
    await withPair(A);
    const tb = await withPair(B);
    const res = await merge(A, tb.id);
    expect(res.status).toBe(403);
    expect(await synced(B)).toHaveLength(2);
  });

  it("לא אומת - שום דבר לא נמחק, רק נרשמת הסיבה", async () => {
    const ta = await withPair(A);
    await merge(A, ta.id, false, "מספר חברים לא תואם");
    const ga = await synced(A);
    expect(ga).toHaveLength(2);
    expect(ga.every((g) => g.dedupSkipReason === "מספר חברים לא תואם")).toBe(true);
  });

  it("מיזוג מאומת אצל A לא נוגע באותו זוג אצל B", async () => {
    const ta = await withPair(A);
    await withPair(B);
    const res = await merge(A, ta.id);
    expect((await res.json()).merged).toBe(true);
    expect((await synced(A)).map((g) => g.fbGroupId)).toEqual(["397244177004343"]);
    expect(await synced(B)).toHaveLength(2);
  });

  it("אחרי מיזוג, הסנכרון הבא לא מחזיר את הכפילות (ואצל B היא נשארת עד שינוקה שם)", async () => {
    const ta = await withPair(A);
    await withPair(B);
    await merge(A, ta.id);
    const r = await runSync(A, [{ fbGroupId: "397244177004343", name: "דרום השרון" }, { fbGroupId: "dsharon", name: "דרום השרון" }, { fbGroupId: "777", name: "חדשה" }]);
    expect(r.body.summary).toMatchObject({ new: 1, merged: 1 });
    expect((await synced(A)).map((g) => g.fbGroupId)).toEqual(["397244177004343", "777"]);
    expect(await getSuspects(A)).toHaveLength(0);
    await runSync(B, [{ fbGroupId: "397244177004343", name: "דרום השרון" }, { fbGroupId: "dsharon", name: "דרום השרון" }]);
    expect(await synced(B)).toHaveLength(2);
  });

  it("אחרי מיזוג, גם אם רק הכינוי הופיע בסנכרון - הקבוצה שנשמרה מסומנת כנראתה", async () => {
    const ta = await withPair(A);
    await merge(A, ta.id);
    const before = (await synced(A))[0].lastSeenAt!;
    await new Promise((r) => setTimeout(r, 20));
    await runSync(A, [{ fbGroupId: "dsharon", name: "דרום השרון" }]);
    const ga = await synced(A);
    expect(ga.map((g) => g.fbGroupId)).toEqual(["397244177004343"]);
    expect(ga[0].lastSeenAt!.getTime()).toBeGreaterThan(before.getTime());
  });

  it("קמפיין חוזר שבחר את הכתובת שנמחקה עובר לקבוצה שנשמרה - לא מאבד אותה בשקט", async () => {
    const ta = await withPair(A);
    await withPair(B);
    const campA = await prisma.campaign.create({ data: { title: "חוזר", content: "x", businessId: A.profile.businessId, userId: A.user.id, templateIds: "[]", groupIds: JSON.stringify(["dsharon", "397244177004343"]), status: "approved" } });
    const campB = await prisma.campaign.create({ data: { title: "של B", content: "y", businessId: B.profile.businessId, userId: B.user.id, templateIds: "[]", groupIds: JSON.stringify(["dsharon"]), status: "approved" } });
    await merge(A, ta.id);
    expect(JSON.parse((await prisma.campaign.findUnique({ where: { id: campA.id } }))!.groupIds)).toEqual(["397244177004343"]);
    // הקמפיין של B לא השתנה - אצלו לא בוצע מיזוג
    expect(JSON.parse((await prisma.campaign.findUnique({ where: { id: campB.id } }))!.groupIds)).toEqual(["dsharon"]);
    await createPostsForCampaign(campA.id);
    const posts = await prisma.post.findMany({ where: { campaignId: campA.id } });
    expect(posts.map((p) => p.fbGroupId)).toEqual(["397244177004343"]);
  });

  it("ריצה חוזרת של ניקוי על זוג שכבר מוזג לא מוחקת כלום", async () => {
    const ta = await withPair(A);
    await merge(A, ta.id);
    const res = await merge(A, ta.id);
    expect((await res.json()).merged).toBe(false);
    expect(await synced(A)).toHaveLength(1);
  });
});
