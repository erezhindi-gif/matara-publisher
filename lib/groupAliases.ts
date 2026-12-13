import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

// זיכרון של כפילויות שאומתו ומוזגו בניקוי כפילויות: "הכתובת slug X היא אותה קבוצה
// כמו המספר Y". בלי הזיכרון הזה, הסנכרון הבא (שמוסיף בלבד) היה מחזיר את ה-slug
// כרשומה נפרדת, הספירה הייתה מתנפחת שוב, וניקוי של שעה היה צריך לרוץ מחדש.
// נשמר כשורת SyncJob מסוג "group_alias" (status=done) - בלי לשנות את מבנה מסד
// הנתונים, כמו heartbeat ו-failure_alert. תמיד לפי userId + templateId: כינוי של
// פרופיל אחד לא משפיע על הקבוצות של פרופיל אחר.
export const ALIAS_TYPE = "group_alias";

type AliasRecord = { templateId: string; alias: string; keep: string };

export async function rememberAlias(
  tx: Prisma.TransactionClient,
  rec: AliasRecord & { userId: string; businessId: string },
) {
  await tx.syncJob.create({
    data: {
      userId: rec.userId,
      businessId: rec.businessId,
      type: ALIAS_TYPE,
      status: "done",
      error: JSON.stringify({ templateId: rec.templateId, alias: rec.alias, keep: rec.keep }),
    },
  });
}

// מפה alias -> keep לתבנית אחת של משתמש אחד
export async function aliasesFor(userId: string, templateId: string): Promise<Map<string, string>> {
  const rows = await prisma.syncJob.findMany({
    where: { userId, type: ALIAS_TYPE },
    select: { error: true },
  });
  const out = new Map<string, string>();
  for (const r of rows) {
    try {
      const v = JSON.parse(r.error || "") as AliasRecord;
      if (v.templateId === templateId && v.alias && v.keep) out.set(v.alias, v.keep);
    } catch { /* שורה פגומה - מתעלמים */ }
  }
  return out;
}
