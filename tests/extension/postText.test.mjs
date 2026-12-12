// התצוגה המקדימה בדשבורד (lib/postText.ts) חייבת להראות בדיוק את מה שהתוסף מקליד.
// אם מישהו ישנה את בניית הטקסט בתוסף ולא בתצוגה (או להפך) - הבדיקה הזו תיכשל.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHarness, makePost } from "./harness.mjs";
import { buildPostText } from "../../lib/postText";

let h;
beforeAll(async () => { h = await createHarness(); });
afterAll(async () => { await h.close(); });

// שורה ריקה נקראת מהדף המדומה (innerText) כשורה כפולה - משווים בלי הבדל מספר השורות הריקות
const norm = (s) => String(s).replace(/\r/g, "").replace(/\n{2,}/g, "\n\n").trim();

describe("תצוגה מקדימה = הטקסט שנכנס לפייסבוק", () => {
  const cases = [
    { name: "טקסט בלבד", campaign: { content: "דרושה מזכירה\nמשרה מלאה", whatsappLink: null, whatsappMessage: null, emailLink: null } },
    { name: "וואטסאפ עם הודעה מוכנה + מייל", campaign: { content: "דרוש נהג", whatsappLink: "https://wa.me/972501234567", whatsappMessage: "היי, ראיתי את המודעה", emailLink: "jobs@example.com" } },
    { name: "וואטסאפ בלי הודעה", campaign: { content: "דרוש טבח", whatsappLink: "https://wa.me/972509999999", whatsappMessage: null, emailLink: null } },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      const post = makePost("ok");
      post.campaign = { ...post.campaign, ...c.campaign };
      const before = h.recorded.length;
      await h.ext.publishPost(post, "token_noa", { name: "נועה מילנה" });
      const typed = h.recorded.slice(before)[0]?.text;
      expect(norm(typed)).toBe(norm(buildPostText(c.campaign)));
    }, 60000);
  }
});
