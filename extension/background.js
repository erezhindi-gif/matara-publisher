const API_BASE = "https://matara-publisher.vercel.app";
// בדיקת עבודות פעם בדקה (היה 30 שניות + 3 בקשות בכל פעם = ~8,600 בקשות ביום לדפדפן,
// מה שכמעט מיצה את מכסת Vercel של כל הצוות). כשאין עבודות - מאטים ל-3 דקות.
// סנכרון קבוצות נבדק פעם ב-5 דקות. המרווח בין פוסטים ממילא 3-6 דקות, אז אין האטה בפרסום.
const POLL_INTERVAL_MINUTES = 1;
const IDLE_EVERY_N_TICKS = 3;   // במצב שקט: בדיקה כל 3 דקות
const SYNC_EVERY_N_TICKS = 5;   // סנכרון (מול שרת ישן שלא מחזיר syncPending): כל 5 דקות
const DEEP_IDLE_AFTER_TICKS = 20; // אחרי ~שעה בלי פוסטים: בדיקה כל 5 דקות
const DEEP_IDLE_EVERY_MIN = 5;
const SYNC_FALLBACK_MIN = 60;   // גם כשהשרת אומר שאין משימה - בדיקת גיבוי פעם בשעה
const MAX_SERVER_WAIT_SEC = 15 * 60;

// כל פנייה לשרת שלנו: הטוקן והמכשיר עוברים בכותרות ולא בכתובת (כתובת נשמרת ביומני השרת).
// מקבלת כתובת בצורה הישנה (?token=..&deviceId=..) ומעבירה אותם לכותרות.
function apiFetch(url, init = {}) {
  const u = new URL(url);
  const token = u.searchParams.get("token");
  const dev = u.searchParams.get("deviceId");
  u.searchParams.delete("token");
  u.searchParams.delete("deviceId");
  const headers = { ...(init.headers || {}) };
  if (token) headers["x-api-token"] = token;
  if (dev !== null) headers["x-device-id"] = dev;
  return fetch(u.toString(), { ...init, headers });
}


// צור deviceId יחודי לכל התקנה
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details?.reason === "update") await chrome.storage.local.set({ recheckPending: true });
  const { deviceId } = await chrome.storage.local.get("deviceId");
  if (!deviceId) {
    const id = "device_" + Math.random().toString(36).slice(2) + Date.now();
    await chrome.storage.local.set({ deviceId: id });
  }
  chrome.alarms.create("poll", { periodInMinutes: POLL_INTERVAL_MINUTES });
  autoLogin();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "poll") tick();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.url?.includes("matara-publisher.vercel.app")) {
    // לא בכל טעינת דף: אם יש טוקן - רענון לכל היותר פעם ב-10 דקות
    chrome.storage.local.get(["apiToken", "lastSiteLoginAt"]).then(({ apiToken, lastSiteLoginAt }) => {
      const now = Date.now();
      if (apiToken && now - (lastSiteLoginAt || 0) < 10 * 60 * 1000) return;
      chrome.storage.local.set({ lastSiteLoginAt: now });
      autoLogin();
    });
  }
});

// 2026-12, שני תיקונים:
// 1. בידוד: התוסף מחזיק טוקן של פרופיל אחד (נועה). אם מישהו אחר (למשל האדמין) נכנס
//    לאתר באותו דפדפן, עד עכשיו התוסף עבר בשקט לטוקן שלו - והיה מפרסם את הקמפיינים
//    שלו מחשבון הפייסבוק של נועה. עכשיו: נשארים עם הפרופיל הקיים ומסמנים התנגשות
//    (מוצג בחלונית התוסף). מעבר לפרופיל אחר רק אחרי שהטוקן הקיים נדחה (401) והוסר.
// 2. הקריאה ל-/api/extension/jobs כאן (רק כדי לקבל שם) *תפסה* פוסט ממתין וזרקה אותו -
//    הוא נשאר "running" 10 דקות. השם מגיע עכשיו מ-/api/extension/token עצמו.
async function autoLogin() {
  try {
    const res = await fetch(`${API_BASE}/api/extension/token`, { credentials: "include" });
    if (!res.ok) { await chrome.storage.local.remove(["apiToken", "userName", "userEmail", "identityConflict"]); return; }
    const { token, user } = await res.json();
    if (!token) return;
    const { apiToken, userEmail } = await chrome.storage.local.get(["apiToken", "userEmail"]);
    if (apiToken && userEmail && user?.email && user.email !== userEmail) {
      await chrome.storage.local.set({ identityConflict: { siteEmail: user.email, at: Date.now() } });
      return;
    }
    await chrome.storage.local.remove("identityConflict");
    if (apiToken !== token) await chrome.storage.local.set({ apiToken: token });
    if (user) await chrome.storage.local.set({ userName: user.name, userEmail: user.email });
  } catch {}
}

// מוריד תמונה מ-URL לקובץ זמני בדיסק - נדרש כי DOM.setFileInputFiles (CDP)
// מקבל רק path מקומי, לא Blob/URL. הורדה עוקפת גם CORS.
async function downloadToTempFile(url) {
  const downloadId = await new Promise((resolve, reject) => {
    chrome.downloads.download(
      { url, filename: `matara_tmp_${Date.now()}.jpg`, conflictAction: "uniquify", saveAs: false },
      (id) => (chrome.runtime.lastError || !id) ? reject(new Error(chrome.runtime.lastError?.message || "download failed")) : resolve(id)
    );
  });
  const filename = await new Promise((resolve, reject) => {
    const listener = (delta) => {
      if (delta.id !== downloadId) return;
      if (delta.state?.current === "complete") {
        chrome.downloads.onChanged.removeListener(listener);
        chrome.downloads.search({ id: downloadId }, (results) => resolve(results[0]?.filename));
      } else if (delta.state?.current === "interrupted") {
        chrome.downloads.onChanged.removeListener(listener);
        reject(new Error("download interrupted"));
      }
    };
    chrome.downloads.onChanged.addListener(listener);
    // ייתכן שההורדה כבר הושלמה לפני שהתחברנו למאזין
    chrome.downloads.search({ id: downloadId }, (results) => {
      if (results[0]?.state === "complete") {
        chrome.downloads.onChanged.removeListener(listener);
        resolve(results[0].filename);
      }
    });
  });
  return { downloadId, filename };
}

// עוטף chrome.debugger.sendCommand - קורא chrome.runtime.lastError בתוך ה-callback
// (חובה! אחרי await הערך כבר מתאפס ותמיד יראה "תקין" גם כשיש שגיאה)
function sendDebuggerCommand(tabId, method, params = {}) {
  return new Promise((resolve) => {
    chrome.debugger.sendCommand({ tabId }, method, params, (result) => {
      const err = chrome.runtime.lastError?.message || null;
      resolve({ result, err });
    });
  });
}

// נעילה נגד הרצות tick() חופפות. ה-alarm יורה כל 30 שניות, אבל publishPost()
// בודד לוקח בקלות 20-40+ שניות (המתנות מובנות) - בלי הנעילה הזו, tick() הבא
// יכול להתחיל בזמן שהקודם עדיין באמצע, ולפתוח כמה טאבים שמפרסמים במקביל
// מאותו חשבון פייסבוק - בדיוק הדפוס שגורם ל-FB לחסום/לחשוד בספאם.
let isTicking = false;

// 2026-12-10: זיהוי "ממתין לאישור מנהל" בעמוד הקבוצה. pending_admin לא זוהה אף פעם
// (0 מתוך 472) - ההודעה הקצרה נעלמת מהר או מנוסחת אחרת. לכן משווים גם את מספר
// הפוסטים הממתינים בבאנר של הקבוצה לפני הקליק ואחריו, ומחפשים את ההודעה בכל הדף.
async function readPendingState(tabId) {
  try {
    const r = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const body = document.body?.innerText || "";
        const low = body.toLowerCase();
        const LIMIT = ["הגעת למגבלה של תוכן בהמתנה", "מגבלה של תוכן בהמתנה", "reached the limit of pending", "pending content limit", "limit for pending"];
        const POST_PENDING = ["הפוסט שלך ממתין", "הפוסט שלך נשלח לאישור", "הפוסט שלך בהמתנה", "הבדיקה שלך בהמתנה", "your post is pending", "your post has been submitted"];
        const limitHit = LIMIT.find((h) => low.includes(h.toLowerCase())) || null;
        const postHit = POST_PENDING.find((h) => low.includes(h.toLowerCase())) || null;
        // "בהמתנה לאישור מנהל – 5 פוסטים" / "5 pending posts"
        const m = body.match(/בהמתנה לאישור[^\n\d]{0,40}(\d+)/) || body.match(/(\d+)\s*פוסטים?\s*(?:בהמתנה|ממתינים)/) || body.match(/(\d+)\s+pending posts?/i);
        return { count: m ? parseInt(m[1], 10) : null, limitHit, postHit };
      },
    });
    return r?.[0]?.result || {};
  } catch { return {}; }
}

async function tick() {
  if (isTicking) return;
  isTicking = true;
  try {
    // המונים נשמרים ב-storage: ה-service worker נסגר בין alarm ל-alarm ומשתנים בזיכרון מתאפסים
    const now = Date.now();
    const st = await chrome.storage.local.get(["idleTicks", "lastJobsAt", "lastSyncAt", "nextJobsAt", "syncPending", "lastLoginTryAt", "fbBlockedUntil"]);
    // פייסבוק הגבילה את החשבון - לא מבקשים פוסטים עד שעובר הזמן (ראה SPAM_BLOCK)
    if (st.fbBlockedUntil && now < st.fbBlockedUntil) return;
    let idleTicks = st.idleTicks || 0;
    // טוקן מתחדש ממילא כשנכנסים לאתר (onUpdated) - כאן רק אם חסר
    let { apiToken, deviceId } = await chrome.storage.local.get(["apiToken", "deviceId"]);
    // 2026-12: מחשב שלא מחובר לאתר קרא ל-token כל דקה ונכשל (1.8K פניות ב-12 שעות).
    // עכשיו: ניסיון פעם ב-30 דקות. כניסה לאתר (onUpdated) עדיין מחברת מיד.
    if (!apiToken && now - (st.lastLoginTryAt || 0) >= 30 * 60 * 1000) {
      await chrome.storage.local.set({ lastLoginTryAt: now });
      await autoLogin();
      ({ apiToken, deviceId } = await chrome.storage.local.get(["apiToken", "deviceId"]));
    }
    if (!apiToken) return;

    let hadPosts = idleTicks < 2; // במצב שקט (בלי פוסטים לאחרונה) מותר להריץ בדיקת תקינות
    try {
      // 2026-12 חיסכון בפניות ל-Vercel: כל פנייה = הפעלה של השרת (מכסה חינמית).
      // פעיל: כל דקה. שקט: כל 3 דקות. שקט יותר משעה: כל 5 דקות.
      // והשרת אומר מתי הפוסט הבא מותר (nextCheckSec) - לא שואלים לפני כן.
      const everyMin = idleTicks < 2 ? 1 : idleTicks >= DEEP_IDLE_AFTER_TICKS ? DEEP_IDLE_EVERY_MIN : IDLE_EVERY_N_TICKS;
      const checkJobs = now - (st.lastJobsAt || 0) >= everyMin * 60000 - 10000 && now >= (st.nextJobsAt || 0) - 10000;
      const jobsRes = checkJobs ? await apiFetch(`${API_BASE}/api/extension/jobs?token=${apiToken}&deviceId=${deviceId || ""}`) : null;
      if (jobsRes && jobsRes.status === 401) { await chrome.storage.local.remove(["apiToken", "userName", "userEmail"]); }
      let syncPending = st.syncPending; // undefined = שרת ישן שלא מדווח
      if (jobsRes && jobsRes.ok) {
        const data = await jobsRes.json();
        const { posts, user, profile } = data;
        const wait = typeof data.nextCheckSec === "number" ? Math.min(MAX_SERVER_WAIT_SEC, Math.max(0, data.nextCheckSec)) : null;
        hadPosts = !!(posts && posts.length > 0) || wait !== null; // בדיקת תקינות רק כשבאמת אין פוסטים בתור
        // יש פוסטים, או שהשרת אמר "הפוסט הבא בעוד X" => לא שקט (הפרסום ממשיך בקצב השרת)
        idleTicks = hadPosts ? 0 : idleTicks + 1;
        syncPending = typeof data.syncPending === "boolean" ? data.syncPending : undefined;
        await chrome.storage.local.set({ idleTicks, lastJobsAt: now, nextJobsAt: wait !== null ? now + wait * 1000 : 0, syncPending: syncPending ?? null });
        if (profile && profile.remaining <= 0) {
          console.log(`[רמזור] מכסה יומית מוצתה (${profile.postsToday}/${profile.dailyLimit}) - לא מקבלים עבודות חדשות`);
        }
        if (posts && posts.length > 0) {
          for (const post of posts) {
            const { fbBlockedUntil } = await chrome.storage.local.get("fbBlockedUntil");
            if (fbBlockedUntil && Date.now() < fbBlockedUntil) break; // הוגבל באמצע הסיבוב - לא ממשיכים
            await publishWithWatchdog(post, apiToken, user);
            // עיכוב אקראי 20-60 שניות בין פרסומים לאותו פרופיל - לא מרווח קבוע.
            // (היה 2-5 דקות - קוצר כי תבנית של 60 קבוצות הייתה לוקחת 3-4 שעות)
            const delayMs = (20 + Math.random() * 40) * 1000;
            await sleep(delayMs);
          }
        }
      }

      // סנכרון/בדיקה מהדשבורד: השרת מדווח ב-/jobs אם מחכה משימה (syncPending), אז פונים
      // ל-/sync רק כשיש משימה (+ גיבוי פעם בשעה). מול שרת ישן: כל 5 דקות כמו קודם.
      const syncEveryMin = syncPending === undefined || syncPending === null ? SYNC_EVERY_N_TICKS : SYNC_FALLBACK_MIN;
      const syncDue = syncPending === true || now - (st.lastSyncAt || 0) >= syncEveryMin * 60000 - 10000;
      if (syncDue) {
        await chrome.storage.local.set({ lastSyncAt: now, syncPending: false });
        const syncRes = await apiFetch(`${API_BASE}/api/extension/sync?token=${apiToken}&deviceId=${deviceId || ""}&caps=health,members`);
        if (syncRes.ok) {
          const { job, user: syncUser } = await syncRes.json();
          if (job && job.type === "dedup") await mergeDuplicateGroups(job, apiToken, deviceId, syncUser);
          else if (job && job.type === "members") await fetchMemberCounts(job, apiToken, deviceId, syncUser);
          else if (job && job.type === "healthcheck") { await chrome.storage.local.set({ lastHealthAt: Date.now() }); await runHealthCheck(apiToken, deviceId, job); }
          else if (job) await syncGroups(job, apiToken, deviceId, syncUser);
        }
      }

      // בדיקת הסרה של פוסטים שפורסמו (removed) - לא משנה קצב/מכסה ולא מפרסמת מחדש
      await runRemovedChecks(apiToken);
      await runOneTimeRecheck(apiToken, deviceId);

      // בדיקת תקינות יומית - רק כשאין פוסטים בתור (לא מעכבת פרסום)
      const { lastHealthAt = 0 } = await chrome.storage.local.get("lastHealthAt");
      if (!hadPosts && Date.now() - lastHealthAt >= HEALTH_EVERY_MS) {
        await chrome.storage.local.set({ lastHealthAt: Date.now() });
        await runHealthCheck(apiToken, deviceId, null);
      }
    } catch (err) {
      console.error("שגיאה:", err);
    }
  } finally {
    isTicking = false;
  }
}

