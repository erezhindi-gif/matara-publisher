// חיסכון בפניות לשרת (מכסת Vercel) ואבטחת הטוקן: תדירות הבדיקות של התוסף, כיבוד
// "הפוסט הבא בעוד X" מהשרת, סנכרון רק כשיש משימה, והטוקן בכותרות ולא בכתובת.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createHarness } from "./harness.mjs";

let h;
let jobsReply;
beforeEach(async () => {
  jobsReply = { posts: [], user: { name: "נועה", email: "noa@x" }, profile: null, syncPending: false, nextCheckSec: null };
  h = await createHarness({ apiResponses: { "/api/extension/jobs": () => jobsReply, "/api/extension/sync": { job: null } } });
  Object.assign(h.store, { apiToken: "token_noa", lastHealthAt: Date.now() }); // בלי בדיקת תקינות יומית באמצע
});
afterEach(async () => { await h.close(); });

const count = (path) => h.calls.filter((c) => c.path === path).length;
const minutesAgo = (m) => Date.now() - m * 60000;

describe("תדירות פניות לשרת", () => {
  it("הטוקן והמכשיר עוברים בכותרות ולא בכתובת", async () => {
    await h.ext.tick();
    const c = h.calls.find((x) => x.path === "/api/extension/jobs");
    expect(c.headers["x-api-token"]).toBe("token_noa");
    expect(c.headers["x-device-id"]).toBe("device_test");
    expect(c.query.token).toBeUndefined();
    expect(c.query.deviceId).toBeUndefined();
  });

  it("שרת אומר שאין משימת סנכרון - לא פונים ל-/sync", async () => {
    Object.assign(h.store, { lastSyncAt: minutesAgo(10) });
    await h.ext.tick();
    expect(count("/api/extension/jobs")).toBe(1);
    expect(count("/api/extension/sync")).toBe(0);
  });

  it("יש משימת סנכרון - פונים ל-/sync באותה דקה", async () => {
    jobsReply.syncPending = true;
    Object.assign(h.store, { lastSyncAt: Date.now() });
    await h.ext.tick();
    expect(count("/api/extension/sync")).toBe(1);
    const c = h.calls.find((x) => x.path === "/api/extension/sync");
    expect(c.query.caps).toBe("health,members");
  });

  it("שרת ישן (בלי syncPending) - חוזרים לבדיקה כל 5 דקות כמו קודם", async () => {
    delete jobsReply.syncPending;
    Object.assign(h.store, { lastSyncAt: minutesAgo(6) });
    await h.ext.tick();
    expect(count("/api/extension/sync")).toBe(1);
  });

  it("השרת אמר 'הפוסט הבא בעוד 4 דקות' - לא שואלים לפני כן", async () => {
    jobsReply.nextCheckSec = 240;
    await h.ext.tick();
    expect(count("/api/extension/jobs")).toBe(1);
    h.store.lastJobsAt = minutesAgo(2); // עברו 2 דקות
    await h.ext.tick();
    expect(count("/api/extension/jobs")).toBe(1);
    h.store.nextJobsAt = Date.now() - 1000; // הגיע הזמן
    h.store.lastJobsAt = minutesAgo(4);
    await h.ext.tick();
    expect(count("/api/extension/jobs")).toBe(2);
  });

  it("שקט יותר משעה - בדיקה כל 5 דקות ולא כל 3", async () => {
    Object.assign(h.store, { idleTicks: 25, lastJobsAt: minutesAgo(3.5) });
    await h.ext.tick();
    expect(count("/api/extension/jobs")).toBe(0);
    h.store.lastJobsAt = minutesAgo(5);
    await h.ext.tick();
    expect(count("/api/extension/jobs")).toBe(1);
  });

  it("מצב פעיל - בודק כל דקה", async () => {
    Object.assign(h.store, { idleTicks: 0, lastJobsAt: minutesAgo(1) });
    await h.ext.tick();
    expect(count("/api/extension/jobs")).toBe(1);
  });

  it("פרופיל שקט ליום שלם: הרבה פחות פניות מקודם (~770 ביום)", async () => {
    // סימולציה של 24 שעות, tick כל דקה, בלי פוסטים ובלי משימות
    const realNow = Date.now;
    let t = realNow();
    h.ctx.Date.now = () => t;
    try {
      Object.assign(h.store, { lastHealthAt: t + 1e12 });
      for (let i = 0; i < 24 * 60; i++) { await h.ext.tick(); t += 60000; }
    } finally { h.ctx.Date.now = realNow; }
    const total = h.calls.length;
    expect(total).toBeLessThan(330); // קודם: 480 בדיקות פוסטים + 288 בדיקות סנכרון = 768
  });
});
