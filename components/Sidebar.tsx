"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession, signOut } from "next-auth/react";
import { getBusinessFilter, setBusinessFilter } from "@/lib/businessFilter";
import { profileColorMap } from "@/lib/profileColors";

type ProfileItem = { id: string; name: string; userId: string | null };

const NAV = [
  { href: "/campaigns",  icon: "⊞", label: "ניהול קמפיינים" },
  { href: "/profiles",   icon: "👤", label: "פרופילי פייסבוק" },
  { href: "/templates",  icon: "◧", label: "תבניות לקבוצות" },
  { href: "/schedule",   icon: "◷", label: "לוח תזמונים" },
  { href: "/analytics",  icon: "📊", label: "אנליטיקס" },
  { href: "/sync",       icon: "↻", label: "סנכרון קבוצות" },
  { href: "/settings",   icon: "⚙", label: "הגדרות" },
];

export default function Sidebar() {
  const path = usePathname();
  const router = useRouter();
  const { data: session } = useSession();

  const [filter, setFilter] = useState("all");
  const [profiles, setProfiles] = useState<ProfileItem[]>([]);
  const [open, setOpen] = useState(false); // תפריט בטלפון

  useEffect(() => {
    setFilter(getBusinessFilter());
    const handler = () => setFilter(getBusinessFilter());
    window.addEventListener("businessFilterChange", handler);
    return () => window.removeEventListener("businessFilterChange", handler);
  }, []);

  useEffect(() => {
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

  return (
    <>
    {/* טלפון: פס עליון עם כפתור תפריט. התפריט עצמו נפתח מהצד ולא תופס את המסך כל הזמן */}
    <div className="md:hidden sticky top-0 z-40 h-14 bg-[#1c1934] text-white flex items-center justify-between px-4" dir="rtl">
      <div className="flex items-center gap-1.5">
        <span className="text-lg font-extrabold tracking-tight">Matara</span>
        <span className="w-5 h-5 rounded-md brand-gradient flex items-center justify-center text-white text-[10px]">▶</span>
        <span className="text-lg font-extrabold tracking-tight text-white/70">post</span>
      </div>
      <button onClick={() => setOpen(true)} aria-label="פתיחת תפריט" className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-xl">☰</button>
    </div>
    {open && <div className="md:hidden fixed inset-0 bg-black/50 z-40" onClick={() => setOpen(false)} />}
    <aside
      className={`w-64 bg-[#1c1934] text-white flex flex-col flex-shrink-0 fixed inset-y-0 right-0 z-50 overflow-y-auto transition-transform duration-200 ${open ? "translate-x-0" : "translate-x-full"} md:static md:translate-x-0 md:min-h-screen md:z-auto`}
      dir="rtl"
    >
      <button onClick={() => setOpen(false)} aria-label="סגירת תפריט" className="md:hidden absolute top-5 left-4 w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center">✕</button>
      {/* Logo - סמל משולש/play בגרדיאנט המותג, כמו סימן "פרסום/שידור" */}
      <div className="px-6 py-7 flex items-center gap-2">
        <span className="text-2xl font-extrabold tracking-tight">Matara</span>
        <span className="w-6 h-6 rounded-lg brand-gradient flex items-center justify-center text-white text-xs">▶</span>
        <span className="text-2xl font-extrabold tracking-tight text-white/70">post</span>
      </div>

      {/* Profile selector - אדמין בלבד */}
      {(session?.user as { role?: string })?.role === "admin" && profiles.length > 0 && (
        <div className="px-3 py-3 mx-3 mb-1 rounded-2xl bg-white/5">
          <div className="text-xs text-white/40 mb-2 px-1 pt-1">פרופיל פעיל</div>
          <div className="space-y-1 pb-1">
            <button
              onClick={() => handleFilterChange("all")}
              className={`w-full text-right px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                filter === "all" ? "bg-[var(--brand-solid)] text-white" : "text-white/50 hover:text-white hover:bg-white/10"
              }`}
            >
              כל הפרופילים
            </button>
            {profiles.map((p) => (
              <button
                key={p.id}
                onClick={() => handleFilterChange(p.userId || p.id)}
                className={`w-full text-right px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                  filter === (p.userId || p.id) ? "bg-[var(--brand-solid)] text-white" : "text-white/50 hover:text-white hover:bg-white/10"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: colors[p.userId || p.id]?.dot }} />
                  {p.name}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Nav */}
      <nav className="flex-1 py-4 space-y-1.5 px-4">
        {NAV.map((item) => {
          const active = path === item.href || path.startsWith(item.href + "/");
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className={`flex items-center justify-between px-4 py-3 rounded-xl text-sm font-medium transition-colors ${
                active ? "bg-blue-600 text-white" : "text-white/60 hover:text-white hover:bg-white/5"
              }`}
            >
              <span>{item.label}</span>
              <span className="text-base w-5 text-center">{item.icon}</span>
            </Link>
          );
        })}
      </nav>

      {/* New campaign button */}
      <div className="px-4 pb-4">
        <Link
          href="/campaigns/new"
          onClick={() => setOpen(false)}
          className="flex items-center justify-center gap-2 w-full brand-gradient hover:opacity-90 text-white rounded-full px-4 py-3 text-sm font-semibold transition-opacity shadow-lg shadow-cyan-500/20"
        >
          <span>קמפיין חדש</span>
          <span>+</span>
        </Link>
      </div>

      {/* User */}
      <div className="px-4 py-4 border-t border-white/10 flex items-center gap-3">
        <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-xs font-semibold flex-shrink-0">
          {(session?.user?.name || "?").slice(0, 2)}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-white truncate">{session?.user?.name || "..."}</div>
          <div className="text-xs text-white/40 truncate">{session?.user?.email}</div>
        </div>
        <button
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="text-xs text-white/40 hover:text-white transition-colors flex-shrink-0"
        >
          יציאה
        </button>
      </div>
    </aside>
    </>
  );
}
