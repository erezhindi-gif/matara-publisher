// הטקסט המלא שהתוסף מקליד בפייסבוק - תוכן + וואטסאפ + מייל. חייב להיות זהה ל-fullText
// ב-extension/background.js (publishPost). בדיקה: tests/extension/postText.test.mjs.
// משמש לתצוגה המקדימה, כדי שמה שרואים לפני השליחה = מה שיוצא בפועל.
export type PostTextInput = {
  content: string;
  whatsappLink?: string | null;
  whatsappMessage?: string | null;
  emailLink?: string | null;
};

export function buildPostText(c: PostTextInput): string {
  let fullText = c.content || "";
  if (c.whatsappLink) {
    const waLink = c.whatsappMessage
      ? `${c.whatsappLink}?text=${encodeURIComponent(c.whatsappMessage)}`
      : c.whatsappLink;
    fullText += `\n\n📱 ליצירת קשר בוואטסאפ: ${waLink}`;
  }
  if (c.emailLink) fullText += `\n✉️ שלח קו"ח: ${c.emailLink}`;
  return fullText;
}