// מגן משותף נגד דיאלוג "האם לעזוב את האתר?" (beforeunload) שפייסבוק לפעמים
// מציגה כש-JS מנווט/סוגר טאב - בלי לדחות אותו מיד, הדיאלוג נשאר תקוע וממתין
// לקלט אנושי, מה שתופס את הטאב פתוח לצמיתות. במקור תוקן רק ב-publishPost()
// (v2.4x) - ולא הופץ ל-syncGroups()/mergeDuplicateGroups(), שגם הן פותחות
// טאב פייסבוק וסוגרות אותו בעצמן. דווח בפועל 2026-07-09: טאבים לא נסגרים
// אחרי סנכרון/ניקוי כפילויות. אוחד לפונקציה משותפת - כל זרימה שפותחת טאב
// פייסבוק חייבת להשתמש בזה, לא להעתיק את ההגנה מקומית.
// דורש chrome.debugger מחובר לטאב לפני הקריאה (רק ה-CDP יכול לדחות דיאלוג נטיבי).
async function attachDialogAutoAccept(tabId) {
  const listener = (source, method) => {
    if (source.tabId !== tabId) return;
    if (method === "Page.javascriptDialogOpening") {
      chrome.debugger.sendCommand({ tabId }, "Page.handleJavaScriptDialog", { accept: true });
    }
  };
  chrome.debugger.onEvent.addListener(listener);
  await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Page.enable", {}, resolve));
  return listener;
}

function detachDialogAutoAccept(listener) {
  if (listener) { try { chrome.debugger.onEvent.removeListener(listener); } catch {} }
}

// 2026-12 מגן תקיעות: אם פקודה לכרום/פייסבוק לא חוזרת אף פעם (קורה - callback שלא נקרא),
// publishPost נתקע לנצח, ה-keepAlive שלו מחזיק את התוסף ער, ו-tick לא רץ יותר =
// הפרופיל מפסיק לפרסם בלי שום שגיאה. עכשיו: אחרי 8 דקות סוגרים את הטאב וממשיכים.
// (פרסום רגיל לוקח 1-3 דקות. השרת מחזיר פוסט "תקוע" לתור רק אחרי 10 דקות.)
const PUBLISH_TIMEOUT_MS = globalThis.__PUBLISH_TIMEOUT_MS || 8 * 60 * 1000; // (הבדיקות מקצרות)
let activeRun = null; // { postId, tabId, keepAlive } של הפרסום שרץ עכשיו

async function publishWithWatchdog(post, token, user) {
  let timer;
  const timedOut = new Promise((resolve) => { timer = setTimeout(() => resolve("timeout"), PUBLISH_TIMEOUT_MS); });
  const result = await Promise.race([publishPost(post, token, user).then(() => "done", () => "done"), timedOut]);
  clearTimeout(timer);
  if (result !== "timeout") return;
  const run = activeRun?.postId === post.id ? activeRun : null;
  activeRun = null;
  if (run) {
    clearInterval(run.keepAlive);
    try { chrome.debugger.detach({ tabId: run.tabId }, () => void chrome.runtime.lastError); } catch {}
    try { chrome.tabs.remove(run.tabId, () => void chrome.runtime.lastError); } catch {}
  }
  // אם הפוסט כבר דווח כפורסם (התקיעה הייתה בניקוי שאחרי) - לא דורסים.
  // "failed" ולא חזרה לתור: לא ידוע אם הקליק על "פרסם" כבר קרה, ופוסט כפול גרוע יותר.
  if (!(await recentlyDone(post.id))) {
    await updatePostStatus(post.id, "failed", "נתקע יותר מ-8 דקות - הטאב נסגר והתוסף המשיך. לא בטוח אם הפוסט יצא - כדאי לבדוק בקבוצה", token);
  }
}

