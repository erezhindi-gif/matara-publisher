"use client";
import { useEffect } from "react";

// תמונת קמפיין בגודל מלא בלי להיכנס לקמפיין - משותף לדף הקמפיינים, מסך הבית ולוח התזמונים.
// סגירה: לחיצה בכל מקום, כפתור ✕ או Esc.
export default function ImageViewer({ src, onClose }: { src: string | null; onClose: () => void }) {
  useEffect(() => {
    if (!src) return;
    // capture + עצירה: Esc סוגר רק את התמונה, לא גם את החלון שמתחתיה (תצוגה מהירה בלוח)
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [src, onClose]);
  if (!src) return null;
  return (
    <div data-testid="image-viewer" className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-6 cursor-zoom-out"
      onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <button type="button" onClick={(e) => { e.stopPropagation(); onClose(); }}
        className="absolute top-4 left-4 bg-white/90 hover:bg-white text-gray-800 rounded-full w-10 h-10 text-xl" aria-label="סגירה">
        ✕
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="תמונת הקמפיין" className="max-w-full max-h-full object-contain rounded-lg shadow-2xl" />
    </div>
  );
}
