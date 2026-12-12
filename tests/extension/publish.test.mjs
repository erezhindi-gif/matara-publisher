// בדיקות קצה-לקצה של publishPost() מול פייסבוק מדומה - כל בעיה שחזרה בעבר
// (תמונה שלא עולה, טקסט שלא נכנס, טאב תקוע, "הצליח" שלא פורסם) היא בדיקה כאן.
// הכלל: סטטוס "published" מותר רק אם הדף המדומה באמת קיבל את הפוסט.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHarness, makePost } from "./harness.mjs";

let h;
const USER = { name: "נועה מילנה", email: "noa@test.local" };

beforeAll(async () => { h = await createHarness(); });
afterAll(async () => { await h?.close(); });

async function run(scenario, opts = {}, token = "token_noa") {
  const post = makePost(scenario, opts);
  const before = h.recorded.length;
  await h.ext.publishPost(post, token, USER);
  const statuses = h.statusCalls(post.id);
  const final = statuses[statuses.length - 1]?.body || {};
  if (process.env.DEBUG_EXT) console.log(scenario, final.status, String(final.error).slice(0, 300));
  return { post, final, statuses, published: h.recorded.slice(before), calls: h.calls.filter((c) => c.path.endsWith(post.id)) };
}

describe("פרסום רגיל", () => {
  it("טקסט בלבד - מסומן published רק כשהפוסט באמת הגיע לקבוצה", async () => {
    const r = await run("ok");
    expect(r.final.status).toBe("published");
    expect(r.published).toHaveLength(1);
    expect(r.published[0].text).toContain("דרושה מזכירה");
  });

  it("עם תמונה - התמונה באמת מצורפת לפוסט", async () => {
    const r = await run("ok", { image: true });
    expect(r.final.status).toBe("published");
    expect(r.published[0].hasImage).toBe(true);
    expect(r.final.error).toContain("blob-preview בדיאלוג: כן");
  });

  it("קישור וואטסאפ נכנס כטקסט רגיל בתוך הפוסט", async () => {
    const r = await run("ok", { whatsapp: "https://wa.me/972501234567" });
    expect(r.final.status).toBe("published");
    expect(r.published[0].text).toContain("https://wa.me/972501234567");
  });

  it("טוקן של הפרופיל הנכון בכל קריאה לשרת", async () => {
    const r = await run("ok", {}, "token_efrat");
    expect(r.calls.length).toBeGreaterThan(0);
    expect(r.calls.every((c) => c.headers["x-api-token"] === "token_efrat" && !c.query.token)).toBe(true);
  });

  it("הטאב נסגר אחרי כל פרסום (לא נשאר תקוע)", async () => {
    expect(h.openTabs()).toBe(0);
  });
});

describe("טקסט שלא נכנס לתיבה", () => {
  it("תוכן שמתחיל בשורה קצרה וירידת שורה - לא נכשל ולא מוכנס פעמיים", async () => {
    const r = await run("ok", { content: "דרוש נהג\nמשרה מלאה באזור המרכז, תנאים טובים" });
    expect(r.final.status).toBe("published");
    expect(r.published).toHaveLength(1);
    expect(r.published[0].text.match(/דרוש נהג/g)).toHaveLength(1);
  });

  it("פוקוס שאבד ברינדור מחדש - ניסיון שני מצליח, והטקסט מופיע פעם אחת", async () => {
    const r = await run("textlost");
    expect(r.final.status).toBe("published");
    expect(r.published[0].text.match(/דרושה מזכירה/g)).toHaveLength(1);
  });

  it("הכנסה ראשונה נקטעה באמצע - השבר נמחק לפני הניסיון השני (אין טקסט כפול/שבור)", async () => {
    const r = await run("partialtext");
    expect(r.final.status).toBe("published");
    expect(r.published[0].text.trim()).toBe(r.post.campaign.content);
  });

  it("שינוי בפייסבוק (אין תיבת כתיבה) => failed עם סיבה ברורה, לא published", async () => {
    const r = await run("fbchanged");
    expect(r.final.status).toBe("failed");
    expect(r.published).toHaveLength(0);
  });
});