async function publishPost(post, token, expectedUser) {
  const already = await recentlyDone(post.id);
  if (already) {
    await updatePostStatus(post.id, already.status, `${already.error || ""} | דיווח חוזר - הפוסט כבר יצא ולא פורסם שוב`.replace(/^ \| /, ""), token);
    return;
  }
  const url = `https://www.facebook.com/groups/${post.fbGroupId}`;
  let tabId = null;
  let success = false;
  let pendingBefore = null;
  let publishError = null;
  let dialogListener = null; // מוצהר כאן (לא בתוך try) כדי שה-finally יוכל להסיר אותו

  // Keepalive ל-service worker: ריצת פרסום בודדת לוקחת 30-60+ שניות עם הרבה
  // sleep() (setTimeout רגיל) - Chrome MV3 הורג service workers שלא "פעילים"
  // כ-30 שניות, גם באמצע Promise שעדיין ממתין. setTimeout לא נחשב פעילות.
  // קריאת API טריוויאלית (chrome.storage) כל 20 שניות מאפסת את טיימר ה-idle
  // ומונעת את זה. בלי זה - הרצה נהרגת בשקט: אין שגיאה, אין טאב, "לא קורה כלום".
  const keepAlive = setInterval(() => { chrome.storage.local.get("deviceId", () => {}); }, 20000);
  try {
    const tab = await new Promise((resolve) => chrome.tabs.create({ url, active: true }, resolve));
    tabId = tab.id;
    activeRun = { postId: post.id, tabId, keepAlive };
    await sleep(7000);

    await new Promise((resolve) => chrome.debugger.attach({ tabId }, "1.3", resolve));
    await updatePostNote(post.id, `v${chrome.runtime.getManifest().version} - debugger attached`, token);

    dialogListener = await attachDialogAutoAccept(tabId);

    // בדיקה מוקדמת: קבוצה מושהית ע"י מנהל (לא באג - החלטה של מנהלי הקבוצה,
    // כמו שאלון חברות). מוצג כבאנר בראש דף הקבוצה, עוד לפני פתיחת תיבת
    // הכתיבה - עוצרים כאן כדי לא לבזבז זמן על תמונה/טקסט לקבוצה שחסומה ממילא.
    const suspendedCheck = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => document.body?.innerText?.includes("הקבוצה מושהית") || document.body?.innerText?.includes("Group paused"),
    });
    // מספר חברים בקבוצה - כבר נמצאים בעמוד הקבוצה, אז זה בחינם (בלי ביקור נוסף
    // בפייסבוק). נשלח לשרת יחד עם הסטטוס ומוצג ליד שם הקבוצה. לא מצליח => null, לא חוסם.
    try {
      const mc = await chrome.scripting.executeScript({ target: { tabId }, func: pageMemberCount });
      runMemberCount = { postId: post.id, count: parseMemberCount(mc?.[0]?.result) };
    } catch { runMemberCount = null; }

    if (suspendedCheck?.[0]?.result) {
      await updatePostStatus(post.id, "group_suspended", "🛑 הקבוצה מושהית ע\"י מנהל - לא ניתן לפרסם", token);
      return;
    }

    // 1. פתח תיבת כתיבה
    await chrome.scripting.executeScript({ target: { tabId }, func: pageOpenComposer });
    await sleep(3000);

    // בדיקת בטיחות: מי מחובר לפייסבוק בפועל, לעומת מי אמור להיות מחובר.
    // הוחזר להתרעה בלבד ב-2026-07-05 (בפעם השנייה) - הניסיון "גרסה 2" (חיפוש
    // img[alt] בתוך הדיאלוג) תפס בטעות אלמנט img עם alt="קבוצה ציבורית" (תג
    // הפרטיות של הקבוצה, לא תמונת הפרופיל) וחסם 0/3 פרסומים תקינים. זו הפעם
    // השנייה שניסיון "לתקן את הסלקטור" בלי ראייה חיה על ה-DOM האמיתי נכשל
    // באופן שונה. לא לנסות שוב לחסימה קשיחה בלי לבדוק בפועל מול Facebook
    // (למשל דרך browser tooling חי) אילו img/alt קיימים בדיאלוג בפועל.
    if (expectedUser?.name) {
      const identityCheck = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
          if (!dialog) return null;
          const GENERIC_ALTS = ["תמונת פרופיל", "profile picture", "profile photo", "avatar", "קבוצה ציבורית", "קבוצה פרטית", "public group", "private group"];
          const avatarImgs = Array.from(dialog.querySelectorAll('img[alt]'));
          const candidate = avatarImgs.map(img => img.getAttribute('alt')?.trim()).find(alt => {
            if (!alt) return false;
            if (GENERIC_ALTS.some(g => alt.toLowerCase().includes(g.toLowerCase()))) return false;
            const words = alt.split(/\s+/);
            return words.length >= 2 && words.length <= 4 && /^[֐-׿a-zA-Z\s'’-]+$/.test(alt);
          });
          return candidate || null;
        },
      });
      const detectedIdentity = identityCheck?.[0]?.result;
      const nameMatches = detectedIdentity && detectedIdentity.includes(expectedUser.name.split(' ')[0]);
      if (detectedIdentity && !nameMatches) {
        await updatePostNote(post.id, `אזהרת זהות (לא חוסם): צפוי "${expectedUser.name}" אך זוהה "${detectedIdentity}"`, token);
      }
    }

    // 2. תמונה - הורדה לדיסק זמנית + הזרקה דרך CDP DOM.setFileInputFiles
    // חשוב: לא לוחצים על כפתור "העלאה ממחשב" - זה פותח בורר קבצים של מערכת ההפעלה
    // וחוסם את כל התהליך. setFileInputFiles מזריק ישירות ל-input בלי לפתוח כלום.
    let imageDiagnostics = ""; // נשמר גם אם הפרסום מצליח - סטטוס "published" מוחק את שדה error
    let imageAttached = false;
    if (post.campaign.imageUrls?.length > 0) {
      let tempDownloadId = null;
      try {
        const imageUrl = post.campaign.imageUrls[0];
        const { downloadId, filename } = await downloadToTempFile(imageUrl);
        tempDownloadId = downloadId;
        if (!filename) throw new Error("הורדה נכשלה - אין filename");
        imageDiagnostics += `הורדה: OK (${filename.split(/[\\/]/).pop()}) | `;

        const domEnable = await sendDebuggerCommand(tabId, "DOM.enable");
        if (domEnable.err) imageDiagnostics += `DOM.enable שגיאה: ${domEnable.err} | `;
        await sendDebuggerCommand(tabId, "Runtime.enable");
        await sendDebuggerCommand(tabId, "DOM.getDocument", { depth: -1, pierce: true }); // מפעיל מעקב DOM, נדרש לפני requestNode

        // מוצאים את ה-nodeId של הדיאלוג הפתוח (תיבת הכתיבה) דרך Runtime.evaluate
        // (מחזיר objectId) ואז DOM.requestNode - כדי לחפש file input *בתוכו בלבד*.
        // בדף פייסבוק יש כמה input[type=file] נסתרים (תמונת פרופיל, תמונת קבוצה
        // וכו') - querySelector גלובלי על כל המסמך עלול לתפוס את הלא-נכון.
        const evalDialog = await sendDebuggerCommand(tabId, "Runtime.evaluate", {
          expression: `(function(){
            const d = Array.from(document.querySelectorAll('[role="dialog"],[aria-modal="true"]'))
              .find(x => x.querySelector('[role="textbox"]'));
            return d || document.body;
          })()`,
          returnByValue: false,
        });
        const dialogObjectId = evalDialog.result?.result?.objectId;
        if (evalDialog.err) imageDiagnostics += `Runtime.evaluate שגיאה: ${evalDialog.err} | `;

        let dialogNodeId = null;
        if (dialogObjectId) {
          const reqNode = await sendDebuggerCommand(tabId, "DOM.requestNode", { objectId: dialogObjectId });
          dialogNodeId = reqNode.result?.nodeId || null;
          if (!dialogNodeId && reqNode.err) imageDiagnostics += `requestNode שגיאה: ${reqNode.err} | `;
        }

        let nodeId = null;
        if (dialogNodeId) {
          const q = await sendDebuggerCommand(tabId, "DOM.querySelector", { nodeId: dialogNodeId, selector: 'input[type="file"]' });
          nodeId = q.result?.nodeId || null;
          if (!nodeId && q.err) imageDiagnostics += `querySelector שגיאה: ${q.err} | `;
        }

        if (!nodeId) {
          imageDiagnostics += "לא נמצא file input בתוך הדיאלוג";
        } else {
          // 2026-12-28: חוזרים ל-setFileInputFiles כדרך הראשית - העלאת קובץ "אמיתית" כמו
          // משתמש. ההדבקה יוצרת אירוע isTrusted=false וייתכן שפייסבוק מזהה אותו. עובד רק אם
          // בתוסף מופעל "אפשר גישה לכתובות URL של קבצים"; אחרת "Not allowed" וממשיכים להדבקה.
          // אין גישה לקבצים (ברירת המחדל בהתקנה מהחנות) => לא מנסים בכלל, ישר להדבקה
          const fileAccess = await new Promise((r) => { try { chrome.extension.isAllowedFileSchemeAccess(r); } catch { r(false); } });
          const setFiles = fileAccess
            ? await sendDebuggerCommand(tabId, "DOM.setFileInputFiles", { files: [filename], nodeId })
            : { err: "no-file-access" };
          imageDiagnostics += !fileAccess ? "אין גישה לקבצים - הדבקה" : setFiles.err ? `setFileInputFiles שגיאה: ${setFiles.err}` : "setFileInputFiles: OK";

          // 2026-11-22: בהתקנה מהחנות אין לתוסף "גישה לכתובות קבצים" כברירת מחדל,
          // ו-setFileInputFiles נכשל ב-"Not allowed" (שלושה פוסטים של שני AI יצאו בלי
          // תמונה). גיבוי בלי קובץ מקומי: מורידים את התמונה כאן (שרת התמונות מחזיר
          // Access-Control-Allow-Origin: *), ובונים File + DataTransfer בתוך הדף.
          // 2026-12-18: ניסיון ראשון בלי file input - "הדבקה" של התמונה לתיבת הכתיבה
          // (כמו Ctrl+V). פייסבוק מעלה תמונה מודבקת במסלול הרגיל שלה, בעוד ש-files
          // שהוצבו ידנית ב-input לפעמים מציגים תצוגה מקדימה בלי שההעלאה לשרת מתבצעת.
          let pasted = false;
          if (setFiles.err) {
            try {
              const { b64, mime, ext } = await fetchImageB64(imageUrl);
              const pr = await chrome.scripting.executeScript({
                target: { tabId },
                args: [b64, mime, `image.${ext}`],
                func: pagePasteImage,
              });
              const pres = pr?.[0]?.result || "אין תשובה";
              imageDiagnostics += ` | הדבקה: ${pres}`;
              if (pres === "OK") {
                await sleep(4000);
                const v = await chrome.scripting.executeScript({ target: { tabId }, func: pageDialogHasBlobImage });
                pasted = !!v?.[0]?.result;
                imageDiagnostics += ` (${pasted ? "נקלטה" : "לא נקלטה"})`;
              }
            } catch (e) {
              imageDiagnostics += ` | הדבקה שגיאה: ${e.message}`;
            }
          }
          if (setFiles.err && !pasted) {
            try {
              const resp = await fetch(imageUrl);
              if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
              const mime = resp.headers.get("content-type") || "image/jpeg";
              const bytes = new Uint8Array(await resp.arrayBuffer());
              let bin = "";
              for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
              const b64 = btoa(bin);
              const ext = (mime.split("/")[1] || "jpg").replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "");
              const dt = await chrome.scripting.executeScript({
                target: { tabId },
                args: [b64, mime, `image.${ext}`],
                func: (data, type, name) => {
                  const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
                  const input = dialog?.querySelector('input[type="file"]');
                  if (dialog?.querySelector('img[src^="blob:"]')) return "כבר יש תמונה (מההדבקה)";
                  if (!input) return "אין file input בדיאלוג";
                  const raw = atob(data);
                  const arr = new Uint8Array(raw.length);
                  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
                  const file = new File([arr], name, { type });
                  const transfer = new DataTransfer();
                  transfer.items.add(file);
                  input.files = transfer.files;
                  input.dispatchEvent(new Event("input", { bubbles: true }));
                  input.dispatchEvent(new Event("change", { bubbles: true }));
                  return "OK";
                },
              });
              imageDiagnostics += ` | DataTransfer: ${dt?.[0]?.result || "אין תשובה"}`;
            } catch (e) {
              imageDiagnostics += ` | DataTransfer שגיאה: ${e.message}`;
            }
          }
          await sleep(5000); // המתן לפייסבוק לעבד את התמונה

          // אימות: img[src^="blob:"] הוא סימן אמין (URL מקומי שנוצר ברגע ההעלאה) -
          // לא scontent (זה יתפוס גם תמונת פרופיל קיימת - false positive)
          const verify = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
              const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
              return !!dialog?.querySelector('img[src^="blob:"]');
            },
          });
          imageAttached = !!verify?.[0]?.result;
          imageDiagnostics += ` | blob-preview בדיאלוג: ${imageAttached ? "כן" : "לא"}`;
          // מחכים שההעלאה לשרת של פייסבוק תסתיים (פס התקדמות בחלון) - עד 30 שניות
          if (imageAttached) {
            let waited = 0;
            for (; waited < 30; waited += 2) {
              const pb = await chrome.scripting.executeScript({ target: { tabId }, func: pageDialogUploading });
              if (!pb?.[0]?.result) break;
              await sleep(2000);
            }
            imageDiagnostics += ` | המתנה להעלאה: ${waited}ש'`;
          }
        }
      } catch (e) {
        imageDiagnostics += `חריגה: ${e.message}`;
      } finally {
        if (tempDownloadId != null) {
          try { chrome.downloads.removeFile(tempDownloadId, () => {}); } catch {}
          try { chrome.downloads.erase({ id: tempDownloadId }); } catch {}
        }
      }
      await updatePostNote(post.id, `תמונה: ${imageDiagnostics}`, token);

      // בקמפיין עם תמונה - לא מפרסמים בלעדיה. עדיף פוסט שלא יצא מפוסט חסר.
      if (!imageAttached) {
        await updatePostStatus(post.id, "failed", `התמונה לא צורפה - הפוסט לא פורסם | ${imageDiagnostics}`, token);
        return; // finally סוגר את הטאב
      }
    }

    // 2026-12-18: חלונות צ'אט של מסנג'ר (בקשות הודעה מדפים זרים) קופצים באמצע
    // ומכשילים את הפרסום. סוגרים אותם - רק "סגירה", אף פעם לא "אישור".
    try { await chrome.scripting.executeScript({ target: { tabId }, func: pageCloseChats }); } catch {}

    // 3. פוקוס על textbox בדיאלוג (אחרי re-render - תיבה חדשה וריקה)
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]')) || document.querySelector('[role="dialog"]') || document.querySelector('[aria-modal="true"]');
        const box = dialog?.querySelector('[role="textbox"][contenteditable="true"]');
        if (box) { box.click(); box.focus(); }
      },
    });
    await sleep(600);

    // 4. הכנס טקסט מלא - תוכן + WhatsApp + email - אחרי ה-re-render, לתיבה נקייה
    // הקישור מוכנס כטקסט רגיל בתוך התוכן - פייסבוק הופך אותו אוטומטית לקישור
    // כחול לחיץ. לא מנסים ליצור/להסיר כרטיס תצוגה מקדימה - זה גרם לבעיות
    // (קליק על אלמנט לא נכון, טעינה חלקית) בלי תועלת אמיתית.
    let fullText = post.campaign.content;
    if (post.campaign.whatsappLink) {
      // 2026-09: whatsappMessage נכתב בטופס אבל מעולם לא הגיע לפוסט בפועל -
      // ה-API (jobs/route.ts) לא בחר את השדה מה-DB, וגם כאן הוא לא נבנה
      // לתוך ה-URL. wa.me תומך בהודעה מוכנה מראש דרך ?text=<מקודד>.
      const waLink = post.campaign.whatsappMessage
        ? `${post.campaign.whatsappLink}?text=${encodeURIComponent(post.campaign.whatsappMessage)}`
        : post.campaign.whatsappLink;
      fullText += `\n\n📱 ליצירת קשר בוואטסאפ: ${waLink}`;
    }
    if (post.campaign.emailLink)    fullText += `\n✉️ שלח קו"ח: ${post.campaign.emailLink}`;

    // ממצא 2026-07-05: בריצות מרובות ברצף, הטקסט לפעמים לא נכנס בפועל -
    // הדיאלוג נשאר עם ה-placeholder הריק ("יצירת פוסט ציבורי...") במקום
    // התוכן, וכפתור "פרסום" לא עושה כלום כי אין מה לפרסם. במקום לגלות את
    // זה רק בסוף (הדיאלוג "נשאר פתוח"), מאמתים מיד שהטקסט באמת נכנס,
    // ומנסים שוב פעם אחת אם לא - לפני שממשיכים לשלב הכפתור.
    // 2026-12: ההשוואה נעשית בלי רווחים/ירידות שורה. textContent של תיבת הכתיבה לא
    // כולל "\n" (כל שורה היא פסקה נפרדת), ולכן תוכן שמתחיל בשורה קצרה ("דרוש נהג\n...")
    // תמיד "לא נכנס" - הפוסט נכשל בטעות, ובניסיון השני הטקסט הוכנס פעמיים.
    const contentSnippet = normalizeForMatch(post.campaign.content).slice(0, 30);
    let textInserted = false;
    for (let attempt = 0; attempt < 2 && !textInserted; attempt++) {
      await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Input.insertText", { text: fullText }, resolve));
      await sleep(2000);
      const check = await chrome.scripting.executeScript({ target: { tabId }, func: pageComposerText });
      const boxText = check?.[0]?.result;
      textInserted = boxText != null && normalizeForMatch(boxText).includes(contentSnippet);
      if (!textInserted && attempt === 0) {
        // נסיון שני: מיקוד מחדש, ואם נכנס חלק מהטקסט - מוחקים אותו קודם (מקלדת אמיתית
        // דרך CDP, כדי שעורך הטקסט של פייסבוק יידע), כדי שלא יפורסם טקסט כפול
        await chrome.scripting.executeScript({ target: { tabId }, func: pageFocusComposer });
        await sleep(300);
        if (boxText && boxText.trim()) await clearFocusedBox(tabId);
        await sleep(300);
      }
    }
    if (!textInserted) {
      throw new Error("הטקסט לא נכנס לתיבת הכתיבה אחרי 2 נסיונות - עוצרים לפני לחיצת פרסום על תיבה ריקה");
    }

    // 5. מצא ולחץ כפתור פרסום
    // הערה: aria-disabled=true בזמן טעינת תצוגת wa.me - ממתינים עד שמופיע enabled
    let lastButtonDebug = '';
    // 2026-12-18: בחשבון החדש פייסבוק בונה את תצוגת הקישור (wa.me) לאט, והלחיצה
    // הגיעה בזמן "תצוגה מקדימה של הקישור נוצרת כעת" - הפרסום לא יצא. מחכים עד 30
    // שניות שההודעה תיעלם לפני שמחפשים את הכפתור.
    try { await chrome.scripting.executeScript({ target: { tabId }, func: pageCloseChats }); } catch {}
    for (let w = 0; w < 15; w++) {
      const busy = await chrome.scripting.executeScript({ target: { tabId }, func: pageLinkPreviewBusy });
      if (!busy?.[0]?.result) break;
      await sleep(2000);
    }
    for (let i = 0; i < 20; i++) {
      // 2026-12: קודם מחכים שהכפתור יהיה פעיל. עד עכשיו "ניסיון שני: גם אם disabled"
      // רץ כבר בסיבוב הראשון - נלחץ כפתור כבוי (בזמן טעינת תצוגת wa.me), שום דבר לא
      // קרה, והפוסט נכשל אחרי 10 שניות. כפתור כבוי מתקבל רק אחרי ~6 שניות המתנה.
      const clicked = await chrome.scripting.executeScript({
        target: { tabId },
        func: pageFindPostButton,
        args: [i >= 12],
      });
      const res = clicked?.[0]?.result;
      if (res?.debug) lastButtonDebug = res.debug.slice(0, 400);
      if (res?.found) {
        await updatePostNote(post.id, `כפתור נמצא: x=${res.x} y=${res.y} w=${res.w} disabled=${res.disabled} בחלון=${res.inDialog ? "כן" : "לא"}`, token);
        pendingBefore = await readPendingState(tabId);
        try { pendingBefore.zoneHit = (await chrome.scripting.executeScript({ target: { tabId }, func: pagePendingZoneHint }))?.[0]?.result || null; } catch {}
        await sleep(300);
        if (res.x > 0 && res.y > 0) {
          await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mousePressed", x: res.x, y: res.y, button: "left", clickCount: 1, buttons: 1 }, resolve));
          await sleep(50);
          await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mouseReleased", x: res.x, y: res.y, button: "left", clickCount: 1, buttons: 0 }, resolve));
        } else {
          await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, resolve));
          await sleep(50);
          await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, resolve));
        }
        // הקליק נשלח - זה עדיין לא הוכחה שהפרסום הצליח. מאמתים בפועל שהדיאלוג
        // נסגר (אם הפרסום נכשל - הדיאלוג בד"כ נשאר פתוח). בדיקה יחידה אחרי
        // 4 שניות הייתה לפעמים מוקדמת מדי (קבוצה גדולה/רשת איטית) - עכשיו
        // בודקים כמה פעמים על פני עד 10 שניות לפני שמסמנים כישלון.
        let dialogClosed = false;
        let dr = null;
        for (let closeCheck = 0; closeCheck < 5; closeCheck++) {
          await sleep(2000);
          const dialogStillOpen = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
              const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
              if (!dialog) return { open: false };
              // דיאגנוסטיקה: קרא את כל הטקסט בדיאלוג + חפש הודעות שגיאה/הגבלה
              // נפוצות של פייסבוק (rate limit / spam block / זמני)
              const fullText = dialog.textContent?.slice(0, 800) || "";
              const RATE_LIMIT_HINTS = [
                "זמנית", "חסום", "חסומה", "הגבל", "later", "temporarily", "blocked",
                "try again", "נסה שוב", "מוגבל", "too many", "unusual activity",
                "פעילות חריגה", "spam", "ספאם",
              ];
              const matchedHints = RATE_LIMIT_HINTS.filter(h => fullText.includes(h));
              // זיהוי שאלון חברות של הקבוצה (לא באג - דורש מענה אנושי חד-פעמי)
              const MEMBERSHIP_HINTS = ["בדיקת השתתפות", "שאלות אלה יעזרו למנהלים", "מקבל את כללי הקבוצה"];
              const isMembershipGate = MEMBERSHIP_HINTS.some(h => fullText.includes(h));
              // חפש גם באנר/toast מיוחד שפייסבוק מציגה מחוץ לדיאלוג (למשל חסימה זמנית)
              const toastEl = document.querySelector('[role="alert"], [data-testid*="toast"], [data-testid*="error"]');
              const toastText = toastEl?.textContent?.slice(0, 300) || null;
              return { open: true, fullText, matchedHints, isMembershipGate, toastText };
            },
          });
          dr = dialogStillOpen?.[0]?.result;
          if (!dr?.open) { dialogClosed = true; break; }
          // 2026-12-27: לא עוצרים מיד על "שאלון חברות" - בקבוצות שבודקות משתתפים חדשים
          // מופיע לרגע טקסט כללים, והפוסט בפועל נשלח לאישור והחלון נסגר. ממשיכים לבדוק.
        }
        if (!dialogClosed) {
          // מגבלת פוסטים ממתינים נבדקת לפני שאלון החברות - בדיאלוג כזה מופיע גם
          // "מקבל את כללי הקבוצה", וזה סומן בטעות needs_membership_answer
          const lim = await readPendingState(tabId);
          if (lim.limitHit || /מגבלה של תוכן בהמתנה|limit of pending/i.test(dr?.fullText || "")) {
            publishError = "⏸ הקבוצה הגיעה למגבלת פוסטים ממתינים לאישור מנהל - צריך לחכות שהמנהלים יאשרו";
            await updatePostStatus(post.id, "pending_limit", publishError, token);
            return;
          }
          // 2026-12-27: "הבדיקה שלך בהמתנה... מנהלים בודקים משתתפים חדשים לפני פרסום התוכן"
          // = הפוסט נשלח וממתין לאישור (לא שאלות הצטרפות). זוהה בטעות כ-needs_membership_answer.
          const PENDING_REVIEW = /הבדיקה שלך בהמתנה|הפוסט שלך בהמתנה|ממתין לאישור|מנהלים בודקים משתתפים חדשים|your post is pending|admins review new members/i;
          if ((lim.postHit && lim.postHit !== pendingBefore?.postHit) || PENDING_REVIEW.test(dr?.fullText || "") || (pendingBefore?.count != null && lim.count != null && lim.count > pendingBefore.count)) {
            publishError = `⏳ ממתין לאישור מנהל (הקבוצה בודקת משתתפים חדשים) | ${imageDiagnostics ? `תמונה: ${imageDiagnostics}` : ""}`;
            await updatePostStatus(post.id, "pending_admin", publishError, token);
            return;
          }
          if (dr?.isMembershipGate) {
            // לא כישלון טכני - הקבוצה דורשת מענה אנושי על שאלות הצטרפות/פרסום
            publishError = `🔒 קבוצה דורשת מענה על שאלות הצטרפות - יש לענות ידנית בפייסבוק ואז לנסות שוב | טקסט: ${(dr?.fullText || "").slice(0, 200)}`;
            await updatePostStatus(post.id, "needs_membership_answer", publishError, token);
            return; // יוצאים לגמרי מ-publishPost - לא ממשיכים לupdatePostStatus הרגיל בסוף
          }
          const hintsStr = dr?.matchedHints?.length ? `רמזי הגבלה: ${dr.matchedHints.join(",")} | ` : "אין רמזי הגבלה בטקסט | ";
          let after = null;
          try { after = (await chrome.scripting.executeScript({ target: { tabId }, func: pageAfterClickState }))?.[0]?.result; } catch {}
          const afterStr = after
            ? `אחרי הלחיצה: כפתור כבוי=${after.btnDisabled} | תמונות בחלון=${after.blobs} | העלאה בתהליך=${after.uploading ? "כן" : "לא"} | הודעות: ${after.alerts} | סוף החלון: ${after.tail} | `
            : "";
          // 2026-12-20: חסימת ספאם של פייסבוק ("אנחנו מגבילים את התדירות שבה אפשר לפרסם")
          // מופיעה בסוף החלון. מזהים, מסמנים בבירור, ועוצרים את כל התור ל-24 שעות -
          // כל ניסיון נוסף בזמן הגבלה רק מאריך אותה.
          const SPAM_BLOCK = /מגבילים את התדירות|מפני ספאם|אפשר לנסות שוב מאוחר יותר|limit how often|protect our community from spam|try again later/i;
          if (SPAM_BLOCK.test(`${after?.tail || ""} ${dr?.fullText || ""}`)) {
            // 2026-12-28: לא חוזרים לבד אחרי 24 שעות. השרת משבית את הפרופיל (isActive=false)
            // לפי הסימון "פייסבוק הגבילה" - חזרה רק כשארז לוחץ "הפעל" בדף הפרופילים.
            // החסימה המקומית (שעה) רק עוצרת את שאר הסיבוב הנוכחי עד שהשרת מתעדכן.
            const until = Date.now() + 60 * 60 * 1000;
            await chrome.storage.local.set({ fbBlockedUntil: until });
            publishError = "🚫 פייסבוק הגבילה זמנית את הפרסום בחשבון (הגנה מפני ספאם) - הפרופיל הושבת עד הפעלה ידנית";
            await updatePostStatus(post.id, "failed", publishError, token);
            return;
          }
          publishError = `הדיאלוג נשאר פתוח אחרי 10 שניות מהקליק | נלחץ: disabled=${res.disabled} בחלון=${res.inDialog ? "כן" : "לא"} סיבוב=${i} | ${afterStr}${hintsStr}toast: ${dr?.toastText || "אין"} | טקסט דיאלוג: ${dr?.fullText?.slice(0, 250)}`;
          await updatePostNote(post.id, publishError, token);
          break; // לא מסמנים success
        }
        success = true;
        break;
      }
      await sleep(500);
    }
    if (!success && !publishError) publishError = `לא נמצא כפתור פרסום | כפתורים: ${lastButtonDebug}`;
    // 2026-11-19: בקבוצות עם אישור מנהל, הדיאלוג נסגר כרגיל אבל הפוסט לא מופיע
    // עד שמנהל מאשר. פייסבוק מציגה הודעה (toast/דיאלוג) - מזהים אותה ומדווחים
    // pending_admin במקום published. בודקים רק אזורי הודעה (alert/dialog/status),
    // לא את כל הדף - כדי שטקסט של פוסט אחר בקבוצה לא יזוהה בטעות.
    let pendingAdmin = false;
    if (success) {
      for (let i = 0; i < 4 && !pendingAdmin; i++) {
        await sleep(i === 0 ? 1000 : 1500);
        const pa = await chrome.scripting.executeScript({ target: { tabId }, func: pagePendingZoneHint });
        // 2026-12: רק סימן *חדש* נחשב - הודעת "הפוסט שלך ממתין" של פוסט קודם שכבר
        // הייתה בדף לפני הקליק הפכה כל פרסום רגיל בקבוצה הזו ל-pending_admin
        let hit = pa?.[0]?.result;
        if (hit && hit === pendingBefore?.zoneHit) hit = null;
        if (!hit) {
          const after = await readPendingState(tabId);
          if (after.postHit && !pendingBefore?.postHit) hit = after.postHit;
          else if (after.count != null && after.count > (pendingBefore?.count ?? 0)) hit = `מונה ממתינים ${pendingBefore?.count ?? 0}→${after.count}`;
        }
        if (hit) { pendingAdmin = true; imageDiagnostics = `ממתין לאישור מנהל (זוהה: "${hit}") | ${imageDiagnostics || ""}`; }
      }
    }
    if (success) await sleep(1500); // הדיאלוג כבר נסגר בפועל - שיירי המתנה קצרה בלבד
    // גם בהצלחה שומרים את דיאגנוסטיקת התמונה בשדה error - אחרת updatePostStatus מוחק אותה
    const finalNote = success
      ? (imageDiagnostics ? `הצליח | תמונה: ${imageDiagnostics}` : null)
      : `${publishError} | תמונה: ${imageDiagnostics}`;
    await updatePostStatus(post.id, success ? (pendingAdmin ? "pending_admin" : "published") : "failed", finalNote, token);
    // 2026-12-27: פוסט שפורסם ישירות - בודקים שוב בעוד ~8 דקות אם פייסבוק/מנהל הסיר אותו
    if (success) await scheduleRemovedCheck(post.id, post.fbGroupId, post.campaign?.content || "", pendingAdmin ? "rejected" : "removed");
  } catch (err) {
    await updatePostStatus(post.id, "failed", err.message, token);
  } finally {
    clearInterval(keepAlive);
    if (activeRun?.postId === post.id) activeRun = null;
    if (tabId) {
      // נווט ל-about:blank - dialogListener עדיין פעיל בשלב הזה, אז כל
      // beforeunload שנפתח כתוצאה מהניווט נדחה אוטומטית מיד, לא אחרי שהוא כבר תקוע
      try { await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Page.navigate", { url: "about:blank" }, resolve)); } catch {}
      await sleep(2000);
    }
    // מסירים את המאזין רק אחרי הניווט - זה השלב היחיד שעלול להפעיל beforeunload
    detachDialogAutoAccept(dialogListener);
    try { await new Promise((resolve) => chrome.debugger.detach({ tabId }, resolve)); } catch {}
    if (tabId) chrome.tabs.remove(tabId);
  }
}

