// התראה על כישלון: כבויה כברירת מחדל, אף פעם לא שולחת באמת בבדיקות (שולח מדומה),
// לכל היותר אחת בשעה לפרופיל, ופרופיל אחד לא חוסם את ההתראה של אחר.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { req, params, resetDb, makeProfile } from "./setup";
import { prisma } from "@/lib/prisma";
import { maybeAlertFailure, alertConfig, alertMessage, type AlertInput } from "@/lib/failureAlert";
import * as jobById from "@/app/api/extension/jobs/[id]/route";

let A: Awaited<ReturnType<typeof makeProfile>>;
let B: Awaited<ReturnType<typeof makeProfile>>;
const ON = { FAILURE_ALERTS: "on", FAILURE_ALERT_EMAILS: "boss@example.com" };
const input = (x: typeof A, status = "failed"): AlertInput => ({
  userId: x.user.id, businessId: x.profile.businessId, profileName: x.profile.name, campaignId: x.campaign.id,
  campaignTitle: x.campaign.title, groupName: "Group", status, error: "לא נמצא כפתור פרסום",
});

beforeEach(async () => {
  await resetDb();
  A = await makeProfile("a");
  B = await makeProfile("b");
});

describe("התראה על כישלון פרסום", () => {
  it("בלי הגדרה - כבויה ולא שולחת", async () => {
    const send = vi.fn();
    expect(await maybeAlertFailure(input(A), { env: {}, send })).toBe("disabled");
    expect(await maybeAlertFailure(input(A), { env: { FAILURE_ALERTS: "on" }, send })).toBe("disabled");
    expect(await maybeAlertFailure(input(A), { env: { FAILURE_ALERT_EMAILS: "x@y.com" }, send })).toBe("disabled");
    expect(send).not.toHaveBeenCalled();
  });

  it("פרסום שהצליח לא שולח התראה", async () => {
    const send = vi.fn();
    expect(await maybeAlertFailure(input(A, "published"), { env: ON, send })).toBe("not_failure");
    expect(send).not.toHaveBeenCalled();
  });

  it("מופעלת: שולחת פעם אחת, ובשעה הקרובה לא שוב לאותו פרופיל - אבל כן לפרופיל אחר", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    expect(await maybeAlertFailure(input(A), { env: ON, send })).toBe("sent");
    expect(await maybeAlertFailure(input(A), { env: ON, send })).toBe("throttled");
    expect(await maybeAlertFailure(input(B), { env: ON, send })).toBe("sent");
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0]).toEqual(["boss@example.com"]);
    expect(send.mock.calls[0][1]).toContain("Profile a");
    // אחרי שעה - שוב מותר
    expect(await maybeAlertFailure(input(A), { env: ON, send, now: new Date(Date.now() + 61 * 60000) })).toBe("sent");
  });

  it("שגיאה בשליחה לא זורקת", async () => {
    const send = vi.fn().mockRejectedValue(new Error("boom"));
    expect(await maybeAlertFailure(input(A), { env: ON, send })).toBe("error");
  });

  it("רשימת מיילים לא תקינה מסוננת, ותוכן ההודעה מוגן מ-HTML", () => {
    expect(alertConfig({ FAILURE_ALERTS: "on", FAILURE_ALERT_EMAILS: "bad, ok@x.co ," }).to).toEqual(["ok@x.co"]);
    expect(alertMessage({ ...input(A), campaignTitle: "<script>" }).html).not.toContain("<script>");
  });

  it("דיווח כישלון מהתוסף עובד גם כשההתראה כבויה (ולא נוצרת רשומת התראה)", async () => {
    const res = await jobById.POST(req(A.ext(`/api/extension/jobs/${A.post.id}`), { method: "POST", body: { status: "failed", error: "x" } }), params(A.post.id));
    expect(res.status).toBe(200);
    expect((await prisma.post.findUnique({ where: { id: A.post.id } }))!.status).toBe("failed");
    expect(await prisma.syncJob.count({ where: { type: "failure_alert" } })).toBe(0);
  });
});
