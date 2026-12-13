import { describe, it, expect } from "vitest";
import { todayPosts } from "@/lib/todayPosts";

describe("כמה פוסטים יצאו היום", () => {
  const now = new Date("2026-12-13T10:00:00Z").getTime(); // 12:00 בישראל
  it("סופר רק מה שבאמת פורסם היום בשעון ישראל, ומפריד ממתינים לאישור", () => {
    const r = todayPosts([
      { status: "published", publishedAt: "2026-12-13T05:00:00Z" },
      { status: "published", publishedAt: "2026-12-12T22:30:00Z" }, // 00:30 בישראל - היום
      { status: "published", publishedAt: "2026-12-12T21:30:00Z" }, // 23:30 אתמול
      { status: "failed", publishedAt: "2026-12-13T06:00:00Z" },    // סומן פורסם ואז נכשל
      { status: "pending_admin", publishedAt: "2026-12-13T07:00:00Z" },
      { status: "pending", publishedAt: null },
    ], now);
    expect(r).toEqual({ published: 2, waitingAdmin: 1 });
  });
});