// סנכרון קבוצות ברמת רשת - לא תלוי במבנה ה-DOM של פייסבוק, עובד זהה על כל פרופיל
async function syncGroups(job, token, deviceId, expectedUser) {
  let tabId = null;
  let dialogListener = null;
  // Keepalive - ראה הסבר מפורט ב-publishPost(). סנכרון על חשבון גדול
  // (2026-07-10: הועלה ל-500 גלילות) יכול לקחת עד ~20 דקות - בלי keepalive
  // ה-service worker עלול להיהרג באמצע בלי אף שגיאה, בדיוק כמו שקרה ל-publishPost.
  const keepAlive = setInterval(() => { chrome.storage.local.get("deviceId", () => {}); }, 20000);
  try {
    // נווט בדיוק כמו גלישה רגילה: בית → קבוצות → הקבוצות שלך → כל הקבוצות שהצטרפת אליהן
    const tab = await new Promise((resolve) =>
      // active: true - ממצא 2026-11-19: בלשונית ברקע Edge מקפיא רינדור, הגלילה
      // האינסופית של פייסבוק לא טוענת עוד כרטיסים, והסנכרון עצר על 58 מתוך 2,109.
      // אותה לשונית כשהיא מוצגת מצאה את כולן. (publishPost כבר active: true מאותה סיבה)
      chrome.tabs.create({ url: "https://www.facebook.com/", active: true }, resolve)
    );
    tabId = tab.id;

    const found = new Map();
    let lastReportedSize = 0;

    await new Promise((resolve) => chrome.debugger.attach({ tabId }, "1.3", resolve));
    await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Network.enable", {}, resolve));

    const pending = new Map(); // requestId -> true (graphql request)

    const onEvent = (source, method, params) => {
      if (source.tabId !== tabId) return;

      if (method === "Network.responseReceived") {
        const url = params.response?.url || "";
        if (url.includes("/api/graphql")) pending.set(params.requestId, true);
      }

      if (method === "Network.loadingFinished" && pending.has(params.requestId)) {
        const requestId = params.requestId;
        pending.delete(requestId);
        chrome.debugger.sendCommand({ tabId }, "Network.getResponseBody", { requestId }, (result) => {
          if (chrome.runtime.lastError || !result?.body) return;
          const text = result.base64Encoded ? atob(result.body) : result.body;
          extractGroupsFromGraphQL(text, found);
        });
      }
    };
    chrome.debugger.onEvent.addListener(onEvent);
    // מגן נגד דיאלוג beforeunload תקוע - ראה attachDialogAutoAccept() לפירוט מלא
    // (חסר עד 2026-07-09, גרם לטאבי סנכרון שלא נסגרים)
    dialogListener = await attachDialogAutoAccept(tabId);

    await sleep(4000);

    // בדיקת זהות - חסימה קשיחה (לא warning) לפי החלטה מפורשת ב-2026-07-09:
    // בשונה מ-publishPost, כישלון-שקט כאן לא רק מפרסם פוסט למקום הלא נכון -
    // הוא כותב בפועל את הקבוצות של פרופיל א' לתוך GroupTemplate של פרופיל ב'
    // (זיהום נתונים קשה לביטול). המשתמש תפס את זה ידנית פעמיים ברצף -
    // warning-only לא מספיק אם הוא לא רואה את המסך באותו רגע.
    // אותה שיטת זיהוי (img[alt] + GENERIC_ALTS) כמו publishPost, אך על עמוד
    // facebook.com הראשי (אין דיאלוג כתיבה כאן) - סורקים את סרגל הניווט
    // העליון בלבד (לא כל הדף) כדי לצמצם false positives.
    const wrongUser = await detectWrongNavUser(tabId, expectedUser);
    if (wrongUser) throw new Error(`חסימת זהות בסנכרון: צפוי "${expectedUser.name}" אך זוהה "${wrongUser}" - הסנכרון נעצר לפני שנכתב שום נתון`);

    // לחץ על "קבוצות" בניווט הראשי
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const link = Array.from(document.querySelectorAll('a[href*="/groups/"]'))
          .find(a => /\/groups\/?($|\?)/.test(new URL(a.href).pathname));
        if (link) link.click();
      },
    });
    await sleep(4000);

    // לחץ על "הקבוצות שלך" / "כל הקבוצות שהצטרפת אליהן" - חיפוש לפי href
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const link = document.querySelector('a[href*="/groups/joins"]')
          || Array.from(document.querySelectorAll('a')).find(a => (a.textContent || "").includes("כל הקבוצות"));
        if (link) link.click();
      },
    });
    await sleep(6000);

    // ודא שהגענו לדף הנכון - אם לא, נווט ישירות
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        if (!location.pathname.includes("/groups/joins")) {
          location.href = "https://www.facebook.com/groups/joins/";
        }
      },
    });
    await sleep(6000);

    // גלול את הדף כדי לטעון עוד תוצאות (infinite scroll)
    // ממצא 2026-07-10: על רשימות ענקיות (~2500 קבוצות) 200 גלילות / 6 גלילות
    // "בלי חדש" (15 שניות) עצרו מוקדם מדי - הועלו ל-500/15 (37.5 שניות
    // סבלנות) כדי לתת לרשימה הוירטואלית של פייסבוק זמן לטעון על חשבונות גדולים.
    let noNewCount = 0;
    for (let i = 0; i < 500; i++) {
      // סרוק כרטיסים גלויים לפני הגלילה הבאה
      const domResult = await chrome.scripting.executeScript({
        target: { tabId },
        func: scrapeJoinedGroupCards,
      });
      for (const g of (domResult?.[0]?.result || [])) {
        found.set(g.fbGroupId, g);
      }

      await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          window.scrollTo(0, document.body.scrollHeight);
          window.dispatchEvent(new Event("scroll"));
        },
      });
      await sleep(2500);

      if (found.size > lastReportedSize) {
        noNewCount = 0;
        lastReportedSize = found.size;
        // דיווח התקדמות בלבד - נפילת רשת כאן לא מפילה סנכרון של 20 דקות
        await apiFetch(`${API_BASE}/api/extension/sync/${job.id}?token=${token}&deviceId=${deviceId || ""}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "running", groupsFound: found.size }),
        }).catch(() => {});
      } else {
        noNewCount++;
        if (noNewCount >= 15) break;
      }
    }

    chrome.debugger.onEvent.removeListener(onEvent);
    // debugger.detach() לא נקרא כאן בכוונה - dialogListener (ראה attachDialogAutoAccept)
    // חייב את ה-debugger מחובר עד אחרי ניווט about:blank ב-finally, אחרת דיאלוג
    // beforeunload שנפתח באותו ניווט לא יידחה ויתקע את הטאב.

    // דה-דופ לפי שם הוסר לגמרי ב-2026-07-10 (לא רק צומצם) - הכלל "בדיוק 2
    // רשומות, אחת מספרית אחת slug" נבדק מול נתונים אמיתיים ומחק בטעות ~88
    // קבוצות אמיתיות אצל ארז (701 בפועל אחרי מחיקה, מול 789 אמיתי - יותר
    // מדי נמחק, לא פחות מדי). אין כרגע דרך אמינה להבחין "אותה קבוצה, href
    // שונה" מ"שתי קבוצות אמיתיות עם שם דומה/גנרי" רק לפי (שם + פורמט ID).
    // עדיף לספור כפילות מדי (בעיה קוסמטית) מאשר למחוק קבוצות אמיתיות (בעיה
    // הרבה יותר גרועה וקשה לזיהוי). ראה project-map.md לניתוח מלא.

    const groups = Array.from(found.values());
    await apiFetch(`${API_BASE}/api/extension/sync/${job.id}?token=${token}&deviceId=${deviceId || ""}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "done", groups, groupsFound: groups.length }),
    });

    chrome.notifications.create({
      type: "basic", iconUrl: "icon48.png",
      title: "סנכרון הושלם",
      message: `נמצאו ${groups.length} קבוצות`,
    });
  } catch (err) {
    await apiFetch(`${API_BASE}/api/extension/sync/${job.id}?token=${token}&deviceId=${deviceId || ""}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "failed", error: err.message }),
    });
  } finally {
    clearInterval(keepAlive);
    if (tabId) {
      // נווט ל-about:blank לפני שסוגרים - dialogListener עדיין פעיל, אז כל
      // beforeunload שנפתח כתוצאה מהניווט נדחה אוטומטית מיד (ראה publishPost)
      try { await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Page.navigate", { url: "about:blank" }, resolve)); } catch {}
      await sleep(2000);
    }
    detachDialogAutoAccept(dialogListener);
    try { await new Promise((resolve) => chrome.debugger.detach({ tabId }, resolve)); } catch {}
    if (tabId) chrome.tabs.remove(tabId);
  }
}

// ---------------------------------------------------------------------------
// בדיקת תקינות ("קנרית"): מזהה שינוי של פייסבוק *לפני* שקמפיינים נכשלים.
// פותח עמוד קבוצה שכבר פורסם בה בהצלחה, פותח את חלון יצירת הפוסט ובודק שכל מה
// שהפרסום נשען עליו עדיין קיים: תיבת כתיבה, שדה תמונה בתוך החלון, כפתור "פרסום".
// לא מקליד, לא מעלה תמונה, לא לוחץ פרסום - שום דבר לא נשלח לקבוצה.
// רץ אוטומטית פעם ב-24 שעות כשאין עבודה, או ידנית מכפתור בדף הסנכרון.
async function healthCheck(groupId, expectedUser) {
  const steps = [];
  const step = (name, ok, detail = "") => { steps.push({ name, ok: !!ok, detail }); return !!ok; };
  let tabId = null;
  let dialogListener = null;
  const keepAlive = setInterval(() => { chrome.storage.local.get("deviceId", () => {}); }, 20000);
  try {
    if (!step("יש קבוצה לבדיקה", !!groupId)) return finish();
    const tab = await new Promise((resolve) => chrome.tabs.create({ url: `https://www.facebook.com/groups/${groupId}`, active: true }, resolve));
    tabId = tab.id;
    await sleep(7000);
    await new Promise((resolve) => chrome.debugger.attach({ tabId }, "1.3", resolve));
    dialogListener = await attachDialogAutoAccept(tabId);

    const wrong = await detectWrongNavUser(tabId, expectedUser);
    step("חשבון הפייסבוק המחובר", !wrong, wrong ? `צפוי "${expectedUser?.name}" אך זוהה "${wrong}"` : "");

    const opened = (await chrome.scripting.executeScript({ target: { tabId }, func: pageOpenComposer }))?.[0]?.result;
    if (!step("כפתור 'כאן כותבים' בעמוד הקבוצה", opened, opened ? "" : "לא נמצא - ייתכן שפייסבוק שינתה את הטקסט/המבנה")) return finish();

    let st = {};
    for (let i = 0; i < 8 && !st.textbox; i++) {
      await sleep(1000);
      st = (await chrome.scripting.executeScript({ target: { tabId }, func: pageComposerStructure }))?.[0]?.result || {};
    }
    step("חלון יצירת פוסט נפתח", st.dialog);
    if (!step("תיבת כתיבה בחלון", st.textbox, st.textbox ? "" : "הטקסט לא ייכנס - הפרסום ייכשל")) return finish();
    step("שדה העלאת תמונה בתוך החלון", st.fileInput, st.fileInput ? "" : "קמפיינים עם תמונה ייכשלו");

    const btn = (await chrome.scripting.executeScript({ target: { tabId }, func: pageFindPostButton, args: [true] }))?.[0]?.result || {};
    step("כפתור 'פרסום' בתוך החלון", btn.found && btn.inDialog, btn.found ? (btn.inDialog ? "" : "נמצא רק מחוץ לחלון") : `לא נמצא | ${btn.debug || ""}`.slice(0, 300));
    return finish();
  } catch (err) {
    step("הבדיקה רצה עד הסוף", false, err.message);
    return finish();
  } finally {
    clearInterval(keepAlive);
    if (tabId) {
      try { await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Page.navigate", { url: "about:blank" }, resolve)); } catch {}
      await sleep(2000);
    }
    detachDialogAutoAccept(dialogListener);
    if (tabId) { try { await new Promise((resolve) => chrome.debugger.detach({ tabId }, resolve)); } catch {} chrome.tabs.remove(tabId); }
  }
  function finish() {
    const failedSteps = steps.filter((x) => !x.ok);
    return { ok: failedSteps.length === 0, groupId, version: chrome.runtime.getManifest?.().version || null, steps,
      summary: failedSteps.length ? failedSteps.map((x) => `✗ ${x.name}${x.detail ? ` - ${x.detail}` : ""}`).join(" | ") : `✓ כל ${steps.length} הבדיקות עברו` };
  }
}

// מריץ בדיקת תקינות ומדווח לשרת. job = משימה ידנית מהדשבורד (או null לבדיקה היומית).
const HEALTH_EVERY_MS = 24 * 60 * 60 * 1000;
async function runHealthCheck(token, deviceId, job) {
  const q = `token=${token}&deviceId=${deviceId || ""}`;
  let info = {};
  try { const r = await apiFetch(`${API_BASE}/api/extension/health?${q}`); if (r.ok) info = await r.json(); } catch {}
  const result = await healthCheck(info.groupId, info.user);
  const body = { ok: result.ok, summary: result.summary, steps: result.steps, groupId: result.groupId, version: result.version, jobId: job?.id || null };
  await apiFetch(`${API_BASE}/api/extension/health?${q}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }).catch(() => {});
  if (!result.ok) {
    chrome.notifications.create({
      type: "basic", iconUrl: "icon48.png",
      title: "בדיקת תקינות: משהו השתנה בפייסבוק",
      message: result.summary.slice(0, 250),
    });
  }
  return result;
}

// חילוץ מספר חברים מעמוד קבוצה בודד (לא מרשימת "הקבוצות שלי") - אימות שנייה
// למיזוג כפילויות. תואם "‏55.3K‏‏ חברים בקבוצה" ו-"41.5K members" כאחד.
// 2026-07-09: הרצה בפועל אצל ארז החזירה 0/20 מיזוגים - innerText כולל תווי
// כיווניות בלתי-נראים (RLM/LRM, U+200E-200F, U+202A-202E, U+2066-2069) בין
// המספר למילה "חברים" ש-\s לא תופס ב-JS regex - הרגקס נכשל תמיד. תוקן: מנקים
// את התווים האלה לפני ההתאמה (אומת מול טקסט אמיתי שנתפס מ-eilat.il).
function extractMemberCountText() {
  const text = (document.body.innerText || "").replace(/[‎‏‪-‮⁦-⁩]/g, "");
  const m = text.match(/([\d.,]+\s*[KMkm]?)\s*(?:חברים בקבוצה|members)/);
  return m ? m[1].replace(/\s/g, "") : null;
}

// מספר חברים לתצוגה (לא למיזוג כפילויות - שם משווים מחרוזות, ראה extractMemberCountText).
// מחזיר את הטקסט הגולמי ("55.3K", "1,234", "12 אלף"); הפענוח למספר ב-parseMemberCount.
function pageMemberCount() {
  const text = (document.body.innerText || "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  const m = text.match(/([\d.,]+\s*(?:[KMkm]|אלף|מיליון)?)\s*(?:חברים בקבוצה|members)/);
  return m ? m[1] : null;
}

// "55.3K" -> 55300, "1,234" -> 1234, "12 אלף" -> 12000, "1.2M"/"1.2 מיליון" -> 1200000.
// כל דבר לא סביר (0, מעל 100 מיליון, טקסט לא מזוהה) => null, כדי לא לשמור מספר שגוי.
function parseMemberCount(raw) {
  if (!raw) return null;
  const t = String(raw).replace(/\s/g, "");
  const m = t.match(/^([\d.,]+)(K|k|M|m|אלף|מיליון)?$/);
  if (!m) return null;
  const mult = { K: 1e3, k: 1e3, "אלף": 1e3, M: 1e6, m: 1e6, "מיליון": 1e6 }[m[2]] || 1;
  // עם מכפיל: נקודה/פסיק הם עשרוניים ("55.3K", "55,3K"). בלי: פסיק/נקודה הם מפרידי אלפים.
  const n = mult > 1 ? parseFloat(m[1].replace(",", ".")) * mult : parseInt(m[1].replace(/[.,]/g, ""), 10);
  if (!Number.isFinite(n) || n < 1 || n > 1e8) return null;
  return Math.round(n);
}

// 2026-07-09 (ריצה שנייה, אחרי תיקון ה-regex): עדיין 0/20 מיזוגים אצל ארז,
// זהה שתי פעמים ברציפות - כישלון דטרמיניסטי, לא רנדומלי. אימות ידני (בדפדפן
// רגיל, טאב גלוי) הראה שהחילוץ עצמו תקין - ההבדל הוא ש-mergeDuplicateGroups
// פותחת טאב עם active:false (ברקע), ו-Chrome מדחה/מאט טעינת תוכן בטאבים
// לא-גלויים (בדיוק כמו שדווח קודם ב-syncGroups - שם זה נסבל כי הלולאה שם
// סבלנית וממשיכה לנסות). כאן היה ניסיון בודד עם המתנה קבועה. תוקן: polling
// עד 6 שניות במקום ניסיון-יחיד, כדי לתת לטאב-הרקע זמן אמיתי להיטען.
async function waitForMemberCount(tabId, maxWaitMs = 6000, intervalMs = 800) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const r = await chrome.scripting.executeScript({ target: { tabId }, func: extractMemberCountText });
    const count = r?.[0]?.result;
    if (count) return count;
    await sleep(intervalMs);
  }
  return null;
}

// מיזוג כפילויות חד-פעמי (backfill) - מוחק כפילות רק אחרי אימות חי בדפדפן
// (לא ניחוש לפי שם, בדיוק כמו הלקח מ-2026-07-10 project-map.md): לכל זוג
// חשוד פותחים את שני עמודי הקבוצה בפועל ומשווים מספר חברים. תואם בדיוק ->
// מיזוג אוטומטי לגרסה המספרית (יציבה יותר מ-slug). לא תואם/לא נטען -> משאירים
// את שתי הרשומות כמו שהן (ברירת מחדל בטוחה, לא מנחשים).
async function mergeDuplicateGroups(job, token, deviceId, expectedUser) {
  let tabId = null;
  let dialogListener = null;
  const keepAlive = setInterval(() => { chrome.storage.local.get("deviceId", () => {}); }, 20000);
  try {
    const res = await apiFetch(`${API_BASE}/api/extension/groups/dedup-suspects?token=${token}&deviceId=${deviceId || ""}&businessId=${job.businessId}`);
    if (!res.ok) throw new Error("שגיאה בטעינת רשימת הכפילויות החשודות");
    const { suspects } = await res.json();

    const tab = await new Promise((resolve) => chrome.tabs.create({ url: "https://www.facebook.com/", active: false }, resolve));
    tabId = tab.id;
    await sleep(3000);

    // מגן נגד דיאלוג beforeunload תקוע - חסר במקור, גרם לטאבי ניקוי-כפילויות
    // שלא נסגרים (2026-07-09). כל ניווט כאן הוא location.href בתוך עמוד -
    // בדיוק הטריגר הקלאסי ל-beforeunload, ולכן חייב את אותה הגנה כמו publishPost.
    await new Promise((resolve) => chrome.debugger.attach({ tabId }, "1.3", resolve));
    dialogListener = await attachDialogAutoAccept(tabId);

    const wrongUser = await detectWrongNavUser(tabId, expectedUser);
    if (wrongUser) throw new Error(`חסימת זהות בניקוי כפילויות: צפוי "${expectedUser.name}" אך זוהה "${wrongUser}" - הפעולה נעצרה`);

    let mergedCount = 0, skippedCount = 0, processed = 0;
    for (const s of suspects) {
      // 2026-07-10: הרצות אצל נועה (141/23 זוגות) נפלו כולן ב-"Frame with ID 0
      // was removed" - שגיאת CDP חולפת (race מול ניווט) שקטלה את כל הריצה
      // (מאות זוגות) בגלל זוג בודד אחד. תוקן: כל זוג מבודד ב-try/catch משלו -
      // שגיאה חולפת מדלגת רק על הזוג הזה (כמו timeout), לא מפילה את כל הג'וב.
      let verified = false, reason = null;
      try {
        await chrome.scripting.executeScript({ target: { tabId }, func: (id) => { location.href = `https://www.facebook.com/groups/${id}`; }, args: [s.numericFbGroupId] });
        const countA = await waitForMemberCount(tabId);

        await chrome.scripting.executeScript({ target: { tabId }, func: (id) => { location.href = `https://www.facebook.com/groups/${id}`; }, args: [s.slugFbGroupId] });
        const countB = await waitForMemberCount(tabId);

        verified = !!countA && !!countB && countA === countB;
        // "timeout" - כנראה כן כפול, טאב-הרקע פשוט לא הספיק להיטען; לעומת
        // "mismatch" - שני הצדדים נטענו והמספרים שונים בפועל, כנראה לא כפול.
        // מבדילים כדי שבדיקה ידנית תדע על מה להתמקד קודם.
        reason = verified ? null : (!countA || !countB ? "timeout - טעינה לא הושלמה תוך 6 שניות" : "מספר חברים לא תואם");
      } catch (err) {
        verified = false;
        reason = `שגיאת חיבור חולפת - ${err.message}`;
        // ניסיון התאוששות: לנווט מחדש לפייסבוק לפני שממשיכים לזוג הבא,
        // למקרה שהטאב/הפריים נשארו במצב שבור אחרי השגיאה
        try { await chrome.scripting.executeScript({ target: { tabId }, func: () => { location.href = "https://www.facebook.com/"; } }); await sleep(3000); } catch {}
      }
      if (verified) mergedCount++; else skippedCount++;

      await apiFetch(`${API_BASE}/api/extension/groups/dedup-resolve?token=${token}&deviceId=${deviceId || ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateId: s.templateId, keepFbGroupId: s.numericFbGroupId, removeFbGroupId: s.slugFbGroupId, verified, reason }),
      }).catch(() => {});

      processed++;
      await apiFetch(`${API_BASE}/api/extension/sync/${job.id}?token=${token}&deviceId=${deviceId || ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "running", groupsFound: processed }),
      }).catch(() => {});

      // עיכוב אקראי 4-7 שניות בין זוגות + פאוזה של דקה כל 50 קבוצות (לא להיראות רובוטי)
      await sleep(4000 + Math.random() * 3000);
      if (processed % 50 === 0) await sleep(60000);
    }

    await apiFetch(`${API_BASE}/api/extension/sync/${job.id}?token=${token}&deviceId=${deviceId || ""}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "done", groupsFound: processed }),
    });

    chrome.notifications.create({
      type: "basic", iconUrl: "icon48.png",
      title: "ניקוי כפילויות הושלם",
      message: `${mergedCount} כפילויות אומתו ומוזגו, ${skippedCount} לא אומתו (נשארו ללא שינוי)`,
    });
  } catch (err) {
    await apiFetch(`${API_BASE}/api/extension/sync/${job.id}?token=${token}&deviceId=${deviceId || ""}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "failed", error: err.message }),
    });
  } finally {
    clearInterval(keepAlive);
    if (tabId) {
      // נווט ל-about:blank לפני שסוגרים - dialogListener עדיין פעיל, אז כל
      // beforeunload שנפתח כתוצאה מהניווט נדחה אוטומטית מיד (ראה publishPost)
      try { await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Page.navigate", { url: "about:blank" }, resolve)); } catch {}
      await sleep(2000);
    }
    detachDialogAutoAccept(dialogListener);
    try { await new Promise((resolve) => chrome.debugger.detach({ tabId }, resolve)); } catch {}
    if (tabId) chrome.tabs.remove(tabId);
  }
}

