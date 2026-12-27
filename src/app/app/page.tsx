import Link from "next/link";
import TripCard, { tripEnds, type TripListItem } from "@/components/app/TripCard";
import RouteNet from "@/components/app/RouteNet";
import { eur, km } from "@/lib/format";
import { getUser } from "@/lib/server/auth";
import { getDb } from "@/lib/server/models";
import { TOOLS } from "@/lib/nav";
import { CountUp, HeroConsole } from "@/components/app/DashLive";
import { cetNow, upcomingHolidays } from "@/lib/bans";
import { COUNTRY_NAMES } from "@/lib/country-names";
import { DIESEL } from "@/lib/pois";
import { docAlerts, type VehicleDocs } from "@/lib/trip-status";

export default async function Dashboard() {
  const u = (await getUser())!;
  const { Trip, Settings } = await getDb();
  const nowIso = new Date(cetNow()).toISOString().slice(0, 16);
  const [recent, agg, settings, history, activeN, nextTrip] = await Promise.all([
    Trip.find({ userId: u._id }).sort({ favorite: -1, updatedAt: -1 }).limit(6).select("name summary waypoints favorite updatedAt").lean(),
    Trip.aggregate<{ n: number; km: number; eur: number; toll: number }>([
      { $match: { userId: u._id } },
      { $group: { _id: null, n: { $sum: 1 }, km: { $sum: "$summary.roadKm" }, eur: { $avg: "$summary.totalEur" }, toll: { $sum: "$summary.tollEur" } } },
    ]),
    Settings.findOne({ userId: u._id }).lean(),
    Trip.find({ userId: u._id }).sort({ createdAt: -1 }).limit(300).select("summary waypoints createdAt").lean(),
    Trip.countDocuments({ userId: u._id, status: "active" }),
    Trip.findOne({ userId: u._id, status: { $nin: ["cancelled", "done", "invoiced"] }, "options.departure": { $gt: nowIso } }).sort({ "options.departure": 1 }).select("name waypoints options.departure").lean(),
  ]);

  // havi bontás (utolsó 6 hónap) és leggyakoribb útvonalak
  const months: { key: string; label: string; eur: number; km: number; n: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i);
    months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleDateString("hu-HU", { month: "short" }), eur: 0, km: 0, n: 0 });
  }
  const routeCount = new Map<string, { label: string; n: number; eur: number }>();
  for (const t of history) {
    const d = new Date(t.createdAt);
    const m = months.find((x) => x.key === `${d.getFullYear()}-${d.getMonth()}`);
    if (m) { m.eur += t.summary?.totalEur ?? 0; m.km += t.summary?.roadKm ?? 0; m.n += 1; }
    const e = tripEnds(t.waypoints);
    const k = `${e.from}→${e.to}`;
    const r = routeCount.get(k) ?? { label: `${e.from} → ${e.to}`, n: 0, eur: 0 };
    r.n += 1; r.eur += t.summary?.totalEur ?? 0;
    routeCount.set(k, r);
  }
  const topRoutes = [...routeCount.values()].sort((a, b) => b.n - a.n || b.eur - a.eur).slice(0, 4);
  const maxEur = Math.max(1, ...months.map((m) => m.eur));
  const a = agg[0] ?? { n: 0, km: 0, eur: 0, toll: 0 };
  const fleet = ((settings?.data?.fleet as { id: string; name: string; v: { weight: number; height: number } }[] | undefined) ?? []);
  const defId = settings?.data?.defaultFleet as string | undefined;
  const trips: TripListItem[] = recent.map((t) => ({
    id: String(t._id), name: t.name, updatedAt: new Date(t.updatedAt).toISOString(), summary: t.summary, favorite: !!t.favorite, ...tripEnds(t.waypoints),
  }));
  const first = u.name.split(" ")[0];
  const stats = [
    { k: "Mentett fuvar", n: a.n, unit: "" },
    { k: "Összes tervezett út", n: Math.round(a.km), unit: " km" },
    { k: "Átlagos fuvarköltség", n: Math.round(a.eur), unit: " €" },
    { k: "Útdíj összesen", n: Math.round(a.toll), unit: " €" },
  ];
  // élő műszerfal és futó hírsáv: csak valós adat (saját fuvarok, gázolajárak, ünnepnapok)
  const today = nowIso.slice(0, 10);
  const docN = docAlerts(fleet as unknown as { name: string; docs?: VehicleDocs }[], today, 30).length;
  const nextEnds = nextTrip ? tripEnds(nextTrip.waypoints) : null;
  const consoleData = {
    active: activeN, docs: docN, fleet: fleet.length,
    ...(nextTrip && nextEnds ? { next: { id: String(nextTrip._id), name: nextTrip.name, route: `${nextEnds.from} → ${nextEnds.to}`, dep: String((nextTrip.options as { departure?: string })?.departure).slice(0, 16) } } : {}),
  };
  const cheap = Object.entries(DIESEL.diesel).map(([cc, p]) => ({ cc, net: p.net })).filter((x) => x.net > 0 && !["MT", "CY"].includes(x.cc)).sort((x, y) => x.net - y.net);
  const hol = upcomingHolidays(cetNow(), 21)[0];
  const thisMonth = months[months.length - 1];
  const ticker = [
    ...cheap.slice(0, 4).map((x) => `Gázolaj · ${COUNTRY_NAMES[x.cc] ?? x.cc} ${x.net.toFixed(3).replace(".", ",")} €/l nettó`),
    ...(cheap.find((x) => x.cc === "HU") ? [`Gázolaj · Magyarország ${cheap.find((x) => x.cc === "HU")!.net.toFixed(3).replace(".", ",")} €/l nettó`] : []),
    ...(hol ? [`Ünnepnap ${new Date(hol.day).toLocaleDateString("hu-HU", { month: "long", day: "numeric", timeZone: "UTC" })} · ${hol.ccs.map((c) => COUNTRY_NAMES[c] ?? c).slice(0, 5).join(", ")}${hol.ccs.length > 5 ? ` +${hol.ccs.length - 5}` : ""}`] : []),
    ...(thisMonth.n ? [`Ebben a hónapban ${thisMonth.n} fuvar · ${km(thisMonth.km)} · ${eur(thisMonth.eur)}`] : []),
    ...(activeN ? [`${activeN} fuvar úton`] : []),
    ...(topRoutes[0] ? [`Leggyakoribb útvonalad · ${topRoutes[0].label}`] : []),
  ];

  const icons = [
    "M4 6h16M4 12h16M4 18h10",
    "M5 19a2 2 0 100-4 2 2 0 000 4zM19 9a2 2 0 100-4 2 2 0 000 4zM7 17c6 0 2-10 8-10",
    "M12 3v18M16 7.5c0-1.7-1.8-3-4-3s-4 1.3-4 3 1.8 2.6 4 3 4 1.3 4 3-1.8 3-4 3-4-1.3-4-3",
    "M3 7h18M6 7v12h12V7M9 7V4h6v3",
  ];
  const card = "border-2 border-black bg-white transition-all duration-300 hover:-translate-x-1 hover:-translate-y-1 hover:shadow-[6px_6px_0_0_#00ff9d]";
  const kicker = "font-mono text-[10.5px] font-bold uppercase tracking-[0.25em] text-black/45";
  const head = "text-[15px] font-black uppercase tracking-tight text-black";

  return (
    <div className="space-y-8">
      {/* fejléc: fekete panel élő útvonalhálózattal, műszerfallal és futó hírsávval */}
      <section className="rr-up relative overflow-hidden border-2 border-black bg-[#050505] text-white shadow-[10px_10px_0_0_#00ff9d]">
        <RouteNet id="dash" truck dim={0.9} />
        <div aria-hidden className="rr-scan pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-transparent via-[#00ff9d]/[0.07] to-transparent" />
        <div aria-hidden className="pointer-events-none absolute -right-6 -top-10 select-none font-black leading-none text-transparent opacity-[0.07] [-webkit-text-stroke:2px_#00ff9d] text-[clamp(9rem,22vw,19rem)]" style={{ fontFamily: "var(--font-brand)" }}>R</div>
        {(["left-3 top-3 border-l-2 border-t-2", "right-3 top-3 border-r-2 border-t-2", "left-3 bottom-[52px] border-b-2 border-l-2", "right-3 bottom-[52px] border-b-2 border-r-2"]).map((c) => <span key={c} aria-hidden className={`pointer-events-none absolute h-5 w-5 border-[#00ff9d] ${c}`} />)}
        <div className="relative z-10 grid items-center gap-x-10 gap-y-8 px-6 pb-10 pt-10 md:px-12 md:pb-14 md:pt-14 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <span className="h-[3px] w-12 bg-[#00ff9d]" />
              <span className="font-mono text-[11px] font-bold uppercase tracking-[0.35em] text-[#00ff9d]">Irányítópult</span>
              {u.company && <span className="hidden border border-white/20 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-white/50 sm:inline">{u.company}</span>}
            </div>
            <h1 className="mt-6 font-black uppercase leading-[0.86] tracking-tighter" style={{ fontFamily: "var(--font-brand)" }}>
              <span className="block overflow-hidden pt-[0.08em] text-[clamp(3rem,7.4vw,6.4rem)]">
                <span className="rr-rise" style={{ animationDelay: "0.1s" }}>Szia,</span>
              </span>
              <span className="relative block overflow-hidden pt-[0.08em] text-[clamp(3rem,7.4vw,6.4rem)] text-transparent [-webkit-text-stroke:2px_#00ff9d] [filter:drop-shadow(0_0_18px_rgba(0,255,157,0.35))]">
                <span className="rr-rise" style={{ animationDelay: "0.22s" }}>{first}!</span>
              </span>
            </h1>
            <span aria-hidden className="rr-bar mt-4 block h-[6px] w-40 origin-left bg-[#00ff9d]" style={{ animationDelay: "0.6s" }} />
            <p className="rr-up mt-5 max-w-md text-[15.5px] leading-relaxed text-white/70" style={{ animationDelay: "0.35s" }}>
              {a.n ? <>Eddig <b className="text-white">{a.n} fuvart</b> mentettél, összesen <b className="text-white">{km(a.km)}</b> tervezett úttal.</> : "Tervezd meg az első kamionos útvonalad – útdíjjal, tilalmakkal, pihenőkkel."}
            </p>
            <div className="rr-up mt-8 flex w-full flex-col gap-4 sm:flex-row sm:flex-wrap" style={{ animationDelay: "0.45s" }}>
              <Link href="/planner" className="group inline-flex items-center justify-center gap-3 bg-[#00ff9d] px-8 py-[18px] text-[13px] font-black uppercase tracking-[0.16em] text-black shadow-[7px_7px_0_0_#fff] transition-all duration-300 hover:translate-x-[7px] hover:translate-y-[7px] hover:shadow-none">
                <span className="text-xl leading-none transition-transform duration-300 group-hover:rotate-90">＋</span> Új útvonal tervezése
              </Link>
              {trips[0] && (
                <Link href={`/planner?trip=${trips[0].id}&driver=1`} className="inline-flex items-center justify-center gap-2 border-2 border-white/40 px-6 py-4 text-[12.5px] font-extrabold uppercase tracking-[0.16em] text-white transition hover:border-[#00ff9d] hover:bg-[#00ff9d] hover:text-black">
                  🚚 Sofőr-nézet · legutóbbi
                </Link>
              )}
              <Link href="/app/board" className="inline-flex items-center justify-center gap-2 border-2 border-white/40 px-6 py-4 text-[12.5px] font-extrabold uppercase tracking-[0.16em] text-white transition hover:border-white hover:bg-white hover:text-black">
                Heti beosztás →
              </Link>
            </div>
          </div>
          <HeroConsole data={consoleData} />
        </div>
        {ticker.length > 0 && (
          <div className="relative z-10 overflow-hidden border-t-2 border-[#00ff9d] bg-[#00ff9d] py-2.5 text-black" aria-label="Hírsáv">
            <div className="rr-marquee flex w-max gap-0 whitespace-nowrap font-mono text-[11.5px] font-black uppercase tracking-[0.16em]">
              {[0, 1].map((copy) => (
                <span key={copy} aria-hidden={copy === 1} className="flex">
                  {ticker.map((t) => <span key={t} className="flex items-center gap-6 pr-6"><span>{t}</span><span aria-hidden>◆</span></span>)}
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* számok */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {stats.map((s, i) => (
          <div key={s.k} className={`rr-up group relative overflow-hidden border-2 border-black p-5 transition-all duration-300 hover:-translate-x-1 hover:-translate-y-1 md:p-6 ${i === 0 ? "bg-[#00ff9d] shadow-[6px_6px_0_0_#000]" : "bg-white shadow-[6px_6px_0_0_#00ff9d] hover:shadow-[9px_9px_0_0_#00ff9d]"}`} style={{ animationDelay: `${0.1 + i * 0.08}s` }}>
            <span aria-hidden className="absolute inset-0 origin-bottom scale-y-0 bg-black transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-y-100" />
            <span aria-hidden className="pointer-events-none absolute -bottom-7 -right-2 select-none font-black leading-none text-black/[0.06] transition-colors group-hover:text-white/[0.08] text-[7.5rem]" style={{ fontFamily: "var(--font-brand)" }}>{i + 1}</span>
            <div className="relative flex items-center justify-between">
              <span className={`font-mono text-[11px] font-bold transition-colors group-hover:text-[#00ff9d] ${i === 0 ? "text-black/50" : "text-black/30"}`}>0{i + 1}</span>
              <span className={`flex h-9 w-9 items-center justify-center transition-colors group-hover:bg-[#00ff9d] group-hover:text-black ${i === 0 ? "bg-black text-[#00ff9d]" : "bg-black text-white"}`}>
                <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={icons[i]} /></svg>
              </span>
            </div>
            <div className="relative mt-6 text-[clamp(1.9rem,3.4vw,3rem)] font-black leading-none tracking-tighter tabular-nums text-black transition-colors group-hover:text-white" style={{ fontFamily: "var(--font-brand)" }}>{a.n ? <CountUp value={s.n} suffix={s.unit} ms={900 + i * 200} /> : i === 0 ? "0" : "–"}</div>
            <div className={`relative mt-2.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] transition-colors group-hover:text-white/60 ${i === 0 ? "text-black/65" : "text-black/50"}`}>{s.k}</div>
            <span aria-hidden className={`rr-bar relative mt-4 block h-1 origin-left group-hover:bg-[#00ff9d] ${i === 0 ? "bg-black" : "bg-[#00ff9d]"}`} style={{ animationDelay: `${0.5 + i * 0.12}s` }} />
          </div>
        ))}
      </section>

      {/* eszközök */}
      <section>
        <div className="mb-4 flex items-center gap-3">
          <span className="h-[2px] w-10 bg-black" />
          <span className={kicker}>Eszközök a napi munkához</span>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {TOOLS.map((t, i) => (
            <Link key={t.href} href={t.href} className="rr-up group relative overflow-hidden border-2 border-black bg-white p-4 transition-all duration-300 hover:-translate-x-1 hover:-translate-y-1 hover:shadow-[6px_6px_0_0_#00ff9d]" style={{ animationDelay: `${0.15 + i * 0.05}s` }}>
              <span aria-hidden className="absolute inset-0 origin-bottom scale-y-0 bg-black transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-y-100" />
              <span className="relative flex h-10 w-10 items-center justify-center bg-[#00ff9d] text-black transition group-hover:shadow-[3px_3px_0_0_#fff]">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={t.icon} /></svg>
              </span>
              <span aria-hidden className="absolute right-3 top-3 font-mono text-[10.5px] font-bold text-black/25 transition group-hover:translate-x-0.5 group-hover:text-[#00ff9d]">{String(i + 1).padStart(2, "0")} →</span>
              <span className="relative mt-4 block text-[14px] font-black uppercase tracking-tight text-black transition group-hover:text-white">{t.label}</span>
              <span className="relative mt-1 block text-[12px] leading-snug text-black/50 transition group-hover:text-white/60">{t.desc}</span>
            </Link>
          ))}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1fr_330px]">
        <section className={`${card} p-5 md:p-6`}>
          <div className="mb-6 flex items-center justify-between">
            <h2 className={head}>Havi fuvarköltség</h2>
            <span className={kicker}>utolsó 6 hónap</span>
          </div>
          <div className="flex h-44 items-end gap-3">
            {months.map((m, i) => (
              <div key={m.key} className="group flex h-full flex-1 flex-col items-center justify-end gap-2" title={`${m.n} fuvar · ${eur(m.eur)} · ${km(m.km)}`}>
                <span className="font-mono text-[11px] font-bold tabular-nums text-black/60 opacity-0 transition group-hover:opacity-100">{m.eur ? eur(m.eur) : ""}</span>
                <div className="w-full origin-bottom bg-black transition-colors duration-300 group-hover:bg-[#00ff9d] [animation:rr-grow_0.9s_cubic-bezier(0.16,1,0.3,1)_both]" style={{ height: `${Math.max(m.eur ? 8 : 3, (m.eur / maxEur) * 100)}%`, opacity: m.eur ? 1 : 0.12, animationDelay: `${0.3 + i * 0.07}s` }} />
                <span className="font-mono text-[11px] font-bold uppercase text-black/45">{m.label}</span>
              </div>
            ))}
          </div>
        </section>
        <section className={`${card} p-5 md:p-6`}>
          <h2 className={`${head} mb-5`}>Leggyakoribb útvonalak</h2>
          {topRoutes.length ? (
            <ol className="divide-y divide-black/10 border-y border-black/10">
              {topRoutes.map((r, i) => (
                <li key={r.label} className="flex items-center gap-3 py-3 text-sm">
                  <span className="font-mono text-[13px] font-black text-black/25">0{i + 1}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-bold text-black">{r.label}</span><span className="font-mono text-[11px] text-black/45">{r.n}× · átlag {eur(r.eur / r.n)}</span></span>
                </li>
              ))}
            </ol>
          ) : <p className="text-sm leading-relaxed text-black/50">Itt jelennek meg a leggyakrabban tervezett útvonalaid.</p>}
        </section>
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_330px]">
        <section>
          <div className="mb-5 flex items-center justify-between gap-4">
            <h2 className="text-[clamp(1.4rem,2.6vw,2rem)] font-black uppercase leading-none tracking-tighter text-black" style={{ fontFamily: "var(--font-brand)" }}>Kedvencek és legutóbbi fuvarok</h2>
            {a.n > 6 && <Link href="/app/trips" className="shrink-0 border-b-[3px] border-[#00ff9d] font-mono text-[12px] font-bold uppercase tracking-[0.15em] text-black transition hover:bg-[#00ff9d]">Mind ({a.n}) →</Link>}
          </div>
          {trips.length ? (
            <div className="grid gap-5 sm:grid-cols-2">{trips.map((t) => <TripCard key={t.id} t={t} />)}</div>
          ) : (
            <div className="relative overflow-hidden border-2 border-dashed border-black/30 bg-white p-12 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center bg-[#00ff9d] text-3xl shadow-[5px_5px_0_0_#000]">🛣️</div>
              <p className="mt-6 text-[20px] font-black uppercase tracking-tight text-black" style={{ fontFamily: "var(--font-brand)" }}>Még nincs mentett fuvarod</p>
              <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-black/55">Tervezz egy útvonalat, és mentsd el – itt mindig megtalálod.</p>
              <Link href="/planner" className="btn-primary mt-7">Útvonal tervezése</Link>
            </div>
          )}
        </section>

        <aside className="space-y-6">
          <section className={`${card} p-5 md:p-6`}>
            <div className="mb-5 flex items-center justify-between">
              <h2 className={head}>Járműveim</h2>
              <Link href="/app/vehicles" className="border-b-2 border-[#00ff9d] font-mono text-[11px] font-bold uppercase tracking-[0.15em] text-black transition hover:bg-[#00ff9d]">Kezelés</Link>
            </div>
            {fleet.length ? (
              <ul className="divide-y divide-black/10 border-y border-black/10">
                {fleet.slice(0, 5).map((f) => (
                  <li key={f.id} className="flex items-center gap-3 py-3 text-sm">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center bg-black text-lg">🚛</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold text-black">{f.name}{f.id === defId && <span className="ml-1.5 bg-[#00ff9d] px-1.5 py-0.5 font-mono text-[9.5px] font-extrabold uppercase text-black">alap</span>}</span>
                      <span className="block font-mono text-[11px] text-black/45">{f.v.weight} t · {f.v.height} m</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm leading-relaxed text-black/55">Még nincs mentett járműved. A Járműveim oldalon adhatsz hozzá.</p>
            )}
          </section>

          <section className="relative overflow-hidden bg-[#00ff9d] p-6 text-black">
            <div aria-hidden className="pointer-events-none absolute inset-0 opacity-15 [background-image:repeating-linear-gradient(90deg,black_0_2px,transparent_2px_60px)] [animation:rr-stripes_3s_linear_infinite]" />
            <div className="relative">
              <div className="font-mono text-[11px] font-black uppercase tracking-[0.25em]">💡 Tipp</div>
              <p className="mt-3 text-[15px] font-semibold leading-relaxed">Az útvonal a térképen megfogható és húzható, a szünetek a valós kamionparkolókhoz illeszthetők – és a kész fuvart egy linkkel elküldheted a sofőrnek.</p>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
