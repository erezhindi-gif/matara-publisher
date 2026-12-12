import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fullWaLink, isWhatsappUrl } from "@/lib/waShort";

// קישור קצר מפוסט בפייסבוק -> הקישור המלא לוואטסאפ (ראה lib/waShort.ts).
// פתוח לכולם (מי שלוחץ בפייסבוק לא מחובר למערכת), ומחזיר רק את הקישור שכבר מופיע בפוסט.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-z0-9]{10,40}$/i.test(id)) return new NextResponse("הקישור לא נמצא", { status: 404 });
  const c = await prisma.campaign.findUnique({ where: { id }, select: { whatsappLink: true, whatsappMessage: true } });
  if (!c?.whatsappLink || !isWhatsappUrl(c.whatsappLink)) return new NextResponse("הקישור לא נמצא", { status: 404 });
  return NextResponse.redirect(fullWaLink(c.whatsappLink, c.whatsappMessage), 302);
}
