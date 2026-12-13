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

const code = (id: string) => id.slice(-8);

describe("קישור וואטסאפ מקוצר", () => {
  it("פועל כברירת מחדל לכל הפרופילים - קוד קצר של 8 תווים, וכל פרופיל מקבל את הקמפיין שלו", async () => {
    const ja = await (await jobs.GET(req(A.ext("http://localhost/api/extension/jobs")))).json();
    const jb = await (await jobs.GET(req(B.ext("http://localhost/api/extension/jobs")))).json();
    expect(ja.posts[0].campaign.whatsappLink).toBe(`http://localhost/w/${code(A.campaign.id)}`);
    expect(jb.posts[0].campaign.whatsappLink).toBe(`http://localhost/w/${code(B.campaign.id)}`);
    expect(ja.posts[0].campaign.whatsappMessage).toBeNull();
    // במסד הנתונים הקמפיין לא השתנה
    expect((await prisma.campaign.findUnique({ where: { id: A.campaign.id } }))!.whatsappLink).toBe(WA);
  });

  it("פרופיל שכיבה את הקיצור מקבל את הקישור המקורי - והשני לא מושפע", async () => {
    await prisma.profile.update({ where: { id: A.profile.id }, data: { edgeProfile: serializePosting({ ...DEFAULT_POSTING, shortWaLink: false }) } });
    const ja = await (await jobs.GET(req(A.ext("http://localhost/api/extension/jobs")))).json();
    expect(ja.posts[0].campaign.whatsappLink).toBe(WA);
    expect(ja.posts[0].campaign.whatsappMessage).toBe(MSG);
    const jb = await (await jobs.GET(req(B.ext("http://localhost/api/extension/jobs")))).json();
    expect(jb.posts[0].campaign.whatsappLink).toBe(`http://localhost/w/${code(B.campaign.id)}`);
  });

  it("הקוד הקצר וגם הקישור הישן (מזהה מלא) מעבירים לוואטסאפ עם ההודעה של הקמפיין הנכון", async () => {
    await prisma.campaign.update({ where: { id: B.campaign.id }, data: { whatsappMessage: "הודעה של B" } });
    for (const id of [code(A.campaign.id), A.campaign.id]) {
      const r = await shortRoute.GET(req(`http://localhost/w/${id}`), params(id));
      expect(r.status).toBe(302);
      expect(r.headers.get("location")).toBe(`${WA}?text=${encodeURIComponent(MSG)}`);
    }
    const rb = await shortRoute.GET(req(`http://localhost/w/${code(B.campaign.id)}`), params(code(B.campaign.id)));
    expect(rb.headers.get("location")).toBe(`${WA}?text=${encodeURIComponent("הודעה של B")}`);
  });

  it("לא מעביר לאתר שאינו וואטסאפ, וקוד לא קיים / קצר מדי = 404", async () => {
    await prisma.campaign.update({ where: { id: A.campaign.id }, data: { whatsappLink: "https://evil.example/x" } });
    expect((await shortRoute.GET(req(`http://localhost/w/${code(A.campaign.id)}`), params(code(A.campaign.id)))).status).toBe(404);
    expect((await shortRoute.GET(req("http://localhost/w/nosuchcampaign123"), params("nosuchcampaign123"))).status).toBe(404);
    expect((await shortRoute.GET(req("http://localhost/w/zzzz9999"), params("zzzz9999"))).status).toBe(404);
    expect((await shortRoute.GET(req("http://localhost/w/ab"), params("ab"))).status).toBe(404);
  });

  it("ההגדרה נשמרת: רק false מפורש מכבה, כל השאר = פועל", () => {
    expect(parsePosting(serializePosting(normalizePosting({ ...DEFAULT_POSTING, shortWaLink: false }))).shortWaLink).toBe(false);
    expect(parsePosting(null).shortWaLink).toBe(true);
    expect(parsePosting("Default").shortWaLink).toBe(true);
    expect(normalizePosting({ startHour: 8, endHour: 20 }).shortWaLink).toBe(true);
  });
});
