"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession, signOut } from "next-auth/react";
import { getBusinessFilter, setBusinessFilter } from "@/lib/businessFilter";
import { profileColorMap } from "@/lib/profileColors";

type ProfileItem = { id: string; name: string; userId: string | null };

const NAV = [
  { href: "/",           icon: "🏠", label: "מה קורה עכשיו" },
  { href: "/campaigns",  icon: "📣", label: "קמפיינים" },
  { href: "/profiles",   icon: "👤", label: "פרופילים" },
  { href: "/templates",  icon: "🧩", label: "תבניות קבוצות" },
  { href: "/schedule",   icon: "🗓️", label: "לוח תזמונים" },
  { href: "/analytics",  icon: "📊", label: "אנליטיקס" },
  { href: "/sync",       icon: "🔄", label: "סנכרון קבוצות" },
  { href: "/settings",   icon: "⚙️", label: "הגדרות" },
];

// סרגל תחתון בטלפון: 4 הדפים העיקריים + "עוד" שפותח את התפריט המלא
const TABS = [
  { href: "/",          icon: "🏠", label: "בית" },
  { href: "/campaigns", icon: "📣", label: "קמפיינים" },
  { href: "/schedule",  icon: "🗓️", label: "לוח" },
  { href: "/profiles",  icon: "👤", label: "פרופילים" },
];

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`${small ? "w-8 h-8 text-xs" : "w-9 h-9 text-sm"} rounded-xl bg-gradient-to-br from-cyan-400 to-purple-500 flex items-center justify-center text-white shadow-lg shadow-purple-500/30`}>▶</span>
      <span className={`${small ? "text-lg" : "text-xl"} font-extrabold tracking-tight`}>Matara <span className="opacity-60">post</span></span>
    </div>
  );
}

