// מגן תקיעות: פקודה לכרום שלא חוזרת אף פעם לא תוקעת את התוסף לנצח.
import { describe, it, expect, afterEach } from "vitest";
import { createHarness, makePost } from "./harness.mjs";

let h;
afterEach(async () => { await h.close(); });

describe("publishWithWatchdog", () => {
  it("פקודת הקלדה נתקעת - אחרי הזמן הטאב נסגר, הפוסט מסומן נכשל עם הסבר, והתוסף ממשיך", async () => {
    h = await createHarness({ publishTimeoutMs: 100000 }); // 100 שניות "תוסף" = 15 שניות אמיתיות
    h.setHangCdp("Input.insertText");
    const post = makePost("ok");
    const t0 = Date.now();
    await h.ext.publishWithWatchdog(post, "token_noa", { name: "נועה מילנה" });
    expect(Date.now() - t0).toBeLessThan(40000);
    const st = h.statusCalls(post.id).map((c) => c.body);
    expect(st.at(-1).status).toBe("failed");
    expect(st.at(-1).error).toContain("נתקע");
    expect(h.recorded).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 500));
    expect(h.openTabs()).toBe(0);

    // הפוסט הבא עובר כרגיל
    h.setHangCdp(null);
    const next = makePost("ok");
    await h.ext.publishWithWatchdog(next, "token_noa", { name: "נועה מילנה" });
    expect(h.statusCalls(next.id).at(-1).body.status).toBe("published");
  }, 90000);

  it("פרסום רגיל לא מושפע מהמגן", async () => {
    h = await createHarness({ publishTimeoutMs: 100000 });
    const post = makePost("ok");
    await h.ext.publishWithWatchdog(post, "token_noa", { name: "נועה מילנה" });
    const st = h.statusCalls(post.id).map((c) => c.body.status);
    expect(st).toEqual(["published"]);
  }, 60000);
});
