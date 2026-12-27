"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandBadge } from "@/components/Roadside";
import GeoSearch from "./GeoSearch";
import { COUNTRY_NAMES } from "@/lib/country-names";
import { flag } from "@/lib/format";
import { DEFAULT_TANK, DETOUR_CHOICES, MAX_FAV_BRANDS, MAX_FAVS, mutateFuelPrefs, stationId, stationPrice, withFav, withoutFav, type FuelFav, type FuelPrefs } from "@/lib/fuelprefs";
import { DIESEL, FUEL_FLAGS, fuelTags } from "@/lib/pois";

const FuelMap = dynamic(() => import("./FuelMap"), { ssr: false, loading: () => <div className="absolute inset-0 flex items-center justify-center text-sm text-black/45">Térkép betöltése…</div> });

const eurL = (n: number) => n.toLocaleString("hu-HU", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const FLAGS: { f: number; l: string; t: string }[] = [
  { f: FUEL_FLAGS.hgv, l: "Kamionos", t: "A térképadat szerint kamionos kút" },
  { f: FUEL_FLAGS.adblue, l: "AdBlue", t: "AdBlue-kút is van" },
  { f: FUEL_FLAGS.allDay, l: "0–24", t: "Éjjel-nappal nyitva" },
  { f: FUEL_FLAGS.dkv, l: "DKV", t: "DKV-kártyát elfogad" },
  { f: FUEL_FLAGS.uta, l: "UTA", t: "UTA-kártyát elfogad" },
];
const title = (s: Pick<FuelFav, "brand" | "name">) => s.brand || s.name || "Benzinkút";

/** számmező, amely csak kilépéskor / Enterre ment (gépelés közben nem) */
function PriceField({ value, onSave, placeholder, label, max = 5, min = 0.2 }: { value?: number; onSave: (v: number | undefined) => void; placeholder: string; label: string; max?: number; min?: number }) {
  const [t, setT] = useState<string | null>(null);
  const shown = t ?? (value === undefined ? "" : String(value).replace(".", ","));
  const v = shown.trim() === "" ? undefined : Number(shown.replace(",", "."));
  const bad = v !== undefined && (!Number.isFinite(v) || v < min || v > max);
  const commit = () => { if (t === null || bad) return; setT(null); if (v !== value) onSave(v); };
  return (
    <input value={shown} inputMode="decimal" aria-label={label} aria-invalid={bad} title={bad ? `${min} és ${max} közötti szám kell` : label} placeholder={placeholder}
      onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setT(null); }}
      className={`w-[74px] border-2 bg-white px-2 py-1.5 text-right font-mono text-[13px] font-bold tabular-nums outline-none ${bad ? "border-red-600 text-red-700" : "border-black/15 focus:border-black"}`} />
  );
}

