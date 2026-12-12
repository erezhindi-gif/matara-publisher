"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import HealthPanel from "@/components/HealthPanel";
import { extensionStatus } from "@/lib/extensionStatus";
import { profileColorMap } from "@/lib/profileColors";

type Posting = { startHour: number; endHour: number; minGapMin: number; maxGapMin: number };
type ProfileRow = {
  id: string; name: string; userId: string | null; isActive: boolean;
  dailyLimit: number; postsToday: number; nextPostAt: string | null;
  extensionLastSeenAt?: string | null; posting?: Posting;
};
type CampaignLite = { status: string; userId: string | null; posts: { status: string; publishedAt?: string | null }[] };

const hh = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;

function nextPostText(p: ProfileRow, queued: number): string {
  if (!p.isActive) return "הפרופיל מושבת";
  if (queued === 0) return "אין פוסטים בתור";
  if (p.postsToday >= p.dailyLimit) return "הגיע למכסה היומית - ימשיך מחר";
  const next = p.nextPostAt ? new Date(p.nextPostAt) : null;
  if (next && next.getTime() > Date.now()) return `הפוסט הבא בערך ב-${next.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}`;
  const w = p.posting;
  if (w && !(w.startHour === 0 && w.endHour === 24)) return `הפוסט הבא בדקות הקרובות (בשעות ${hh(w.startHour)}-${hh(w.endHour)})`;
  return "הפוסט הבא בדקות הקרובות";
}

export default function Home() {
  const { data: session } = useSession();
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignLite[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const load = () => Promise.all([
      fetch("/api/profiles").then((r) => r.json()).catch(() => []),
      fetch("/api/campaigns").then((r) => r.json()).catch(() => []),
    ]).then(([p, c]) => {
      setProfiles(Array.isArray(p) ? p : []);
      setCampaigns(Array.isArray(c) ? c : []);
      setLoaded(true);
    });
    load();
    // רענון כל 2 דקות ורק כשהדף מוצג (חיסכון בפניות לשרת)
    const t = setInterval(() => { if (!document.hidden) load(); }, 120000);
    return () => clearInterval(t);
  }, []);

  const today = new Date().toDateString();
  const posts = campaigns.flatMap((c) => c.posts || []);
  const publishedToday = posts.filter((p) => p.publishedAt && new Date(p.publishedAt).toDateString() === today).length;
  const totalPublished = posts.filter((p) => p.status === "published").length;
  const pendingApproval = campaigns.filter((c) => c.status === "pending_approval").length;
  const queuedFor = (uid: string | null) =>
    campaigns.filter((c) => c.userId === uid && !["paused", "draft", "pending_approval", "rejected"].includes(c.status))
      .reduce((n, c) => n + (c.posts || []).filter((p) => p.status === "pending" || p.status === "running").length, 0);
  const colors = profileColorMap(profiles.map((p) => p.userId || p.id));
  const isAdmin = (session?.user as { role?: string })?.role === "admin";

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 p-4 md:p-8" dir="rtl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">ברוך הבא{session?.user?.name ? `, ${session.user.name}` : ""}</h1>
          <p className="text-sm text-gray-500 mt-1">מה קורה עכשיו</p>
        </div>
        {/* בטלפון התפריט סגור - שם הכפתור כאן. במחשב יש כבר כפתור בתפריט הצד */}
        <Link href="/campaigns/new" className="md:hidden brand-gradient hover:opacity-90 text-white rounded-full px-4 py-2 text-sm font-semibold">
          + קמפיין
        </Link>
      </div>

      <HealthPanel compact />

      {pendingApproval > 0 && (
        <Link href="/campaigns" className="flex items-center gap-3 bg-yellow-50 border border-yellow-200 rounded-2xl p-4 mb-6 hover:bg-yellow-100 transition-colors">
          <span className="text-2xl">🔔</span>
          <div className="flex-1">
            <div className="font-semibold text-yellow-800">יש {pendingApproval} קמפיין{pendingApproval > 1 ? "ים" : ""} שממתינים לאישורך</div>
            <div className="text-sm text-yellow-600">לחץ כדי לאשר או לדחות</div>
          </div>
          <span className="text-yellow-500">←</span>
        </Link>
      )}

      <div className="space-y-3 mb-6" data-testid="profile-rows">
        {loaded && profiles.length === 0 && (
          <div className="bg-white border border-gray-200 rounded-2xl p-5 text-sm text-gray-500">
            אין עדיין פרופיל. <Link href="/profiles" className="text-blue-600 underline">להוספת פרופיל</Link>
          </div>
        )}
        {profiles.map((p) => {
          const ext = extensionStatus(p.extensionLastSeenAt);
          const queued = queuedFor(p.userId);
          const pct = Math.min(100, Math.round((p.postsToday / Math.max(1, p.dailyLimit)) * 100));
          const color = colors[p.userId || p.id];
          return (
            <div key={p.id} className="bg-white border border-gray-200 rounded-2xl p-4 md:p-5" data-testid="profile-row">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  {isAdmin && <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: color?.dot }} />}
                  <span className="font-semibold truncate">{p.name}</span>
                  {!p.isActive && <span className="text-xs bg-gray-100 text-gray-500 rounded-full px-2 py-0.5">מושבת</span>}
                </div>
                <span className={`text-xs ${ext.cls}`}>{ext.text}</span>
              </div>
              <div className="mt-3">
                <div className="flex items-center justify-between text-xs text-gray-500 mb-1">
                  <span>פורסמו היום: <b className="text-gray-800">{p.postsToday}</b> מתוך {p.dailyLimit}</span>
                  <span>בתור: <b className="text-gray-800">{queued}</b></span>
                </div>
                <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div className="h-full rounded-full brand-gradient" style={{ width: `${pct}%` }} />
                </div>
                <div className="text-xs text-gray-500 mt-2">⏱ {nextPostText(p, queued)}</div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white border border-gray-200 rounded-2xl p-4">
          <div className="text-xs text-gray-500">פוסטים שיצאו היום</div>
          <div className="text-2xl font-bold text-green-600 mt-1">{publishedToday}</div>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-4">
          <div className="text-xs text-gray-500">סה״כ פוסטים שפורסמו</div>
          <div className="text-2xl font-bold text-blue-600 mt-1">{totalPublished.toLocaleString()}</div>
        </div>
      </div>
    </div>
  );
}
