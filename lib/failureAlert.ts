import { prisma } from "@/lib/prisma";

// התראה כשפרסום נכשל - נשלחת לבעל/ת הפרופיל עצמו, למייל שלו (החלטה של ארז, 2026-12):
// כל פרופיל מקבל רק על הכישלונות שלו, לעולם לא של פרופיל אחר.
// מתג כיבוי: FAILURE_ALERTS=off במשתני הסביבה ב-Vercel.
// וואטסאפ: אין במערכת חיבור לשליחת הודעות וואטסאפ (דורש ספק בתשלום), לכן כרגע רק מייל.
// הגנה מהצפה: לכל היותר התראה אחת לשעה לכל פרופיל (נרשם כ-SyncJob מסוג failure_alert).

export const ALERT_STATUSES = ["failed", "pending_limit"];
const THROTTLE_MS = 60 * 60 * 1000;

export type AlertInput = {
  toEmail: string | null; // המייל של בעל/ת הפרופיל
  userId: string; businessId: string; profileName: string; campaignId: string; campaignTitle: string;
  groupName: string; status: string; error: string | null;
};
export type AlertSender = (to: string[], subject: string, html: string) => Promise<void>;

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export function alertConfig(toEmail: string | null, env: Record<string, string | undefined> = process.env) {
  const to = toEmail && EMAIL_RE.test(toEmail.trim()) ? [toEmail.trim()] : [];
  return { enabled: env.FAILURE_ALERTS !== "off" && to.length > 0, to };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function alertMessage(a: AlertInput) {
  const why = a.status === "pending_limit" ? "פייסבוק הגבילה את החשבון זמנית" : (a.error || "סיבה לא ידועה");
  const subject = `⚠ פרסום נכשל - ${a.profileName}: ${a.campaignTitle}`;
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:560px">
<h2 style="margin:0 0 8px">פרסום נכשל</h2>
<p><b>פרופיל:</b> ${esc(a.profileName)}<br><b>קמפיין:</b> ${esc(a.campaignTitle)}<br><b>קבוצה:</b> ${esc(a.groupName)}<br><b>סיבה:</b> ${esc(why)}</p>
<p><a href="https://matara-publisher.vercel.app/campaigns/${a.campaignId}">לפתיחת הקמפיין</a></p>
<p style="color:#888;font-size:12px">נשלחת לכל היותר התראה אחת בשעה לכל פרופיל.</p></div>`;
  return { subject, html };
}

async function resendSender(to: string[], subject: string, html: string) {
  // בבדיקות אוטומטיות לעולם לא שולחים מייל אמיתי
  if (process.env.VITEST || process.env.NODE_ENV === "test") return;
  const { Resend } = await import("resend");
  await new Resend(process.env.RESEND_API_KEY).emails.send({ from: "מטרה Publisher <onboarding@resend.dev>", to, subject, html });
}

// מחזיר מה קרה - לבדיקות ולתיעוד. לעולם לא זורק: תקלה בהתראה לא תפיל את דיווח התוסף.
export async function maybeAlertFailure(a: AlertInput, opts: { env?: Record<string, string | undefined>; send?: AlertSender; now?: Date } = {}):
  Promise<"disabled" | "not_failure" | "throttled" | "sent" | "error"> {
  try {
    if (!ALERT_STATUSES.includes(a.status)) return "not_failure";
    const cfg = alertConfig(a.toEmail, opts.env);
    if (!cfg.enabled) return "disabled";
    const now = opts.now || new Date();
    const recent = await prisma.syncJob.findFirst({
      where: { userId: a.userId, type: "failure_alert", createdAt: { gte: new Date(now.getTime() - THROTTLE_MS) } },
    });
    if (recent) return "throttled";
    await prisma.syncJob.create({ data: { userId: a.userId, businessId: a.businessId, type: "failure_alert", status: "done", error: a.campaignId } });
    const { subject, html } = alertMessage(a);
    await (opts.send || resendSender)(cfg.to, subject, html);
    return "sent";
  } catch (e) {
    console.error("failure alert error:", e);
    return "error";
  }
}
