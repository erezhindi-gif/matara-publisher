"use client";
// תצוגה מקדימה של הפוסט כמו שהוא ייראה בקבוצה: בדיוק הטקסט שהתוסף מקליד
// (buildPostText - כולל שורות הוואטסאפ והמייל), התמונות, ושם הפרופיל שמפרסם.
import { buildPostText } from "@/lib/postText";

function linkify(text: string) {
  const parts = text.split(/(https?:\/\/\S+)/g);
  return parts.map((part, i) =>
    /^https?:\/\//.test(part)
      ? <span key={i} className="text-blue-600 break-all">{part}</span>
      : <span key={i}>{part}</span>,
  );
}

export function IPhoneFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-[272px] relative">
      <div className="relative w-full h-[560px] rounded-[37px] border-[3px] border-zinc-700 bg-white overflow-hidden shadow-2xl shadow-cyan-500/10">
        <div className="absolute top-0 inset-x-0 h-10 flex items-end justify-between px-6 pb-1.5 text-xs font-semibold text-gray-900 z-10">
          <span>10:10</span>
          <span className="flex items-center gap-1 text-[10px]">📶 🛜 🔋</span>
        </div>
        <div className="absolute top-2 inset-x-0 flex justify-center z-10">
          <div className="w-24 h-6 bg-[#0a0e17] rounded-full" />
        </div>
        <div className="pt-10 px-4 pb-2 flex items-center justify-between border-b border-gray-100">
          <div className="flex items-center gap-3 text-gray-800">
            <span className="text-base">💬</span>
            <span className="text-base">🔍</span>
            <span className="text-base">➕</span>
          </div>
          <div className="text-lg font-bold text-blue-600" style={{ fontFamily: "Georgia, serif" }}>facebook</div>
        </div>
        <div className="px-2 pt-2 pb-6 h-[calc(560px-72px)] overflow-y-auto">{children}</div>
        <div className="absolute bottom-2 inset-x-0 flex justify-center">
          <div className="w-32 h-1.5 bg-gray-900/80 rounded-full" />
        </div>
      </div>
    </div>
  );
}

export function PostPreview({
  profileName, content, whatsappLink, whatsappMessage, emailLink, images, backgroundIndex, shortWa,
}: {
  // קישור וואטסאפ מקוצר מופעל לפרופיל: זה מה שיופיע בפוסט במקום הקישור הארוך
  shortWa?: string | null;
  profileName?: string | null;
  content: string;
  whatsappLink?: string | null;
  whatsappMessage?: string | null;
  emailLink?: string | null;
  images: string[];
  backgroundIndex?: number | null;
}) {
  const text = buildPostText(shortWa && whatsappLink
    ? { content, whatsappLink: shortWa, whatsappMessage: null, emailLink }
    : { content, whatsappLink, whatsappMessage, emailLink });
  const name = profileName || "הפרופיל שלך";
  return (
    <div>
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden" data-testid="post-preview">
        <div className="p-3 border-b border-gray-100 flex items-center gap-3">
          <div className="w-9 h-9 rounded-full brand-gradient flex items-center justify-center text-white font-bold text-sm">{name.trim()[0]}</div>
          <div>
            <div className="font-semibold text-sm text-gray-900">{name}</div>
            <div className="text-xs text-gray-500">עכשיו · 👥 קבוצה</div>
          </div>
        </div>
        <pre className="p-3 whitespace-pre-wrap font-sans text-sm leading-relaxed text-gray-900" data-testid="post-preview-text">
          {content ? linkify(text) : <span className="text-gray-400">תוכן הפוסט יופיע כאן...</span>}
        </pre>
        {images.length > 0 && (
          <div className={`grid gap-1 ${images.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
            {images.map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={src} alt="" className="w-full object-cover max-h-48" />
            ))}
          </div>
        )}
        <div className="px-4 py-2 border-t border-gray-100 flex gap-4 text-xs text-gray-400">
          <span>👍 אהבתי</span><span>💬 תגובה</span><span>↗️ שתף</span>
        </div>
      </div>
      {backgroundIndex && images.length === 0 ? (
        <p className="text-xs text-amber-600 mt-2 text-center">שימו לב: הרקע הצבעוני לא נשלח לפייסבוק - הפוסט יוצא כטקסט רגיל</p>
      ) : null}
    </div>
  );
}
