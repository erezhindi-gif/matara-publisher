// קיצור קישור הוואטסאפ בפוסט.
// הקישור המלא (wa.me/972...?text=<הודעה מקודדת>) יוצא ארוך מאוד, כי כל אות בעברית
// הופכת ל-9 תווים (%D7%94...). במקומו הפוסט מקבל <אתר>/w/<מזהה קמפיין>, וכתובת
// זו מעבירה ל-wa.me עם ההודעה. פועל לכל הפרופילים כברירת מחדל (אפשר לכבות לפרופיל).
export function fullWaLink(whatsappLink: string, whatsappMessage?: string | null): string {
  return whatsappMessage ? `${whatsappLink}?text=${encodeURIComponent(whatsappMessage)}` : whatsappLink;
}

// מעבירים רק לוואטסאפ - שהכתובת לא תשמש להפניה לאתר זר
export function isWhatsappUrl(u: string): boolean {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && ["wa.me", "api.whatsapp.com", "chat.whatsapp.com"].includes(url.hostname);
  } catch { return false; }
}

// קוד קצר: 8 התווים האחרונים של מזהה הקמפיין (החלק האקראי שלו) - כמו EZPost (/wa/dmTXQw).
// הכתובת /w/<מזהה מלא> עדיין עובדת, בשביל פוסטים שכבר פורסמו.
export const SHORT_CODE_LEN = 8;
export function shortWaLink(origin: string, campaignId: string): string {
  return `${origin.replace(/\/$/, "")}/w/${campaignId.slice(-SHORT_CODE_LEN)}`;
}
