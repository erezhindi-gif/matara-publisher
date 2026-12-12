"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getBusinessFilter } from "@/lib/businessFilter";
import { liveStatus } from "@/lib/liveStatus";
import CampaignCard from "@/components/CampaignCard";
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
    <main className="min-h-screen text-slate-900" dir="rtl">
      <div className="max-w-7xl mx-auto px-4 md:px-8 pt-2 md:pt-8 pb-6">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold">קמפיינים</h1>
            <p className="text-sm text-slate-500 mt-1">{loading ? "טוען..." : `${filtered.length} קמפיינים`}</p>
          </div>
          <Link href="/campaigns/new" className="hidden md:inline-flex bg-gradient-to-l from-cyan-400 to-purple-500 hover:opacity-90 text-white rounded-xl px-5 py-2.5 text-sm font-bold shadow-lg shadow-purple-500/30 transition-opacity">
            + קמפיין חדש
          </Link>
        </div>

        {/* Search + Filter */}
        <div className="flex flex-col sm:flex-row gap-3 mb-6">
          <input
            type="text"
            placeholder="חפש קמפיינים לפי שם, תבנית או תוכן..."
            className="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm shadow-sm focus:outline-none focus:border-indigo-400"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm shadow-sm focus:outline-none"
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
            {filtered.map((c) => (
              <CampaignCard
                key={c.id}
                c={c}
                color={isAdmin && c.userId ? colors[c.userId] : undefined}
                ownerName={isAdmin && c.userId ? profileName(c.userId) : undefined}
                onImage={setFullImage}
              />
            ))}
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
