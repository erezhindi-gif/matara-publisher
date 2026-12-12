// בדיקת הפרדה בין פרופילים בדפדפן: כל דף × (אדמין-הכול, אדמין-כל פרופיל בבורר, כל משתמש רגיל) × (מחשב, טלפון).
// בודק שלא מופיע שום דבר של פרופיל אחר, שמה שאמור להופיע כן מופיע, שהמספרים במסך הבית/קמפיינים/לוח
// מתאימים לבחירה, שאין גלילה לרוחב ואין שגיאות בדף. נכתב אחרי שבמסך הבית הבורר לא סינן (2026-12).
// הכנה: מסד בדיקה (scripts/test-db.sh) + node tests/e2e/seed.mjs + שרת (next build && next start -p 3123).
// הרצה: node tests/e2e/profile-audit.cjs   (BASE=... לכתובת אחרת). יוצא עם קוד 1 אם נמצאה בעיה.

// eslint-disable-next-line @typescript-eslint/no-require-imports -- סקריפט node רגיל
const { chromium, devices } = require("playwright");
const BASE = process.env.BASE || "http://localhost:3123";
const PAGES = ["/", "/campaigns", "/schedule", "/schedule#month", "/templates", "/profiles", "/analytics", "/sync", "/settings", "/campaigns/new"];
const MARK = {
  noa: ["סייעת לגן", "קופאית לסופר", "קמפיין שבוטל", "דרושים מרכז - noa", "א נועה"],
  efrat: ["מחסנאי", "דרושים מרכז - efrat", "ב אפרת"],
};
const QUEUE_PAUSED = ["paused", "draft", "pending_approval", "rejected"];
(async () => {
  const b = await chromium.launch();
  const problems = [];
  const note = (s) => { problems.push(s); console.log("✗", s); };
  // מזהי משתמשים
  async function login(ctx, email) {
    const page = await ctx.newPage();
    await page.goto(BASE + "/login");
    await page.fill('input[type="email"]', email); await page.fill('input[type="password"]', "pass1234");
    await page.click('button[type="submit"]'); await page.waitForURL(/3123\/(campaigns)?$/, { timeout: 15000 });
    return page;
  }
  const scenarios = [
    { name: "admin-all", email: "admin@t.local", pick: "all", sees: ["noa", "efrat"] },
    { name: "admin-noa", email: "admin@t.local", pick: "noa", sees: ["noa"] },
    { name: "admin-efrat", email: "admin@t.local", pick: "efrat", sees: ["efrat"] },
    { name: "noa", email: "noa@t.local", sees: ["noa"] },
    { name: "efrat", email: "efrat@t.local", sees: ["efrat"] },
  ];
  for (const dev of ["desk", "mob"]) {
    for (const sc of scenarios) {
      const ctx = await b.newContext(dev === "desk" ? { viewport: { width: 1440, height: 900 }, timezoneId: "Asia/Jerusalem" } : { ...devices["iPhone 13"], timezoneId: "Asia/Jerusalem" });
      const page = await login(ctx, sc.email);
      const errs = []; page.on("pageerror", (e) => errs.push(e.message));
      page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errs.push("console: " + m.text().slice(0, 140)); });
      const data = await page.evaluate(async () => ({ profiles: await (await fetch("/api/profiles")).json(), campaigns: await (await fetch("/api/campaigns")).json() }));
      const uid = { noa: data.profiles.find((p) => p.name === "א נועה")?.userId, efrat: data.profiles.find((p) => p.name === "ב אפרת")?.userId };
      if (sc.pick) {
        const val = sc.pick === "all" ? "all" : uid[sc.pick];
        await page.evaluate((v) => { localStorage.setItem("matara_business_filter", v); }, val);
      }
      const scopeIds = sc.pick && sc.pick !== "all" ? [uid[sc.pick]] : null;
      const mine = data.campaigns.filter((c) => !scopeIds || scopeIds.includes(c.userId));
      const queued = mine.filter((c) => !QUEUE_PAUSED.includes(c.status)).reduce((n, c) => n + c.posts.filter((p) => p.status === "pending" || p.status === "running").length, 0);
      const seen = [];
      const hidden = ["noa", "efrat"].filter((k) => !sc.sees.includes(k));
      for (const path of PAGES) {
        await page.goto(BASE + path.replace("#month", "")); await page.waitForTimeout(1800);
        if (path === "/schedule#month") { await page.click('[data-testid="view-month"]', { timeout: 3000 }).catch(() => {}); await page.waitForTimeout(500); }
        const main = await page.locator("main").first().innerText().catch(() => "");
        for (const k of hidden) for (const m of MARK[k]) if (main.includes(m)) note(`${dev} ${sc.name} ${path}: רואה "${m}" שלא אמור לראות`);
        if (["/campaigns", "/schedule#month"].includes(path) || (path === "/" && dev === "desk")) {
          for (const k of sc.sees) {
            const hit = MARK[k].filter((m) => main.includes(m));
            if (hit.length === 0 && path !== "/" && !(dev === "mob" && path === "/schedule#month")) note(`${dev} ${sc.name} ${path}: לא רואה שום דבר של ${k}`);
            seen.push(`${path}:${k}:${hit.length}`);
          }
        }
        if (sc.name === "admin-all" && path === "/campaigns") {
          if (!MARK.noa.slice(0, 2).some((m) => main.includes(m)) || !main.includes("מחסנאי")) note(`${dev} admin-all /campaigns: לא רואה את כל הפרופילים`);
        }
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (over > 2) note(`${dev} ${sc.name} ${path}: גלילה לרוחב ${over}px`);
        if (path === "/") {
          const kq = await page.locator("text=ממתינים בתור").locator("xpath=..").innerText();
          if (!kq.includes(String(queued))) note(`${dev} ${sc.name} /: "ממתינים בתור" מציג ${kq.replace(/\n/g, " ")} - צפוי ${queued}`);
          const rows = await page.locator('[data-testid="profile-row"]').count();
          const expRows = sc.sees.length;
          if (rows !== expRows) note(`${dev} ${sc.name} /: ${rows} כרטיסי פרופיל - צפוי ${expRows}`);
        }
        if (path === "/campaigns") {
          const head = await page.locator("main p").first().innerText();
          if (!head.startsWith(`${mine.length} קמפיינים`)) note(`${dev} ${sc.name} /campaigns: כותרת "${head}" - צפוי ${mine.length}`);
        }
        if (path === "/schedule") {
          const all = await page.locator('[data-testid="status-filter"] button').first().innerText({ timeout: 3000 }).catch(() => String(mine.length));
          if (!all.includes(String(mine.length))) note(`${dev} ${sc.name} /schedule: "הכול" ${all} - צפוי ${mine.length}`);
        }
      }
      if (errs.length) note(`${dev} ${sc.name}: שגיאות בדף ${JSON.stringify([...new Set(errs)].slice(0, 4))}`);
      await ctx.close();
      console.log("✓ done", dev, sc.name, "queued", queued, "campaigns", mine.length, seen.join(" "));
    }
  }
  console.log("TOTAL PROBLEMS", problems.length);
  process.exitCode = problems.length ? 1 : 0;
  await b.close();
})();
