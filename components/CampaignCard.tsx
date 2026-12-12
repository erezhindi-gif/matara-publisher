"use client";

import Link from "next/link";
import { liveInfo } from "@/lib/liveStatus";
import type { ProfileColor } from "@/lib/profileColors";

export type CampaignCardData = {
  id: string;
  title: string;
  content: string;
  status: string;
  scheduledAt: string | null;
  templateIds: string;
  posts: { status: string }[];
  userId: string | null;
  imageUrls?: string[] | null;
  cancelledAt?: string | null;
};

const DAY_SHORT = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
const DEFAULT_COLOR: ProfileColor = { dot: "#6366f1", soft: "#e0e7ff", text: "#4338ca" };

// כרטיס קמפיין אחד - משותף לדף הקמפיינים ולמסך הבית, כדי שיראו אותו דבר בשני המקומות.
// color/ownerName מגיעים רק לאדמין (משתמש רגיל רואה רק את הקמפיינים שלו, בלי שם פרופיל).
// selected/onToggle/onDelete/isNew - רק בדף הקמפיינים (בחירה מרובה ומחיקה).
export default function CampaignCard({ c, color, ownerName, onImage, selected, onToggle, onDelete, isNew }: {
  c: CampaignCardData;
  color?: ProfileColor;
  ownerName?: string;
  onImage?: (url: string) => void;
  selected?: boolean;
  onToggle?: () => void;
  onDelete?: () => void;
  isNew?: boolean;
}) {
  const stop = (e: React.MouseEvent, fn?: () => void) => { e.preventDefault(); e.stopPropagation(); fn?.(); };
  const col = color || DEFAULT_COLOR;
  const info = liveInfo(c);
  const cnt = (s: string) => c.posts.filter((p) => p.status === s).length;
  const sent = cnt("published") + cnt("pending_admin");
  const waitingAdmin = cnt("pending_admin");
  const inQueue = cnt("pending") + cnt("running");
  const bad = cnt("failed") + cnt("group_suspended") + cnt("needs_membership_answer") + cnt("pending_limit");
  const total = c.posts.length;
  const pct = total ? Math.round((sent / total) * 100) : 0;
  let templateCount = 0;
  try { templateCount = JSON.parse(c.templateIds || "[]").length; } catch { templateCount = 0; }
  const when = c.scheduledAt ? new Date(c.scheduledAt) : null;
  const image = c.imageUrls?.[0];

  return (
    <Link
      href={`/campaigns/${c.id}`}
      data-testid="campaign-card"
      className={`group bg-white rounded-2xl overflow-hidden ${selected ? "ring-2 ring-indigo-500" : ""} shadow-[0_8px_24px_-14px_rgba(15,23,42,0.25)] hover:shadow-[0_14px_30px_-12px_rgba(79,70,229,0.35)] hover:-translate-y-0.5 transition-all flex flex-col`}
    >
      {/* ראש הכרטיס: התמונה של הקמפיין, ואם אין - גרדיאנט בצבע הפרופיל */}
      <div className="relative h-24" style={image ? undefined : { background: `linear-gradient(135deg, ${col.soft}, ${col.dot})` }}>
        {image && (
          <button
            type="button"
            title="פתיחת התמונה בגודל מלא"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onImage?.(image); }}
            className="absolute inset-0 w-full h-full cursor-zoom-in"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image} alt="" loading="lazy" className="w-full h-full object-cover" />
          </button>
        )}
        {!image && <span className="absolute left-4 top-3 text-4xl opacity-30 select-none">📣</span>}
        <span className={`absolute top-2.5 right-2.5 text-[11px] font-bold px-2.5 py-1 rounded-full shadow-sm ${info.bg} ${info.color}`}>
          {info.label}
        </span>
        {isNew && (
          <span data-testid="badge-new" className="absolute top-2.5 left-12 text-[11px] font-extrabold px-2 py-1 rounded-full bg-pink-500 text-white shadow-sm">חדש</span>
        )}
        {onToggle && (
          <button type="button" role="checkbox" aria-checked={!!selected} aria-label="בחירה למחיקה" data-testid="card-select"
            onClick={(e) => stop(e, onToggle)}
            className={`absolute top-2 left-2 w-8 h-8 rounded-lg grid place-items-center shadow-sm border-2 text-sm font-bold ${selected ? "bg-indigo-600 border-indigo-600 text-white" : "bg-white/95 border-slate-300 text-transparent hover:border-indigo-400"}`}>
            ✓
          </button>
        )}
        {onDelete && (
          <button type="button" title="מחיקת הקמפיין" aria-label="מחיקת הקמפיין" data-testid="card-delete"
            onClick={(e) => stop(e, onDelete)}
            className="absolute bottom-2 left-2 w-8 h-8 rounded-lg grid place-items-center bg-white/95 shadow-sm text-slate-500 hover:text-red-600 hover:bg-red-50">
            🗑
          </button>
        )}
        {ownerName && (
          <span className="absolute bottom-2.5 right-2.5 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-white shadow-sm max-w-[70%] truncate" style={{ color: col.text }}>
            {ownerName}
          </span>
        )}
      </div>

      <div className="p-4 flex flex-col flex-1">
        <h2 className="font-bold text-[15px] leading-tight line-clamp-2 group-hover:text-indigo-600 transition-colors">{c.title}</h2>
        <p className="text-xs text-slate-500 line-clamp-2 mt-1.5 leading-relaxed">{c.content}</p>

        <div className="mt-auto pt-3">
          {total > 0 ? (
            <>
              <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${pct}%`, background: col.dot }} />
              </div>
              <div className="flex flex-wrap gap-x-2 gap-y-0.5 mt-1.5 text-[11px] text-slate-500">
                <span><b className="text-slate-800">{sent}</b> מתוך {total} קבוצות</span>
                {waitingAdmin > 0 && <span className="text-amber-600">⏸ {waitingAdmin} ממתינים למנהל</span>}
                {inQueue > 0 && <span className="text-indigo-600">⏳ {inQueue} בתור</span>}
                {bad > 0 && <span className="text-red-600">✗ {bad} נכשלו</span>}
              </div>
            </>
          ) : (
            <div className="text-[11px]">
              {templateCount > 0 ? <span className="text-slate-500">{templateCount} תבניות</span> : <span className="text-orange-500">טרם הוקצו קבוצות</span>}
            </div>
          )}
          <div className="text-[11px] text-slate-400 mt-1">
            {when
              ? <>🗓️ {DAY_SHORT[when.getDay()]}׳ {when.toLocaleDateString("he-IL")} · {when.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}</>
              : "לא מתוזמן"}
          </div>
        </div>
      </div>
    </Link>
  );
}
