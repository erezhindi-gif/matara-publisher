// קישור וואטסאפ מקוצר: רק לפרופיל שהפעיל, רק לוואטסאפ, ובלי לגעת בפרופיל אחר.
import { describe, it, expect, beforeEach } from "vitest";
import { req, params, resetDb, makeProfile, loginAs } from "./setup";
import { prisma } from "@/lib/prisma";
import * as jobs from "@/app/api/extension/jobs/route";
import * as shortRoute from "@/app/w/[id]/route";
import { serializePosting, DEFAULT_POSTING, parsePosting, normalizePosting } from "@/lib/postingWindow";

const WA = "https://wa.me/972501111111";
const MSG = "היי, אשמח לפרטים על המשרה";

let A: Awaited<ReturnType<typeof makeProfile>>;
let B: Awaited<ReturnType<typeof makeProfile>>;
beforeEach(async () => {
  await resetDb();
  loginAs(null);
  A = await makeProfile("a");
  B = await makeProfile("b");
  for (const x of [A, B]) await prisma.campaign.update({ where: { id: x.campaign.id }, data: { whatsappLink: WA, whatsappMessage: MSG } });
});

describe("קישור וואטסאפ מקוצר", () => {
  it("כבוי כברירת מחדל - התוסף מקבל את הקישור המקורי", async () => {
    const j = await (await jobs.GET(req(A.ext("http://localhost/api/extension/jobs")))).json();
    expect(j.posts[0].campaign.whatsappLink).toBe(WA);
    expect(j.posts[0].campaign.whatsappMessage).toBe(MSG);
  });

  it("מופעל לפרופיל A - A מקבל קישור קצר, B (כבוי) מקבל את המקורי", async () => {
    await prisma.profile.update({ where: { id: A.profile.id }, data: { edgeProfile: serializePosting({ ...DEFAULT_POSTING, shortWaLink: true }) } });
    const ja = await (await jobs.GET(req(A.ext("http://localhost/api/extension/jobs")))).json();
    expect(ja.posts[0].campaign.whatsappLink).toBe(`http://localhost/w/${A.campaign.id}`);
    expect(ja.posts[0].campaign.whatsappMessage).toBeNull();
    const jb = await (await jobs.GET(req(B.ext("http://localhost/api/extension/jobs")))).json();
    expect(jb.posts[0].campaign.whatsappLink).toBe(WA);
    // ובמסד הנתונים הקמפיין לא השתנה
    expect((await prisma.campaign.findUnique({ where: { id: A.campaign.id } }))!.whatsappLink).toBe(WA);
  });

  it("הקישור הקצר מעביר לוואטסאפ עם ההודעה", async () => {
    const r = await shortRoute.GET(req(`http://localhost/w/${A.campaign.id}`), params(A.campaign.id));
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe(`${WA}?text=${encodeURIComponent(MSG)}`);
  });

  it("לא מעביר לאתר שאינו וואטסאפ, וקמפיין לא קיים = 404", async () => {
    await prisma.campaign.update({ where: { id: A.campaign.id }, data: { whatsappLink: "https://evil.example/x" } });
    expect((await shortRoute.GET(req(`http://localhost/w/${A.campaign.id}`), params(A.campaign.id))).status).toBe(404);
    expect((await shortRoute.GET(req("http://localhost/w/nosuchcampaign123"), params("nosuchcampaign123"))).status).toBe(404);
  });

  it("ההגדרה נשמרת ונקראת מחדש, וערך לא תקין = כבוי", () => {
    expect(parsePosting(serializePosting(normalizePosting({ ...DEFAULT_POSTING, shortWaLink: true }))).shortWaLink).toBe(true);
    expect(normalizePosting({ ...DEFAULT_POSTING, shortWaLink: "yes" as unknown as boolean }).shortWaLink).toBeUndefined();
  });
});
