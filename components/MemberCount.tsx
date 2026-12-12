// מספר חברים בקבוצה - תצוגה אחידה בכל המקומות שמציגים קבוצות.
// המספר מגיע מהתוסף בזמן הפרסום לקבוצה, אז קבוצה שעוד לא פורסם אליה מוצגת כ"עוד לא ידוע".
export function formatMembers(n: number | null | undefined): string | null {
  if (!n || n < 1) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString("he-IL", { maximumFractionDigits: 1 })} מיליון`;
  if (n >= 10_000) return `${(n / 1000).toLocaleString("he-IL", { maximumFractionDigits: 1 })} אלף`;
  return n.toLocaleString("he-IL");
}

export default function MemberCount({ n, className = "" }: { n: number | null | undefined; className?: string }) {
  const text = formatMembers(n);
  return text ? (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-bold rounded-full px-2 py-0.5 bg-indigo-50 text-indigo-700 ${className}`} data-testid="member-count">
      👥 {text} חברים
    </span>
  ) : (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap text-[11px] rounded-full px-2 py-0.5 bg-slate-100 text-slate-400 ${className}`}
      title="המספר יתעדכן לבד אחרי הפרסום הראשון לקבוצה הזו" data-testid="member-count">
      👥 עוד לא ידוע
    </span>
  );
}