// עדכון מספרי חברים (משימת "members" מדף סנכרון הקבוצות, מגרסה 2.63.0): פותח את עמוד
// כל קבוצה שעוד אין לה מספר (השרת מחזיר עד 150, קודם קבוצות של קמפיינים פעילים), קורא
// "X חברים" מהעמוד ושומר. לא מפרסם ולא לוחץ על כלום. אותו מבנה בדיוק כמו
// mergeDuplicateGroups: בדיקת זהות, מגן beforeunload, טאב ברקע עם polling סבלני,
// קבוצה שנכשלה מדלגת רק על עצמה, וקצב אנושי (4-7 שניות, דקה הפסקה כל 50).
async function waitForPageMemberCount(tabId, maxWaitMs = 8000, intervalMs = 800) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const r = await chrome.scripting.executeScript({ target: { tabId }, func: pageMemberCount });
    const n = parseMemberCount(r?.[0]?.result);
    if (n) return n;
    await sleep(intervalMs);
  }
  return null;
}

async function fetchMemberCounts(job, token, deviceId, expectedUser) {
  let tabId = null;
  let dialogListener = null;
  const keepAlive = setInterval(() => { chrome.storage.local.get("deviceId", () => {}); }, 20000);
  const report = (body) => apiFetch(`${API_BASE}/api/extension/sync/${job.id}?token=${token}&deviceId=${deviceId || ""}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  try {
    const res = await apiFetch(`${API_BASE}/api/extension/groups/member-counts?token=${token}&deviceId=${deviceId || ""}`);
    if (!res.ok) throw new Error("שגיאה בטעינת רשימת הקבוצות לספירה");
    const { groups } = await res.json();

    const tab = await new Promise((resolve) => chrome.tabs.create({ url: "https://www.facebook.com/", active: false }, resolve));
    tabId = tab.id;
    await sleep(3000);
    await new Promise((resolve) => chrome.debugger.attach({ tabId }, "1.3", resolve));
    dialogListener = await attachDialogAutoAccept(tabId);

    const wrongUser = await detectWrongNavUser(tabId, expectedUser);
    if (wrongUser) throw new Error(`חסימת זהות בספירת חברים: צפוי "${expectedUser.name}" אך זוהה "${wrongUser}" - הפעולה נעצרה`);

    let found = 0, processed = 0;
    for (const g of groups || []) {
      try {
        await chrome.scripting.executeScript({ target: { tabId }, func: (id) => { location.href = `https://www.facebook.com/groups/${id}`; }, args: [g.fbGroupId] });
        await sleep(1500);
        const n = await waitForPageMemberCount(tabId);
        if (n) {
          found++;
          await apiFetch(`${API_BASE}/api/extension/groups/member-counts?token=${token}&deviceId=${deviceId || ""}`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fbGroupId: g.fbGroupId, memberCount: n }),
          }).catch(() => {});
        }
      } catch {
        try { await chrome.scripting.executeScript({ target: { tabId }, func: () => { location.href = "https://www.facebook.com/"; } }); await sleep(3000); } catch {}
      }
      processed++;
      await report({ status: "running", groupsFound: processed }).catch(() => {});
      await sleep(4000 + Math.random() * 3000);
      if (processed % 50 === 0) await sleep(60000);
    }

    await report({ status: "done", groupsFound: processed });
    chrome.notifications.create({
      type: "basic", iconUrl: "icon48.png",
      title: "מספרי החברים עודכנו",
      message: `נספרו ${found} מתוך ${processed} קבוצות`,
    });
  } catch (err) {
    await report({ status: "failed", error: err.message }).catch(() => {});
  } finally {
    clearInterval(keepAlive);
    if (tabId) {
      try { await new Promise((resolve) => chrome.debugger.sendCommand({ tabId }, "Page.navigate", { url: "about:blank" }, resolve)); } catch {}
      await sleep(2000);
    }
    detachDialogAutoAccept(dialogListener);
    try { await new Promise((resolve) => chrome.debugger.detach({ tabId }, resolve)); } catch {}
    if (tabId) chrome.tabs.remove(tabId);
  }
}

