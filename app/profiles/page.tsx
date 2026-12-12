"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { getBusinessFilter } from "@/lib/businessFilter";

type Profile = {
  id: string;
  name: string;
  fbUsername: string;
  edgeProfile: string;
  dailyLimit: number;
  postsToday: number;
  isActive: boolean;
  whatsappPhone: string | null;
  business: { name: string; type: string };
  userId: string | null;
  extensionLastSeenAt?: string | null;
  posting?: Posting;
};

type Posting = { startHour: number; endHour: number; minGapMin: number; maxGapMin: number };
const DEFAULT_POSTING: Posting = { startHour: 0, endHour: 24, minGapMin: 3, maxGapMin: 6 };
const hourLabel = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
function postingText(p?: Posting): string {
  const x = p || DEFAULT_POSTING;
  const hours = x.startHour === 0 && x.endHour === 24 ? "כל היום" : `${hourLabel(x.startHour)}-${hourLabel(x.endHour)}`;
  return `${hours}, כל ${x.minGapMin}-${x.maxGapMin} דק'`;
}

// מתי התוסף של הפרופיל פנה לשרת לאחרונה. התוסף פונה לפחות פעם ב-5 דקות כשהמחשב
// דולק, אז יותר מ-15 דקות = מחשב כבוי, כרום סגור או תוסף תקוע.
function extensionStatus(lastSeen?: string | null): { text: string; cls: string } {
  if (!lastSeen) return { text: "התוסף עוד לא התחבר", cls: "text-gray-400" };
  const min = Math.floor((Date.now() - new Date(lastSeen).getTime()) / 60000);
  if (min <= 15) return { text: "🟢 התוסף מחובר", cls: "text-green-600" };
  const ago = min < 60 ? `${min} דקות` : min < 48 * 60 ? `${Math.floor(min / 60)} שעות` : `${Math.floor(min / 1440)} ימים`;
  return { text: `🔴 התוסף לא פנה כבר ${ago} - מחשב כבוי או כרום סגור?`, cls: "text-red-600" };
}



