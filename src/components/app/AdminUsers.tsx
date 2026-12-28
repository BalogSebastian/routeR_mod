"use client";

import { useCallback, useEffect, useState } from "react";

export interface AdminUser { id: string; name: string; email: string; company?: string; role: "user" | "admin"; status: "pending" | "active" | "blocked"; createdAt: string; lastLoginAt?: string; trips: number }

export interface AdminRequest { id: string; name: string; email: string; company?: string; phone?: string; message?: string; createdAt: string }

const BADGE = { pending: "bg-amber-100 text-amber-800", active: "bg-emerald-100 text-emerald-800", blocked: "bg-rose-100 text-rose-800" };
const LABEL = { pending: "Jóváhagyásra vár", active: "Aktív", blocked: "Tiltva" };

export default function AdminUsers({ initial, initialRequests, me }: { initial: AdminUser[]; initialRequests: AdminRequest[]; me: string }) {
  const [users, setUsers] = useState(initial);
  const [requests, setRequests] = useState(initialRequests);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  // új regisztrációk újratöltés nélkül: 20 másodpercenként és amikor visszatérsz a fülre
  const refresh = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    const [res, rq] = await Promise.all([
      fetch("/api/admin/users", { cache: "no-store" }).catch(() => null),
      fetch("/api/admin/requests", { cache: "no-store" }).catch(() => null),
    ]);
    if (res?.ok) {
      const j = (await res.json().catch(() => null)) as { users?: AdminUser[] } | null;
      if (j?.users) setUsers(j.users);
    }
    if (rq?.ok) {
      const j = (await rq.json().catch(() => null)) as { requests?: AdminRequest[] } | null;
      if (j?.requests) setRequests(j.requests);
    }
  }, []);
  useEffect(() => {
    const id = window.setInterval(refresh, 20_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("focus", refresh); };
  }, [refresh]);

  const patch = async (u: AdminUser, body: Partial<Pick<AdminUser, "status" | "role">>) => {
    setBusy(u.id); setError("");
    const res = await fetch(`/api/admin/users/${u.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (res.ok) setUsers((x) => x.map((y) => (y.id === u.id ? { ...y, ...body } : y)));
    else setError(j.error ?? "Hiba történt.");
    setBusy(null);
  };
  const remove = async (u: AdminUser) => {
    if (!window.confirm(`Véglegesen törlöd ${u.name} fiókját és a mentett fuvarait?`)) return;
    setBusy(u.id); setError("");
    const res = await fetch(`/api/admin/users/${u.id}`, { method: "DELETE" });
    const j = await res.json().catch(() => ({}));
    if (res.ok) setUsers((x) => x.filter((y) => y.id !== u.id)); else setError(j.error ?? "Hiba történt.");
    setBusy(null);
  };

  // a tesotter.com űrlapjáról érkezett kérés: jóváhagyáskor jön létre a fiók, a felhasználó jelszó-beállító linket kap
  const decide = async (r: AdminRequest, action: "approve" | "dismiss") => {
    if (action === "dismiss" && !window.confirm(`Elveted ${r.name} kérését? Levelet nem kap róla, csak eltűnik a listáról.`)) return;
    setBusy(r.id); setError(""); setNotice("");
    const res = await fetch(`/api/admin/requests/${r.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }).catch(() => null);
    const j = (await res?.json().catch(() => ({}))) ?? {};
    if (res?.ok) {
      setRequests((x) => x.filter((y) => y.id !== r.id));
      if (action === "approve") {
        if (j.mailed) setNotice(`${r.name} fiókja elkészült, a jelszó-beállító linket elküldtük ide: ${r.email}.`);
        else setError(`${r.name} fiókja elkészült, de a levél nem ment ki (${j.mailError ?? "ismeretlen hiba"}). Szólj neki, hogy a belépő oldalon az „Elfelejtett jelszó” linkkel kérjen jelszót.`);
      }
    } else setError(j.error ?? "Hiba történt.");
    setBusy(null);
    void refresh();
  };

  const [mail, setMail] = useState<{ ok: boolean; text: string } | null>(null);
  const [mailBusy, setMailBusy] = useState(false);
  const testMail = async () => {
    setMailBusy(true); setMail(null);
    try {
      const res = await fetch("/api/admin/mail-test", { method: "POST" });
      const j = await res.json().catch(() => ({}));
      setMail(j.ok ? { ok: true, text: `Elküldve ide: ${j.to} (feladó: ${j.sender}). Nézd meg a bejövő és a spam mappát is.` } : { ok: false, text: `Hiba: ${j.error ?? "ismeretlen"}` });
    } catch {
      setMail({ ok: false, text: "Hálózati hiba." });
    }
    setMailBusy(false);
  };

  const sorted = [...users].sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending") || +new Date(b.createdAt) - +new Date(a.createdAt));
  const pending = users.filter((u) => u.status === "pending").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 border-2 border-black bg-white px-4 py-3 text-sm">
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-black/55">E-mail küldés (jelszó-visszaállítás, értesítők)</span>
        <button className="btn !py-1.5 !text-xs" onClick={testMail} disabled={mailBusy}>{mailBusy ? "Küldés…" : "✉️ Teszt e-mail küldése"}</button>
        {mail && <span className={`text-xs ${mail.ok ? "text-emerald-700" : "text-rose-700"}`}>{mail.text}</span>}
      </div>
      {pending > 0 && <div className="border-l-4 border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-900">⏳ <b>{pending}</b> regisztráció vár jóváhagyásra.</div>}
      {notice && <div className="border-l-4 border-emerald-500 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{notice}</div>}
      {error && <div className="border-l-4 border-rose-500 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}
      {requests.length > 0 && (
        <div className="overflow-hidden border-2 border-black bg-white">
          <div className="border-b-2 border-black bg-[#00ff9d] px-4 py-2.5">
            <div className="font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-black">Hozzáférési kérések a tesotter.com-ról · {requests.length}</div>
            <div className="text-xs text-black/70">Ők a weboldal űrlapján kértek routeR-t, fiókjuk még nincs. Jóváhagyáskor létrejön a fiók, és e-mailben jelszó-beállító linket kapnak.</div>
          </div>
          <ul className="divide-y divide-black/10">
            {requests.map((r) => (
              <li key={r.id} className={`flex flex-wrap items-center gap-3 px-4 py-4 transition-colors hover:bg-[#f4f4f1] ${busy === r.id ? "opacity-50" : ""}`}>
                <div className="min-w-0 flex-1 basis-56">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-bold text-black">{r.name}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${BADGE.pending}`}>Jóváhagyásra vár</span>
                  </div>
                  <div className="truncate text-xs text-slate-500">{r.email}{r.company && r.company !== r.name ? ` · ${r.company}` : ""}{r.phone ? ` · ${r.phone}` : ""}</div>
                  {r.message && <div className="mt-1 line-clamp-2 text-xs text-slate-600">„{r.message}”</div>}
                  <div className="text-[11px] text-slate-400">kérte {new Date(r.createdAt).toLocaleDateString("hu-HU")}</div>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button className="btn-primary !px-3 !py-1.5 !text-xs" disabled={busy === r.id} onClick={() => decide(r, "approve")}>Jóváhagyás</button>
                  <button className="btn !px-3 !py-1.5 !text-xs" disabled={busy === r.id} onClick={() => decide(r, "dismiss")}>Elvetés</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="overflow-hidden border-2 border-black bg-white">
        <ul className="divide-y divide-black/10">
          {sorted.map((u) => (
            <li key={u.id} className={`flex flex-wrap items-center gap-3 px-4 py-4 transition-colors hover:bg-[#f4f4f1] ${busy === u.id ? "opacity-50" : ""}`}>
              <div className="min-w-0 flex-1 basis-56">
                <div className="flex items-center gap-2">
                  <span className="truncate font-bold text-black">{u.name}</span>
                  {u.role === "admin" && <span className="bg-black px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#00ff9d]">ADMIN</span>}
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${BADGE[u.status]}`}>{LABEL[u.status]}</span>
                </div>
                <div className="truncate text-xs text-slate-500">{u.email}{u.company ? ` · ${u.company}` : ""}</div>
                <div className="text-[11px] text-slate-400">regisztrált {new Date(u.createdAt).toLocaleDateString("hu-HU")}{u.lastLoginAt ? ` · utoljára ${new Date(u.lastLoginAt).toLocaleDateString("hu-HU")}` : ""} · {u.trips} fuvar</div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {u.status !== "active" && <button className="btn-primary !px-3 !py-1.5 !text-xs" onClick={() => patch(u, { status: "active" })}>Jóváhagyás</button>}
                {u.status === "active" && u.id !== me && <button className="btn !px-3 !py-1.5 !text-xs" onClick={() => patch(u, { status: "blocked" })}>Tiltás</button>}
                {u.status === "active" && u.id !== me && (
                  <button className="btn !px-3 !py-1.5 !text-xs" onClick={() => patch(u, { role: u.role === "admin" ? "user" : "admin" })}>{u.role === "admin" ? "Admin elvétele" : "Admin jog"}</button>
                )}
                {u.id !== me && <button className="px-1 text-slate-400 hover:text-rose-600" title="Törlés" onClick={() => remove(u)}>✕</button>}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
