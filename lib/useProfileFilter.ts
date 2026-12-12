"use client";
import { useSyncExternalStore } from "react";
import { getBusinessFilter } from "@/lib/businessFilter";

// הבחירה בבורר "מציג את" (userId של פרופיל, או "all").
// useSyncExternalStore ולא useState(() => getBusinessFilter()): בטעינה מלאה של הדף
// השרת מחזיר "all", ו-useState היה נשאר "all" גם אחרי hydration - הדף הציג את כל
// הפרופילים למרות שנבחר אחד. כאן React מחליף לערך האמיתי מיד אחרי hydration,
// וגם מתעדכן מיד כשמשנים את הבורר.
function subscribe(cb: () => void) {
  window.addEventListener("businessFilterChange", cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener("businessFilterChange", cb);
    window.removeEventListener("storage", cb);
  };
}

export function useProfileFilter(): string {
  return useSyncExternalStore(subscribe, getBusinessFilter, () => "all");
}