export default function FuelManager({ initial, brands, total, built }: { initial: FuelPrefs; brands: [string, number][]; total: number; built: string }) {
  const [prefs, setPrefs] = useState(initial);
  const [save, setSave] = useState<{ s: "" | "saving" | "saved" | "error"; text?: string }>({ s: "" });
  const [only, setOnly] = useState<string[]>([]);
  const [mask, setMask] = useState(0);
  const [sel, setSel] = useState<FuelFav | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lon: number; zoom?: number; t: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [brandQ, setBrandQ] = useState("");
  const pending = useRef(0);

  /** azonnal látszik, a háttérben mentődik; hiba esetén a fiókban lévő állapot jön vissza */
  const change = useCallback((fn: (p: FuelPrefs) => FuelPrefs) => {
    setPrefs(fn);
    setSave({ s: "saving" });
    pending.current++;
    mutateFuelPrefs(fn)
      .then((p) => { if (--pending.current === 0) { setPrefs(p); setSave({ s: "saved" }); } })
      .catch(async (e: Error) => {
        pending.current--;
        setSave({ s: "error", text: e.message });
        const j = await fetch("/api/fuel-prefs", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (j?.prefs && pending.current === 0) setPrefs(j.prefs);
      });
  }, []);
  useEffect(() => {
    if (save.s !== "saved") return;
    const t = setTimeout(() => setSave({ s: "" }), 2000);
    return () => clearTimeout(t);
  }, [save]);

  const fav = sel ? prefs.stations.find((x) => x.id === sel.id) : undefined;
  const add = (s: FuelFav) => {
    if (prefs.stations.length >= MAX_FAVS) { setSave({ s: "error", text: `Legfeljebb ${MAX_FAVS} kutat menthetsz.` }); return; }
    change((p) => withFav(p, s));
  };
  const setStation = (id: string, patch: Partial<FuelFav>) => {
    change((p) => ({ ...p, stations: p.stations.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
    setSel((s) => (s?.id === id ? { ...s, ...patch } : s));
  };
  const remove = (id: string) => { change((p) => withoutFav(p, id)); };

  const onPick = useCallback(async (lat: number, lon: number) => {
    setPicking(false);
    const la = Math.round(lat * 1e5) / 1e5, lo = Math.round(lon * 1e5) / 1e5;
    const s: FuelFav = { id: stationId(la, lo), lat: la, lon: lo, brand: "", name: "Saját kút", cc: "", flags: 0, custom: true };
    setSel(s);
    try {
      const [g, b] = await Promise.all([
        fetch(`/api/geocode?lat=${la}&lon=${lo}&place=1`).then((r) => r.json()),
        fetch(`/api/border?lat=${la}&lon=${lo}`).then((r) => r.json()).catch(() => ({})),
      ]);
      const place = (g.results?.[0]?.label as string | undefined)?.split(/[—,]/)[0].trim();
      setSel((x) => (x?.id === s.id ? { ...x, name: place ? `Saját kút – ${place}` : x.name, cc: (b.cc as string) || g.results?.[0]?.cc || "" } : x));
    } catch { /* a név kézzel is megadható */ }
  }, []);

  const groups = useMemo(() => {
    const m = new Map<string, FuelFav[]>();
    for (const s of prefs.stations) m.set(s.cc, [...(m.get(s.cc) ?? []), s]);
    return [...m].sort((a, b) => (COUNTRY_NAMES[a[0]] ?? "Ω").localeCompare(COUNTRY_NAMES[b[0]] ?? "Ω", "hu"));
  }, [prefs.stations]);
  const chainNames = useMemo(() => new Set(prefs.brands.map((b) => b.name)), [prefs.brands]);
  const found = useMemo(() => {
    const q = brandQ.trim().toLowerCase();
    return brands.filter(([b]) => !chainNames.has(b) && (!q || b.toLowerCase().includes(q))).slice(0, q ? 24 : 14);
  }, [brands, brandQ, chainNames]);
  const toggleOnly = (b: string) => setOnly((o) => (o.includes(b) ? o.filter((x) => x !== b) : [...o, b]));
  const empty = !prefs.stations.length && !prefs.brands.length;
  const selPrice = sel ? stationPrice(fav ?? sel, prefs) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="font-mono text-[12px] font-bold uppercase tracking-[0.12em] text-black/45">{prefs.stations.length} saját kút · {prefs.brands.length} kútlánc</span>
        <span aria-live="polite" className={`font-mono text-[11.5px] font-bold uppercase tracking-[0.12em] ${save.s === "error" ? "text-rose-600" : "text-black/45"}`}>
          {save.s === "saving" ? "Mentés…" : save.s === "saved" ? "✓ Mentve a fiókodba" : save.s === "error" ? save.text : ""}
        </span>
        <Link href="/planner" className="btn-primary ml-auto">Tervezés ezekkel <span className="font-mono">→</span></Link>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* térkép */}
        <section className="border-2 border-black bg-white">
          <div className="grid gap-3 border-b-2 border-black p-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <GeoSearch value={null} placeholder="Ugrás egy városhoz, címhez…" onPick={(h) => h && setFocus({ lat: h.lat, lon: h.lon, zoom: 11, t: Date.now() })} />
            <div className="flex flex-wrap gap-1.5">
              {FLAGS.map((x) => (
                <button key={x.f} title={x.t} aria-pressed={!!(mask & x.f)} onClick={() => setMask((m) => m ^ x.f)}
                  className={`border-2 px-2 py-1.5 text-[11.5px] font-bold leading-none transition ${mask & x.f ? "border-black bg-black text-[#00ff9d]" : "border-black/15 text-black/65 hover:border-black"}`}>{x.l}</button>
              ))}
            </div>
          </div>
          <div className="relative h-[58dvh] min-h-[380px] xl:h-[660px]">
            <FuelMap favs={prefs.stations} brands={only} mask={mask} focus={focus} selected={sel} picking={picking} onSelect={setSel} onPick={onPick} onCount={setCount} />
            {picking && (
              <div className="absolute inset-x-3 top-3 z-20 flex items-center justify-between gap-3 border-2 border-black bg-[#00ff9d] px-3 py-2 text-[13px] font-bold">
                <span>Kattints a térképen a kút pontos helyére.</span>
                <button onClick={() => setPicking(false)} className="border-2 border-black bg-white px-2 py-1 text-[11px] font-black uppercase">Mégse</button>
              </div>
            )}
            {sel && !picking && (
              <div className="absolute inset-x-3 bottom-3 z-20 border-2 border-black bg-white p-3.5 shadow-[6px_6px_0_0_#00ff9d] sm:right-auto sm:w-[340px]">
                <div className="flex items-start gap-2.5">
                  <BrandBadge brand={sel.brand} />
                  <div className="min-w-0 flex-1">
                    {sel.custom && !fav ? (
                      <input value={sel.name} maxLength={120} aria-label="A kút neve" onChange={(e) => setSel({ ...sel, name: e.target.value })} className="field w-full" />
                    ) : <div className="text-[15px] font-black leading-tight">{sel.cc && `${flag(sel.cc)} `}{title(sel)}</div>}
                    {sel.brand && sel.name && <div className="truncate text-[12px] text-black/55">{sel.name}</div>}
                    {!sel.custom && fuelTags({ ...sel, km: 0, d: 0, side: "r" }).length > 0 && <div className="mt-0.5 text-[11.5px] font-bold text-black/60">{fuelTags({ ...sel, km: 0, d: 0, side: "r" }).join(" · ")}</div>}
                  </div>
                  <button onClick={() => setSel(null)} aria-label="Bezárás" className="text-[20px] leading-none text-black/40 hover:text-black">×</button>
                </div>
                {selPrice && <p className="mt-2 text-[12px] text-black/60">{selPrice.src === "own" ? "Saját ár" : selPrice.src === "brand" ? "Átlagár a kedvezményeddel" : "Országos átlagár"}: <b className="text-black">{eurL(selPrice.eur)} €/l</b> nettó</p>}
                {fav ? (
                  <div className="mt-3 flex items-center gap-2">
                    <span className="flex-1 text-[12px] font-bold">Saját ár (€/l)</span>
                    <PriceField key={fav.id} value={fav.price} onSave={(price) => setStation(fav.id, { price })} placeholder="átlag" label="Saját nettó ár, €/liter" />
                    <button onClick={() => { remove(fav.id); }} className="border-2 border-black px-2.5 py-1.5 text-[11.5px] font-extrabold uppercase hover:bg-rose-500 hover:text-white">Törlés</button>
                  </div>
                ) : (
                  <button onClick={() => add({ ...sel, name: sel.name.trim() || (sel.custom ? "Saját kút" : "") })} className="mt-3 w-full border-2 border-black bg-[#00ff9d] py-2.5 text-[12.5px] font-extrabold uppercase tracking-[0.1em] transition hover:bg-black hover:text-[#00ff9d]">★ Itt szoktam tankolni</button>
                )}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-black px-3 py-2.5 text-[12px] text-black/60">
            <span>{count === null ? `${total.toLocaleString("hu-HU")} kút Európában` : `${count.toLocaleString("hu-HU")} kút látszik`}{only.length ? ` · csak: ${only.join(", ")}` : ""}{only.length > 0 && <button className="ml-2 font-bold text-black underline" onClick={() => setOnly([])}>mind</button>}</span>
            <button onClick={() => { setSel(null); setPicking(true); }} className="font-bold text-black underline">+ Telephelyi vagy hiányzó kút</button>
          </div>
        </section>

        {/* saját kutak, láncok */}
        <div className="space-y-5">
          <section className="border-2 border-black bg-white">
            <h2 className="border-b-2 border-black bg-black px-4 py-2.5 text-[14px] font-black uppercase tracking-tight text-white">Saját kútjaim</h2>
            {prefs.stations.length === 0 ? (
              <p className="p-4 text-[13px] leading-relaxed text-black/60">Nagyíts rá a térképre, kattints egy kútra, és válaszd: <b className="text-black">„Itt szoktam tankolni”</b>. A telephelyi kutadat is felveheted.</p>
            ) : (
              <div className="max-h-[360px] overflow-y-auto">
                {groups.map(([cc, list]) => (
                  <div key={cc || "-"}>
                    <div className="sticky top-0 z-10 border-b border-black/10 bg-[#f4f4f1] px-3 py-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.14em] text-black/55">{cc ? `${flag(cc)} ${COUNTRY_NAMES[cc] ?? cc}` : "Egyéb"} · {list.length}</div>
                    <ul className="divide-y divide-black/10">
                      {list.map((s) => {
                        const avg = stationPrice({ ...s, price: undefined }, prefs);
                        return (
                          <li key={s.id} className={`flex items-center gap-2 px-3 py-2 ${sel?.id === s.id ? "bg-[#eafff5]" : ""}`}>
                            <BrandBadge brand={s.brand} small />
                            <button className="min-w-0 flex-1 text-left" title="Megmutatás a térképen" onClick={() => { setSel(s); setFocus({ lat: s.lat, lon: s.lon, t: Date.now() }); }}>
                              <span className="block truncate text-[13px] font-bold leading-tight">{title(s)}</span>
                              {s.brand && s.name && <span className="block truncate text-[11px] text-black/50">{s.name}</span>}
                            </button>
                            <PriceField value={s.price} onSave={(price) => setStation(s.id, { price })} placeholder={avg ? eurL(avg.eur) : "€/l"} label={`${title(s)}: saját nettó ár, €/liter`} />
                            <button onClick={() => remove(s.id)} aria-label={`${title(s)} törlése`} className="px-1 text-[17px] leading-none text-black/35 hover:text-rose-600">×</button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            )}
            {prefs.stations.length > 0 && <p className="border-t border-black/10 px-3 py-2 text-[11px] leading-snug text-black/45">A mezőbe a saját nettó literárad kerül (€). Üresen a halványan látható országos átlag számít.</p>}
          </section>

          <section className="border-2 border-black bg-white">
            <h2 className="border-b-2 border-black bg-black px-4 py-2.5 text-[14px] font-black uppercase tracking-tight text-white">Kútláncok</h2>
            <div className="space-y-3 p-3">
              <p className="text-[12.5px] leading-snug text-black/60">Ha egy lánc bármelyik kútja jó neked, vedd fel ide. A kedvezményt centben add meg literenként.</p>
              {prefs.brands.length > 0 && (
                <ul className="divide-y divide-black/10 border-y border-black/10">
                  {prefs.brands.map((b) => (
                    <li key={b.name} className="flex items-center gap-2 py-2">
                      <BrandBadge brand={b.name} small />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-bold">{b.name}</span>
                      <button onClick={() => toggleOnly(b.name)} aria-pressed={only.includes(b.name)} title="Csak ezek látszódjanak a térképen" className={`border-2 px-1.5 py-1 text-[10.5px] font-bold ${only.includes(b.name) ? "border-black bg-black text-[#00ff9d]" : "border-black/15 hover:border-black"}`}>térkép</button>
                      <span className="text-[13px] font-bold">−</span>
                      <PriceField value={b.cents || undefined} min={0} max={80} placeholder="0" label={`${b.name}: kedvezmény, cent/liter`} onSave={(v) => change((p) => ({ ...p, brands: p.brands.map((x) => (x.name === b.name ? { ...x, cents: v ?? 0 } : x)) }))} />
                      <span className="text-[11px] text-black/50">ct/l</span>
                      <button onClick={() => change((p) => ({ ...p, brands: p.brands.filter((x) => x.name !== b.name) }))} aria-label={`${b.name} törlése`} className="px-1 text-[17px] leading-none text-black/35 hover:text-rose-600">×</button>
                    </li>
                  ))}
                </ul>
              )}
              <input value={brandQ} onChange={(e) => setBrandQ(e.target.value)} placeholder="Lánc keresése (MOL, OMV, Shell…)" className="field w-full" />
              <div className="flex flex-wrap gap-1.5">
                {found.map(([b, n]) => (
                  <button key={b} disabled={prefs.brands.length >= MAX_FAV_BRANDS} onClick={() => { change((p) => ({ ...p, tank: p.tank || DEFAULT_TANK, brands: p.brands.some((x) => x.name === b) ? p.brands : [...p.brands, { name: b, cents: 0 }] })); setBrandQ(""); }}
                    className="flex items-center gap-1.5 border-2 border-black/15 py-0.5 pl-0.5 pr-1.5 text-[11.5px] font-bold text-black/70 transition hover:border-black disabled:opacity-40">
                    <BrandBadge brand={b} small /> {b} <span className="font-mono text-[10px] text-black/35">{n.toLocaleString("hu-HU")}</span>
                  </button>
                ))}
                {!found.length && <span className="text-[12px] text-black/50">Nincs ilyen lánc az adatbázisban.</span>}
              </div>
            </div>
          </section>

          <section className="border-2 border-black bg-white">
            <h2 className="border-b-2 border-black bg-black px-4 py-2.5 text-[14px] font-black uppercase tracking-tight text-white">Így számoljon a tervező</h2>
            <div className="space-y-4 p-4">
              <label className="flex items-center justify-between gap-3">
                <span className="text-[13px] font-bold">Üzemanyagtank</span>
                <span className="flex items-center gap-2"><PriceField value={prefs.tank || undefined} min={0} max={3000} placeholder={empty ? String(DEFAULT_TANK) : "0"} label="Tank mérete literben" onSave={(v) => change((p) => ({ ...p, tank: Math.round(v ?? 0) }))} /><span className="text-[12px] text-black/50">liter</span></span>
              </label>
              <div>
                <div className="mb-1.5 text-[13px] font-bold">Legfeljebb ennyire térjen le a saját kútért</div>
                <div className="grid grid-cols-4 gap-1">
                  {DETOUR_CHOICES.map((d) => (
                    <button key={d} aria-pressed={prefs.detourKm === d} onClick={() => change((p) => ({ ...p, detourKm: d }))} className={`border-2 py-1.5 text-[12px] font-bold ${prefs.detourKm === d ? "border-black bg-black text-[#00ff9d]" : "border-black/15 hover:border-black"}`}>{d} km</button>
                  ))}
                </div>
              </div>
              {([["auto", "A tankolás magától kerüljön az útvonalba", "Megállóként, 20 perccel. Kikapcsolva csak javaslatot kapsz."], ["useCost", "A költség a kutak árával számoljon", "Kikapcsolva a költségparaméterek gázolajára érvényes."]] as const).map(([k, l, d]) => (
                <button key={k} role="switch" aria-checked={prefs[k]} onClick={() => change((p) => ({ ...p, [k]: !p[k] }))} className="flex w-full items-start justify-between gap-4 text-left">
                  <span><span className="block text-[13px] font-bold">{l}</span><span className="block text-[11.5px] text-black/50">{d}</span></span>
                  <span className={`relative mt-0.5 h-5 w-9 shrink-0 transition ${prefs[k] ? "bg-black" : "bg-black/15"}`}><span className={`absolute top-1 h-3 w-3 transition-all ${prefs[k] ? "left-5 bg-[#00ff9d]" : "left-1 bg-white"}`} /></span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
      <p className="text-[11.5px] leading-snug text-black/45">Kutak: OpenStreetMap ({built}), a lista nem teljes. Átlagárak: {DIESEL.source}, {DIESEL.date}, ÁFA nélkül.</p>
    </div>
  );
}
