// בידוד בתוך התוסף: התוסף שייך לפרופיל אחד. כניסה של משתמש אחר לאתר באותו דפדפן
// לא מעבירה אותו בשקט לפרופיל האחר (שאז היה מפרסם מחשבון הפייסבוק הלא נכון).
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createHarness } from "./harness.mjs";

let h;
let site; // מי מחובר כרגע לאתר בדפדפן
beforeEach(async () => {
  h = await createHarness({ apiResponses: { "/api/extension/token": () => site } });
});
afterEach(async () => { await h.close(); });

describe("autoLogin", () => {
  it("התקנה חדשה - מתחבר למשתמש של האתר, בלי לתפוס פוסט בדרך", async () => {
    site = { token: "token_noa", user: { name: "נועה", email: "noa@x" } };
    await h.ext.autoLogin();
    expect(h.store.apiToken).toBe("token_noa");
    expect(h.store.userEmail).toBe("noa@x");
    expect(h.calls.some((c) => c.path === "/api/extension/jobs")).toBe(false);
  });

  it("אדמין נכנס לאתר בדפדפן של נועה - התוסף נשאר של נועה ומסמן התנגשות", async () => {
    Object.assign(h.store, { apiToken: "token_noa", userName: "נועה", userEmail: "noa@x" });
    site = { token: "token_admin", user: { name: "ארז", email: "erez@x" } };
    await h.ext.autoLogin();
    expect(h.store.apiToken).toBe("token_noa");
    expect(h.store.identityConflict.siteEmail).toBe("erez@x");
  });

  it("אותו משתמש עם טוקן מחודש - מתעדכן, וההתנגשות מתנקה", async () => {
    Object.assign(h.store, { apiToken: "token_noa_old", userName: "נועה", userEmail: "noa@x", identityConflict: { siteEmail: "erez@x" } });
    site = { token: "token_noa_new", user: { name: "נועה", email: "noa@x" } };
    await h.ext.autoLogin();
    expect(h.store.apiToken).toBe("token_noa_new");
    expect(h.store.identityConflict).toBeUndefined();
  });
});
