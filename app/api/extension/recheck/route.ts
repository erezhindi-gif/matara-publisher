import { prisma } from "@/lib/prisma";
import { validateApiToken, extToken, extDeviceId } from "@/lib/apiToken";
import { NextRequest, NextResponse } from "next/server";

// 2026-12-28: בדיקה חוזרת חד-פעמית אחרי עדכון התוסף (בלי פרסום).
// GET: פוסטים של המשתמש מ-7 הימים האחרונים שסטטוסם removed / pending_admin.
//   removed => התוסף רק בודק ומדווח (לא משנה סטטוס). pending_admin => בדיקת rejected אמיתית.
// POST: היומן של התוסף - נכתב ל-runtime log של השרת בלבד (לא ל-DB).
export async function GET(req: NextRequest) {
  const auth = await validateApiToken(extToken(req), extDeviceId(req));
  if ("error" in auth) return auth.error;
  // 7 ימים - כדי שעיכוב באישור החנות לא יוציא פוסטים מהחלון
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const posts = await prisma.post.findMany({
    where: { campaign: { userId: auth.user.id }, status: { in: ["removed", "pending_admin"] }, publishedAt: { gte: since } },
    select: { id: true, fbGroupId: true, status: true, campaign: { select: { content: true } } },
    orderBy: { publishedAt: "desc" },
    take: 40,
  });
  return NextResponse.json({ posts: posts.map((p) => ({ postId: p.id, groupId: p.fbGroupId, status: p.status, content: p.campaign.content })) });
}

export async function POST(req: NextRequest) {
  const auth = await validateApiToken(extToken(req), extDeviceId(req));
  if ("error" in auth) return auth.error;
  let body: unknown = null;
  try { body = await req.json(); } catch {}
  console.log("[recheck-log]", auth.user.id, JSON.stringify(body).slice(0, 8000));
  return NextResponse.json({ ok: true });
}
