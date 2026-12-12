// מריץ את extension/background.js האמיתי (בלי שינוי) בתוך Node, עם chrome.* מדומה
// שמחובר לדפדפן Chromium אמיתי (Playwright) ולפייסבוק מדומה (fixtures/fb.html).
// - chrome.debugger.sendCommand  => CDP אמיתי מול הלשונית (Input.insertText, DOM.setFileInputFiles...)
// - chrome.scripting.executeScript => הרצת הפונקציה בתוך הדף
// - fetch ל-API של השרת          => נרשם (calls) ולא יוצא לשום מקום
// שום דבר לא נשלח לפייסבוק או לשרת האמיתי: כל facebook.com מוגש מהקובץ המקומי.
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import vm from "vm";
import { fileURLToPath } from "url";

// Playwright מותקן גלובלית בסביבה (require עובד, import לא) - טוענים דרך require
const { chromium } = createRequire(import.meta.url)("playwright");

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../..");
const FIXTURE = fs.readFileSync(path.join(here, "fixtures/fb.html"), "utf8");
// PNG קטן ותקין (1x1)
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
export const IMAGE_URL = "https://images.test/campaign.png";

export async function createHarness({ timeScale = 0.15, apiResponses = {}, failApi = null, fbUserName = "נועה מילנה", publishTimeoutMs = undefined } = {}) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const recorded = []; // מה שהדף המדומה "פרסם"
  const calls = [];    // כל הקריאות לשרת שלנו
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "matara-ext-"));

  await context.route("https://www.facebook.com/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/__record") {
      recorded.push(JSON.parse(route.request().postData() || "{}"));
      return route.fulfill({ status: 200, body: "ok" });
    }
    // fbUserName: מי "מחובר" לפייסבוק המדומה (תמונת הפרופיל בסרגל ובחלון הכתיבה)
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: FIXTURE.replaceAll("נועה מילנה", fbUserName) });
  });

  const harness = { failApi };
  const dialogs = []; // דיאלוגים נטיביים שנפתחו (beforeunload וכו')
  const tabs = new Map(); // tabId -> { page, cdp }
  let nextTab = 1;
  const debuggerListeners = new Set();
  const store = {};
  let lastError;

  const runtime = {
    get lastError() { return lastError; },
    onInstalled: { addListener() {} },
    getManifest: () => JSON.parse(fs.readFileSync(path.join(ROOT, "extension/manifest.json"), "utf8")),
  };

  const withErr = (cb, err, val) => { lastError = err ? { message: err } : undefined; try { cb && cb(val); } finally { lastError = undefined; } };

  const CDP_EVENTS = ["Page.javascriptDialogOpening", "Network.responseReceived", "Network.loadingFinished"];

  const chromeApi = {
    runtime,
    alarms: { create() {}, onAlarm: { addListener() {} } },
    notifications: { create() {} },
    storage: {
      local: {
        async get(keys, cb) {
          const ks = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(store);
          const out = Object.fromEntries(ks.filter((k) => k in store).map((k) => [k, store[k]]));
          if (cb) cb(out);
          return out;
        },
        async set(obj) { Object.assign(store, obj); },
        async remove(keys) { for (const k of [].concat(keys)) delete store[k]; },
      },
    },
    tabs: {
      onUpdated: { addListener() {} },
      create({ url }, cb) {
        (async () => {
          const page = await context.newPage();
          page.on("dialog", () => {}); // CDP שלנו מטפל בדיאלוגים - כמו בכרום
          const id = nextTab++;
          tabs.set(id, { page, cdp: null });
          page.goto(url).catch(() => {});
          await page.waitForLoadState("domcontentloaded").catch(() => {});
          cb({ id });
        })();
      },
      remove(tabId) { const t = tabs.get(tabId); if (t) { t.page.close().catch(() => {}); tabs.delete(tabId); } },
    },
    debugger: {
      attach({ tabId }, _v, cb) {
        (async () => {
          const t = tabs.get(tabId);
          t.cdp = await context.newCDPSession(t.page);
          for (const ev of CDP_EVENTS) t.cdp.on(ev, (params) => {
            if (ev === "Page.javascriptDialogOpening") dialogs.push(params.type);
            for (const l of debuggerListeners) l({ tabId }, ev, params);
          });
          cb && cb();
        })();
      },
      detach({ tabId }, cb) {
        const t = tabs.get(tabId);
        (t?.cdp ? t.cdp.detach() : Promise.resolve()).catch(() => {}).finally(() => cb && cb());
      },
      sendCommand({ tabId }, method, params, cb) {
        const t = tabs.get(tabId);
        if (!t?.cdp) return withErr(cb, "Debugger is not attached to the tab");
        if (harness.hangCdp && harness.hangCdp === method) return; // מדמה פקודה שלא חוזרת אף פעם
        t.cdp.send(method, params || {}).then((r) => withErr(cb, null, r), (e) => withErr(cb, e.message));
      },
      onEvent: { addListener: (l) => debuggerListeners.add(l), removeListener: (l) => debuggerListeners.delete(l) },
    },
    scripting: {
      async executeScript({ target, func, args }) {
        const t = tabs.get(target.tabId);
        const src = `(${func.toString()}).apply(null, ${JSON.stringify(args || [])})`;
        try {
          const result = await t.page.evaluate(src);
          return [{ result }];
        } catch (e) {
          // ניווט באמצע (location.href = ...) - בכרום מחזיר בלי תוצאה
          if (/context was destroyed|navigat/i.test(e.message)) return [{ result: undefined }];
          throw e;
        }
      },
    },
    downloads: (() => {
      const files = new Map();
      const listeners = new Set();
      let nextId = 1;
      return {
        download({ url }, cb) {
          const id = nextId++;
          const file = path.join(tmpDir, `dl_${id}.png`);
          fs.writeFileSync(file, PNG);
          files.set(id, file);
          withErr(cb, null, id);
          setTimeout(() => { for (const l of listeners) l({ id, state: { current: "complete" } }); }, 5);
        },
        search({ id }, cb) { cb(files.has(id) ? [{ id, filename: files.get(id), state: "complete" }] : []); },
        removeFile(id, cb) { try { fs.unlinkSync(files.get(id)); } catch {} cb && cb(); },
        erase() {},
        onChanged: { addListener: (l) => listeners.add(l), removeListener: (l) => listeners.delete(l) },
      };
    })(),
  };

  // fetch מתוך התוסף: השרת שלנו => נרשם; כתובת תמונה => PNG
  async function fakeFetch(url, init = {}) {
    const u = String(url);
    if (u.startsWith("https://matara-publisher.vercel.app")) {
      const body = init.body ? JSON.parse(init.body) : undefined;
      const parsed = new URL(u);
      const call = { method: init.method || "GET", path: parsed.pathname, query: Object.fromEntries(parsed.searchParams), headers: { ...(init.headers || {}) }, body };
      // failApi(call) => true: מדמה נפילת רשת לקריאה הזו (לא נרשמת כקריאה שהגיעה לשרת)
      if (harness.failApi && harness.failApi(call)) throw new TypeError("Failed to fetch");
      calls.push(call);
      const handler = Object.entries(apiResponses).find(([p]) => parsed.pathname.startsWith(p));
      const data = handler ? (typeof handler[1] === "function" ? handler[1]({ path: parsed.pathname, body }) : handler[1]) : { ok: true };
      return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u === IMAGE_URL) return new Response(PNG, { status: 200, headers: { "Content-Type": "image/png" } });
    return new Response("not found", { status: 404 });
  }

  const ctx = {
    __PUBLISH_TIMEOUT_MS: publishTimeoutMs,
    chrome: chromeApi,
    fetch: fakeFetch,
    Response, URL, console, btoa, atob, Uint8Array, Promise, Date, Math, JSON, Map, Set, Array, Object, String, Error,
    setTimeout: (fn, ms = 0) => setTimeout(fn, Math.max(0, ms * timeScale)),
    clearTimeout, setInterval: (fn, ms) => setInterval(fn, ms), clearInterval,
  };
  vm.createContext(ctx);
  const code = fs.readFileSync(path.join(ROOT, "extension/background.js"), "utf8");
  vm.runInContext(code, ctx, { filename: "background.js" });
  // פונקציות שאינן גלובליות (let/const) - חושפים לבדיקות
  vm.runInContext("globalThis.__ext = { publishPost, syncGroups, healthCheck: typeof healthCheck === 'function' ? healthCheck : null, updatePostStatus, autoLogin, tick, publishWithWatchdog, parseMemberCount }", ctx);
  store.deviceId = "device_test";

  return {
    setFailApi(fn) { harness.failApi = fn; },
    setHangCdp(method) { harness.hangCdp = method; },
    dialogs,
    ext: ctx.__ext,
    ctx,
    recorded,
    calls,
    store,
    openTabs: () => tabs.size,
    statusCalls: (postId) => calls.filter((c) => c.path === `/api/extension/jobs/${postId}` && c.body?.status),
    async close() { await browser.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); },
  };
}

export function makePost(scenario, { content = "דרושה מזכירה למשרד בנתניה, משרה מלאה", image = false, whatsapp = null, id } = {}) {
  return {
    id: id || `post_${scenario}_${Math.random().toString(36).slice(2, 7)}`,
    fbGroupId: scenario,
    campaign: { content, imageUrls: image ? [IMAGE_URL] : [], whatsappLink: whatsapp, whatsappMessage: null, emailLink: null },
  };
}