// סורק כרטיסי קבוצות בדף groups/joins - מתבסס על כפתור "הצגת הקבוצה"/"View Group"
// שמקושר תמיד ישירות לקבוצה, ומתעלם מהסרגל הימני (התראות/שיתופים)
function scrapeJoinedGroupCards() {
  const SKIP_IDS = new Set(["feed", "joins", "joined", "discover", "create", "your_posts", "explore", "membership", "permalink", "category", "posts", "join"]);
  const BTN_TEXT = new Set(["הצגת הקבוצה", "View Group", "View group", "ראה קבוצה"]);
  const seen = new Set();
  const results = [];

  const buttons = Array.from(document.querySelectorAll("a")).filter((a) => {
    const t = (a.innerText || a.textContent || "").trim();
    return BTN_TEXT.has(t);
  });

  for (const btn of buttons) {
    // דלג על כל מה שבתוך הסרגל הימני / ניווט / כותרת
    if (btn.closest("aside") || btn.closest("nav") || btn.closest("header") || btn.closest('[role="navigation"]') || btn.closest('[role="banner"]')) continue;

    const m = (btn.href || "").match(/facebook\.com\/groups\/([^/?#\s]+)/);
    if (!m) continue;
    const id = m[1].toLowerCase().replace(/\/$/, "");
    if (SKIP_IDS.has(id) || !/^[\w.-]{2,80}$/.test(id) || seen.has(id)) continue;

    // עלה ב-DOM למצוא את כרטיס הקבוצה (עד 10 הורים) וחפש את השם - השורה הראשונה בכרטיס
    let card = btn;
    let name = null;
    for (let depth = 0; depth < 6 && card; depth++) {
      card = card.parentElement;
      if (!card) break;
      const lines = (card.innerText || "").split("\n").map((l) => l.trim()).filter(Boolean);
      const candidate = lines.find((l) =>
        l.length >= 2 && l.length <= 150 &&
        !BTN_TEXT.has(l) &&
        !l.includes("ביקור האחרון") &&
        !l.includes("לפני") &&
        l !== "..." && l !== "···"
      );
      if (candidate) { name = candidate; break; }
    }
    if (!name) continue;

    seen.add(id);
    results.push({ fbGroupId: id, name });
  }

  return results;
}

// סורק תשובת GraphQL גולמית (JSON) ומחפש אובייקטי קבוצה - לא תלוי במבנה DOM
function extractGroupsFromGraphQL(text, map) {
  // פייסבוק לפעמים מוסיפה תחילית הגנה לפני ה-JSON
  let cleaned = text.trim();
  if (cleaned.startsWith("for (;;);")) cleaned = cleaned.slice("for (;;);".length);
  if (cleaned.startsWith("for(;;);")) cleaned = cleaned.slice("for(;;);".length);

  for (const line of cleaned.split("\n")) {
    if (!line.trim()) continue;
    let data;
    try { data = JSON.parse(line); } catch { continue; }
    walkForGroups(data, map, 0);
  }
}

function walkForGroups(obj, map, depth) {
  if (!obj || typeof obj !== "object" || depth > 30) return;

  const typename = obj.__typename;
  if ((typename === "Group" || typename === "CometGroup" || typename === "GroupPage") && obj.id && typeof obj.name === "string") {
    map.set(obj.id, { fbGroupId: obj.id, name: obj.name });
  } else if (obj.url && typeof obj.url === "string" && typeof obj.name === "string") {
    const m = obj.url.match(/facebook\.com\/groups\/([^/?#\s]+)/);
    if (m) {
      const id = m[1].replace(/\/$/, "");
      const skip = new Set(["feed", "joins", "joined", "discover", "create", "your_posts", "explore", "membership", "permalink"]);
      if (!skip.has(id) && /^[\w.-]{2,80}$/.test(id) && obj.name.length >= 2 && obj.name.length <= 200) {
        map.set(id, { fbGroupId: id, name: obj.name });
      }
    }
  }

  if (Array.isArray(obj)) {
    for (const item of obj) if (item && typeof item === "object") walkForGroups(item, map, depth + 1);
    return;
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === "object") walkForGroups(v, map, depth + 1);
  }
}

// בדיקת זהות משותפת לסנכרון ולניקוי כפילויות (היה מועתק פעמיים): מחזיר את השם שזוהה
// בסרגל העליון אם הוא *לא* תואם למשתמש הצפוי, אחרת null. לא ודאי (אין img[alt]) => null.
async function detectWrongNavUser(tabId, expectedUser) {
  if (!expectedUser?.name) return null;
  const r = await chrome.scripting.executeScript({ target: { tabId }, func: pageNavIdentity });
  const detected = r?.[0]?.result;
  return detected && !detected.includes(expectedUser.name.split(' ')[0]) ? detected : null;
}

function pageNavIdentity() {
  const nav = document.querySelector('[role="banner"]') || document.querySelector('nav') || document;
  const GENERIC_ALTS = ["תמונת פרופיל", "profile picture", "profile photo", "avatar", "קבוצה ציבורית", "קבוצה פרטית", "public group", "private group", "facebook"];
  const imgs = Array.from(nav.querySelectorAll('img[alt]'));
  const candidate = imgs.map(img => img.getAttribute('alt')?.trim()).find(alt => {
    if (!alt) return false;
    if (GENERIC_ALTS.some(g => alt.toLowerCase().includes(g.toLowerCase()))) return false;
    const words = alt.split(/\s+/);
    return words.length >= 2 && words.length <= 4 && /^[\u0590-\u05FFa-zA-Z\s'’-]+$/.test(alt);
  });
  return candidate || null;
}

// השוואת טקסט עמידה לעיצוב של פייסבוק: בלי רווחים, ירידות שורה ותווי כיווניות
function normalizeForMatch(text) {
  return String(text || "").replace(/[\s\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, "");
}

// פותח את חלון יצירת הפוסט בעמוד קבוצה (לחיצה על "כאן כותבים..."). מחזיר אם נמצא מה ללחוץ.
function pageOpenComposer() {
  const PLACEHOLDERS = ["כאן כותבים", "כתוב משהו", "Write something", "What's on your mind", "מה תרצה לשתף"];
  let target = Array.from(document.querySelectorAll('[contenteditable]')).find(el => {
    const ph = el.getAttribute('aria-placeholder') || el.getAttribute('placeholder') || el.textContent || '';
    return PLACEHOLDERS.some(p => ph.includes(p));
  });
  if (!target) {
    target = Array.from(document.querySelectorAll('[role="button"]')).find(el =>
      PLACEHOLDERS.some(p => (el.textContent?.trim() || '').includes(p))
    );
  }
  if (target) target.click();
  return !!target;
}

// מבנה חלון יצירת הפוסט - לבדיקת התקינות היומית (בלי להקליד ובלי ללחוץ פרסום)
function pageComposerStructure() {
  const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
  return {
    dialog: !!dialog,
    textbox: !!dialog?.querySelector('[role="textbox"][contenteditable="true"]'),
    fileInput: !!dialog?.querySelector('input[type="file"]'),
  };
}

// הודעת "ממתין לאישור מנהל" באזורי הודעות בלבד (alert/dialog/status) - לא בכל הדף,
// כדי שטקסט של פוסט אחר בקבוצה לא יזוהה בטעות
function pagePendingZoneHint() {
  const HINTS = [
    "ממתין לאישור", "ממתינים לאישור", "ממתין לבדיקה", "ממתין לאישור מנהל",
    "לאחר שמנהל", "אחרי שמנהל", "ברגע שמנהל", "יאשר את הפוסט", "יאשרו את הפוסט",
    "pending approval", "awaiting approval", "pending admin", "is pending",
    "once an admin", "after an admin", "when an admin", "admin approves", "admins approve",
    "submitted for approval", "submitted for review",
  ];
  const zones = Array.from(document.querySelectorAll('[role="alert"], [role="dialog"], [role="status"], [aria-live], [aria-modal="true"]'));
  const text = zones.map((z) => z.textContent || "").join(" | ").toLowerCase();
  return HINTS.find((h) => text.includes(h.toLowerCase())) || null;
}

// כפתור "פרסום" של חלון יצירת הפוסט. מחפשים קודם בתוך החלון (זה שיש בו תיבת כתיבה) -
// חיפוש בכל המסמך תפס לפעמים כפתור "שתף" של פוסט אחר בפיד, שמופיע לפני החלון ב-DOM.
// רק אם אין כפתור כזה בחלון - בכל המסמך, ורק "פרסם/פרסום/Post" (לא "שתף").
function pageFindPostButton(allowDisabled) {
  const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
  const IN_DIALOG = ["פרסם", "פרסום", "Post", "שתף", "Share"];
  const IN_DOC = ["פרסם", "פרסום", "Post"];
  const label = (el) => el.textContent?.trim() || '';
  const usable = (el) => !el.closest('[aria-hidden="true"]');
  const enabled = (el) => el.getAttribute("aria-disabled") !== "true";
  const pick = (root, words) => {
    const btns = Array.from(root.querySelectorAll('[role="button"], button')).filter(usable);
    const exact = btns.filter(el => words.includes(label(el)));
    const prefix = btns.filter(el => words.some(w => label(el).startsWith(w)));
    return exact.find(enabled) || prefix.find(enabled) || (allowDisabled ? (exact[0] || prefix[0]) : null) || null;
  };
  const allBtns = Array.from(document.querySelectorAll('[role="button"], button'));
  const debug = allBtns.filter(el => label(el).length > 0).slice(0, 15).map(el => {
    const r = el.getBoundingClientRect();
    return `"${label(el).slice(0, 15)}" dis=${el.getAttribute('aria-disabled')} w=${Math.round(r.width)}`;
  }).join(' | ');
  const btn = (dialog && pick(dialog, IN_DIALOG)) || pick(document, IN_DOC);
  if (!btn) return { found: false, debug: `חלון כתיבה: ${dialog ? "כן" : "לא"} | ${debug}` };
  btn.scrollIntoView({ block: 'center', behavior: 'instant' });
  const r = btn.getBoundingClientRect();
  return { found: true, inDialog: !!dialog?.contains(btn), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), disabled: btn.getAttribute('aria-disabled'), debug };
}

// מוריד תמונה ומחזיר base64 (לשימוש בתוך הדף, בלי קובץ מקומי)
async function fetchImageB64(imageUrl) {
  const resp = await fetch(imageUrl);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const mime = resp.headers.get("content-type") || "image/jpeg";
  const bytes = new Uint8Array(await resp.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  const ext = (mime.split("/")[1] || "jpg").replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "");
  return { b64: btoa(bin), mime, ext };
}

// --- פונקציות שרצות בתוך דף הפייסבוק (executeScript): חייבות להיות עצמאיות לגמרי ---

// "הדבקה" של תמונה לתיבת הכתיבה (אירוע paste עם קובץ) - כמו Ctrl+V של משתמש
function pagePasteImage(data, type, name) {
  const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
  const box = dialog?.querySelector('[role="textbox"][contenteditable="true"]');
  if (!box) return "אין תיבת כתיבה";
  const raw = atob(data);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  const dt = new DataTransfer();
  dt.items.add(new File([arr], name, { type }));
  box.focus();
  box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  return "OK";
}

// סוגר חלונות צ'אט פתוחים של מסנג'ר (כולל בקשות הודעה מדפים). לוחץ רק על כפתורי
// סגירה/מזעור של חלון הצ'אט - לא על "אישור" ולא על שום דבר בתוך חלון הפוסט.
function pageCloseChats() {
  const composer = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
  const CLOSE = /^(סגירת הצ'אט|סגור את הצ'אט|סגירת צ'אט|Close chat|סגירה|סגור|Close)$/i;
  let closed = 0;
  const btns = Array.from(document.querySelectorAll('[aria-label]')).filter(el => {
    if (composer && composer.contains(el)) return false;
    const l = el.getAttribute("aria-label") || "";
    if (!CLOSE.test(l.trim())) return false;
    // רק בתוך אזור צ'אט/מסנג'ר (חלון צף), לא כפתורי סגירה כלליים בדף
    const box = el.closest('[aria-label*="צ\'אט"], [aria-label*="Chat"], [aria-label*="chat"], [data-testid*="mwchat"], [role="complementary"]');
    return !!box || /צ'אט|chat/i.test(l);
  });
  for (const b of btns) { try { b.click(); closed++; } catch {} }
  return closed;
}

// פייסבוק עדיין בונה תצוגה מקדימה לקישור בפוסט
function pageLinkPreviewBusy() {
  const t = Array.from(document.querySelectorAll('[role="alert"], [role="status"], [aria-live], [role="dialog"]'))
    .map(e => e.textContent || "").join(" ");
  return /תצוגה מקדימה של הקישור נוצרת|generating (a )?link preview|link preview is being generated/i.test(t);
}

function pageDialogHasBlobImage() {
  const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
  return !!dialog?.querySelector('img[src^="blob:"]');
}

// האם עדיין רואים העלאה בתהליך בחלון (פס התקדמות)
function pageDialogUploading() {
  const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
  return !!dialog?.querySelector('[role="progressbar"]');
}

// מה רואים בחלון אחרי לחיצה שלא סגרה אותו - כדי לדעת למה הפרסום לא יצא
function pageAfterClickState() {
  const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
  if (!dialog) return null;
  const btn = Array.from(dialog.querySelectorAll('[role="button"], button')).find(el => ["פרסם", "פרסום", "Post"].includes(el.textContent?.trim()));
  const alerts = Array.from(document.querySelectorAll('[role="alert"], [role="status"], [aria-live]'))
    .map(e => e.textContent?.trim()).filter(Boolean).join(" / ").slice(0, 200);
  return {
    btnDisabled: btn ? btn.getAttribute("aria-disabled") : "לא נמצא",
    blobs: dialog.querySelectorAll('img[src^="blob:"]').length,
    uploading: !!dialog.querySelector('[role="progressbar"]'),
    alerts: alerts || "אין",
    tail: (dialog.innerText || "").slice(-200).replace(/\s+/g, " "),
  };
}

// הטקסט שבתיבת הכתיבה של חלון יצירת הפוסט (null אם אין חלון/תיבה)
function pageComposerText() {
  const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
  const box = dialog?.querySelector('[role="textbox"][contenteditable="true"]');
  return box ? (box.textContent || "") : null;
}

function pageFocusComposer() {
  const dialog = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).find(d => d.querySelector('[role="textbox"]'));
  const box = dialog?.querySelector('[role="textbox"][contenteditable="true"]');
  if (box) { box.click(); box.focus(); }
  return !!box;
}

// סימון הכל + מחיקה בתיבה שבפוקוס - דרך מקלדת CDP (לא execCommand, שעוקף את עורך פייסבוק)
async function clearFocusedBox(tabId) {
  await sendDebuggerCommand(tabId, "Input.dispatchKeyEvent", { type: "rawKeyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2, commands: ["selectAll"] });
  await sendDebuggerCommand(tabId, "Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
  await sendDebuggerCommand(tabId, "Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await sendDebuggerCommand(tabId, "Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
}

async function updatePostNote(postId, note, token) {
  const { deviceId } = await chrome.storage.local.get("deviceId");
  await apiFetch(`${API_BASE}/api/extension/jobs/${postId}?token=${token}&deviceId=${deviceId || ""}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note }),
  }).catch(() => {});
}

// ===== בדיקת הסרה (removed) - 2026-12-27 =====
// אחרי פרסום ישיר שומרים {postId, groupId, snippet}. בעוד ~8 דקות פותחים את
// groups/<id>/my_removed_content. רק אם קטע מטקסט הפוסט מופיע שם -> removed.
// עמוד שלא נטען / לא נמצא / שגיאה -> נשאר published. הכל מסתיים תוך ~20 דקות
// מהפרסום (שירה סוגרת סיכום 30 דקות אחרי done).
const REMOVED_CHECK_DELAY_MS = 8 * 60 * 1000;
const REMOVED_CHECK_DEADLINE_MS = 20 * 60 * 1000;
// 2026-12-28: משווים אותיות ומספרים בלבד. פייסבוק מציגה אימוג'י כ-<img> (לא ב-innerText),
// אז קטע שהתחיל ב-"⚡" לא נמצא אף פעם. גם רווחים/פיסוק/"עוד" לא משפיעים כך.
function lettersOnly(s) { return (s || "").replace(/https?:\/\/\S+/g, "").replace(/[^\p{L}\p{N}]+/gu, ""); }
function postSnippet(text) {
  return lettersOnly(text).slice(0, 30);
}
// kind: "removed" (אחרי published) או "rejected" (אחרי pending_admin). לא מצא -> ניסיון
// נוסף כל 5 דקות עד ה-deadline (25 דקות מהפרסום).
const RECHECK_RETRY_MS = 5 * 60 * 1000;
const CHECK_DEADLINE_MS = 25 * 60 * 1000;
async function scheduleRemovedCheck(postId, groupId, content, kind = "removed") {
  const snippet = postSnippet(content);
  if (!snippet || !groupId) return;
  const { removedChecks = [] } = await chrome.storage.local.get("removedChecks");
  const now = Date.now();
  removedChecks.push({ postId, groupId, snippet, kind, dueAt: now + REMOVED_CHECK_DELAY_MS, deadline: now + CHECK_DEADLINE_MS });
  // מנהל יכול לדחות גם אחרי שעות: בדיקה אחת נוספת ל-pending_admin אחרי ~24 שעות (בלי ניסיונות חוזרים)
  if (kind === "rejected") removedChecks.push({ postId, groupId, snippet, kind, late: true, dueAt: now + 24 * 3600 * 1000, deadline: now + 30 * 3600 * 1000 });
  await chrome.storage.local.set({ removedChecks: removedChecks.slice(-100) });
}

// בודק פוסט אחד בעמוד שלו. מחזיר {found, pageLen, how}. לא משנה סטטוס.
async function checkOnePost(c) {
  const kind = c.kind || "removed";
  const page = kind === "rejected" ? "my_pending_content" : "my_removed_content";
  const snip = lettersOnly(c.snippet).slice(0, 30);
  let tabId = null, found = false, pageLen = 0, how = "";
  try {
    const tab = await new Promise((r) => chrome.tabs.create({ url: `https://www.facebook.com/groups/${c.groupId}/${page}`, active: true }, r));
    tabId = tab.id;
    if (kind === "rejected") {
      // 2026-12-28 (תיקון לפני פרסום): "נדחו"/"הוסרו" מופיעים בתפריט הצד בכל קבוצה, גם בלי
      // פוסטים - המילה בדף לא אומרת כלום. ההחלטה רק לפי הפוסט עצמו:
      // 1) רשימת הממתינים (ברירת המחדל) - מחכים שהדף יתייצב. הפוסט מופיע שם => עדיין ממתין, לא rejected.
      // 2) עוברים לרשימת "נדחו" דרך הקישור בתפריט (href אמיתי, לא לחיצה עיוורת), ומוודאים שהכתובת השתנתה.
      // 3) rejected רק אם הפוסט מופיע ברשימה הזו. כל ספק => נשאר pending_admin.
      const read = async (args) => (await chrome.scripting.executeScript({ target: { tabId }, func: (s) => {
        const t = (document.body?.innerText || "").replace(/[^\p{L}\p{N}]+/gu, "");
        const links = [...document.querySelectorAll("a[href]")].filter((a) => /^\s*נדחו(\s+עם משוב)?(\s|:|$|\d|·)/.test(a.textContent || "") && (a.textContent || "").length < 40);
        return { hit: t.includes(s), len: t.length, href: links[0]?.href || null, url: location.href };
      }, args }).catch(() => null))?.[0]?.result || {};
      let prevLen = -1, stable = 0, r0 = {};
      for (let i = 0; i < 10 && stable < 2; i++) {
        await sleep(3000);
        r0 = await read([snip]);
        if (r0.hit) break;
        stable = r0.len > 500 && r0.len === prevLen ? stable + 1 : 0; prevLen = r0.len;
      }
      pageLen = r0.len || 0;
      if (r0.hit) { how = "עדיין ברשימת הממתינים"; }
      else if (!r0.href) { how = "לא נמצא קישור 'נדחו' בתפריט"; }
      else if (stable < 2) { how = "רשימת הממתינים לא התייצבה - לא ממשיכים"; }
      else {
        await new Promise((res) => chrome.tabs.update(tabId, { url: r0.href }, res));
        let r1 = {};
        for (let i = 0; i < 10 && !found; i++) {
          await sleep(3000);
          r1 = await read([snip]);
          found = !!r1.hit && r1.url !== r0.url;
        }
        pageLen = r1.len || pageLen;
        how = found ? `נמצא ברשימת הנדחים (${r1.url})` : `לא נמצא ברשימת הנדחים (${r1.url || r0.href})`;
      }
      throw { done: true };
    }
    for (let i = 0; i < 10 && !found; i++) {
      await sleep(3000);
      const r = await chrome.scripting.executeScript({
        target: { tabId },
        func: (s) => {
          const t = (document.body?.innerText || "").replace(/[^\p{L}\p{N}]+/gu, "");
          return { hit: t.includes(s), len: t.length, how: t.includes(s) ? "בעמוד ההסרות" : "" };
        },
        args: [snip],
      }).catch(() => null);
      const res = r?.[0]?.result || {};
      found = !!res.hit; pageLen = res.len || 0; how = res.how || how;
    }
  } catch (e) { if (!e?.done) { how = `שגיאה: ${e?.message || e}`; found = false; } } finally {
    if (tabId) try { await chrome.tabs.remove(tabId); } catch {}
  }
  const entry = { at: new Date().toISOString(), kind, postId: c.postId, groupId: c.groupId, found, pageLen, how, dry: !!c.dry };
  const { removedLog = [] } = await chrome.storage.local.get("removedLog");
  removedLog.push(entry);
  await chrome.storage.local.set({ removedLog: removedLog.slice(-50) });
  console.log("[recheck]", JSON.stringify(entry));
  return entry;
}

async function runRemovedChecks(token) {
  const { removedChecks = [] } = await chrome.storage.local.get("removedChecks");
  if (!removedChecks.length) return;
  const now = Date.now();
  const keep = removedChecks.filter((c) => now < c.deadline);
  const due = keep.filter((c) => now >= c.dueAt).slice(0, 5);
  const rest = keep.filter((c) => !due.includes(c));
  await chrome.storage.local.set({ removedChecks: rest });
  for (const c of due) {
    const e = await checkOnePost(c);
    if (e.found) {
      if (c.kind === "rejected") await updatePostStatus(c.postId, "rejected", `🚫 הפוסט נדחה ע"י מנהל הקבוצה (נמצא תחת "נדחו" ב-my_pending_content)`, token);
      else await updatePostStatus(c.postId, "removed", `🗑️ הפוסט הוסר מהקבוצה (נמצא ב-my_removed_content) | קטע: "${c.snippet}"`, token);
    } else if (!c.late && Date.now() + RECHECK_RETRY_MS < c.deadline) {
      const { removedChecks: cur = [] } = await chrome.storage.local.get("removedChecks");
      cur.push({ ...c, dueAt: Date.now() + RECHECK_RETRY_MS });
      await chrome.storage.local.set({ removedChecks: cur.slice(-100) });
    }
  }
}

// 2026-12-28: בדיקה חוזרת חד-פעמית אחרי עדכון גרסה - בלי פרסום. removed => רק בודק
// ומדווח (dry). pending_admin => בדיקת rejected אמיתית. היומן נשלח לשרת (runtime log).
async function runOneTimeRecheck(token, deviceId) {
  const { recheckPending } = await chrome.storage.local.get("recheckPending");
  if (!recheckPending) return;
  await chrome.storage.local.set({ recheckPending: false });
  try {
    const res = await apiFetch(`${API_BASE}/api/extension/recheck?token=${token}&deviceId=${deviceId || ""}`);
    if (!res.ok) return;
    const { posts = [] } = await res.json();
    const log = [];
    for (const p of posts) {
      const c = { postId: p.postId, groupId: p.groupId, snippet: postSnippet(p.content), kind: p.status === "pending_admin" ? "rejected" : "removed", dry: p.status !== "pending_admin" };
      if (!c.snippet) continue;
      const e = await checkOnePost(c);
      log.push(e);
      if (e.found && c.kind === "rejected") await updatePostStatus(c.postId, "rejected", `🚫 הפוסט נדחה ע"י מנהל הקבוצה (בדיקה חוזרת, נמצא תחת "נדחו")`, token);
    }
    await apiFetch(`${API_BASE}/api/extension/recheck?token=${token}&deviceId=${deviceId || ""}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: chrome.runtime.getManifest().version, log }),
    });
  } catch (e) { console.log("[recheck] שגיאה", e); }
}

// 2026-12: דיווח סטטוס עם ניסיונות חוזרים, ולעולם לא זורק. קודם: נפילת רשת רגעית בדיווח
// "published" זרקה שגיאה -> ה-catch סימן את הפוסט "failed" (למרות שפורסם), או שהפוסט
// נשאר "running" -> השרת החזיר אותו לתור אחרי 10 דקות -> פוסט כפול בקבוצה.
// מספר החברים שנקרא בעמוד הקבוצה בריצה הנוכחית - נשלח עם הסטטוס של אותו פוסט בלבד
let runMemberCount = null;
async function updatePostStatus(postId, status, error, token) {
  if (status === "published" || status === "pending_admin") await rememberDone(postId, status, error);
  const { deviceId } = await chrome.storage.local.get("deviceId");
  const waits = [0, 2000, 5000, 10000, 20000];
  for (const w of waits) {
    if (w) await sleep(w);
    try {
      const res = await apiFetch(`${API_BASE}/api/extension/jobs/${postId}?token=${token}&deviceId=${deviceId || ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, error, ...(runMemberCount?.postId === postId && runMemberCount.count ? { memberCount: runMemberCount.count } : {}) }),
      });
      if (res.ok || (res.status >= 400 && res.status < 500)) return res.ok; // 4xx: אין טעם לנסות שוב
    } catch {}
  }
  return false;
}

// זיכרון מקומי של פוסטים שכבר יצאו (3 שעות): אם השרת שולח שוב פוסט שכבר פורסם
// (כי הדיווח לא הגיע אליו - השרת מחזיר לתור אחרי 10 דקות), מדווחים שוב במקום לפרסם
// פעם שנייה. רק 3 שעות - קמפיין חוזר משתמש באותו מזהה פוסט במחזור הבא, ובין סוף
// פיזור של מחזור (עד ~15 שעות) לתחילת המחזור הבא עוברות לפחות ~9 שעות.
const DONE_TTL_MS = 3 * 60 * 60 * 1000;
async function rememberDone(postId, status, error) {
  const { donePosts = {} } = await chrome.storage.local.get("donePosts");
  const now = Date.now();
  for (const [id, v] of Object.entries(donePosts)) if (now - v.at > DONE_TTL_MS) delete donePosts[id];
  donePosts[postId] = { status, error: error || null, at: now };
  await chrome.storage.local.set({ donePosts });
}
async function recentlyDone(postId) {
  const { donePosts = {} } = await chrome.storage.local.get("donePosts");
  const v = donePosts[postId];
  return v && Date.now() - v.at < DONE_TTL_MS ? v : null;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
