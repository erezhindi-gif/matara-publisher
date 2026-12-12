"use client";

import { useEffect, useState } from "react";

// תוצאת בדיקת התקינות האחרונה של התוסף לכל פרופיל (ראה healthCheck בתוסף).
// "compact" = רק אזהרה אדומה כשמשהו נכשל (לדף הבית); אחרת - רשימה מלאה (לדף הסנכרון).
export type HealthRow = {
  profileId: string; userId?: string | null; profileName: string; checkedAt: string | null; ok: boolean | null;
  summary: string | null; steps: { name: string; ok: boolean; detail?: string }[]; version: string | null;
};

// onlyUserId: כשאדמין בחר פרופיל בבורר - להציג רק אותו
export default function HealthPanel({ compact = false, refreshKey = 0, onlyUserId = null }: { compact?: boolean; refreshKey?: number; onlyUserId?: string | null }) {
  const [allRows, setRows] = useState<HealthRow[]>([]);
  const rows = onlyUserId ? allRows.filter((r) => r.userId === onlyUserId || r.profileId === onlyUserId) : allRows;
  useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then((d) => setRows(Array.isArray(d) ? d : [])).catch(() => {});
  }, [refreshKey]);

  const failing = rows.filter((r) => r.ok === false);
  if (compact) {
    if (failing.length === 0) return null;
    return (
      <div className="bg-orange-50 border border-orange-200 rounded-2xl p-4 mb-5 flex items-start gap-3">
        <span className="text-xl leading-6">⚠️</span>
        <div className="flex-1 min-w-0">
          <div className="font-bold text-orange-900">פייסבוק שינתה משהו - פרסום עלול להיכשל</div>
          {failing.map((r) => (
            <div key={r.profileId} className="text-sm text-orange-800 mt-0.5">{r.profileName}: {r.summary}</div>
          ))}
        </div>
        <a href="/sync" className="flex-shrink-0 bg-orange-600 hover:bg-orange-700 text-white rounded-xl px-4 py-2 text-sm font-bold">לבדיקה</a>
      </div>
    );
  }

  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-5">
      <h2 className="font-semibold mb-1">בדיקת תקינות פרסום</h2>
      <p className="text-xs text-gray-500 mb-3">פעם ביום התוסף פותח קבוצה ובודק שתיבת הכתיבה, שדה התמונה וכפתור הפרסום עדיין במקום. לא מקליד ולא מפרסם כלום.</p>
      {rows.length === 0 && <div className="text-sm text-gray-500">אין עדיין תוצאות</div>}
      {rows.map((r) => (
        <div key={r.profileId} className="border-t border-gray-100 py-2 text-sm">
          <div className="flex justify-between">
            <span className="font-medium">{r.profileName}</span>
            <span className={r.ok === null ? "text-gray-400" : r.ok ? "text-green-700" : "text-red-700"}>
              {r.ok === null ? "טרם נבדק" : r.ok ? "✓ תקין" : "✗ נמצאה בעיה"}
              {r.checkedAt && <span className="text-gray-400 mr-2">{new Date(r.checkedAt).toLocaleString("he-IL")}</span>}
            </span>
          </div>
          {r.ok === false && r.steps.filter((s) => !s.ok).map((s, i) => (
            <div key={i} className="text-red-600 text-xs mt-1">✗ {s.name}{s.detail ? ` - ${s.detail}` : ""}</div>
          ))}
        </div>
      ))}
    </div>
  );
}
