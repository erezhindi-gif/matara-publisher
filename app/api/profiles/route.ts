import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import bcrypt from "bcryptjs";
import { lastSeenByUser } from "@/lib/extensionPulse";
import { parsePosting, normalizePosting, serializePosting } from "@/lib/postingWindow";

export async function GET() {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const profiles = await prisma.profile.findMany({
    where: user.isAdmin ? {} : { userId: user.id },
    include: { business: true },
    orderBy: { name: "asc" },
  });
  // מתי התוסף של כל פרופיל פנה לשרת לאחרונה - כדי לראות מיד מחשב כבוי / תוסף תקוע
  const seen = await lastSeenByUser(profiles.map(p => p.userId).filter((x): x is string => !!x));
  return NextResponse.json(profiles.map(p => ({ ...p, posting: parsePosting(p.edgeProfile), extensionLastSeenAt: p.userId ? seen[p.userId] || null : null })));
}

// הקמת פרופיל חדש - אין הגבלה על מספר הפרופילים. כל פרופיל = משתמש נפרד (כניסה משלו,
// טוקן תוסף משלו, פייסבוק משלו). 2026-12: קודם אפשר היה ליצור פרופיל בלי משתמש (לא יכול
// לפרסם בכלל), ואימייל קיים *דרס את הסיסמה* של המשתמש הקיים וקשר אליו פרופיל שני -
// שני פרופילים על אותו טוקן = פרסום מהפייסבוק הלא נכון.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  if (!auth.user.isAdmin) return NextResponse.json({ error: "רק מנהל יכול להוסיף פרופיל" }, { status: 403 });
  const body = await req.json();

  const name = String(body.name || "").trim();
  const fbUsername = String(body.fbUsername || "").trim();
  const workerEmail = String(body.workerEmail || "").trim().toLowerCase();
  const workerPassword = String(body.workerPassword || "");
  if (!name || !fbUsername) return NextResponse.json({ error: "חסר שם או שם משתמש פייסבוק" }, { status: 400 });
  if (!/^\S+@\S+\.\S+$/.test(workerEmail)) return NextResponse.json({ error: "חובה אימייל כניסה לפרופיל - בלעדיו הפרופיל לא יכול לפרסם" }, { status: 400 });
  if (workerPassword.length < 8) return NextResponse.json({ error: "סיסמה חייבת להיות לפחות 8 תווים" }, { status: 400 });
  const taken = await prisma.user.findFirst({ where: { email: { equals: workerEmail, mode: "insensitive" } } });
  if (taken) return NextResponse.json({ error: "האימייל הזה כבר משמש משתמש אחר - בחר אימייל אחר" }, { status: 409 });

  // עסק: קיים (בחירה מהרשימה) או חדש לפי שם. שם קיים (גם ברווחים/אותיות שונים) => אותו עסק,
  // כדי שלא ייווצר בטעות עסק כפול כמו "מטרה" ליד "מטרה - גיוס והשמה"
  let businessId: string | null = null;
  if (body.businessId) {
    const b = await prisma.business.findUnique({ where: { id: String(body.businessId) } });
    if (b) businessId = b.id;
  }
  if (!businessId && String(body.businessName || "").trim()) {
    const bname = String(body.businessName).trim();
    let business = await prisma.business.findFirst({ where: { name: { equals: bname, mode: "insensitive" } } });
    if (!business) {
      const slug = bname.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9\u0590-\u05FF-]/g, "");
      const exists = slug ? await prisma.business.findUnique({ where: { id: slug } }) : null;
      business = await prisma.business.create({
        data: { id: slug && !exists ? slug : `business-${Date.now()}`, name: bname, type: slug || "custom" },
      });
    }
    businessId = business.id;
  }
  if (!businessId) return NextResponse.json({ error: "חובה לבחור עסק או לכתוב שם עסק חדש" }, { status: 400 });

  const hashed = await bcrypt.hash(workerPassword, 10);
  const profile = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { name, email: workerEmail, password: hashed, role: "user", businessId },
    });
    return tx.profile.create({
      data: {
        name,
        fbUsername,
        businessId: businessId!,
        dailyLimit: Math.min(200, Math.max(1, parseInt(body.dailyLimit) || 150)),
        whatsappPhone: body.whatsappPhone || null,
        userId: user.id,
        ...(body.posting && typeof body.posting === "object" ? { edgeProfile: serializePosting(normalizePosting(body.posting)) } : {}),
      },
      include: { business: true },
    });
  });
  return NextResponse.json(profile);
}
