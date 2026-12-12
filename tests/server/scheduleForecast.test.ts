// תחזית הלוח חייבת להתאים למה שהשרת עושה בפועל: פוסט אחד בכל פעם לכל פרופיל,
// קמפיינים של אותו פרופיל בתור אחד אחרי השני (לא ביחד), שעות פרסום ומכסה יומית.
import { describe, it, expect } from "vitest";
import { forecastProfile, forecastAll, remainingPosts, israelDayKey } from "@/lib/scheduleForecast";

// דצמבר: שעון ישראל = UTC+2
const IL = (day: number, hhmm: string) => new Date(`2026-12-${String(day).padStart(2, "0")}T${hhmm}:00+02:00`);
const hm = (d: Date | null) => d && new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
const profile = (over = {}) => ({ dailyLimit: 150, postsToday: 0, lastReset: IL(14, "07:00"), nextPostAt: null, isActive: true,
  posting: { startHour: 0, endHour: 24, minGapMin: 4, maxGapMin: 6 }, ...over });
const camp = (id: string, at: Date | null, remaining: number, created: Date, over = {}) =>
  ({ id, title: `קמפיין ${id}`, status: "approved", scheduledAt: at, createdAt: created, remaining, ...over });

describe("תחזית לוח תזמונים", () => {
  it("שני קמפיינים של אותו פרופיל באותה שעה - השני מחכה בתור, לא יוצאים ביחד", () => {
    const now = IL(14, "09:00");
    const { byCampaign } = forecastProfile(profile(), [
      camp("A", IL(14, "10:00"), 4, IL(13, "09:00")),
      camp("B", IL(14, "10:00"), 3, IL(13, "10:00")),
    ], now);
    expect(hm(byCampaign.A.start)).toBe("10:00");
    expect(hm(byCampaign.A.end)).toBe("10:15"); // 4 פוסטים, מרווח ממוצע 5 דק'
    expect(hm(byCampaign.B.start)).toBe("10:20");
    expect(hm(byCampaign.B.end)).toBe("10:30");
    expect(byCampaign.B.delayReason).toBe("queue");
    expect(byCampaign.B.waitedFor).toBe("קמפיין A");
    expect(byCampaign.A.delayReason).toBeNull();
  });

  it("אף פעם אין שני פוסטים של אותו פרופיל באותו זמן", () => {
    const now = IL(14, "09:00");
    const cs = Array.from({ length: 5 }, (_, i) => camp(`c${i}`, IL(14, "10:00"), 7, IL(13, `0${i}:00`)));
    const { byCampaign } = forecastProfile(profile(), cs, now);
    const ranges = cs.map((c) => [byCampaign[c.id].start!.getTime(), byCampaign[c.id].end!.getTime()]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < ranges.length; i++) expect(ranges[i][0]).toBeGreaterThan(ranges[i - 1][1]);
  });

  it("מחוץ לשעות הפרסום - ממשיך למחרת בתחילת החלון", () => {
    const now = IL(14, "20:00");
    const { byCampaign, perDay } = forecastProfile(profile({ posting: { startHour: 8, endHour: 21, minGapMin: 5, maxGapMin: 5 } }),
      [camp("A", IL(14, "20:50"), 4, IL(13, "09:00"))], now);
    expect(hm(byCampaign.A.start)).toBe("20:50");
    expect(byCampaign.A.end && israelDayKey(byCampaign.A.end)).toBe("2026-12-15");
    expect(hm(byCampaign.A.end)).toBe("08:05"); // 20:50, 20:55, ואז 08:00, 08:05
    expect(perDay["2026-12-14"]).toBe(2);
    expect(perDay["2026-12-15"]).toBe(2);
  });

  it("קמפיין שנקבע לפני תחילת השעות - מתחיל בתחילת החלון ומסומן כעיכוב שעות", () => {
    const now = IL(14, "05:00");
    const { byCampaign } = forecastProfile(profile({ posting: { startHour: 8, endHour: 21, minGapMin: 5, maxGapMin: 5 } }),
      [camp("A", IL(14, "06:00"), 2, IL(13, "09:00"))], now);
    expect(hm(byCampaign.A.start)).toBe("08:00");
    expect(byCampaign.A.delayReason).toBe("window");
  });

  it("מכסה יומית - מה שמעבר למכסה גולש ל-24 שעות אחרי האיפוס", () => {
    const now = IL(14, "09:00");
    const { byCampaign, limitDays } = forecastProfile(profile({ dailyLimit: 3, postsToday: 1, lastReset: IL(14, "07:00") }),
      [camp("A", IL(14, "10:00"), 4, IL(13, "09:00"))], now);
    expect(limitDays).toEqual(["2026-12-14"]);
    expect(byCampaign.A.delayReason).toBeNull(); // התחיל בזמן - רק הסוף נדחה
    expect(hm(byCampaign.A.start)).toBe("10:00");
    // 2 פוסטים היום (10:00, 10:05) עד המכסה של 3, ואז איפוס ב-15/12 07:00
    expect(byCampaign.A.end && israelDayKey(byCampaign.A.end)).toBe("2026-12-15");
    expect(hm(byCampaign.A.end)).toBe("07:05");
  });

  it("קמפיין שנוצר קודם קודם בתור - גם אם נקבע לשעה מאוחרת יותר הוא קוטע את התור כשהגיע זמנו", () => {
    const now = IL(14, "09:00");
    const { byCampaign } = forecastProfile(profile({ posting: { startHour: 0, endHour: 24, minGapMin: 5, maxGapMin: 5 } }), [
      camp("old", IL(14, "10:10"), 2, IL(12, "09:00")),
      camp("new", IL(14, "10:00"), 6, IL(13, "09:00")),
    ], now);
    expect(hm(byCampaign.new.start)).toBe("10:00");
    expect(hm(byCampaign.old.start)).toBe("10:10"); // בדיוק כמו השרת: נשלף לפי createdAt
    expect(hm(byCampaign.new.end)).toBe("10:35");
  });

  it("מושהה / ממתין לאישור / בוטל / פרופיל מושבת - לא בתחזית", () => {
    const now = IL(14, "09:00");
    const r = forecastProfile(profile(), [
      camp("p", IL(14, "10:00"), 3, IL(13, "09:00"), { status: "paused" }),
      camp("a", IL(14, "10:00"), 3, IL(13, "09:00"), { status: "pending_approval" }),
      camp("x", IL(14, "10:00"), 3, IL(13, "09:00"), { cancelledAt: IL(13, "12:00") }),
      camp("ok", IL(14, "10:00"), 1, IL(13, "11:00")),
    ], now).byCampaign;
    expect(r.p.notRunning).toBe("paused");
    expect(r.a.notRunning).toBe("approval");
    expect(r.x.notRunning).toBe("cancelled");
    expect(hm(r.ok.start)).toBe("10:00"); // המושהים לא תופסים לו את התור
    expect(forecastProfile(profile({ isActive: false }), [camp("ok", IL(14, "10:00"), 1, IL(13, "11:00"))], now).byCampaign.ok.notRunning).toBe("inactive");
  });

  it("nextPostAt בעתיד - הפוסט הראשון מחכה למרווח", () => {
    const now = IL(14, "10:00");
    const { byCampaign } = forecastProfile(profile({ nextPostAt: IL(14, "10:04") }), [camp("A", null, 1, IL(13, "09:00"))], now);
    expect(hm(byCampaign.A.start)).toBe("10:04");
  });

  it("נשארו פוסטים: לפי סטטוס, ולפני יצירת פוסטים - לפי מספר הקבוצות", () => {
    expect(remainingPosts([{ status: "published" }, { status: "pending" }, { status: "running" }, { status: "failed" }])).toBe(2);
    expect(remainingPosts([], 7)).toBe(7);
  });

  it("הפרדה: קמפיין של פרופיל אחד לא מעכב פרופיל אחר באותה שעה", () => {
    const now = IL(14, "09:00");
    const cs = [
      { ...camp("noa1", IL(14, "10:00"), 10, IL(13, "08:00")), userId: "noa" },
      { ...camp("efrat1", IL(14, "10:00"), 3, IL(13, "09:00")), userId: "efrat" },
      { ...camp("orphan", IL(14, "10:00"), 3, IL(13, "09:00")), userId: null },
    ];
    const r = forecastAll([{ ...profile(), userId: "noa" }, { ...profile(), userId: "efrat" }], cs, (c) => (c as unknown as { remaining: number }).remaining, now);
    expect(hm(r.byCampaign.noa1.start)).toBe("10:00");
    expect(hm(r.byCampaign.efrat1.start)).toBe("10:00"); // במקביל - חשבון פייסבוק אחר
    expect(r.byCampaign.efrat1.delayReason).toBeNull();
    expect(r.byCampaign.orphan.notRunning).toBe("noProfile");
    expect(r.perDay.efrat["2026-12-14"]).toBe(3);
    expect(r.perDay.noa["2026-12-14"]).toBe(10);
  });
});
