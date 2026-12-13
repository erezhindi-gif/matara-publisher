"use client";
// דף תוצאות קמפיין: סיכום לפי מצב + שורה לכל קבוצה עם מצב, שעה, סיבה וקישור לפייסבוק.
import MemberCount from "@/components/MemberCount";
import { useState } from "react";
import { PostRow, statusMeta, shortReason, facebookLink, summarize } from "@/lib/postStatus";

const FILTERS = [
  { key: "all", label: "הכול" },
  { key: "ok", label: "פורסמו" },
  { key: "waiting", label: "ממתינים למנהל הקבוצה" },
  { key: "problem", label: "בעיות" },
  { key: "queue", label: "בתור" },
] as const;

export function CampaignResults({ posts, onRetryFailed, memberCounts }: { posts: PostRow[]; onRetryFailed?: () => void; memberCounts?: Record<string, number | null> }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const s = summarize(posts);
  const shown = filter === "all" ? posts : posts.filter((p) => statusMeta(p.status).group === filter);
  const count = (k: string) => (k === "all" ? posts.length : s[k as "ok" | "waiting" | "problem" | "queue"]);

  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-5" data-testid="campaign-results">
      <div className="flex items-center justify-between mb-3">
        <div className="font-semibold text-sm">תוצאות לפי קבוצה</div>
        {posts.some((p) => p.status === "failed") && onRetryFailed && (
          <button onClick={onRetryFailed} className="text-xs bg-orange-100 hover:bg-orange-200 text-orange-700 px-3 py-1.5 rounded-lg transition-colors">
            🔄 נסה שוב נכשלים
          </button>
        )}
      </div>

      <div className="grid grid-cols-4 gap-2 mb-3 text-center">
        <div className="bg-green-50 rounded-xl p-2"><div className="text-lg font-bold text-green-700">{s.ok}</div><div className="text-xs text-green-700">פורסמו</div></div>
        <div className="bg-amber-50 rounded-xl p-2"><div className="text-lg font-bold text-amber-700">{s.waiting}</div><div className="text-xs text-amber-700">ממתינים למנהל הקבוצה</div></div>
        <div className="bg-red-50 rounded-xl p-2"><div className="text-lg font-bold text-red-700">{s.problem}</div><div className="text-xs text-red-700">בעיות</div></div>
        <div className="bg-gray-50 rounded-xl p-2"><div className="text-lg font-bold text-gray-600">{s.queue}</div><div className="text-xs text-gray-500">בתור</div></div>
      </div>

      {memberCounts && (() => {
        // לכמה אנשים זה מגיע: סכום החברים בקבוצות שפורסם בהן, ובכל קבוצות הקמפיין
        const n = (p: PostRow) => memberCounts[p.fbGroupId] || 0;
        const reached = posts.filter((p) => p.status === "published" || p.status === "pending_admin").reduce((a, p) => a + n(p), 0);
        const total = posts.reduce((a, p) => a + n(p), 0);
        const known = posts.filter((p) => n(p) > 0).length;
        return (
          <div className="bg-indigo-50 text-indigo-800 rounded-xl px-3 py-2 mb-3 text-sm" data-testid="reach">
            {known === 0
              ? <span className="text-indigo-500">👥 מספרי החברים עוד לא ידועים - אפשר לעדכן בדף &quot;סנכרון קבוצות&quot;</span>
              : <>👥 <b>{reached.toLocaleString("he-IL")}</b> אנשים בקבוצות שפורסם בהן · <b>{total.toLocaleString("he-IL")}</b> בכל קבוצות הקמפיין
                  {known < posts.length && <span className="text-indigo-500"> (ידוע ל-{known} מתוך {posts.length} קבוצות)</span>}</>}
          </div>
        );
      })()}

      <div className="flex gap-1 mb-3 flex-wrap">
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => setFilter(f.key)}
            className={`text-xs rounded-full px-3 py-1 ${filter === f.key ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>
            {f.label} ({count(f.key)})
          </button>
        ))}
      </div>

      <div className="divide-y divide-gray-100 max-h-[28rem] overflow-y-auto">
        {shown.length === 0 && <div className="text-sm text-gray-400 py-3">אין קבוצות במצב הזה</div>}
        {shown.map((p) => {
          const meta = statusMeta(p.status);
          const reason = shortReason(p);
          const link = facebookLink(p);
          const withImage = (p.status === "published" || p.status === "pending_admin") && p.error?.includes("blob-preview בדיאלוג: כן");
          return (
            <div key={p.id} className="py-2.5 text-sm" data-testid="result-row">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="truncate text-gray-800">{p.groupName}</span>
                    {memberCounts && <MemberCount n={memberCounts[p.fbGroupId]} />}
                  </div>
                  <div className={`text-xs ${meta.color}`}>
                    {meta.label}
                    {withImage && <span title="פורסם עם תמונה (אומת)" className="mr-1">📷</span>}
                    {p.publishedAt && <span className="text-gray-400 mr-2">{new Date(p.publishedAt).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}</span>}
                  </div>
                </div>
                <a href={link.href} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-600 hover:underline whitespace-nowrap">{link.text} ↗</a>
              </div>
              {reason && <div className="text-xs text-gray-500 mt-1 bg-gray-50 rounded-lg px-2 py-1">סיבה: {reason}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
