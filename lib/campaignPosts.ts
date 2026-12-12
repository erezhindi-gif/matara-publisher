import { prisma } from "@/lib/prisma";

// יוצר Post לכל קבוצה בקמפיין (מתבניות + קבוצות ישירות, ללא כפילויות) -
// נקרא גם ביצירת קמפיין (ברירת מחדל היום, בלי סוכן שכותב לבד) וגם במעבר
// ל-"approved" (זרימת האישור הישנה, נשמרת למקרה שיחזרו סוכנים בעתיד).
export async function createPostsForCampaign(campaignId: string) {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, include: { posts: true } });
  if (!campaign || campaign.posts.length > 0) return;

  const groupIds: string[] = (() => {
    try { return JSON.parse(campaign.groupIds || "[]"); } catch { return []; }
  })();
  const templateIds: string[] = (() => {
    try { return JSON.parse(campaign.templateIds || "[]"); } catch { return []; }
  })();

  // הפוסטים יוצאים מהפייסבוק של בעל הקמפיין - לכן רק קבוצות מהתבניות שלו (או תבניות
  // ישנות בלי בעלים). כלל אחד כאן מכסה יצירה, אישור, עריכה, קמפיין חוזר וה-API החיצוני.
  const ownerTemplate = campaign.userId ? { OR: [{ userId: campaign.userId }, { userId: null }] } : undefined;

  const groupsFromTemplates = templateIds.length > 0
    ? await prisma.group.findMany({ where: { templateId: { in: templateIds }, ...(ownerTemplate ? { template: ownerTemplate } : {}) } })
    : [];

  // קבוצות ישירות: קודם מהתבניות של בעל הקמפיין (שם הקבוצה כפי שהוא סנכרן אותה),
  // ורק מה שלא נמצא שם - מתבנית ישנה בלי בעלים. לא מתבנית של פרופיל אחר.
  const ownDirect = groupIds.length > 0 && campaign.userId
    ? await prisma.group.findMany({ where: { fbGroupId: { in: groupIds }, template: { userId: campaign.userId } } })
    : [];
  const ownIds = new Set(ownDirect.map((g) => g.fbGroupId));
  const missing = groupIds.filter((id) => !ownIds.has(id));
  const directGroups = [
    ...ownDirect,
    ...(missing.length > 0
      ? await prisma.group.findMany({ where: { fbGroupId: { in: missing }, ...(campaign.userId ? { template: { userId: null } } : {}) } })
      : []),
  ];

  const allGroups = [...groupsFromTemplates, ...directGroups];
  const seen = new Set<string>();
  const unique = allGroups.filter((g) => {
    if (seen.has(g.fbGroupId)) return false;
    seen.add(g.fbGroupId);
    return true;
  });

  if (unique.length > 0) {
    await prisma.post.createMany({
      data: unique.map((g) => ({
        campaignId,
        fbGroupId: g.fbGroupId,
        groupName: g.name,
        status: "pending",
      })),
      skipDuplicates: true,
    });
  }
}
