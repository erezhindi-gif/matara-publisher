"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import MemberCount, { formatMembers } from "@/components/MemberCount";

type Group = {
  id: string;
  name: string;
  memberCount: number | null;
  fbGroupId: string;
};

type Template = {
  id: string;
  name: string;
  business: { name: string; id: string };
  groups: Group[];
};

export default function TemplateDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [template, setTemplate] = useState<Template | null>(null);
  const [loading, setLoading] = useState(true);
  const [showPicker, setShowPicker] = useState(false);
  const [allGroups, setAllGroups] = useState<Group[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [showPickerScrollTop, setShowPickerScrollTop] = useState(false);
  const [sortByMembers, setSortByMembers] = useState(false);
  const pickerListRef = useRef<HTMLDivElement>(null);

  useEffect(() => { fetchTemplate(); }, [id]);

  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 400);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  function fetchTemplate() {
    fetch("/api/templates")
      .then((r) => r.json())
      .then((data) => {
        const t = data.find((t: Template) => t.id === id);
        setTemplate(t || null);
        setLoading(false);
      });
  }

  async function openPicker() {
    setShowPicker(true);
    setLoadingGroups(true);
    setSearch("");
    setSelected(new Set());
    const res = await fetch("/api/groups");
    const groups: Group[] = await res.json();
    const inTemplate = new Set(template?.groups.map((g) => g.fbGroupId) || []);
    setAllGroups(groups.filter((g) => !inTemplate.has(g.fbGroupId)));
    setLoadingGroups(false);
  }

  const filtered = useMemo(() => {
    if (!search.trim()) return allGroups;
    const q = search.toLowerCase();
    return allGroups.filter((g) => g.name.toLowerCase().includes(q));
  }, [allGroups, search]);

  const currentGroupCount = template?.groups.length || 0;

  function toggleGroup(fbGroupId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(fbGroupId)) {
        next.delete(fbGroupId);
      } else {
        next.add(fbGroupId);
      }
      return next;
    });
  }

  async function addSelected() {
    if (selected.size === 0) return;
    setSaving(true);
    const toAdd = allGroups.filter((g) => selected.has(g.fbGroupId));
    for (const g of toAdd) {
      await fetch(`/api/templates/${id}/groups`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: g.name, memberCount: g.memberCount, fbGroupId: g.fbGroupId }),
      });
    }
    setSaving(false);
    setShowPicker(false);
    fetchTemplate();
  }

  async function removeGroup(groupId: string, groupName: string) {
    if (!confirm(`למחוק את הקבוצה "${groupName}"?`)) return;
    await fetch(`/api/templates/${id}/groups`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ groupId }),
    });
    fetchTemplate();
  }

  async function removeAllGroups() {
    if (!confirm(`למחוק את כל ${template?.groups.length} הקבוצות מהתבנית?`)) return;
    await fetch(`/api/templates/${id}/groups`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    fetchTemplate();
  }

  if (loading) return <div className="min-h-screen flex items-center justify-center text-slate-400">טוען...</div>;
  if (!template) return <div className="min-h-screen flex items-center justify-center text-slate-400">לא נמצא</div>;

  const totalMembers = template.groups.reduce((sum, g) => sum + (g.memberCount || 0), 0);
  const knownCount = template.groups.filter((g) => g.memberCount).length;
  const groupsSorted = sortByMembers
    ? [...template.groups].sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0))
    : template.groups;

  return (
    <main className="min-h-screen text-slate-900 px-4 md:px-8 pt-2 md:pt-8 pb-8" dir="rtl">
      <div className="max-w-2xl mx-auto">
        <Link href="/templates" className="text-sm text-indigo-600 font-bold">→ כל התבניות</Link>
        <div className="mt-2 mb-6">
          <h1 className="text-2xl md:text-3xl font-extrabold">{template.name}</h1>
          <span className="text-sm text-slate-500">{template.business.name}</span>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-6">
          <div className="rounded-2xl p-4 text-white bg-gradient-to-l from-indigo-600 to-purple-600 shadow-lg shadow-indigo-500/20">
            <div className="text-3xl font-extrabold">{currentGroupCount}</div>
            <div className="text-sm text-white/85">קבוצות בתבנית</div>
          </div>
          <div className="rounded-2xl p-4 text-white bg-gradient-to-l from-cyan-500 to-indigo-500 shadow-lg shadow-cyan-500/20">
            <div className="text-3xl font-extrabold">{formatMembers(totalMembers) || "—"}</div>
            <div className="text-sm text-white/85">סה&quot;כ חברים{knownCount < currentGroupCount ? ` (ידוע ב-${knownCount} מתוך ${currentGroupCount})` : ""}</div>
          </div>
        </div>

        <div className="flex justify-between items-center mb-3 gap-2 flex-wrap">
          <h2 className="font-extrabold text-lg">קבוצות בתבנית</h2>
          <div className="flex gap-2">
            {template.groups.length > 1 && (
              <button
                onClick={() => setSortByMembers((v) => !v)}
                className={`rounded-xl px-3 py-2 text-sm font-medium border transition-colors ${sortByMembers ? "bg-indigo-600 text-white border-indigo-600" : "bg-white border-slate-200 text-slate-700 hover:border-slate-300"}`}
              >
                👥 לפי גודל
              </button>
            )}
            {template.groups.length > 0 && (
              <button
                onClick={removeAllGroups}
                className="text-red-600 bg-white border border-red-200 hover:bg-red-50 rounded-xl px-3 py-2 text-sm transition-colors"
              >
                🗑 מחק הכל
              </button>
            )}
            <button
              onClick={openPicker}
              className="bg-gradient-to-l from-cyan-400 to-purple-500 hover:opacity-90 text-white rounded-xl px-4 py-2 text-sm font-bold shadow-md shadow-purple-500/30 transition-opacity"
            >
              + הוסף קבוצות
            </button>
          </div>
        </div>

        {/* חלון בחירת קבוצות */}
        {showPicker && (
          <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl w-full max-w-lg flex flex-col shadow-2xl" style={{ maxHeight: "80vh" }}>
              <div className="p-4 border-b border-slate-100">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-extrabold">בחר קבוצות להוספה</h3>
                  <button onClick={() => setShowPicker(false)} className="text-slate-400 hover:text-slate-700 text-xl">✕</button>
                </div>
                <input
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:border-indigo-400"
                  placeholder="חפש קבוצה..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  autoFocus
                />
                <div className="flex items-center justify-between mt-2">
                  {selected.size > 0 && <div className="text-xs text-indigo-600 font-bold">נבחרו {selected.size} קבוצות</div>}
                  <div className="text-xs text-slate-500 mr-auto">
                    {currentGroupCount} קבוצות בתבנית
                  </div>
                </div>
              </div>

              <div
                ref={pickerListRef}
                onScroll={(e) => setShowPickerScrollTop(e.currentTarget.scrollTop > 400)}
                className="overflow-y-auto flex-1 p-2 relative"
              >
                {showPickerScrollTop && (
                  <button
                    onClick={() => pickerListRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
                    className="sticky top-2 right-2 float-left brand-gradient hover:opacity-90 text-white rounded-full w-9 h-9 flex items-center justify-center shadow-lg transition-opacity z-10"
                    title="חזור למעלה"
                  >
                    ↑
                  </button>
                )}
                {loadingGroups ? (
                  <div className="text-center text-slate-400 py-8">טוען קבוצות...</div>
                ) : filtered.length === 0 ? (
                  <div className="text-center text-slate-400 py-8">לא נמצאו קבוצות</div>
                ) : (
                  filtered.map((g) => (
                    <div
                      key={g.fbGroupId}
                      onClick={() => toggleGroup(g.fbGroupId)}
                      className={`flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors mb-1 border ${
                        selected.has(g.fbGroupId) ? "bg-indigo-50 border-indigo-200" : "border-transparent hover:bg-slate-50"
                      }`}
                    >
                      <div className={`w-5 h-5 rounded border flex items-center justify-center flex-shrink-0 ${
                        selected.has(g.fbGroupId) ? "bg-indigo-600 border-indigo-600 text-white" : "border-slate-300"
                      }`}>
                        {selected.has(g.fbGroupId) && <span className="text-xs">✓</span>}
                      </div>
                      <div className="flex-1 min-w-0 text-sm font-medium truncate">{g.name}</div>
                      <MemberCount n={g.memberCount} />
                    </div>
                  ))
                )}
              </div>

              <div className="p-4 border-t border-slate-100 flex gap-3">
                <button onClick={() => setShowPicker(false)} className="flex-1 bg-slate-100 hover:bg-slate-200 rounded-xl p-3 text-sm transition-colors">
                  ביטול
                </button>
                <button
                  onClick={addSelected}
                  disabled={selected.size === 0 || saving}
                  className="flex-1 bg-gradient-to-l from-cyan-400 to-purple-500 text-white hover:opacity-90 disabled:opacity-40 rounded-xl p-3 text-sm font-bold transition-opacity"
                >
                  {saving ? "מוסיף..." : `הוסף ${selected.size > 0 ? selected.size : ""} קבוצות`}
                </button>
              </div>
            </div>
          </div>
        )}

        {template.groups.length === 0 ? (
          <div className="text-center text-slate-500 py-16 bg-white rounded-2xl border border-slate-100">
            <p>אין קבוצות עדיין</p>
            <p className="text-sm mt-1">לחץ על &quot;הוסף קבוצות&quot; כדי לבחור מהקבוצות המסונכרנות</p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_8px_24px_-14px_rgba(15,23,42,0.22)] divide-y divide-slate-100">
            {groupsSorted.map((g) => (
              <div key={g.id} className="px-4 py-3 flex items-center gap-3" data-testid="template-group">
                <span className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 grid place-items-center flex-shrink-0">👥</span>
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-sm truncate">{g.name}</div>
                  <MemberCount n={g.memberCount} className="mt-0.5" />
                </div>
                <button
                  onClick={() => removeGroup(g.id, g.name)}
                  className="text-slate-300 hover:text-red-500 transition-colors text-lg px-1"
                  aria-label="הסרת הקבוצה"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {showScrollTop && (
        <button
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          className="fixed bottom-40 md:bottom-6 left-6 brand-gradient hover:opacity-90 text-white rounded-full w-12 h-12 flex items-center justify-center shadow-lg transition-opacity z-40 text-xl"
          title="חזור למעלה"
        >
          ↑
        </button>
      )}
    </main>
  );
}
