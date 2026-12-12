import { describe, it, expect } from "vitest";
import { pickOwnerProfile, waLinkFromPhone } from "@/lib/ownerProfile";

// שלושה פרופילים, שניים מהם באותו עסק - בדיוק המצב שבו המספר של נועה דלף לקמפיין של אפרת
const profiles = [
  { id: "p_noa", userId: "u_noa", businessId: "recruitment", whatsappPhone: "050-1111111" },
  { id: "p_efrat", userId: "u_efrat", businessId: "recruitment", whatsappPhone: "050-2222222" },
  { id: "p_erez", userId: "u_erez", businessId: "carpentry", whatsappPhone: null },
];

describe("מספר הוואטסאפ בקמפיין חדש שייך לפרופיל שמפרסם אותו", () => {
  it("משתמשת רגילה (אפרת) מקבלת את המספר שלה גם כשנועה באותו עסק ומופיעה ראשונה", () => {
    const p = pickOwnerProfile(profiles, { isAdmin: false, sidebarFilter: "all", sessionUserId: "u_efrat" });
    expect(p?.id).toBe("p_efrat");
    expect(waLinkFromPhone(p?.whatsappPhone)).toBe("https://wa.me/972502222222");
  });
  it("אדמין שבחר את אפרת בסרגל - המספר של אפרת", () => {
    expect(pickOwnerProfile(profiles, { isAdmin: true, sidebarFilter: "u_efrat", sessionUserId: "u_erez" })?.id).toBe("p_efrat");
  });
  it("אדמין בלי בחירה - הפרופיל שלו עצמו, ואם אין לו מספר - אין מספר (לא של מישהו אחר)", () => {
    const p = pickOwnerProfile(profiles, { isAdmin: true, sidebarFilter: "all", sessionUserId: "u_erez" });
    expect(p?.id).toBe("p_erez");
    expect(waLinkFromPhone(p?.whatsappPhone)).toBeNull();
  });
  it("משתמש בלי פרופיל - אין פרופיל (לא הראשון ברשימה)", () => {
    expect(pickOwnerProfile(profiles, { isAdmin: false, sidebarFilter: "all", sessionUserId: "u_other" })).toBeUndefined();
  });
});