export default function Sidebar() {
  const path = usePathname();
  const router = useRouter();
  const { data: session } = useSession();

  const [filter, setFilter] = useState("all");
  const [profiles, setProfiles] = useState<ProfileItem[]>([]);
  const [open, setOpen] = useState(false); // תפריט מלא בטלפון
  // השם שמוצג: שם הפרופיל (משתמש רגיל). שם הכניסה נשמר ב-session מרגע ההתחברות, אז
  // אחרי שינוי שם הפרופיל הוא היה ממשיך להציג את השם הישן
  const [ownName, setOwnName] = useState<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- קריאה חד-פעמית מ-localStorage (לא זמין בשרת)
    setFilter(getBusinessFilter());
    const handler = () => setFilter(getBusinessFilter());
    window.addEventListener("businessFilterChange", handler);
    return () => window.removeEventListener("businessFilterChange", handler);
  }, []);

  useEffect(() => {
    // רשימת הפרופילים נטענת רק לאדמין - משתמש רגיל לא מקבל אותה בכלל
    // משתמש רגיל: בחירה שנשארה בדפדפן מאדמין (מחשב משותף) לא תסתיר לו את הנתונים שלו
    if (session?.user && (session.user as { role?: string }).role !== "admin" && getBusinessFilter() !== "all") {
      setBusinessFilter("all");
    }
    // משתמש רגיל: מקבל מהשרת רק את הפרופיל שלו - רק בשביל השם שמוצג למטה (לא רשימה)
    if (session?.user && (session.user as { role?: string }).role !== "admin") {
      fetch("/api/profiles").then((r) => r.json()).then((data) => {
        if (Array.isArray(data) && data[0]?.name) setOwnName(String(data[0].name));
      }).catch(() => {});
    }
    if ((session?.user as { role?: string })?.role === "admin") {
      fetch("/api/profiles").then((r) => r.json()).then((data) => {
        if (Array.isArray(data)) {
          setProfiles(data);
          // אפס פילטר לא תקין
          const validValues = ["all", ...data.map((p: ProfileItem) => p.userId || p.id)];
          if (!validValues.includes(getBusinessFilter())) {
            setBusinessFilter("all");
            setFilter("all");
          }
        }
      });
    }
  }, [session]);

  function handleFilterChange(val: string) {
    setBusinessFilter(val);
    setFilter(val);
    setOpen(false);
    router.refresh();
  }

  // (אחרי כל ה-hooks - return מוקדם לפניהם שובר את סדר ה-hooks של React)
  if (path === "/login") return null;
  const colors = profileColorMap(profiles.map((p) => p.userId || p.id));
  const isAdmin = (session?.user as { role?: string })?.role === "admin";

  return (
    <>
    {/* טלפון: פס עליון לבן עם לוגו וכפתור לתפריט המלא */}
    <div className="md:hidden sticky top-0 z-40 h-16 bg-[var(--background)]/90 backdrop-blur text-[#1e1b4b] flex items-center justify-between px-4" dir="rtl">
      <Logo small />
      <button onClick={() => setOpen(true)} aria-label="פתיחת תפריט" className="w-10 h-10 rounded-xl bg-white shadow-md shadow-slate-900/10 flex items-center justify-center text-lg">☰</button>
    </div>

    {/* טלפון: סרגל כפתורים תחתון, כמו באפליקציה */}
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 flex justify-around pt-2 pb-[max(0.6rem,env(safe-area-inset-bottom))]" dir="rtl" data-testid="tabbar">
      {TABS.map((t) => {
        const on = isActive(path, t.href);
        return (
          <Link key={t.href} href={t.href} className={`flex flex-col items-center gap-0.5 text-[11px] min-w-14 ${on ? "text-indigo-600 font-bold" : "text-slate-500"}`}>
            <span className={`text-lg leading-6 ${on ? "" : "grayscale opacity-70"}`}>{t.icon}</span>
            {t.label}
          </Link>
        );
      })}
      <button onClick={() => setOpen(true)} className="flex flex-col items-center gap-0.5 text-[11px] min-w-14 text-slate-500">
        <span className="text-lg leading-6">⋯</span>
        עוד
      </button>
    </nav>

    {/* טלפון: כפתור עגול ליצירת קמפיין */}
    {path !== "/campaigns/new" && (
      <Link href="/campaigns/new" aria-label="קמפיין חדש"
        className="md:hidden fixed bottom-20 left-4 z-30 w-14 h-14 rounded-2xl bg-gradient-to-br from-cyan-400 to-purple-500 text-white text-3xl flex items-center justify-center shadow-xl shadow-purple-500/40">
        +
      </Link>
    )}

    {open && <div className="md:hidden fixed inset-0 bg-slate-900/50 z-40" onClick={() => setOpen(false)} />}
    <aside
      className={`w-64 bg-gradient-to-b from-[#1e1b4b] to-[#312e81] text-indigo-100 flex flex-col flex-shrink-0 fixed inset-y-0 right-0 z-50 overflow-y-auto transition-transform duration-200 ${open ? "translate-x-0" : "translate-x-full"} md:sticky md:top-0 md:h-screen md:translate-x-0 md:z-auto`}
      dir="rtl"
    >
      <button onClick={() => setOpen(false)} aria-label="סגירת תפריט" className="md:hidden absolute top-6 left-4 w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center">✕</button>
      <div className="px-5 py-6 text-white"><Logo /></div>

      {/* בחירת פרופיל - אדמין בלבד */}
      {isAdmin && profiles.length > 0 && (
        <div className="mx-3 mb-2 p-2 rounded-2xl bg-white/5">
          <div className="text-[11px] text-indigo-200/60 mb-1.5 px-2 pt-1">מציג את</div>
          <button
            onClick={() => handleFilterChange("all")}
            className={`w-full text-right px-3 py-2 rounded-xl text-sm transition-colors ${filter === "all" ? "bg-white text-indigo-900 font-bold" : "text-indigo-100/80 hover:bg-white/10"}`}
          >
            כל הפרופילים
          </button>
          {profiles.map((p) => {
            const key = p.userId || p.id;
            return (
              <button
                key={p.id}
                onClick={() => handleFilterChange(key)}
                className={`w-full text-right px-2 py-1.5 mt-1 rounded-xl text-sm transition-colors flex items-center gap-2 ${filter === key ? "bg-white text-indigo-900 font-bold" : "text-indigo-100/80 hover:bg-white/10"}`}
              >
                <span className="w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center text-white text-xs font-bold" style={{ background: colors[key]?.dot }}>
                  {p.name.trim().slice(0, 1)}
                </span>
                <span className="truncate">{p.name}</span>
              </button>
            );
          })}
        </div>
      )}

      <nav className="flex-1 py-2 space-y-1 px-3">
        {NAV.map((item) => {
          const active = isActive(path, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className={`flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm transition-colors ${
                active ? "bg-white/15 text-white font-bold border-r-[3px] border-cyan-400" : "text-indigo-100/70 hover:text-white hover:bg-white/5"
              }`}
            >
              <span className="text-base w-5 text-center">{item.icon}</span>
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="px-4 pb-4">
        <Link
          href="/campaigns/new"
          onClick={() => setOpen(false)}
          className="flex items-center justify-center gap-2 w-full bg-gradient-to-l from-cyan-400 to-purple-500 hover:opacity-90 text-white rounded-xl px-4 py-3 text-sm font-bold transition-opacity shadow-lg shadow-purple-900/40"
        >
          + קמפיין חדש
        </Link>
      </div>

      <div className="px-4 py-4 border-t border-white/10 flex items-center gap-3">
        <div className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center text-sm font-bold text-white flex-shrink-0">
          {(ownName || session?.user?.name || "?").trim().slice(0, 1)}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-white truncate">{ownName || session?.user?.name || "..."}</div>
          <div className="text-xs text-indigo-200/50 truncate">{session?.user?.email}</div>
        </div>
        <button
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="text-xs text-indigo-200/60 hover:text-white transition-colors flex-shrink-0"
        >
          יציאה
        </button>
      </div>
    </aside>
    </>
  );
}
