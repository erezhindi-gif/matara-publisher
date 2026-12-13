"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useProfileFilter } from "@/lib/useProfileFilter";
import HealthPanel from "@/components/HealthPanel";

type Profile = { id: string; name: string; businessId: string; userId: string | null };

export default function SyncPage() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const businessFilter = useProfileFilter();
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobType, setJobType] = useState<string>("sync");
  const [jobStatus, setJobStatus] = useState<string | null>(null);
  const [groupCount, setGroupCount] = useState<number | null>(null);
  const [groupsFound, setGroupsFound] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<NodeJS.Timeout | null>(null);
  const [healthRefresh, setHealthRefresh] = useState(0);


  useEffect(() => {
    fetch("/api/profiles").then((r) => r.json()).then((data) => {
      if (!Array.isArray(data)) return;
      setProfiles(data);
      if (businessFilter !== "all") {
        const match = data.find((p: Profile) => p.userId === businessFilter);
        if (match) { setSelectedProfileId(match.id); return; }
      }
      if (data[0]) setSelectedProfileId(data[0].id);
    });
  }, [businessFilter]);

  useEffect(() => {
    if (!jobId) return;
    // כל 5 שניות ורק כשהדף מוצג (היה כל 2 שניות גם ברקע: סנכרון של 20 דקות = 600 פניות ל-Vercel)
    pollRef.current = setInterval(async () => {
      if (document.hidden) return;
      const res = await fetch(`/api/extension/sync/${jobId}`);
      if (!res.ok) return;
      const { job } = await res.json();
      setJobStatus(job.status);
      setJobType(job.type || "sync");
      setGroupCount(job.groupCount);
      setGroupsFound(job.groupsFound || 0);
      if (job.error) {
        // בדיקת תקינות שומרת דו"ח JSON - מציגים רק את הסיכום
        let msg = job.error;
        try { if (job.type === "healthcheck") msg = JSON.parse(job.error).summary || msg; } catch {}
        setError(msg);
      }
      if (["done", "failed", "cancelled"].includes(job.status)) {
        clearInterval(pollRef.current!);
        setHealthRefresh((n) => n + 1);
      }
    }, 5000);
    return () => clearInterval(pollRef.current!);
  }, [jobId]);

  async function startSync(type: "sync" | "dedup" | "healthcheck" | "members" = "sync") {
    const profile = profiles.find((p) => p.id === selectedProfileId);
    if (!profile) return;
    setError(null);
    setGroupCount(null);
    setGroupsFound(0);
    setJobType(type);
    setJobStatus("waiting");

    const res = await fetch("/api/extension/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ businessId: profile.businessId, profileId: profile.id, type }),
    });
    const { job } = await res.json();
    setJobId(job.id);
  }

  const selectedProfile = profiles.find((p) => p.id === selectedProfileId);
  const visibleProfiles = businessFilter === "all" ? profiles : profiles.filter((p) => p.userId === businessFilter);
  const isRunning = jobStatus === "waiting" || jobStatus === "running" || jobStatus === "pending";

  return (
    <main className="min-h-screen text-slate-900 px-4 md:px-8 pt-2 md:pt-8 pb-8" dir="rtl">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center gap-4 mb-8">
          <h1 className="text-2xl md:text-3xl font-extrabold">סנכרון קבוצות פייסבוק</h1>
        </div>

        {/* הוראות */}
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-5 mb-6">
          <h2 className="font-semibold text-blue-800 mb-2">איך זה עובד?</h2>
          <p className="text-sm text-blue-700">
            לחץ "סנכרן" - תוסף Matara Publisher בדפדפן שלך יפתח פייסבוק ברקע, יסרוק את הקבוצות שלך ויעלה אותן למערכת.
          </p>
          <p className="text-sm text-blue-600 mt-2 font-medium">⚡ חייב להיות מותקן תוסף Matara Publisher בדפדפן</p>
        </div>

        {/* בחירת פרופיל */}
        {businessFilter === "all" && visibleProfiles.length > 1 ? (
          <div className="bg-white border border-gray-200 rounded-2xl p-5 mb-4">
            <label className="block text-sm text-gray-700 mb-2">סנכרן קבוצות עבור:</label>
            <select
              className="w-full bg-gray-50 border border-gray-300 rounded-xl p-3 text-gray-900"
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
            >
              {visibleProfiles.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
        ) : selectedProfile ? (
          <div className="bg-white border border-gray-200 rounded-2xl p-5 mb-4">
            <div className="text-sm text-gray-500 mb-1">סנכרן קבוצות עבור:</div>
            <div className="font-semibold">{selectedProfile.name}</div>
          </div>
        ) : null}

        {/* כפתור סנכרון */}
        <button
          onClick={() => startSync("sync")}
          disabled={isRunning || !selectedProfileId}
          className="w-full brand-gradient hover:opacity-90 disabled:opacity-40 rounded-full p-4 font-semibold text-lg text-white transition-opacity shadow-lg shadow-cyan-500/20"
        >
          {isRunning && jobType === "sync" ? "מסנכרן..." : "סנכרן קבוצות עכשיו"}
        </button>

        {/* כפתור ניקוי כפילויות - חד פעמי, פותח כל זוג חשוד בפייסבוק לאימות לפני מיזוג */}
        <button
          onClick={() => startSync("dedup")}
          disabled={isRunning || !selectedProfileId}
          className="w-full mt-3 bg-white border border-gray-300 hover:bg-gray-50 disabled:opacity-50 rounded-2xl p-3 font-medium text-gray-700 transition-all"
        >
          {isRunning && jobType === "dedup" ? "מנקה כפילויות..." : "נקה כפילויות (חד פעמי, יכול לקחת עד שעה)"}
        </button>

        {/* מספרי חברים - פותח את עמוד כל קבוצה (בלי לפרסם) ושומר כמה חברים יש בה */}
        <button
          onClick={() => startSync("members")}
          disabled={isRunning || !selectedProfileId}
          data-testid="start-members"
          className="w-full mt-3 bg-white border border-gray-300 hover:bg-gray-50 disabled:opacity-50 rounded-2xl p-3 font-medium text-gray-700 transition-all"
        >
          {isRunning && jobType === "members" ? "סופר חברים..." : "👥 עדכון מספרי חברים בקבוצות (לא מפרסם כלום)"}
        </button>

        {/* בדיקת תקינות - פותח קבוצה ובודק שהכלים לפרסום עדיין במקום, בלי לפרסם */}
        <button
          onClick={() => startSync("healthcheck")}
          disabled={isRunning || !selectedProfileId}
          className="w-full mt-3 bg-white border border-gray-300 hover:bg-gray-50 disabled:opacity-50 rounded-2xl p-3 font-medium text-gray-700 transition-all"
        >
          {isRunning && jobType === "healthcheck" ? "בודק..." : "בדיקת תקינות פרסום (לא מפרסם כלום)"}
        </button>

        {/* סטטוס */}
        {jobStatus && (
          <div className={`mt-6 rounded-2xl p-5 text-center border ${
            jobStatus === "done" ? "bg-green-50 border-green-200" :
            jobStatus === "failed" ? "bg-red-50 border-red-200" :
            "bg-blue-50 border-blue-200"
          }`}>
            {jobStatus === "waiting" && (
              <div>
                <div className="text-2xl mb-2">⏳</div>
                <div className="font-semibold text-blue-800">ממתין לתוסף...</div>
                <div className="text-sm text-blue-600 mt-1">התוסף יתחיל תוך כמה דקות</div>
              </div>
            )}
            {(jobStatus === "pending" || jobStatus === "running") && (
              <div>
                <div className="text-2xl mb-2 animate-spin inline-block">⟳</div>
                <div className="font-semibold text-blue-800">{jobType === "dedup" ? "בודק כפילויות..." : jobType === "members" ? "סופר חברים בקבוצות..." : jobType === "healthcheck" ? "בודק את חלון הפרסום בפייסבוק..." : "סורק קבוצות..."}</div>
                {groupsFound > 0 && (
                  <div className="text-3xl font-bold text-blue-700 mt-2">{groupsFound}</div>
                )}
                <div className="text-sm text-blue-600 mt-1">
                  {jobType === "dedup"
                    ? (groupsFound > 0 ? "זוגות נבדקו עד כה" : "פייסבוק נפתח ברקע")
                    : jobType === "members"
                    ? (groupsFound > 0 ? "קבוצות נספרו עד כה" : "פייסבוק נפתח ברקע")
                    : (groupsFound > 0 ? "קבוצות נמצאו עד כה" : "פייסבוק נפתח ברקע")}
                </div>
              </div>
            )}
            {jobStatus === "done" && (
              <div>
                <div className="text-4xl mb-2">✅</div>
                <div className="font-semibold text-green-800">{jobType === "dedup" ? "ניקוי הכפילויות הושלם!" : jobType === "members" ? "מספרי החברים עודכנו!" : jobType === "healthcheck" ? "הכול תקין - הפרסום אמור לעבוד" : "סנכרון הושלם!"}</div>
                {jobType === "sync" && groupCount && <div className="text-green-700 mt-1">{groupCount} קבוצות נוספו למערכת</div>}
                <Link href="/templates" className="block mt-3 text-blue-600 hover:underline text-sm">
                  צפה בקבוצות ←
                </Link>
              </div>
            )}
            {jobStatus === "failed" && (
              <div>
                <div className="text-4xl mb-2">❌</div>
                <div className="font-semibold text-red-800">{jobType === "healthcheck" ? "בדיקת התקינות מצאה בעיה" : jobType === "members" ? "עדכון מספרי החברים נכשל" : "הסנכרון נכשל"}</div>
                {error && <div className="text-red-600 text-sm mt-1">{error}</div>}
                <div className="text-sm text-red-500 mt-2">ודא שהתוסף מותקן ופייסבוק פתוח</div>
              </div>
            )}
          </div>
        )}

        <div className="mt-6"><HealthPanel refreshKey={healthRefresh} onlyUserId={businessFilter === "all" ? null : businessFilter} /></div>
      </div>
    </main>
  );
}
