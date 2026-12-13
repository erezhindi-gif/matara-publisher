// שעות פרסום ומרווחים - לכל פרופיל בנפרד. ההגדרה של A לא משפיעה על B.
import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { loginAs, req, params, resetDb, makeProfile } from "./setup";
import { prisma } from "@/lib/prisma";
import * as jobs from "@/app/api/extension/jobs/route";
import * as profileById from "@/app/api/profiles/[id]/route";
import * as profiles from "@/app/api/profiles/route";
import { secondsUntilWindow, normalizePosting, parsePosting } from "@/lib/postingWindow";

let A: Awaited<ReturnType<typeof makeProfile>>;
let B: Awaited<ReturnType<typeof makeProfile>>;
let admin: Awaited<ReturnType<typeof makeProfile>>;
beforeEach(async () => {
  await resetDb();
  A = await makeProfile("a");
  B = await makeProfile("b");
  admin = await makeProfile("admin", { role: "admin" });
});
afterEach(() => { vi.useRealTimers(); });

// 12:00 UTC = 14:00 או 15:00 בישראל (לפי שעון חורף/קיץ)
const israelHourNow = () => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hour12: false }).format(new Date())) % 24;

describe("חישוב חלון הזמן", () => {
  const at = (iso: string) => new Date(iso);
  it("בתוך החלון = 0, לפני החלון = זמן עד הפתיחה", () => {
    const p = normalizePosting({ startHour: 9, endHour: 18 });
    // 2026-12-14 (חורף, UTC+2): 08:00 UTC = 10:00 ישראל
    expect(secondsUntilWindow(p, at("2026-12-14T08:00:00Z"))).toBe(0);
    // 05:00 UTC = 07:00 ישראל => שעתיים עד 09:00
    expect(secondsUntilWindow(p, at("2026-12-14T05:00:00Z"))).toBe(2 * 3600);
    // 17:00 UTC = 19:00 ישראל => עד 09:00 מחר = 14 שעות
    expect(secondsUntilWindow(p, at("2026-12-14T17:00:00Z"))).toBe(14 * 3600);
  });
  it("חלון שחוצה חצות (20 עד 2)", () => {
    const p = normalizePosting({ startHour: 20, endHour: 2 });
    expect(secondsUntilWindow(p, at("2026-12-14T22:30:00Z"))).toBe(0); // 00:30 ישראל
    expect(secondsUntilWindow(p, at("2026-12-14T10:00:00Z"))).toBe(8 * 3600); // 12:00 => 20:00
  });
  it("ערכים לא הגיוניים מתוקנים; ערך ישן ('Default') = כל היום, 3-6 דקות", () => {
    expect(normalizePosting({ startHour: 30, endHour: -5, minGapMin: 1, maxGapMin: 0 })).toEqual({ startHour: 23, endHour: 1, minGapMin: 2, maxGapMin: 2, shortWaLink: true });
    expect(normalizePosting({ startHour: 8, endHour: 8 }).endHour).toBe(24);
    expect(parsePosting("Default")).toEqual({ startHour: 0, endHour: 24, minGapMin: 3, maxGapMin: 6, shortWaLink: true });
  });
});

describe("שעות פרסום בפועל", () => {
  it("A מחוץ לשעות - לא מקבל פוסט ומקבל 'חזור בעוד'; B באותו רגע מקבל", async () => {
    const h = israelHourNow();
    // חלון של שעה אחת שמתחיל בעוד 3 שעות => עכשיו בחוץ
    loginAs(admin.sessionUser);
    const r = await profileById.PATCH(req(`/api/profiles/${A.profile.id}`, { method: "PATCH", body: { posting: { startHour: (h + 3) % 24, endHour: (h + 4) % 24 || 24 } } }), params(A.profile.id));
    expect(r.status).toBe(200);
    const ja = await (await jobs.GET(req(A.ext("/api/extension/jobs")))).json();
    expect(ja.posts).toEqual([]);
    expect(ja.nextCheckSec).toBeGreaterThan(2 * 3600);
    expect((await prisma.post.findUnique({ where: { id: A.post.id } }))?.status).toBe("pending");
    const jb = await (await jobs.GET(req(B.ext("/api/extension/jobs")))).json();
    expect(jb.posts.map((p: { id: string }) => p.id)).toEqual([B.post.id]);
  });

  it("A בתוך השעות - מקבל פוסט, והמרווח הבא לפי ההגדרה שלו (20-25 דק')", async () => {
    const h = israelHourNow();
    loginAs(admin.sessionUser);
    await profileById.PATCH(req(`/api/profiles/${A.profile.id}`, { method: "PATCH", body: { posting: { startHour: h, endHour: (h + 2) % 24 || 24, minGapMin: 20, maxGapMin: 25 } } }), params(A.profile.id));
    const ja = await (await jobs.GET(req(A.ext("/api/extension/jobs")))).json();
    expect(ja.posts).toHaveLength(1);
    const prof = await prisma.profile.findUnique({ where: { id: A.profile.id } });
    const gapMin = (prof!.nextPostAt!.getTime() - Date.now()) / 60000;
    expect(gapMin).toBeGreaterThan(19.5);
    expect(gapMin).toBeLessThanOrEqual(25);
    // B לא הושפע: ברירת מחדל 3-6
    await jobs.GET(req(B.ext("/api/extension/jobs")));
    const pb = await prisma.profile.findUnique({ where: { id: B.profile.id } });
    const gapB = (pb!.nextPostAt!.getTime() - Date.now()) / 60000;
    expect(gapB).toBeLessThanOrEqual(6);
  });

  it("משתמש רגיל לא יכול לשנות שעות של פרופיל אחר; הדף מחזיר את ההגדרה", async () => {
    loginAs(B.sessionUser);
    const r = await profileById.PATCH(req(`/api/profiles/${A.profile.id}`, { method: "PATCH", body: { posting: { startHour: 3, endHour: 4 } } }), params(A.profile.id));
    expect(r.status).toBe(404);
    loginAs(A.sessionUser);
    await profileById.PATCH(req(`/api/profiles/${A.profile.id}`, { method: "PATCH", body: { posting: { startHour: 9, endHour: 21, minGapMin: 5, maxGapMin: 9 } } }), params(A.profile.id));
    const list = await (await profiles.GET()).json();
    expect(list[0].posting).toEqual({ startHour: 9, endHour: 21, minGapMin: 5, maxGapMin: 9, shortWaLink: true });
  });
});
