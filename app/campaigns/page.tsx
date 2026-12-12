"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getBusinessFilter } from "@/lib/businessFilter";
import { liveStatus, liveInfo } from "@/lib/liveStatus";
import { useSession } from "next-auth/react";
import { profileColorMap } from "@/lib/profileColors";

type Campaign = {
  id: string;
  title: string;
  content: string;
  status: string;
  createdAt: string;
  scheduledAt: string | null;
  templateIds: string;
  business: { name: string; type: string };
  posts: { status: string }[];
  userId: string | null;
  imageUrls?: string[] | null;
};

const DAY_SHORT = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [fullImage, setFullImage] = useState<string | null>(null);
  const { data: session } = useSession();
  const isAdmin = (session?.user as { role?: string })?.role === "admin";
  const [profiles, setProfiles] = useState<{ userId: string | null; name: string }[]>([]);
  useEffect(() => {
    if (!isAdmin) return;
    fetch("/api/profiles").then((r) => r.json()).then((d) => { if (Array.isArray(d)) setProfiles(d); });
  }, [isAdmin]);
  // אדמין: צבע ושם הפרופיל על כל כרטיס - רואים מיד של מי כל קמפיין
  const colors = profileColorMap(profiles.map((p) => p.userId));
  const profileName = (uid: string | null) => profiles.find((p) => p.userId && p.userId === uid)?.name;

  useEffect(() => {
    if (!fullImage) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFullImage(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullImage]);
  const [businessFilter, setBusinessFilterState] = useState(() => getBusinessFilter());

  useEffect(() => {
    const handler = () => setBusinessFilterState(getBusinessFilter());
    window.addEventListener("businessFilterChange", handler);
    return () => window.removeEventListener("businessFilterChange", handler);
  }, []);

  useEffect(() => {
    function fetchCampaigns() {
      fetch("/api/campaigns")
        .then((r) => r.json())
        .then((data) => { setCampaigns(Array.isArray(data) ? data : []); setLoading(false); });
    }
    fetchCampaigns();
    const interval = setInterval(() => { if (!document.hidden) fetchCampaigns(); }, 60000);
    return () => clearInterval(interval);
  }, []);

  const filtered = campaigns.filter((c) => {
    const matchSearch = !search || c.title.includes(search) || c.content.includes(search);
    const matchStatus = filterStatus === "all" || liveStatus(c) === filterStatus;
    const matchBusiness = businessFilter === "all" || c.userId === businessFilter;
    return matchSearch && matchStatus && matchBusiness;
  });

  return (
    <main className="min-h-screen bg-gray-50 text-gray-900" dir="rtl">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-4 md:px-8 py-5">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <h1 className="text-xl font-bold">קמפיינים</h1>
          </div>
          <Link href="/campaigns/new" className="brand-gradient hover:opacity-90 text-white rounded-full px-5 py-2.5 text-sm font-semibold transition-opacity">
            + קמפיין חדש
          </Link>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 md:px-8 py-6">
        {/* Search + Filter */}
        <div className="flex flex-col sm:flex-row gap-3 mb-6">
          <input
            type="text"
            placeholder="חפש קמפיינים לפי שם, תבנית או תוכן..."
            className="flex-1 min-w-0 bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-blue-400"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
          >
            <option value="all">כל הסטטוסים</option>
            <option value="draft">טיוטה</option>
            <option value="pending_approval">ממתין לאישור</option>
            <option value="scheduled">מתוזמן</option>
            <option value="queued">בתהליך פרסום</option>
            <option value="done">הושלם</option>
            <option value="partial">הושלם עם תקלות</option>
            <option value="failed">נכשל</option>
            <option value="cancelled">בוטל</option>
            <option value="paused">מושהה</option>
          </select>
        </div>

        {loading && <div className="text-center text-gray-400 py-20">טוען...</div>}

        {!loading && filtered.length === 0 && (
          <div className="text-center text-gray-400 py-20">
            <div className="text-5xl mb-4">📋</div>
            <p>{search ? "לא נמצאו קמפיינים" : "אין קמפיינים עדיין"}</p>
            {!search && (
              <Link href="/campaigns/new" className="text-blue-500 hover:underline mt-2 inline-block text-sm">
                צור קמפיין ראשון
              </Link>
            )}
          </div>
        )}

        {/* Grid */}
        {!loading && filtered.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filtered.map((c) => {
              const statusInfo = liveInfo(c);
              const cnt = (s: string) => c.posts.filter((p) => p.status === s).length;
              const published = cnt("published");
              const waitingAdmin = cnt("pending_admin");
              const inQueue = cnt("pending") + cnt("running");
              const bad = cnt("failed") + cnt("group_suspended") + cnt("needs_membership_answer") + cnt("pending_limit");
              const total = c.posts.length;
              let templateCount = 0;
              try { templateCount = JSON.parse(c.templateIds || "[]").length; } catch { templateCount = 0; }
              const scheduledDate = c.scheduledAt ? new Date(c.scheduledAt) : null;

              return (
                <Link
                  key={c.id}
                  href={`/campaigns/${c.id}`}
                  className="bg-white border border-gray-200 rounded-2xl overflow-hidden hover:shadow-md hover:border-blue-300 transition-all group"
                >
                  {/* פס צבע לפי פרופיל (אדמין) */}
                  <div className="h-1.5 w-full" style={{ background: isAdmin && c.userId && colors[c.userId] ? colors[c.userId].dot : "#3b82f6" }} />

                  <div className="p-4">
                    {/* Status badge */}
                    <div className="flex items-center justify-between mb-3">
                      <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${statusInfo.bg} ${statusInfo.color}`}>
                        {statusInfo.label}
                      </span>
                      {isAdmin && c.userId && profileName(c.userId) ? (
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full truncate max-w-[45%]" style={{ background: colors[c.userId]?.soft, color: colors[c.userId]?.text }}>
                          {profileName(c.userId)}
                        </span>
                      ) : (
                        <span className="text-xs text-gray-400">{c.business.name.split(" ")[0]}</span>
                      )}
                    </div>

                    {/* Title + image thumbnail */}
                    <div className="flex items-start gap-3 mb-2">
                      {c.imageUrls?.[0] ? (
                        <button
                          type="button"
                          title="פתיחת התמונה בגודל מלא"
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setFullImage(c.imageUrls![0]); }}
                          className="shrink-0 w-16 h-16 rounded-lg overflow-hidden border border-gray-200 bg-gray-50 hover:ring-2 hover:ring-blue-400 transition"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={c.imageUrls[0]} alt="" loading="lazy" className="w-full h-full object-cover" />
                        </button>
                      ) : null}
                      <h2 className="font-semibold text-sm leading-tight line-clamp-3 group-hover:text-blue-600 transition-colors">
                        {c.title}
                      </h2>
                    </div>

                    {/* Content preview */}
                    <p className="text-xs text-gray-500 line-clamp-3 mb-4 leading-relaxed">
                      {c.content}
                    </p>

                    {/* Footer */}
                    <div className="border-t border-gray-100 pt-3 space-y-1.5">
                      {scheduledDate ? (
                        <div className="flex items-center justify-between text-xs text-gray-500">
                          <span className="font-medium">
                            {DAY_SHORT[scheduledDate.getDay()]}׳ {scheduledDate.toLocaleDateString("he-IL")}
                          </span>
                          <span className="font-semibold text-gray-700">
                            {scheduledDate.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}
                          </span>
                        </div>
                      ) : (
                        <div className="text-xs text-gray-400">לא מתוזמן</div>
                      )}
                      <div className="text-xs text-gray-400">
                        {total > 0
                          ? <span className="flex flex-wrap gap-x-2">
                              <span>{total} קבוצות</span>
                              <span className="text-green-600">✓ {published} פורסמו</span>
                              {waitingAdmin > 0 && <span className="text-amber-600">⏸ {waitingAdmin} ממתינים למנהל</span>}
                              {inQueue > 0 && <span className="text-purple-600">⏳ {inQueue} בתור</span>}
                              {bad > 0 && <span className="text-red-600">✗ {bad} נכשלו</span>}
                            </span>
                          : templateCount > 0
                            ? <span className="text-gray-500">{templateCount} תבניות</span>
                            : <span className="text-orange-500">טרם הוקצו קבוצות</span>
                        }
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
      {/* תמונה בגודל מלא */}
      {fullImage && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6 cursor-zoom-out"
          onClick={() => setFullImage(null)}
        >
          <button
            type="button"
            onClick={() => setFullImage(null)}
            className="absolute top-4 left-4 bg-white/90 hover:bg-white text-gray-800 rounded-full w-10 h-10 text-xl"
            aria-label="סגירה"
          >
            ✕
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={fullImage} alt="תמונת הקמפיין" className="max-w-full max-h-full object-contain rounded-lg shadow-2xl" />
        </div>
      )}
    </main>
  );
}
