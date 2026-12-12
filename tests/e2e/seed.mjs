// נתוני ניסיון לבדיקת הדפדפן (tests/e2e/profile-audit.cjs). רק למסד בדיקה מקומי - מוחק הכול!
// הרצה: DATABASE_URL=postgresql://postgres@localhost:54329/matara_test node tests/e2e/seed.mjs
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "")) { console.error("seed רץ רק מול מסד מקומי"); process.exit(1); }
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
const p = new PrismaClient();
await p.$executeRawUnsafe(`TRUNCATE "Post","Campaign","Group","GroupTemplate","SyncJob","Profile","User","ContactLink","ApiKey","Business" CASCADE`);
await p.business.create({ data: { id: "recruitment", name: "מטרה", type: "recruitment" } });
const pw = await bcrypt.hash("pass1234", 10);
const noa = await p.user.create({ data: { name: "נועה", email: "noa@t.local", password: pw, businessId: "recruitment" } });
const efrat = await p.user.create({ data: { name: "אפרת", email: "efrat@t.local", password: pw, businessId: "recruitment" } });
await p.user.create({ data: { name: "ארז", email: "admin@t.local", password: pw, role: "admin", businessId: "recruitment" } });
await p.profile.create({ data: { name: "א נועה", fbUsername: "noa", businessId: "recruitment", userId: noa.id, whatsappPhone: "0501111111", postsToday: 37, nextPostAt: new Date(Date.now() + 4 * 60000) } });
await p.profile.create({ data: { name: "ב אפרת", fbUsername: "efrat", businessId: "recruitment", userId: efrat.id, whatsappPhone: "0502222222", postsToday: 12, edgeProfile: JSON.stringify({ posting: { startHour: 8, endHour: 21, minGapMin: 10, maxGapMin: 20 } }) } });
await p.syncJob.create({ data: { userId: noa.id, businessId: "recruitment", type: "heartbeat", status: "done" } });
const hb = await p.syncJob.create({ data: { userId: efrat.id, businessId: "recruitment", type: "heartbeat", status: "done" } });
await p.$executeRawUnsafe(`UPDATE "SyncJob" SET "updatedAt" = now() - interval '3 hours' WHERE id = '${hb.id}'`);
await p.syncJob.create({ data: { userId: efrat.id, businessId: "recruitment", type: "healthcheck", status: "failed", error: JSON.stringify({ summary: "✗ כפתור 'פרסום' בתוך החלון - לא נמצא", steps: [] }) } });
for (const [u, tag] of [[noa, "noa"], [efrat, "efrat"]]) {
  const t = await p.groupTemplate.create({ data: { name: "דרושים מרכז - " + tag, businessId: "recruitment", userId: u.id } });
  for (let i = 1; i <= 4; i++) await p.group.create({ data: { fbGroupId: `g_${tag}_${i}`, name: `דרושים נתניה והשרון ${i}`, memberCount: i === 4 ? null : [55300, 8421, 1250000][i - 1], templateId: t.id } });
  const statuses = ["published", "published", "pending_admin", "failed"];
  for (const [k, title] of ["דרוש נהג משאית", "מזכירה למשרד עו\"ד", "מלצרים לאירועים"].entries()) {
    const c = await p.campaign.create({ data: { title, content: title + "\nמשרה מלאה, תנאים טובים", whatsappLink: "https://wa.me/972502222222", businessId: "recruitment", templateIds: JSON.stringify([t.id]), status: k === 2 ? "approved" : "done", userId: u.id, scheduledAt: new Date(Date.now() + (k - 1) * 86400000) } });
    await p.post.createMany({ data: statuses.map((s, i) => ({ campaignId: c.id, fbGroupId: `g_${tag}_${i + 1}`, groupName: `דרושים נתניה והשרון ${i + 1}`, status: k === 2 ? "pending" : s, publishedAt: s === "published" && k !== 2 ? new Date() : null, error: s === "failed" ? "לא נמצא כפתור פרסום" : null })) });
  }
}
// תרחישי לוח: (1) לנועה שני קמפיינים מחר באותה שעה - השני צריך לחכות בתור.
// (2) לאפרת מכסה 20 וקמפיין גדול מחרתיים - חלק גולש ליום הבא.
const tmr = new Date(Date.now() + 86400000); tmr.setHours(10, 0, 0, 0);
const noaT = await p.groupTemplate.findFirst({ where: { userId: noa.id } });
for (const [i, title] of ["סייעת לגן", "קופאית לסופר"].entries()) {
  const c = await p.campaign.create({ data: { title, content: title, businessId: "recruitment", templateIds: JSON.stringify([noaT.id]), status: "approved", userId: noa.id, scheduledAt: tmr, createdAt: new Date(Date.now() - (2 - i) * 3600000) } });
  await p.post.createMany({ data: Array.from({ length: 12 }, (_, j) => ({ campaignId: c.id, fbGroupId: `q_${i}_${j}`, groupName: `קבוצה ${j}`, status: "pending" })) });
}
await p.profile.updateMany({ where: { userId: efrat.id }, data: { dailyLimit: 20 } });
const efT = await p.groupTemplate.findFirst({ where: { userId: efrat.id } });
const d2 = new Date(Date.now() + 2 * 86400000); d2.setHours(9, 0, 0, 0);
const big = await p.campaign.create({ data: { title: "מחסנאי - 30 קבוצות", content: "מחסנאי", businessId: "recruitment", templateIds: JSON.stringify([efT.id]), status: "approved", userId: efrat.id, scheduledAt: d2 } });
await p.post.createMany({ data: Array.from({ length: 30 }, (_, j) => ({ campaignId: big.id, fbGroupId: `b_${j}`, groupName: `קבוצה ${j}`, status: "pending" })) });
// תמונות לכרטיסים (בדיקת תמונה קטנה בלוח)
const svg = (a, b) => "data:image/svg+xml;base64," + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="160" height="160" fill="url(#g)"/><circle cx="80" cy="70" r="30" fill="#fff"/></svg>`).toString("base64");
const imgs = [svg("#ec4899", "#6366f1"), svg("#10b981", "#3b82f6"), svg("#f59e0b", "#ef4444")];
const all = await p.campaign.findMany({ orderBy: { createdAt: "asc" } });
for (const [i, c] of all.entries()) if (i % 2 === 0) await p.campaign.update({ where: { id: c.id }, data: { imageUrls: [imgs[i % 3]] } });
// קמפיין שבוטל, לבדיקת צבע אפור ולשונית "הסתיימו"
const canc = await p.campaign.create({ data: { title: "קמפיין שבוטל", content: "בוטל", businessId: "recruitment", templateIds: JSON.stringify([noaT.id]), status: "approved", userId: noa.id, scheduledAt: new Date(Date.now() + 3 * 86400000), cancelledAt: new Date() } });
await p.post.createMany({ data: [0, 1].map((j) => ({ campaignId: canc.id, fbGroupId: `c_${j}`, groupName: `קבוצה ${j}`, status: "cancelled" })) });
console.log("seeded ui");
await p.$disconnect();
