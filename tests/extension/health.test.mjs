// בדיקת התקינות היומית: מזהה שינוי בפייסבוק (תיבת כתיבה / שדה תמונה / כפתור פרסום)
// בלי לפרסם ובלי להקליד כלום.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHarness } from "./harness.mjs";

let h;
const USER = { name: "נועה מילנה", email: "noa@x" };
beforeAll(async () => { h = await createHarness(); });
afterAll(async () => { await h?.close(); });

const failedNames = (r) => r.steps.filter((s) => !s.ok).map((s) => s.name);

describe("healthCheck", () => {
  it("פייסבוק כמו שהתוסף מכיר - הכול עובר, ושום דבר לא פורסם", async () => {
    const before = h.recorded.length;
    const r = await h.ext.healthCheck("ok", USER);
    expect(r.ok).toBe(true);
    expect(h.recorded.length).toBe(before);
    expect(h.openTabs()).toBe(0);
  });

  it("נעלם כפתור 'כאן כותבים' => מזוהה", async () => {
    const r = await h.ext.healthCheck("fbchanged", USER);
    expect(r.ok).toBe(false);
    expect(failedNames(r)).toContain("כפתור 'כאן כותבים' בעמוד הקבוצה");
  });

  it("נעלם שדה התמונה מהחלון => מזוהה", async () => {
    const r = await h.ext.healthCheck("nofileinput", USER);
    expect(failedNames(r)).toEqual(["שדה העלאת תמונה בתוך החלון"]);
  });

  it("כפתור הפרסום שינה שם => מזוהה", async () => {
    const r = await h.ext.healthCheck("fbchangedbtn", USER);
    expect(failedNames(r)).toEqual(["כפתור 'פרסום' בתוך החלון"]);
  });

  it("אין קבוצה לבדיקה => נכשל בצורה ברורה בלי לפתוח טאב", async () => {
    const r = await h.ext.healthCheck(null, USER);
    expect(r.ok).toBe(false);
    expect(h.openTabs()).toBe(0);
  });
});
