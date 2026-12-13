import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fullWaLink, isWhatsappUrl } from "@/lib/waShort";

// קישור קצר מפוסט בפייסבוק -> הקישור המלא לוואטסאפ (ראה lib/waShort.ts).
// פתוח לכולם (מי שלוחץ בפייסבוק לא מחובר למערכת), ומחזיר רק את הקישור שכבר מופיע בפוסט.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const notFound = () => new NextResponse("הקישור לא נמצא", { status: 404 });
  if (!/^[a-z0-9]{6,40}$/i.test(id)) return notFound();
  let c: { whatsappLink: string | null; whatsappMessage: string | null } | null;
  if (id.length >= 20) {
    // קישור ישן עם מזהה מלא
    c = await prisma.campaign.findUnique({ where: { id }, select: { whatsappLink: true, whatsappMessage: true } });
  } else {
    // קוד קצר = סוף מזהה הקמפיין. אם במקרה יש שניים עם אותו סוף - לא מנחשים
    const found = await prisma.campaign.findMany({ where: { id: { endsWith: id } }, select: { whatsappLink: true, whatsappMessage: true }, take: 2 });
    c = found.length === 1 ? found[0] : null;
  }
  if (!c?.whatsappLink || !isWhatsappUrl(c.whatsappLink)) return new NextResponse("הקישור לא נמצא", { status: 404 });
  return NextResponse.redirect(fullWaLink(c.whatsappLink, c.whatsappMessage), 302);
}
