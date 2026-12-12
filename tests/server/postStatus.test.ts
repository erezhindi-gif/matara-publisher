import { describe, it, expect } from "vitest";
import { shortReason, facebookLink, summarize, statusMeta } from "@/lib/postStatus";

const row = (status: string, error: string | null = null) => ({ id: status, groupName: "g", fbGroupId: "123", status, publishedAt: null, error });

describe("תוצאות קמפיין", () => {
  it("סיבה קצרה רק לבעיות, בלי הדיאגנוסטיקה הטכנית של התמונה", () => {
    expect(shortReason(row("failed", "לא נמצא כפתור פרסום | תמונה: blob-preview בדיאלוג: לא"))).toBe("לא נמצא כפתור פרסום");
    expect(shortReason(row("published", "הצליח | תמונה: כן"))).toBeNull();
    expect(shortReason(row("failed", null))).toBeNull();
  });
  it("קישור לפי מצב", () => {
    expect(facebookLink(row("published")).href).toBe("https://www.facebook.com/groups/123/my_posted_content");
    expect(facebookLink(row("pending_admin")).href).toBe("https://www.facebook.com/groups/123/my_pending_content");
    expect(facebookLink(row("failed")).href).toBe("https://www.facebook.com/groups/123");
  });
  it("סיכום לפי קבוצות מצב, ומצב לא מוכר לא מפיל", () => {
    const s = summarize([row("published", "הצליח | blob-preview בדיאלוג: כן"), row("pending_admin"), row("failed"), row("group_suspended"), row("pending"), row("running"), row("weird")]);
    expect(s).toEqual({ ok: 1, waiting: 1, problem: 2, queue: 3, withImage: 1 });
    expect(statusMeta("weird").label).toBe("weird");
  });
});
