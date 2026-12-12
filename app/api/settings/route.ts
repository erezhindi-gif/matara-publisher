import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { requireUser, notFound } from "@/lib/session";

// קישורי קשר (וואטסאפ/מייל) שייכים לעסק. משתמש רגיל רואה ועורך רק את של העסק
// שלו; אדמין - הכל. עד עכשיו כל משתמש מחובר ראה את המספרים של כל העסקים ויכול
// היה למחוק קישור של עסק אחר (ומסך הקמפיין החדש השתמש בהם כגיבוי למילוי וואטסאפ).
export async function GET() {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const links = await prisma.contactLink.findMany({
    where: user.isAdmin ? {} : { businessId: user.businessId ?? "__none__" },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json(links);
}

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = await req.json();
  const businessId = user.isAdmin ? body.businessId : user.businessId;
  if (!businessId) return NextResponse.json({ error: "חסר עסק" }, { status: 400 });
  const link = await prisma.contactLink.create({
    data: {
      label: body.label,
      type: body.type,
      value: body.value,
      businessId,
      isDefault: body.isDefault || false,
    },
  });
  return NextResponse.json(link);
}

export async function DELETE(req: NextRequest) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const { id } = await req.json();
  const link = await prisma.contactLink.findUnique({ where: { id } });
  if (!link || (!user.isAdmin && link.businessId !== user.businessId)) return notFound();
  await prisma.contactLink.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
