// מספר חברים בקבוצה: התוסף קורא אותו מעמוד הקבוצה בזמן הפרסום (בלי ביקור נוסף בפייסבוק)
// ושולח לשרת יחד עם הסטטוס. מספר שלא זוהה - לא נשלח בכלל (לא מנחשים).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHarness, makePost } from "./harness.mjs";

let h;
beforeAll(async () => { h = await createHarness(); });
afterAll(async () => { await h.close(); });

describe("פענוח מספר חברים", () => {
  const cases = [
    ["55.3K", 55300], ["55,3K", 55300], ["1,234", 1234], ["987", 987], ["12 אלף", 12000],
    ["1.2M", 1200000], ["1.2 מיליון", 1200000], ["0", null], ["abc", null], [null, null], ["999999999", null],
  ];
  for (const [raw, want] of cases) it(String(raw), () => expect(h.ext.parseMemberCount(raw)).toBe(want));
});

describe("נשלח לשרת עם הסטטוס", () => {
  it("פרסום רגיל - נשלח 55300", async () => {
    const post = makePost("ok");
    await h.ext.publishPost(post, "token_noa", { name: "נועה מילנה" });
    const st = h.statusCalls(post.id).at(-1);
    expect(st.body.status).toBe("published");
    expect(st.body.memberCount).toBe(55300);
  }, 60000);

  it("עמוד בלי מספר חברים - לא נשלח מספר", async () => {
    const post = makePost("ok-nomembers");
    await h.ext.publishPost(post, "token_noa", { name: "נועה מילנה" });
    const st = h.statusCalls(post.id).at(-1);
    expect(st.body.status).toBe("published");
    expect(st.body.memberCount).toBeUndefined();
  }, 60000);

  it("קבוצה מושהית - עדיין נשלח המספר (הוא נכון גם כשאי אפשר לפרסם)", async () => {
    const post = makePost("suspended");
    await h.ext.publishPost(post, "token_noa", { name: "נועה מילנה" });
    const st = h.statusCalls(post.id).at(-1);
    expect(st.body.status).toBe("group_suspended");
    expect(st.body.memberCount).toBe(55300);
  }, 60000);
});
