// סנכרון קבוצות: נאסף רק מכרטיסי "הקבוצות שלי" (לא מהסרגל הצדדי), ונחסם לפני
// כתיבה כשמחובר לפייסבוק חשבון של פרופיל אחר.
import { describe, it, expect, afterEach } from "vitest";
import { createHarness } from "./harness.mjs";

let h;
afterEach(async () => { await h?.close(); h = null; });
const USER = { name: "נועה מילנה", email: "noa@x" };
const jobCalls = (id) => h.calls.filter((c) => c.path === `/api/extension/sync/${id}`);

describe("syncGroups", () => {
  it("אוסף את הקבוצות מהכרטיסים ומדווח done", async () => {
    h = await createHarness();
    await h.ext.syncGroups({ id: "job1", businessId: "b" }, "token_noa", "device_test", USER);
    const done = jobCalls("job1").find((c) => c.body?.status === "done");
    expect(done).toBeTruthy();
    const ids = done.body.groups.map((g) => g.fbGroupId).sort();
    expect(ids).toEqual(["123456789", "987654321", "jobsmodiin"]);
    expect(done.body.groups.find((g) => g.fbGroupId === "987654321").name).toBe("קבוצת נהגים");
    expect(jobCalls("job1").every((c) => c.headers["x-api-token"] === "token_noa" && !c.query.token)).toBe(true);
    expect(h.openTabs()).toBe(0);
  });

  it("מחובר לפייסבוק חשבון אחר - נחסם לפני שנשלחת אף קבוצה", async () => {
    h = await createHarness({ fbUserName: "ארז הנדי" });
    await h.ext.syncGroups({ id: "job2", businessId: "b" }, "token_noa", "device_test", USER);
    const calls = jobCalls("job2");
    expect(calls.some((c) => c.body?.groups)).toBe(false);
    const failed = calls.find((c) => c.body?.status === "failed");
    expect(failed.body.error).toContain("חסימת זהות");
    expect(h.openTabs()).toBe(0);
  });

  it("נפילת רשת בדיווח התקדמות לא מפילה את הסנכרון", async () => {
    h = await createHarness({ failApi: (c) => c.body?.status === "running" });
    await h.ext.syncGroups({ id: "job3", businessId: "b" }, "token_noa", "device_test", USER);
    expect(jobCalls("job3").find((c) => c.body?.status === "done")?.body.groups.length).toBe(3);
  });
});
