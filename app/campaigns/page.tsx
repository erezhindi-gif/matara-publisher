"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useProfileFilter } from "@/lib/useProfileFilter";
import { liveStatus } from "@/lib/liveStatus";
import ConfirmDialog from "@/components/ConfirmDialog";
import CampaignCard from "@/components/CampaignCard";
import ImageViewer from "@/components/ImageViewer";
import { useSession } from "next-auth/react";
import { profileColorMap } from "@/lib/profileColors";

// מה נחשב "הסתיים" (לספירה בכותרת ולאזהרת מחיקה). הרשימה מציגה הכול - מסננים בבורר הסטטוס
const FINISHED = ["done", "partial", "failed", "cancelled"];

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

  const businessFilter = useProfileFilter();
  const [now, setNow] = useState(0); // זמן הטעינה - ל"חדש" (לא Date.now() בזמן ציור)


  useEffect(() => {
    function fetchCampaigns() {
      fetch("/api/campaigns")
        .then((r) => r.json())
        .then((data) => { setCampaigns(Array.isArray(data) ? data : []); setLoading(false); setNow(Date.now()); });
    }
    fetchCampaigns();
    const interval = setInterval(() => { if (!document.hidden) fetchCampaigns(); }, 60000);
    return () => clearInterval(interval);
  }, []);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [toDelete, setToDelete] = useState<Campaign[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // רק הקמפיינים של הפרופיל שנבחר בבורר, מהחדש לישן
  const mine = campaigns
    .filter((c) => businessFilter === "all" || c.userId === businessFilter)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const isFinished = (c: Campaign) => FINISHED.includes(liveStatus(c));
  const counts = { active: mine.filter((c) => !isFinished(c)).length, finished: mine.filter(isFinished).length };
  const filtered = mine.filter((c) => {
    const matchSearch = !search || c.title.includes(search) || c.content.includes(search);
    const matchStatus = filterStatus === "all"
      || (filterStatus === "group-active" ? !isFinished(c) : filterStatus === "group-finished" ? isFinished(c) : liveStatus(c) === filterStatus);
    return matchSearch && matchStatus;
  });
  const statusCount = (st: string) => { const n = mine.filter((c) => liveStatus(c) === st).length; return n ? ` (${n})` : ""; };
  const isNew = (c: Campaign) => now > 0 && now - new Date(c.createdAt).getTime() < 86400000;
  const shownSelected = filtered.filter((c) => selected.has(c.id));
  const allShownSelected = filtered.length > 0 && shownSelected.length === filtered.length;

  function toggle(id: string) {
    setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  function selectAllShown() {
    // "בחר הכול" בוחר רק את מה שמוצג עכשיו (אחרי סטטוס וחיפוש)
    setSelected(allShownSelected ? new Set() : new Set(filtered.map((c) => c.id)));
  }
  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true); setDeleteError(null);
    const failed: string[] = [];
    for (const c of toDelete) {
      const r = await fetch(`/api/campaigns/${c.id}`, { method: "DELETE" }).catch(() => null);
      if (!r || !r.ok) failed.push(c.title);
    }
    const gone = new Set(toDelete.filter((c) => !failed.includes(c.title)).map((c) => c.id));
    setCampaigns((prev) => prev.filter((c) => !gone.has(c.id)));
    setSelected((prev) => new Set([...prev].filter((id) => !gone.has(id))));
    setDeleting(false); setToDelete(null);
    if (failed.length) setDeleteError(`לא הצלחתי למחוק: ${failed.join(", ")}`);
  }
  // השהיה/המשך לכמה קמפיינים יחד. קמפיין מושהה לא נשלח לתוסף (jobs מסנן paused)
  const [pausing, setPausing] = useState(false);
  async function setStatusMany(list: Campaign[], status: "paused" | "approved") {
    setPausing(true); setDeleteError(null);
    const failed: string[] = [];
    for (const c of list) {
      const r = await fetch(`/api/campaigns/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) }).catch(() => null);
      if (!r || !r.ok) failed.push(c.title);
      else setCampaigns((prev) => prev.map((x) => (x.id === c.id ? { ...x, status } : x)));
    }
    setPausing(false);
    if (failed.length) setDeleteError(`לא הצלחתי לעדכן: ${failed.join(", ")}`);
  }
  // כל המסומנים שעוד לא מושהים (גם שהסתיימו - כדי שלא יחזרו לרוץ בטעות, למשל קמפיין חוזר)
  // טיוטות לא נכללות: "המשך" מחזיר ל-approved, וזה היה מאשר טיוטה לפרסום בטעות
  const toPause = shownSelected.filter((c) => c.status !== "paused" && c.status !== "draft" && c.status !== "pending_approval");
  const toResume = shownSelected.filter((c) => c.status === "paused");
  const activeInDelete =(toDelete || []).filter((c) => !isFinished(c)).length;

  return (
    <main className="min-h-screen text-slate-900" dir="rtl">
      <div className="max-w-7xl mx-auto px-4 md:px-8 pt-2 md:pt-8 pb-6">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold">קמפיינים</h1>
            <p className="text-sm text-slate-500 mt-1">{loading ? "טוען..." : `${mine.length} קמפיינים · ${counts.active} פעילים ומתוזמנים · ${counts.finished} הסתיימו`}</p>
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
            <option value="all">{`כל הסטטוסים (${mine.length})`}</option>
            <option value="group-active">{`פעילים ומתוזמנים (${counts.active})`}</option>
            <option value="group-finished">{`הסתיימו (${counts.finished})`}</option>
            <option value="draft">{`טיוטה${statusCount("draft")}`}</option>
            <option value="scheduled">{`מתוזמן${statusCount("scheduled")}`}</option>
            <option value="queued">{`בתהליך פרסום${statusCount("queued")}`}</option>
            <option value="done">{`הושלם${statusCount("done")}`}</option>
            <option value="partial">{`הושלם עם תקלות${statusCount("partial")}`}</option>
            <option value="failed">{`נכשל${statusCount("failed")}`}</option>
            <option value="cancelled">{`בוטל${statusCount("cancelled")}`}</option>
            <option value="paused">{`מושהה${statusCount("paused")}`}</option>
          </select>
        </div>

        {!loading && filtered.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 mb-4 text-sm" data-testid="selection-bar">
            <button type="button" onClick={selectAllShown} data-testid="select-all"
              className="bg-white border border-slate-200 rounded-xl px-3 py-1.5 font-medium hover:border-indigo-300">
              {allShownSelected ? "נקה בחירה" : `בחר הכול (${filtered.length})`}
            </button>
            {shownSelected.length > 0 && (
              <>
                <span className="text-slate-600">נבחרו {shownSelected.length}</span>
                <button type="button" onClick={() => setToDelete(shownSelected)} data-testid="delete-selected"
                  className="bg-red-600 hover:bg-red-700 text-white rounded-xl px-3 py-1.5 font-bold">
                  🗑 {shownSelected.length === 1 ? "מחק קמפיין אחד" : `מחק ${shownSelected.length} קמפיינים`}
                </button>
                {toPause.length > 0 && (
                  <button type="button" disabled={pausing} onClick={() => setStatusMany(toPause, "paused")} data-testid="pause-selected"
                    className="bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white rounded-xl px-3 py-1.5 font-bold">
                    ⏸ {pausing ? "משהה..." : toPause.length === 1 ? "השהה קמפיין אחד" : `השהה ${toPause.length} קמפיינים`}
                  </button>
                )}
                {toResume.length > 0 && (
                  <button type="button" disabled={pausing} onClick={() => setStatusMany(toResume, "approved")} data-testid="resume-selected"
                    className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl px-3 py-1.5 font-bold">
                    ▶ {toResume.length === 1 ? "המשך קמפיין אחד" : `המשך ${toResume.length} קמפיינים`}
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {deleteError && <div className="mb-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{deleteError}</div>}

        {loading && <div className="text-center text-gray-400 py-20">טוען...</div>}

        {!loading && filtered.length === 0 && (
          <div className="text-center text-gray-400 py-20">
            <div className="text-5xl mb-4">📋</div>
            <p>{search || filterStatus !== "all" ? "לא נמצאו קמפיינים" : "אין קמפיינים עדיין"}</p>
            {!search && filterStatus === "all" && (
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
                isNew={isNew(c)}
                selected={selected.has(c.id)}
                onToggle={() => toggle(c.id)}
                onDelete={() => setToDelete([c])}
              />
            ))}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={!!toDelete}
        busy={deleting}
        title={toDelete?.length === 1 ? `למחוק את "${toDelete[0].title}"?` : `למחוק ${toDelete?.length || 0} קמפיינים?`}
        lines={[
          "המחיקה היא מהמערכת בלבד ואי אפשר לבטל אותה.",
          "פוסטים שכבר פורסמו נשארים בפייסבוק.",
          ...(activeInDelete > 0 ? [`${activeInDelete === 1 && toDelete?.length === 1 ? "הקמפיין פעיל" : `${activeInDelete} מהם פעילים`} - הפרסום ייעצר וכל מה שממתין בתור לא ייצא.`] : []),
        ]}
        confirmText={toDelete?.length === 1 ? "כן, למחוק" : `כן, למחוק ${toDelete?.length || 0}`}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
      <ImageViewer src={fullImage} onClose={() => setFullImage(null)} />
    </main>
  );
}