describe("תמונה שלא עולה", () => {
  it("התמונה לא הופיעה בחלון - לא מפרסמים בלעדיה", async () => {
    const r = await run("noimage", { image: true });
    expect(r.final.status).toBe("failed");
    expect(r.final.error).toContain("התמונה לא צורפה");
    expect(r.published).toHaveLength(0);
  });

  it("אין שדה קובץ בחלון - failed, לא published", async () => {
    const r = await run("nofileinput", { image: true });
    expect(r.final.status).toBe("failed");
    expect(r.published).toHaveLength(0);
  });
});

describe("'הצליח' שלא באמת פורסם", () => {
  it("הקליק לא עשה כלום והחלון נשאר פתוח => failed, והטאב נסגר למרות 'לעזוב את האתר?'", async () => {
    const dialogsBefore = h.dialogs.length;
    const r = await run("stuck");
    expect(r.final.status).toBe("failed");
    expect(r.published).toHaveLength(0);
    expect(h.dialogs.slice(dialogsBefore)).toContain("beforeunload"); // הדיאלוג באמת קפץ...
    expect(h.openTabs()).toBe(0);                                      // ...ונדחה אוטומטית
  });

  it("כפתור פרסום שנפתח רק אחרי השהייה (טעינת תצוגת קישור) - מחכים ולא לוחצים מוקדם", async () => {
    const r = await run("slowbtn", { whatsapp: "https://wa.me/972501234567" });
    expect(r.final.status).toBe("published");
    expect(r.published).toHaveLength(1);
  });

  it("כפתור 'שתף' של פוסט אחר בפיד לא נלחץ במקום 'פרסום'", async () => {
    const r = await run("sharefirst");
    expect(r.final.status).toBe("published");
    expect(r.published).toHaveLength(1);
  });

  it("כפתור הפרסום שינה שם => failed (לא נלחץ כפתור אחר)", async () => {
    const r = await run("fbchangedbtn");
    expect(r.final.status).toBe("failed");
    expect(r.published).toHaveLength(0);
  });
});

describe("פוסט כפול", () => {
  it("דיווח 'פורסם' נכשל פעמיים ברשת - מנסים שוב עד שמגיע לשרת", async () => {
    let fails = 2;
    h.setFailApi((c) => c.body?.status === "published" && fails-- > 0);
    const r = await run("ok");
    h.setFailApi(null);
    expect(r.published).toHaveLength(1);
    expect(r.final.status).toBe("published");
  });

  it("אותו פוסט חוזר מהשרת (אחרי שהדיווח אבד) - לא מפרסמים אותו שוב, רק מדווחים", async () => {
    h.setFailApi((c) => !!c.body?.status); // השרת לא שומע כלום על הסטטוס
    const post = makePost("ok");
    const before = h.recorded.length;
    await h.ext.publishPost(post, "token_noa", USER);
    h.setFailApi(null);
    expect(h.recorded.length - before).toBe(1);
    // 10 דקות אחר כך השרת מחזיר את הפוסט ל-pending ושולח אותו שוב
    await h.ext.publishPost(post, "token_noa", USER);
    expect(h.recorded.length - before).toBe(1); // לא פורסם פעם שנייה
    const st = h.statusCalls(post.id);
    expect(st[st.length - 1].body.status).toBe("published");
  });
});

describe("מצבים מיוחדים של קבוצה", () => {
  it("קבוצה מושהית", async () => {
    expect((await run("suspended")).final.status).toBe("group_suspended");
  });
  it("שאלון חברות", async () => {
    expect((await run("membership")).final.status).toBe("needs_membership_answer");
  });
  it("מגבלת פוסטים ממתינים", async () => {
    expect((await run("limit")).final.status).toBe("pending_limit");
  });
  it("ממתין לאישור מנהל", async () => {
    const r = await run("pendingadmin");
    expect(r.final.status).toBe("pending_admin");
  });
  it("הודעת 'ממתין' ישנה שכבר הייתה בדף לפני הפרסום לא הופכת פרסום רגיל ל-pending_admin", async () => {
    const r = await run("ok-pendingbanner");
    expect(r.published).toHaveLength(1);
    expect(r.final.status).toBe("published");
  });
  it("אחרי כל התרחישים - אין טאבים פתוחים", async () => {
    expect(h.openTabs()).toBe(0);
  });
});