export default function ProfilesPage() {
  const { data: session } = useSession();
  const isAdmin = (session?.user as { role?: string })?.role === "admin";
  const userBusinessId = (session?.user as { businessId?: string })?.businessId || "recruitment";
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: "", fbUsername: "", edgeProfile: "Default", businessId: userBusinessId, businessName: "", dailyLimit: 150, whatsappPhone: "", workerEmail: "", workerPassword: "" });
  const [businessFilter, setBusinessFilterState] = useState(() => getBusinessFilter());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", fbUsername: "", dailyLimit: 150, whatsappPhone: "", posting: DEFAULT_POSTING });
  const [newPassword, setNewPassword] = useState("");
  const [businesses, setBusinesses] = useState<{ id: string; name: string }[]>([]);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    setBusinessFilterState(getBusinessFilter());
    const handler = () => setBusinessFilterState(getBusinessFilter());
    window.addEventListener("businessFilterChange", handler);
    return () => window.removeEventListener("businessFilterChange", handler);
  }, []);

  useEffect(() => {
    fetchProfiles();
    fetch("/api/businesses").then((r) => r.json()).then((d) => setBusinesses(Array.isArray(d) ? d.filter((b) => b.id) : [])).catch(() => {});
  }, []);

  function fetchProfiles() {
    fetch("/api/profiles").then((r) => r.json()).then((data) => {
      setProfiles(Array.isArray(data) ? data : []);
      setLoading(false);
    });
  }

  async function createProfile() {
    if (!form.name.trim() || !form.fbUsername.trim()) return;
    setSaving(true);
    setCreateError(null);
    const res = await fetch("/api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // עסק חדש (שם) גובר על בחירה מהרשימה
      body: JSON.stringify(form.businessName.trim() ? { ...form, businessId: "" } : form),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setCreateError(d.error || "ההוספה נכשלה");
      setSaving(false);
      return;
    }
    setForm({ name: "", fbUsername: "", edgeProfile: "Default", businessId: userBusinessId, businessName: "", dailyLimit: 150, whatsappPhone: "", workerEmail: "", workerPassword: "" });
    setShowNew(false);
    setSaving(false);
    fetchProfiles();
  }

  async function toggleActive(p: Profile) {
    await fetch(`/api/profiles/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !p.isActive }),
    });
    fetchProfiles();
  }

  async function deleteProfile(id: string) {
    if (!confirm("למחוק פרופיל זה?")) return;
    await fetch(`/api/profiles/${id}`, { method: "DELETE" });
    fetchProfiles();
  }

  function startEdit(p: Profile) {
    setEditingId(p.id);
    setNewPassword("");
    setEditForm({ name: p.name, fbUsername: p.fbUsername, dailyLimit: p.dailyLimit, whatsappPhone: p.whatsappPhone || "", posting: p.posting || DEFAULT_POSTING });
  }

  async function saveEdit() {
    if (!editingId) return;
    if (newPassword && newPassword.length < 8) { alert("סיסמה חייבת להיות לפחות 8 תווים"); return; }
    setSaving(true);
    const res = await fetch(`/api/profiles/${editingId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newPassword ? { ...editForm, newPassword } : editForm),
    });
    setSaving(false);
    if (!res.ok) { const d = await res.json().catch(() => ({})); alert(d.error || "השמירה נכשלה"); return; }
    if (newPassword) alert("הסיסמה עודכנה");
    setNewPassword("");
    setEditingId(null);
    fetchProfiles();
  }

  const filtered = businessFilter === "all" ? profiles : profiles.filter((p) => p.userId === businessFilter);
  const active = filtered.filter((p) => p.isActive).length;
  const todayTotal = filtered.reduce((sum, p) => sum + (p.postsToday || 0), 0);

  return (
    <main className="min-h-screen bg-gray-50 text-gray-900" dir="rtl">
      <div className="bg-white border-b border-gray-200 px-8 py-5">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link href="/" className="text-gray-400 hover:text-gray-700 text-sm">← ראשי</Link>
            <h1 className="text-xl font-bold">פרופילי פייסבוק</h1>
          </div>
          <button onClick={() => setShowNew(true)} className="brand-gradient hover:opacity-90 text-white rounded-full px-5 py-2.5 text-sm font-semibold transition-opacity">
            + הוסף פרופיל
          </button>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-8 py-6">
        {/* Stats */}
        <div className="grid grid-cols-3 gap-4 mb-6">
          <div className="bg-white border border-gray-200 rounded-2xl p-4 text-center">
            <div className="text-2xl font-bold text-blue-600">{filtered.length}</div>
            <div className="text-xs text-gray-500 mt-1">פרופילים</div>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-4 text-center">
            <div className="text-2xl font-bold text-green-600">{active}</div>
            <div className="text-xs text-gray-500 mt-1">פעילים</div>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-4 text-center">
            <div className="text-2xl font-bold text-purple-600">{todayTotal}</div>
            <div className="text-xs text-gray-500 mt-1">פרסומים היום</div>
          </div>
        </div>


        {/* Info */}
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 mb-6 text-sm text-blue-700">
          כל פרופיל מחובר לפייסבוק שלו, עם תוסף משלו שמתחבר עם האימייל של הפרופיל. אין הגבלה על מספר הפרופילים.
        </div>

        {/* New profile form */}
        {showNew && (
          <div className="bg-white border border-blue-400 rounded-2xl p-5 mb-6 shadow-sm">
            <h2 className="font-semibold mb-4 text-gray-900">פרופיל חדש</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-sm text-gray-600 mb-1">שם לזיהוי</label>
                <input className="w-full bg-gray-50 border border-gray-300 rounded-xl p-3 text-gray-900" placeholder="למשל: אריאל - גיוס" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">שם משתמש פייסבוק</label>
                <input className="w-full bg-gray-50 border border-gray-300 rounded-xl p-3 text-gray-900" placeholder="ariel.cohen" value={form.fbUsername} onChange={(e) => setForm({ ...form, fbUsername: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm text-gray-600 mb-1">עסק קיים</label>
                  <select className="w-full bg-gray-50 border border-gray-300 rounded-xl p-3 text-gray-900" value={form.businessId} onChange={(e) => setForm({ ...form, businessId: e.target.value })}>
                    {businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm text-gray-600 mb-1">או עסק חדש</label>
                  <input
                    className="w-full bg-gray-50 border border-gray-300 rounded-xl p-3 text-gray-900"
                    placeholder="רק אם העסק לא ברשימה"
                    value={form.businessName || ""}
                    onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">מגבלה יומית (קבוצות)</label>
                <input className="w-full bg-gray-50 border border-gray-300 rounded-xl p-3 text-gray-900" type="number" max={200} value={form.dailyLimit} onChange={(e) => setForm({ ...form, dailyLimit: parseInt(e.target.value) || 150 })} />
                <p className="text-xs text-gray-400 mt-1">מקסימום 200 ביום (הגנה מחסימת פייסבוק)</p>
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">מספר וואטסאפ לאישורים</label>
                <input
                  className="w-full bg-gray-50 border border-gray-300 rounded-xl p-3 text-gray-900"
                  placeholder="050-0000000"
                  value={form.whatsappPhone}
                  onChange={(e) => setForm({ ...form, whatsappPhone: e.target.value })}
                  dir="ltr"
                />
                <p className="text-xs text-gray-400 mt-1">ההודעה תישלח למספר זה כשקמפיין מחכה לאישור</p>
              </div>
              <div className="border-t border-gray-200 pt-3">
                <div className="text-sm font-medium text-gray-700 mb-1">כניסה לפרופיל (חובה)</div>
                <p className="text-xs text-gray-400 mb-2">עם האימייל והסיסמה האלה נכנסים לאתר בדפדפן של הפרופיל, והתוסף שם מפרסם רק בשמו. אימייל חדש שלא קיים במערכת, סיסמה של 8 תווים לפחות.</p>
                <div className="space-y-2">
                  <input
                    className="w-full bg-gray-50 border border-gray-300 rounded-xl p-3 text-gray-900"
                    placeholder="אימייל לעובד (worker@example.com)"
                    type="email"
                    value={form.workerEmail}
                    onChange={(e) => setForm({ ...form, workerEmail: e.target.value })}
                    dir="ltr"
                  />
                  <input
                    className="w-full bg-gray-50 border border-gray-300 rounded-xl p-3 text-gray-900"
                    placeholder="סיסמה (8 תווים לפחות)"
                    type="text"
                    value={form.workerPassword}
                    onChange={(e) => setForm({ ...form, workerPassword: e.target.value })}
                    dir="ltr"
                  />
                </div>
              </div>
              {createError && <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-xl p-3">{createError}</div>}
              <div className="flex gap-3 pt-1">
                <button onClick={() => setShowNew(false)} className="flex-1 bg-gray-100 hover:bg-gray-200 rounded-xl p-3 text-sm transition-colors">ביטול</button>
                <button onClick={createProfile} disabled={!form.name.trim() || !form.fbUsername.trim() || !form.workerEmail.trim() || form.workerPassword.length < 8 || saving} className="flex-1 brand-gradient hover:opacity-90 disabled:opacity-40 text-white rounded-full p-3 text-sm font-semibold transition-opacity">
                  {saving ? "שומר..." : "הוסף פרופיל"}
                </button>
              </div>
            </div>
          </div>
        )}

        {loading && <div className="text-center text-gray-400 py-20">טוען...</div>}

        {!loading && filtered.length === 0 && (
          <div className="text-center text-gray-400 py-20">
            <div className="text-5xl mb-4">👤</div>
            <p className="font-medium">אין פרופילים עדיין</p>
            <p className="text-sm mt-1">הוסף את פרופילי הפייסבוק שישמשו לפרסום</p>
          </div>
        )}

        <div className="space-y-3">
          {filtered.map((p) => (
            <div key={p.id} className={`bg-white border rounded-2xl p-5 ${editingId === p.id ? "border-blue-400 shadow-sm" : "border-gray-200"}`}>
              {editingId === p.id ? (
                <div className="space-y-3">
                  <div className="font-semibold text-sm text-gray-700 mb-2">עריכת פרופיל</div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">שם</label>
                      <input className="w-full border border-gray-300 rounded-xl p-2.5 text-sm" value={editForm.name} onChange={e => setEditForm({...editForm, name: e.target.value})} />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">שם משתמש פייסבוק</label>
                      <input className="w-full border border-gray-300 rounded-xl p-2.5 text-sm" value={editForm.fbUsername} onChange={e => setEditForm({...editForm, fbUsername: e.target.value})} />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">מגבלה יומית</label>
                      <input type="number" className="w-full border border-gray-300 rounded-xl p-2.5 text-sm" max={200} value={editForm.dailyLimit} onChange={e => setEditForm({...editForm, dailyLimit: parseInt(e.target.value)||150})} />
                    </div>
                  </div>
                  <div className="bg-gray-50 border border-gray-200 rounded-xl p-3">
                    <div className="text-xs font-medium text-gray-700 mb-2">🕐 מתי לפרסם (שעון ישראל)</div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-xs text-gray-500">משעה
                        <select className="w-full border border-gray-300 rounded-lg p-2 text-sm mt-1 bg-white" value={editForm.posting.startHour}
                          onChange={e => setEditForm({...editForm, posting: {...editForm.posting, startHour: parseInt(e.target.value)}})}>
                          {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                        </select>
                      </label>
                      <label className="text-xs text-gray-500">עד שעה
                        <select className="w-full border border-gray-300 rounded-lg p-2 text-sm mt-1 bg-white" value={editForm.posting.endHour}
                          onChange={e => setEditForm({...editForm, posting: {...editForm.posting, endHour: parseInt(e.target.value)}})}>
                          {Array.from({ length: 24 }, (_, i) => i + 1).map(h => <option key={h} value={h}>{h === 24 ? "24:00 (חצות)" : hourLabel(h)}</option>)}
                        </select>
                      </label>
                      <label className="text-xs text-gray-500">הפסקה בין פוסטים: לפחות (דקות)
                        <input type="number" min={2} max={120} className="w-full border border-gray-300 rounded-lg p-2 text-sm mt-1" value={editForm.posting.minGapMin}
                          onChange={e => setEditForm({...editForm, posting: {...editForm.posting, minGapMin: parseInt(e.target.value) || 3}})} />
                      </label>
                      <label className="text-xs text-gray-500">ולכל היותר (דקות)
                        <input type="number" min={2} max={180} className="w-full border border-gray-300 rounded-lg p-2 text-sm mt-1" value={editForm.posting.maxGapMin}
                          onChange={e => setEditForm({...editForm, posting: {...editForm.posting, maxGapMin: parseInt(e.target.value) || 6}})} />
                      </label>
                    </div>
                    <p className="text-xs text-gray-400 mt-2">בכל פעם נבחרת הפסקה אקראית בטווח - נראה טבעי יותר לפייסבוק. 00:00 עד 24:00 = כל היום.</p>
                  </div>
                  <div>
                    <label className="block text-xs text-gray-500 mb-1">📱 מספר וואטסאפ (לקישור בפוסטים)</label>
                    <input className="w-full border border-gray-300 rounded-xl p-2.5 text-sm" placeholder="0500000000" dir="ltr" value={editForm.whatsappPhone} onChange={e => setEditForm({...editForm, whatsappPhone: e.target.value})} />
                  </div>
                  {isAdmin && (
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">🔑 סיסמה חדשה לכניסה לדשבורד (ריק = ללא שינוי, לפחות 8 תווים)</label>
                      <input type="password" autoComplete="new-password" className="w-full border border-gray-300 rounded-xl p-2.5 text-sm" dir="ltr" value={newPassword} onChange={e => setNewPassword(e.target.value)} />
                    </div>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button onClick={() => setEditingId(null)} className="flex-1 bg-gray-100 hover:bg-gray-200 rounded-xl p-2.5 text-sm">ביטול</button>
                    <button onClick={saveEdit} disabled={saving} className="flex-1 brand-gradient hover:opacity-90 disabled:opacity-40 text-white rounded-full p-2.5 text-sm font-semibold transition-opacity">{saving ? "שומר..." : "שמור"}</button>
                  </div>
                </div>
              ) : (
              <>
              <div className="flex items-start justify-between mb-3">
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <h2 className="font-semibold">{p.name}</h2>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${p.isActive ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"}`}>
                      {p.isActive ? "פעיל" : "מושבת"}
                    </span>
                  </div>
                  <div className="text-sm text-gray-600">@{p.fbUsername}</div>
                  <div className="text-xs text-gray-400 mt-0.5">{p.business.name}</div>
                  {p.whatsappPhone && <div className="text-xs text-green-600 mt-0.5">📱 {p.whatsappPhone}</div>}
                  {p.userId && (() => { const st = extensionStatus(p.extensionLastSeenAt); return <div className={`text-xs mt-0.5 ${st.cls}`}>{st.text}</div>; })()}
                </div>
                <div className="flex gap-2">
                  <button onClick={() => startEdit(p)} className="text-xs bg-blue-50 hover:bg-blue-100 text-blue-600 rounded-lg px-3 py-1.5 transition-colors">ערוך</button>
                  <button onClick={() => toggleActive(p)} className={`text-xs rounded-lg px-3 py-1.5 transition-colors ${p.isActive ? "bg-gray-100 hover:bg-red-50 hover:text-red-600 text-gray-600" : "bg-green-50 hover:bg-green-100 text-green-600"}`}>
                    {p.isActive ? "השבת" : "הפעל"}
                  </button>
                  <button onClick={() => deleteProfile(p.id)} className="text-xs bg-red-50 hover:bg-red-100 text-red-600 rounded-lg px-3 py-1.5 transition-colors">מחק</button>
                </div>
              </div>
              <div className="border-t border-gray-100 pt-3 flex items-center justify-between">
                <div className="flex gap-4 text-xs text-gray-500">
                  <span>מגבלה: <span className="font-medium text-gray-700">{p.dailyLimit}</span>/יום</span>
                  <span>🕐 <span className="font-medium text-gray-700">{postingText(p.posting)}</span></span>
                  <span>היום: <span className={`font-medium ${(p.postsToday || 0) > p.dailyLimit * 0.8 ? "text-red-600" : "text-gray-700"}`}>{p.postsToday || 0}</span></span>
                </div>
              </div>
            </>
            )}
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
