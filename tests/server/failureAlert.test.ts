// התראה על כישלון: נשלחת רק לבעל/ת הפרופיל (המייל שלו), לכל היותר אחת בשעה לפרופיל,
// ואף פעם לא שולחת באמת בבדיקות (שולח מדומה + חסימה ב-resendSender).
import { describe, it, expect, beforeEach, vi } from "vitest";
import { req, params, resetDb, makeProfile } from "./setup";
import { prisma } from "@/lib/prisma";
import { maybeAlertFailure, alertConfig, alertMessage, type AlertInput } from "@/lib/failureAlert";
import * as jobById from "@/app/api/extension/jobs/[id]/route";

let A: Awaited<ReturnType<typeof makeProfile>>;
let B: Awaited<ReturnType<typeof makeProfile>>;
const input = (x: typeof A, status = "failed"): AlertInput => ({
  toEmail: x.user.email, userId: x.user.id, businessId: x.profile.businessId, profileName: x.profile.name,
  campaignId: x.campaign.id, campaignTitle: x.campaign.title, groupName: "Group", status, error: "לא נמצא כפתור פרסום",
});

beforeEach(async () => {
  await resetDb();
  A = await makeProfile("a");
  B = await makeProfile("b");
});

describe("התראה על כישלון פרסום", () => {
  it("כל פרופיל מקבל רק לכתובת שלו - A לא מקבל את של B", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    expect(await maybeAlertFailure(input(A), { env: {}, send })).toBe("sent");
    expect(await maybeAlertFailure(input(B), { env: {}, send })).toBe("sent");
    expect(send.mock.calls[0][0]).toEqual(["a@test.local"]);
    expect(send.mock.calls[1][0]).toEqual(["b@test.local"]);
    expect(send.mock.calls[0][1]).toContain("Profile a");
    expect(send.mock.calls[1][1]).toContain("Profile b");
  });

  it("מתג כיבוי ומייל חסר/לא תקין - לא שולח", async () => {
    const send = vi.fn();
    expect(await maybeAlertFailure(input(A), { env: { FAILURE_ALERTS: "off" }, send })).toBe("disabled");
    expect(await maybeAlertFailure({ ...input(A), toEmail: null }, { env: {}, send })).toBe("disabled");
    expect(await maybeAlertFailure({ ...input(A), toEmail: "not-an-email" }, { env: {}, send })).toBe("disabled");
    expect(send).not.toHaveBeenCalled();
  });

  it("פרסום שהצליח לא שולח התראה", async () => {
    const send = vi.fn();
    expect(await maybeAlertFailure(input(A, "published"), { env: {}, send })).toBe("not_failure");
    expect(send).not.toHaveBeenCalled();
  });

  it("לכל היותר אחת בשעה לפרופיל, וההגבלה של A לא חוסמת את B", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    expect(await maybeAlertFailure(input(A), { env: {}, send })).toBe("sent");
    expect(await maybeAlertFailure(input(A), { env: {}, send })).toBe("throttled");
    expect(await maybeAlertFailure(input(B), { env: {}, send })).toBe("sent");
    expect(await maybeAlertFailure(input(A), { env: {}, send, now: new Date(Date.now() + 61 * 60000) })).toBe("sent");
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("שגיאה בשליחה לא זורקת", async () => {
    const send = vi.fn().mockRejectedValue(new Error("boom"));
    expect(await maybeAlertFailure(input(A), { env: {}, send })).toBe("error");
  });

  it("תוכן ההודעה מוגן מ-HTML", () => {
    expect(alertConfig(" ok@x.co ", {}).to).toEqual(["ok@x.co"]);
    expect(alertMessage({ ...input(A), campaignTitle: "<script>" }).html).not.toContain("<script>");
  });

  it("דיווח כישלון מהתוסף: הסטטוס נשמר וההתראה נרשמת רק לפרופיל של הפוסט", async () => {
    const res = await jobById.POST(req(A.ext(`/api/extension/jobs/${A.post.id}`), { method: "POST", body: { status: "failed", error: "x" } }), params(A.post.id));
    expect(res.status).toBe(200);
    expect((await prisma.post.findUnique({ where: { id: A.post.id } }))!.status).toBe("failed");
    const alerts = await prisma.syncJob.findMany({ where: { type: "failure_alert" } });
    expect(alerts.map((x) => x.userId)).toEqual([A.user.id]);
  });
});
