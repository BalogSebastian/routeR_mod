"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Results from "./Results";
import { useDriverPageUrl } from "./DriverSend";
import { flyFromRoute } from "@/lib/flydata";
import { Logo } from "./Brand";
import WaypointInput from "./WaypointInput";
import { Card, Ico, Num, Toggle } from "./ui";
import Roadside from "./Roadside";
import { thin, type ElevationProfile } from "@/lib/elevation";
import { adblueShare, defaultTare, estimateFuel, levelStructures, maxCargo, tareOf } from "@/lib/energy";
import { etaAt, localToUtc } from "@/lib/eta";
import type { VehicleDocs } from "@/lib/trip-status";
import type { WxPoint, WxStop } from "@/lib/weather";
import { filterFuel, loadPoiSettings, savePoiSettings, type FuelPoi, type PoiData, type PoiSettings } from "@/lib/pois";
import { addStop, applyPlan, autoPlan, cumulative, fractionAtHours, hoursAt, pointAtFraction, snapToRoute, type PlanStop, stopWindow } from "@/lib/schedule";
import { DEFAULT_COSTS, VEHICLE_PRESETS } from "@/lib/presets";
import { FERRIES, ferryById, ferryWaypoint, SWEDEN_LINES, swedenCrossing, swedenFerryOf, withSwedenFerry } from "@/lib/ferries";
import { favOf, favsAlong, hasFuelPrefs, mutateFuelPrefs, planFuel, stationId, withFav, type FuelPlan, type FuelPrefs, type PlanStation } from "@/lib/fuelprefs";
import FuelPlanCard from "./FuelPlanCard";
import DepartureCard from "./DepartureCard";
import WhatIfCard from "./WhatIfCard";
import FuelBreakdown from "./FuelBreakdown";
import ProfitCard from "./ProfitCard";
import SwedenPicker from "./SwedenPicker";
import { COUNTRY_NAMES } from "@/lib/country-names";
import { dt, dur, eur, flag, km } from "@/lib/format";
import { NAV_ICONS } from "@/lib/nav";
import LogoutButton from "./app/LogoutButton";
import RouteNet from "./app/RouteNet";
import { BUILTIN_CROSSINGS, MODE_LABEL } from "@/lib/crossings";
import { buildCrossMessage, crossWaypoints, onCrossReply, readCrossPayload, samePlate, sendToCross, type CrossPayload } from "@/lib/crossbridge";
import type { BorderCrossing, CargoKind, CostInputs, EuroClass, FerryOverride, LngLat, NoGo, RouteOptions, RouteResult, Vehicle, Waypoint } from "@/lib/types";

const MapView = dynamic(() => import("./MapView").then((m) => ({ default: memo(m.default) })), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-slate-500">Térkép betöltése…</div>,
});

function nextDeparture() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(6, 0, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export interface FleetItem { id: string; name: string; v: Vehicle; docs?: VehicleDocs }
export interface Saved {
  vehicle?: Vehicle;
  costs?: Partial<CostInputs>;
  noGo?: NoGo;
  ferryOverrides?: Record<string, FerryOverride>;
  flexRules?: boolean;
  waitBans?: boolean;
  fleet?: FleetItem[];
  defaultFleet?: string;
  crossings?: BorderCrossing[];
  crossingsOff?: string[];
  /** Svájc alapértelmezett No-Go zóna – egyszer hozzáadva a régi beállításokhoz is */
  chDefault?: boolean;
  /** alapértelmezett svéd átkelés: a kompjárat azonosítója, vagy "road" (Dánián át) */
  swedenFerry?: string;
}

/** a régi (v1) költség-beállítások átvétele: a napi költségek új mezők */
function loadCosts(saved: Saved): CostInputs {
  const c = saved.costs;
  if (!c) return DEFAULT_COSTS;
  if (c.vehicleDaily === undefined) return { ...DEFAULT_COSTS, fuelPrice: c.fuelPrice ?? DEFAULT_COSTS.fuelPrice, driverHourly: c.driverHourly ?? DEFAULT_COSTS.driverHourly, eurHuf: c.eurHuf ?? DEFAULT_COSTS.eurHuf };
  return { ...DEFAULT_COSTS, ...c };
}

/** a régi mentésekbe egyszer bekerül Svájc No-Go zónaként (utána kivehető) */
function initialNoGo(saved: Saved): NoGo {
  const n = saved.noGo ?? { countries: [], areas: [] };
  if (saved.chDefault || n.countries.includes("CH")) return n;
  return { ...n, countries: ["CH", ...n.countries] };
}

const QUICK_NOGO = ["CH", "AT", "DE", "FR", "IT", "GB", "RS"];
const RAIL = [
  { href: "/app", label: "Irányítópult", icon: "M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10", active: false },
  { href: "/planner", label: "Útvonaltervező", icon: "M5 19a2 2 0 100-4 2 2 0 000 4zM19 9a2 2 0 100-4 2 2 0 000 4zM7 17c6 0 2-10 8-10", active: true },
  { href: "/app/trips", label: "Fuvaraim", icon: "M4 6h16M4 12h16M4 18h10", active: false },
  { href: "/app/vehicles", label: "Járműveim", icon: "M2 7h12v9H2zM14 10h4.5L22 13.5V16h-8M6.5 19.5a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6zM17.5 19.5a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6z", active: false },
  { href: "/app/drivers", label: "Sofőr-linkek", icon: "M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z", active: false },
  { href: "/app/quote", label: "Árajánlat", icon: "M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9l-6-6zM14 3v6h6M15 12.6a3 3 0 100 4.8M9 14h4.5M9 16h4.5", active: false },
  { href: "/app/places", label: "Helyeim", icon: "M12 21s-7-6.2-7-12a7 7 0 1114 0c0 5.8-7 12-7 12zM12 11.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z", active: false },
  { href: "/app/fuel", label: "Tankolás", icon: NAV_ICONS.fuel, active: false },
  { href: "/app/settings", label: "Fiók", icon: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6", active: false },
];
const NONE: BorderCrossing[] = [];
const NONE_IDS: string[] = [];

/** állandó azonosságú függvény, amely mindig a legfrissebb állapotot látja – így a memo-zott gyerekek nem renderelnek újra feleslegesen */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function useStable<A extends any[], R>(fn: (...a: A) => R): (...a: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => { ref.current = fn; });
  return useCallback((...a: A) => ref.current(...a), []);
}

const uid = () => Math.random().toString(36).slice(2, 9);

interface Recent { label: string; waypoints: Waypoint[] }
const RECENT = "tesotter-truck-recent-v1";

function loadRecent(): Recent[] {
  try { return JSON.parse(localStorage.getItem(RECENT) ?? "[]"); } catch { return []; }
}

interface Shared { w?: Waypoint[]; v?: Vehicle; o?: Partial<RouteOptions> }
function readHash(): Shared {
  try {
    const m = window.location.hash.match(/#s=(.+)$/);
    return m ? (JSON.parse(decodeURIComponent(atob(m[1]))) as Shared) : {};
  } catch {
    return {};
  }
}
const SENT = "Elküldve a CROSS-nak…";
const shortLabel = (l: string) => l.split(/[—,]/)[0].trim();

export interface InitialTrip { id: string; name: string; waypoints: Waypoint[]; vehicle: Vehicle; options: Partial<RouteOptions> }

/** a tankolási terv alapja: ha ez nem változott, a betervezett kutak a helyükön maradnak */
const routeSig = (wps: (Waypoint | null)[]) => wps.filter((w) => w && !w.fuel).map((w) => `${w!.lat.toFixed(5)},${w!.lon.toFixed(5)}`).join("|");
const NO_FUEL: string[] = [];

export default function Planner({ initialSaved, initialTrip, initialFuel }: { initialSaved: Saved; initialTrip: InitialTrip | null; initialFuel: FuelPrefs }) {
  // a #CROSS-ból nyitott tervezés (?cross=…): a fuvar megállóival indul, „Mentés a CROSS-ba” gombbal
  const [cross] = useState<CrossPayload | null>(() => readCrossPayload());
  const [crossState, setCrossState] = useState<{ ok: boolean; text: string } | null>(null);
  const [shared] = useState<Shared>(() => {
    if (cross) return { w: crossWaypoints(cross) };
    const h = readHash();
    if (h.w) return h;
    if (!initialTrip) return {};
    const { departure: _dep, ...opts } = initialTrip.options as RouteOptions;
    void _dep;
    return { w: initialTrip.waypoints, v: initialTrip.vehicle, o: opts };
  });
  const [saved] = useState<Saved>(initialSaved);
  const [tripId, setTripId] = useState<string | null>(initialTrip?.id ?? null);
  const [tripName, setTripName] = useState(initialTrip?.name ?? "");
  const [saveState, setSaveState] = useState<"" | "saving" | "saved" | "error">("");
  const [waypoints, setWaypoints] = useState<(Waypoint | null)[]>(() => (shared.w && shared.w.length >= 2 ? shared.w : shared.w?.length === 1 ? [shared.w[0], null] : [null, null]));
  const [fleet, setFleet] = useState<FleetItem[]>(() => saved.fleet ?? []);
  const [defaultFleet, setDefaultFleet] = useState<string | undefined>(saved.defaultFleet);
  const [vehicle, setVehicle] = useState<Vehicle>(() => {
    // a Járműveim oldal „Tervezés ezzel” gombja: /planner?vehicle=<flotta-azonosító>
    const pick = new URLSearchParams(window.location.search).get("vehicle");
    const fromFleet = pick ? (saved.fleet ?? []).find((f) => f.id === pick)?.v : undefined;
    const base = fromFleet ?? shared.v ?? (saved.fleet ?? []).find((f) => f.id === saved.defaultFleet)?.v ?? saved.vehicle ?? VEHICLE_PRESETS[0].v;
    if (!cross || fromFleet) return base;
    // CROSS: a kamion rendszáma a flottában (név szerint); ha nincs, az alapjármű a CROSS Euro-osztályával
    const byPlate = cross.plate ? (saved.fleet ?? []).find((f) => samePlate(f.name, cross.plate!))?.v : undefined;
    return byPlate ?? (cross.euro ? { ...base, euro: cross.euro } : base);
  });
  const [costs, setCosts] = useState<CostInputs>(() => loadCosts(saved));
  const [options, setOptions] = useState<RouteOptions>(() => ({
    avoidTolls: false, avoidHighways: false, departure: nextDeparture(),
    noGo: initialNoGo(saved),
    crossings: saved.crossings ?? [],
    crossingsOff: saved.crossingsOff ?? [],
    ferryOverrides: saved.ferryOverrides ?? {},
    flexRules: saved.flexRules ?? true,
    waitBans: saved.waitBans ?? true,
    ...shared.o,
  }));
  const [exclude, setExclude] = useState<{ lat: number; lon: number }[]>([]);
  const [drawMode, setDrawMode] = useState<"poly" | "circle" | null>(null);
  const [circleKm, setCircleKm] = useState(15);
  const [ferrySel, setFerrySel] = useState(FERRIES[0].id);
  const [parkStatus, setParkStatus] = useState<string>("");
  const previewCtrl = useRef<AbortController | null>(null);
  const [recent, setRecent] = useState<Recent[]>(loadRecent);
  const [showParking, setShowParking] = useState(false);
  const [copied, setCopied] = useState(false);
  const autoRan = useRef(false);
  const [rawRoutes, setRoutes] = useState<RouteResult[]>([]);
  const [plans, setPlans] = useState<Record<number, PlanStop[]>>({});
  const [selected, setSelected] = useState(0);
  const [loading, setLoading] = useState(false);
  /**
   * a számítás lépése: route = útvonal keresése · costs = az útvonal megvan, a díjak számolódnak ·
   * details = a fő útvonal kész, a korlátozások / további útvonalak még töltődnek
   */
  const [stage, setStage] = useState<{ step: "route" | "costs" | "details"; alerts: boolean; more: boolean } | null>(null);
  const calcCtrl = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showRestr, setShowRestr] = useState(false);
  // az út menti pontok (benzinkutak, traffipaxok) és a magasságprofil – a kiválasztott útvonalhoz
  const [poiSet, setPoiSet] = useState<PoiSettings>(loadPoiSettings);
  const [poi, setPoi] = useState<{ key: LngLat[] | null; data: PoiData | null; status: "idle" | "loading" | "error" }>({ key: null, data: null, status: "idle" });
  /** magasságprofil útvonalanként (a geometria a kulcs): az alternatívák gázolaja is a valódi domborzattal készül */
  const [elevs, setElevs] = useState<Map<LngLat[], ElevationProfile | "loading" | "error">>(() => new Map());
  const [hoverPt, setHoverPt] = useState<LngLat | null>(null);
  const [wx, setWx] = useState<{ key: string; data: WxStop[] | null; status: "idle" | "loading" | "error" }>({ key: "", data: null, status: "idle" });
  // --- hol szokott tankolni: a fiókba mentett kutak + a fuvarra szóló kézi módosítások ---
  const [fuelPrefs, setFuelPrefs] = useState<FuelPrefs>(() => (initialFuel.tank || hasFuelPrefs(initialFuel) ? initialFuel : { ...initialFuel, tank: poiSet.tank }));
  const [fuelPins, setFuelPins] = useState<string[]>([]);
  const [fuelBans, setFuelBans] = useState<string[]>([]);
  const [fuelPrices, setFuelPrices] = useState<Record<string, number>>({});
  const [fuelOff, setFuelOff] = useState(false);
  const [fuelError, setFuelError] = useState<string | null>(null);
  /** amelyik tervhez a kutak már bekerültek (mentett / megosztott fuvarnál a meglévő pontok maradnak) */
  const fuelDone = useRef<string | null>(null);
  // --- svéd átkelés ---
  const [swedenPreset, setSwedenPreset] = useState<string | undefined>(saved.swedenFerry);
  /** a felhasználó ennél a fuvarnál már választott (vagy mentett fuvart nyitott meg): az alapértelmezés nem írja felül */
  const [swedenPicked, setSwedenPicked] = useState(() => !!shared.w && !cross);
  const [flyover, setFlyover] = useState(false);
  const [pickIdx, setPickIdx] = useState<number | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [keepView, setKeepView] = useState(false);
  /** határátkelő kijelölése a térképen */
  const [crossPick, setCrossPick] = useState(false);
  const [focus, setFocus] = useState<{ lat: number; lon: number; t: number } | null>(null);
  const [hlSection, setHlSection] = useState<number | null>(null);
  const [zoomSection, setZoomSection] = useState<{ i: number; t: number } | null>(null);
  /** a kiszámolt útvonal pontjai (a sofőrnek küldéshez) */
  const [routeWps, setRouteWps] = useState<Waypoint[]>([]);

  // a beállítások a felhasználó fiókjába mentődnek (késleltetve)
  const settingsPayload = useMemo(() => JSON.stringify({
    vehicle, costs, fleet, defaultFleet,
    noGo: options.noGo, ferryOverrides: options.ferryOverrides, flexRules: options.flexRules, waitBans: options.waitBans,
    crossings: options.crossings, crossingsOff: options.crossingsOff, chDefault: true, swedenFerry: swedenPreset,
  } satisfies Saved), [swedenPreset, vehicle, costs, fleet, defaultFleet, options.noGo, options.ferryOverrides, options.flexRules, options.waitBans, options.crossings, options.crossingsOff]);
  const lastSettings = useRef(settingsPayload);
  useEffect(() => {
    if (lastSettings.current === settingsPayload) return;
    const t = setTimeout(() => {
      lastSettings.current = settingsPayload;
      void fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: settingsPayload }).catch(() => {});
    }, 1200);
    return () => clearTimeout(t);
  }, [settingsPayload]);

  const setWp = (i: number, w: Waypoint | null) => setWaypoints((ws) => ws.map((x, j) => (j === i ? w : x)));

  const addCrossingAt = useCallback(async (lat: number, lon: number) => {
    setCrossPick(false);
    const id = `x${uid()}`;
    const item: BorderCrossing = { id, name: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, lat, lon, countries: [], requireIn: [], mode: "any" };
    setOptions((o) => ({ ...o, crossings: [...(o.crossings ?? []), item] }));
    const patch = (p: Partial<BorderCrossing>) => setOptions((o) => ({ ...o, crossings: (o.crossings ?? []).map((c) => (c.id === id ? { ...c, ...p } : c)) }));
    try {
      const [b, g] = await Promise.all([
        fetch(`/api/border?lat=${lat}&lon=${lon}`).then((r) => r.json()),
        fetch(`/api/geocode?lat=${lat}&lon=${lon}&place=1`).then((r) => r.json()).catch(() => ({})),
      ]);
      const countries = [b.cc, b.neighbors?.[0]].filter(Boolean) as string[];
      const place = (g.results?.[0]?.label as string | undefined)?.split(/[—,]/)[0].trim();
      patch({ countries, requireIn: countries, ...(place ? { name: `${place} átkelő` } : {}) });
    } catch { /* kézzel állítható */ }
  }, []);

  const onPick = useCallback(async (lat: number, lon: number) => {
    const i = pickIdx;
    if (i === null) { if (crossPick) void addCrossingAt(lat, lon); return; }
    setPickIdx(null);
    const fallback = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    setWaypoints((ws) => ws.map((x, j) => (j === i ? { lat, lon, label: fallback } : x)));
    try {
      const r = await fetch(`/api/geocode?lat=${lat}&lon=${lon}`);
      const j = await r.json();
      const label = j.results?.[0]?.label;
      if (label) setWaypoints((ws) => ws.map((x, k) => (k === i && x?.lat === lat ? { ...x, label } : x)));
    } catch { /* marad a koordináta */ }
  }, [pickIdx, crossPick, addCrossingAt]);

  const ready = waypoints.every(Boolean);

  const fuelKey = (wps: (Waypoint | null)[]) => `${routeSig(wps)}#${vehicle.consumption}#${vehicle.tare ?? ""}#${options.cargoT ?? ""}#${fuelPrefs.tank}#${poiSet.level}#${fuelPrefs.detourKm}#${fuelPrefs.stations.map((x) => x.id).join()}#${fuelPrefs.brands.map((b) => b.name).join()}`;

  /** refuel: változott úthoz a tankolást is újratervezi (a megállók / az útvonal finom igazításakor nem) */
  const calc = async (wpsAsked: (Waypoint | null)[] = waypoints, carry?: PlanStop[], keep = false, refuel = !keep && !carry, crossingPicked = swedenPicked) => {
    if (!wpsAsked.every(Boolean)) return;
    let wpsIn = wpsAsked;
    // Svédországba / onnan a mentett kompjárattal, ha ennél a fuvarnál még nem választott mást
    if (!crossingPicked && swedenPreset && swedenPreset !== "road" && !swedenFerryOf(wpsIn) && wpsIn.length < 14) wpsIn = withSwedenFerry(wpsIn, swedenPreset);
    const key = fuelKey(wpsIn);
    if (refuel && fuelDone.current !== null && fuelDone.current !== key) {
      // más út, más tank: a korábban magától betett kutak és a kézi cserék már nem érvényesek
      wpsIn = wpsIn.filter((w) => !w?.fuelAuto);
      setFuelPins([]); setFuelBans([]);
      fuelDone.current = null;
    } else if (!refuel && fuelDone.current !== null) fuelDone.current = key;
    if (wpsIn !== wpsAsked) setWaypoints(wpsIn);
    // az előző (még futó) számítás megszakad: csak a legutóbbi eredménye számít
    calcCtrl.current?.abort();
    const ctrl = new AbortController();
    calcCtrl.current = ctrl;
    const live = () => calcCtrl.current === ctrl;
    setKeepView(keep);
    setLoading(true);
    setStage({ step: "route", alerts: true, more: false });
    setError(null);
    setCrossState(null);
    const wps = wpsIn as Waypoint[];
    let shown: RouteResult | null = null;
    /** megjött-e már a fő útvonal pontos számítása (addig csak vázlat látszik) */
    let exact = false;
    /** az első megjelenő útvonal: a panel és a térkép innentől él */
    const first = (r: RouteResult) => {
      setRouteWps(wps);
      setParkStatus("");
      setPlans(carry ? { 0: carry } : {});
      setSelected(0);
      const entry: Recent = { label: `${shortLabel(wps[0].label)} → ${shortLabel(wps[wps.length - 1].label)}`, waypoints: wps.filter((w) => (!w.via || w.ferry) && !w.fuelAuto) };
      setRecent((old) => {
        const next = [entry, ...old.filter((x) => x.label !== entry.label)].slice(0, 5);
        try { localStorage.setItem(RECENT, JSON.stringify(next)); } catch { /* privát mód */ }
        return next;
      });
      return r;
    };
    /** ugyanaz a nyomvonal: a korábbi geometria-objektum marad, így a térkép nem ugrik és nem rajzol újra */
    const sameLine = (r: RouteResult): RouteResult =>
      shown && shown.geometry.length === r.geometry.length ? { ...r, geometry: shown.geometry } : r;
    type Ev =
      | { type: "draft"; route: RouteResult }
      | { type: "route"; route: RouteResult; more: boolean }
      | { type: "alerts"; alerts: RouteResult["alerts"] }
      | { type: "done"; routes: RouteResult[]; primary: number; exclude: { lat: number; lon: number }[] }
      | { type: "error"; error: string };
    const handle = (e: Ev) => {
      if (!live()) return;
      if (e.type === "draft") {
        shown = first(e.route);
        setRoutes([e.route]);
        setStage({ step: "costs", alerts: true, more: false });
      } else if (e.type === "route") {
        const r = sameLine(e.route);
        if (!shown) first(r);
        shown = r;
        exact = true;
        setRoutes([r]);
        setLoading(false);
        setStage({ step: "details", alerts: true, more: e.more });
      } else if (e.type === "alerts") {
        setRoutes((rs) => rs.map((r, i) => (i === 0 ? { ...r, alerts: e.alerts } : r)));
        setStage((st) => (st ? { ...st, alerts: false } : st));
      } else if (e.type === "done") {
        const list = e.routes.map((r, i) => (i === e.primary ? sameLine(r) : r));
        if (!shown) first(list[0]);
        shown = list[e.primary] ?? list[0];
        exact = true;
        setRoutes(list);
        setExclude(e.exclude ?? []);
        // a fő útvonal a végleges sorrendben máshová kerülhet: a kijelölés és a kézi menetrend vele megy
        setSelected(e.primary);
        setPlans((all) => (carry ? Object.fromEntries(list.map((_, i) => [i, carry])) : all[0] ? { [e.primary]: all[0] } : {}));
        setLoading(false);
        setStage(null);
      } else {
        throw new Error(e.error);
      }
    };
    try {
      const res = await fetch("/api/route", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
        body: JSON.stringify({ waypoints: wpsIn, vehicle, costs, options: { ...options, exclude: undefined } }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body || !res.headers.get("content-type")?.includes("ndjson")) {
        const j = await res.json().catch(() => ({ error: `A szerver hibás választ adott (HTTP ${res.status}).` }));
        if (!res.ok) throw new Error(j.error ?? "Ismeretlen hiba");
        handle({ type: "done", routes: j.routes, primary: 0, exclude: j.exclude ?? [] });
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let finished = false;
      for (;;) {
        const { done, value } = await reader.read();
        buf += dec.decode(value ?? new Uint8Array(), { stream: !done });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const e = JSON.parse(line) as Ev;
          if (e.type === "done") finished = true;
          handle(e);
        }
        if (done) break;
      }
      if (!finished && live()) throw new Error("A számítás megszakadt (a kapcsolat bontott) – próbáld újra.");
    } catch (e) {
      if (!live() || (e as Error).name === "AbortError") return;
      if (shown && exact) {
        // a fő útvonal már megvan: marad, csak a hátralévő részletek maradnak el
        setError(`A részletek betöltése megszakadt: ${(e as Error).message}`);
      } else {
        setRoutes([]);
        setPlans({});
        setError((e as Error).message);
      }
    } finally {
      if (live()) { setLoading(false); setStage(null); }
    }
  };

  useEffect(() => {
    if (autoRan.current || !shared.w || shared.w.length < 2) return;
    autoRan.current = true;
    if (!cross) fuelDone.current = fuelKey(shared.w);
    const t = setTimeout(() => { void calc(); }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const share = async () => {
    const payload = btoa(encodeURIComponent(JSON.stringify({ w: waypoints, v: vehicle, o: { avoidTolls: options.avoidTolls, avoidHighways: options.avoidHighways, noGo: options.noGo, crossings: options.crossings, crossingsOff: options.crossingsOff } })));
    const url = `${window.location.origin}${window.location.pathname}#s=${payload}`;
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { window.prompt("Másold ki a linket:", url); }
  };

  const onContext = useCallback(async (kind: "from" | "to" | "via", lat: number, lon: number) => {
    const wp: Waypoint = { lat, lon, label: `${lat.toFixed(5)}, ${lon.toFixed(5)}` };
    setWaypoints((ws) => {
      const copy = [...ws];
      if (kind === "from") { copy[0] = wp; }
      else if (kind === "to") { copy[copy.length - 1] = wp; }
      else { copy.splice(copy.length - 1, 0, wp); }
      return copy;
    });
    try {
      const r = await fetch(`/api/geocode?lat=${lat}&lon=${lon}`);
      const j = await r.json();
      const label = j.results?.[0]?.label;
      if (label) setWaypoints((ws) => ws.map((x) => (x && x.lat === lat && x.lon === lon ? { ...x, label } : x)));
    } catch { /* marad a koordináta */ }
  }, []);

  // megállási idők a megállók sorrendjében – módosításkor csak a menetrend számolódik újra, az útvonal nem
  const stopMinsKey = waypoints.filter((w) => w && !w.via && !w.ferry).map((w) => w?.stopMin || 0).join(",");
  const stopWinKey = JSON.stringify(waypoints.filter((w) => w && !w.via && !w.ferry).map((w) => stopWindow(w)));
  const sched = useMemo(
    () => ({ departure: options.departure, flexRules: options.flexRules, waitBans: options.waitBans, crew: options.crew, stopMins: stopMinsKey.split(",").map(Number), stopWindows: JSON.parse(stopWinKey) as ([number, number, number] | null)[] }),
    [options.departure, options.flexRules, options.waitBans, options.crew, stopMinsKey, stopWinKey],
  );
  // gépelés közben a költség-újraszámolás nem akasztja meg a beviteli mezőket
  const dWeight = useDeferredValue(vehicle.weight);
  const dCosts = useDeferredValue(costs);
  const timed = useMemo(
    () => rawRoutes.map((r, i) => applyPlan(r, plans[i] ?? autoPlan(r, sched, dWeight), sched, dWeight, dCosts)),
    [rawRoutes, plans, sched, dWeight, dCosts],
  );
  // --- az út mentén: benzinkutak, traffipaxok, magasságprofil (a kész, kiválasztott útvonalhoz) ---
  const geom = rawRoutes[selected]?.geometry ?? null;
  const settled = !stage && !loading;
  const poiReq = useRef<LngLat[] | null>(null);
  const planOn = fuelPrefs.tank > 0;
  const wantPoi = poiSet.fuel || poiSet.cams || poiSet.parks || planOn;
  useEffect(() => {
    if (!geom || !settled || !wantPoi || poiReq.current === geom) return;
    poiReq.current = geom;
    setPoi({ key: geom, data: null, status: "loading" });
    fetch("/api/pois", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ line: thin(geom, 0.05) }) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("pois"))))
      .then((d: PoiData) => { if (poiReq.current === geom) setPoi({ key: geom, data: d, status: "idle" }); })
      .catch(() => { if (poiReq.current === geom) { poiReq.current = null; setPoi({ key: geom, data: null, status: "error" }); } });
  }, [geom, settled, wantPoi]);
  useEffect(() => {
    if (!settled || !rawRoutes.length) return;
    // egyszerre egy kérés: előbb a kiválasztott útvonal, utána az alternatívák
    if (rawRoutes.some((r) => elevs.get(r.geometry) === "loading")) return;
    const next = [rawRoutes[selected], ...rawRoutes].find((r) => r && !elevs.has(r.geometry));
    if (!next) return;
    const g = next.geometry;
    const put = (v: ElevationProfile | "loading" | "error") => setElevs((m) => new Map([...m].filter(([k]) => rawRoutes.some((r) => r.geometry === k))).set(g, v));
    // kis késleltetés: a számítás utáni pillanatban ne terhelje a routing-szervert
    const t = setTimeout(() => {
      put("loading");
      fetch("/api/elevation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ line: thin(g, 0.15) }) })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("elev"))))
        .then((d: ElevationProfile) => put(levelStructures(d, next.structures)))
        .catch(() => put("error"));
    }, 600);
    return () => clearTimeout(t);
  }, [rawRoutes, selected, settled, elevs]);
  // időjárás az út mentén: ~10 pont, mindegyiken az odaérkezés idejére szóló előrejelzés
  const selRoute = timed[selected];
  const wxKey = selRoute && geom ? `${selRoute.roadKm.toFixed(1)}|${selRoute.schedule.arrival}|${options.departure}|${geom.length}` : "";
  const wxReq = useRef("");
  useEffect(() => {
    if (!selRoute || !geom || !settled || !poiSet.weather || !wxKey || wxReq.current === wxKey) return;
    const t = setTimeout(() => {
      wxReq.current = wxKey;
      const cum = cumulative(selRoute.geometry);
      const n = Math.max(2, Math.min(11, Math.round(selRoute.distanceKm / 110) + 1));
      const stops = Array.from({ length: n }, (_, i) => {
        const f = i / (n - 1);
        const eta = etaAt(selRoute, f);
        const pt = pointAtFraction(selRoute.geometry, cum, f);
        return eta ? { f, lat: pt[1], lon: pt[0], eta: eta.iso, km: f * selRoute.distanceKm, label: i === 0 ? "Indulás" : i === n - 1 ? "Érkezés" : `${flag(eta.section.country)} ${eta.section.label}` } : null;
      }).filter((x): x is NonNullable<typeof x> => !!x);
      if (!stops.length) return;
      setWx({ key: wxKey, data: null, status: "loading" });
      fetch("/api/weather", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ points: stops.map((p) => ({ lat: p.lat, lon: p.lon, t: localToUtc(p.eta) })) }) })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("wx"))))
        .then((d: { points: (WxPoint | null)[] }) => {
          if (wxReq.current !== wxKey) return;
          const list = stops.map((p, i) => (d.points[i] ? { ...d.points[i]!, lat: p.lat, lon: p.lon, km: p.km, eta: p.eta, label: p.label } : null)).filter((x): x is WxStop => !!x);
          setWx({ key: wxKey, data: list, status: "idle" });
        })
        .catch(() => { if (wxReq.current === wxKey) setWx({ key: wxKey, data: null, status: "error" }); });
    }, 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wxKey, settled, poiSet.weather]);
  const wxData = poiSet.weather && wx.key === wxKey ? wx.data : null;
  const poiData = poi.key === geom ? poi.data : null;
  const elevSel = geom ? elevs.get(geom) : undefined;
  const elevData = typeof elevSel === "object" ? elevSel : null;

  // --- várható gázolaj útvonalanként: rakomány, tempó, domborzat, időjárás (lib/energy.ts) ---
  const dVehicle = useDeferredValue(vehicle);
  const dCargo = useDeferredValue(options.cargoT);
  const fuels = useMemo(() => {
    const prof = (r: RouteResult) => { const e = elevs.get(r.geometry); return typeof e === "object" ? e : null; };
    const all = rawRoutes.map((r, i) => estimateFuel({ route: r, vehicle: dVehicle, cargoT: dCargo, elev: prof(r), wx: i === selected ? wxData : null }));
    // előrejelzés csak a kiválasztott úthoz van: a többi ugyanazt az arányt kapja, hogy az összehasonlítás igazságos maradjon
    const s = all[selected];
    const k = s && s.liters - s.parts.weather > 0 ? s.liters / (s.liters - s.parts.weather) : 1;
    return all.map((x, i) => (i === selected || k === 1 ? x : { ...x, liters: x.liters * k, per100: x.per100 * k, parts: { ...x.parts, weather: x.liters * (k - 1) } }));
  }, [rawRoutes, dVehicle, dCargo, elevs, wxData, selected]);

  // --- tankolási terv a megszokott kutakkal ---
  const ownAlong = useMemo(() => rawRoutes.map((r) => (fuelOff ? [] : favsAlong(r, fuelPrefs.stations, fuelPrefs.detourKm))), [rawRoutes, fuelPrefs.stations, fuelPrefs.detourKm, fuelOff]);
  const planPrefs = useMemo<FuelPrefs>(() => (fuelOff ? { ...fuelPrefs, stations: [], brands: [] } : fuelPrefs), [fuelPrefs, fuelOff]);
  const planPois = useMemo(() => {
    if (!poiData) return null;
    const chains = new Set(planPrefs.brands.map((b) => b.name));
    const inWps = new Set(waypoints.map((w) => w?.fuel).filter(Boolean));
    const ok = new Set(filterFuel(poiData.fuel, poiSet));
    // a kedvelt láncokra és a már kiválasztott kutakra a szűrők nem vonatkoznak
    return poiData.fuel.filter((p) => ok.has(p) || (chains.has(p.brand) && p.d <= fuelPrefs.detourKm * 1000) || inWps.has(stationId(p.lat, p.lon)));
  }, [poiData, poiSet, planPrefs.brands, fuelPrefs.detourKm, waypoints]);
  const fuelInRoute = useMemo(() => { const l = waypoints.flatMap((w) => (w?.fuel ? [w.fuel] : [])); return l.length ? l : NO_FUEL; }, [waypoints]);
  const makePlan = (i: number, pins: string[], bans: string[]): FuelPlan | null => (rawRoutes[i] ? planFuel({
    route: { ...rawRoutes[i], fuelLiters: fuels[i].liters }, consumption: fuels[i].per100, prefs: planPrefs, levelPct: poiSet.level, basePrice: dCosts.fuelPrice,
    own: ownAlong[i] ?? [], pois: i === selected ? planPois : null, pins, bans, prices: fuelPrices,
  }) : null);
  const fuelPlans = useMemo(
    () => rawRoutes.map((_, i) => makePlan(i, [...fuelInRoute, ...fuelPins], fuelBans)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawRoutes, fuels, planPrefs, poiSet.level, dCosts.fuelPrice, ownAlong, planPois, selected, fuelInRoute, fuelPins, fuelBans, fuelPrices],
  );
  const fuelPlan = fuelPlans[selected] ?? null;
  const useFuelCost = !fuelOff && fuelPrefs.useCost && hasFuelPrefs(fuelPrefs);
  const routes = useMemo(() => timed.map((r, i) => {
    const pl = useFuelCost ? fuelPlans[i] : null;
    const fuelLiters = fuels[i].liters;
    const fuelCostEur = pl ? pl.costEur : fuelLiters * dCosts.fuelPrice;
    const adblueLiters = fuelLiters * adblueShare(dVehicle);
    const adblueCostEur = adblueLiters * (dCosts.adbluePrice ?? 0);
    return { ...r, fuelLiters, fuelCostEur, adblueLiters, adblueCostEur, ...(pl ? { fuelAvgPrice: pl.avgPrice } : {}), totalEur: r.totalEur - r.fuelCostEur + fuelCostEur + adblueCostEur };
  }), [timed, fuelPlans, useFuelCost, fuels, dCosts.fuelPrice, dCosts.adbluePrice, dVehicle]);

  /** kutak beszúrása megállóként, az út menti sorrendjükben */
  const withStations = (wps: (Waypoint | null)[], list: PlanStation[], auto: boolean): Waypoint[] | null => {
    const route = rawRoutes[selected];
    const base = wps.filter((w): w is Waypoint => !!w);
    if (!route || base.length !== wps.length) return null;
    const cum = cumulative(route.geometry);
    const items = base.map((w, i) => ({ w, f: i === 0 ? 0 : i === base.length - 1 ? 1 : snapToRoute(route.geometry, cum, [w.lon, w.lat]).f }));
    for (const s of list) {
      if (items.some((x) => x.w.fuel === s.id)) continue;
      if (items.length >= 14) { setError("Legfeljebb 14 útpont engedélyezett – nem minden tankolás fért az útvonalba."); break; }
      const at = items.findIndex((x, i) => i > 0 && x.f >= s.f);
      const w: Waypoint = { lat: s.lat, lon: s.lon, label: `⛽ ${s.brand || s.name || "Benzinkút"}${s.brand && s.name ? ` – ${s.name}` : ""}`.slice(0, 200), cargo: "none", stopMin: 20, fuel: s.id, ...(auto ? { fuelAuto: true } : {}) };
      items.splice(at < 0 ? items.length - 1 : at, 0, { w, f: s.f });
    }
    return items.map((x) => x.w);
  };
  const familiar = (p: FuelPlan | null, pins: string[]) => (p?.stops ?? []).filter((x) => x.station.source === "own" || x.station.source === "brand" || pins.includes(x.station.id)).map((x) => x.station);
  // a számítás végén a terv megszokott kútjai maguktól bekerülnek az útvonalba (egyszer; utána a felhasználóé a szó)
  const poiSettled = !wantPoi || (poi.key === geom && poi.status !== "loading");
  useEffect(() => {
    if (!settled || !geom || !poiSettled || !elevSel || elevSel === "loading" || fuelOff || !fuelPrefs.auto || !hasFuelPrefs(fuelPrefs) || !fuelPlan) return;
    if (routeSig(waypoints) !== routeSig(routeWps)) return;
    const key = fuelKey(waypoints);
    if (fuelDone.current === key) return;
    const t = setTimeout(() => {
      fuelDone.current = key;
      const add = familiar(fuelPlan, NO_FUEL).filter((x) => !fuelInRoute.includes(x.id));
      const next = add.length ? withStations(waypoints, add, true) : null;
      if (!next || next.length === waypoints.length) return;
      setWaypoints(next);
      void calc(next, undefined, true);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, geom, poiSettled, elevSel, fuelOff, fuelPrefs, fuelPlan, waypoints, routeWps]);

  /** kézi csere / kihagyás: a terv többi része ehhez igazodik, és ha a kutak az útvonalban vannak, az is frissül */
  const replanFuel = (pins: string[], bans: string[], touched: string) => {
    setFuelPins(pins); setFuelBans(bans);
    const manual = waypoints.filter((w) => w?.fuel && !w.fuelAuto && w.fuel !== touched).map((w) => w!.fuel!);
    if (!fuelPrefs.auto && !fuelInRoute.includes(touched)) return;
    const p = makePlan(selected, [...manual, ...pins], bans);
    const next = withStations(waypoints.filter((w) => !(w?.fuelAuto || (w?.fuel && w.fuel === touched))), familiar(p, pins), true);
    if (!next) return;
    fuelDone.current = fuelKey(next);
    setWaypoints(next);
    void calc(next, undefined, true);
  };
  const onFuelSwap = useStable((from: string, to: string) => replanFuel([...fuelPins.filter((x) => x !== from && x !== to), to], [...fuelBans.filter((x) => x !== to && x !== from), from], from));
  const onFuelSkip = useStable((id: string) => replanFuel(fuelPins.filter((x) => x !== id), [...fuelBans.filter((x) => x !== id), id], id));
  const onFuelReset = useStable(() => {
    setFuelPins([]); setFuelBans([]); setFuelPrices({});
    const next = waypoints.filter((w) => !w?.fuelAuto);
    fuelDone.current = null;
    if (next.length !== waypoints.length) { setWaypoints(next); void calc(next, undefined, true); }
  });
  const onFuelInsert = useStable((list: PlanStation[]) => {
    const next = withStations(waypoints, list, false);
    if (!next || next.length === waypoints.length) return;
    fuelDone.current = fuelKey(next);
    setWaypoints(next);
    void calc(next, undefined, true);
  });
  const dropFuel = (test: (w: Waypoint) => boolean) => {
    const next = waypoints.filter((w) => !(w && test(w)));
    if (next.length === waypoints.length) return;
    fuelDone.current = fuelKey(next);
    setWaypoints(next);
    void calc(next, undefined, true);
  };
  const onFuelRemove = useStable((id: string) => { setFuelPins((x) => x.filter((y) => y !== id)); dropFuel((w) => w.fuel === id); });
  const onFuelOff = useStable((v: boolean) => { setFuelOff(v); if (v) dropFuel((w) => !!w.fuelAuto); else fuelDone.current = null; });
  const onFuelPrice = useStable((id: string, price: number | undefined) => setFuelPrices((m) => { const c = { ...m }; if (price === undefined) delete c[id]; else c[id] = price; return c; }));
  const saveFuel = (fn: (p: FuelPrefs) => FuelPrefs) => {
    setFuelPrefs(fn); setFuelError(null);
    mutateFuelPrefs(fn).catch((e: Error) => setFuelError(`Nem sikerült a fiókodba menteni: ${e.message}`));
  };
  const onFuelPrefs = useStable((patch: Partial<Pick<FuelPrefs, "tank" | "auto" | "useCost">>) => { if (patch.auto) fuelDone.current = null; saveFuel((x) => ({ ...x, ...patch })); });
  const onFuelSave = useStable((p: Pick<FuelPoi, "lat" | "lon" | "brand" | "name" | "cc" | "flags">) => {
    const f = favOf(p);
    // a mentés önmagában ne rendezze át a kész útvonalat
    if (fuelDone.current !== null || rawRoutes.length) fuelHold.current = true;
    saveFuel((x) => withFav(x, f));
  });
  /** a kutak listájának bővítése után a jelenlegi útvonal marad; a következő számítás már az új listával tervez */
  const fuelHold = useRef(false);
  useEffect(() => {
    if (!fuelHold.current) return;
    fuelHold.current = false;
    fuelDone.current = fuelKey(waypoints);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fuelPrefs]);
  const onFuelLevel = useCallback((level: number) => setPoiSet((s) => { const n = { ...s, level }; savePoiSettings(n); return n; }), []);
  const favIds = useMemo(() => new Set(fuelPrefs.stations.map((s) => s.id)), [fuelPrefs.stations]);
  const mapFavs = useMemo(() => (fuelOff ? [] : fuelPrefs.stations.map((s) => ownAlong[selected]?.find((x) => x.id === s.id) ?? s)), [fuelPrefs.stations, ownAlong, selected, fuelOff]);

  const mapPois = useMemo(
    () => ((poiData && wantPoi) || wxData ? {
      fuel: poiData && poiSet.fuel ? filterFuel(poiData.fuel, poiSet).filter((p) => !favIds.has(stationId(p.lat, p.lon))) : [],
      cams: poiData && poiSet.cams ? poiData.cams : [],
      parks: poiData && poiSet.parks ? poiData.parks.filter((p) => p.d <= Math.max(500, poiSet.radius)) : [],
      wx: wxData ?? [],
    } : null),
    [poiData, poiSet, wantPoi, wxData, favIds],
  );
  const onPoiSettings = useCallback((next: PoiSettings) => { setPoiSet(next); savePoiSettings(next); }, []);
  const onPoiFocus = useCallback((lat: number, lon: number) => setFocus({ lat, lon, t: Date.now() }), []);

  const currentPlan = (): PlanStop[] => plans[selected] ?? (rawRoutes[selected] ? autoPlan(rawRoutes[selected], sched, vehicle.weight) : []);
  const setPlan = (p: PlanStop[]) => setPlans((all) => ({ ...all, [selected]: p }));
  const sameSpot = (w: Waypoint | null, a?: [number, number]) => !!w && !!a && Math.abs(w.lon - a[0]) < 1e-9 && Math.abs(w.lat - a[1]) < 1e-9;
  /** a megálló köztes pontjának eltávolítása a pontlistából (ha volt) */
  const withoutAnchor = (st?: PlanStop) => waypoints.filter((w) => !sameSpot(w, st?.anchor));
  const relabel = async (lat: number, lon: number) => {
    try {
      let label: string | undefined;
      for (const q of ["&place=1", ""]) {
        const r = await fetch(`/api/geocode?lat=${lat}&lon=${lon}${q}`);
        const j = await r.json();
        label = j.results?.[0]?.label;
        if (label) break;
      }
      if (label) setWaypoints((ws) => ws.map((x) => (x && x.lat === lat && x.lon === lon ? { ...x, label } : x)));
    } catch { /* marad a koordináta */ }
  };

  const onStopMove = (id: string, f: number) => {
    const plan = currentPlan();
    const st = plan.find((x) => x.id === id);
    const next = plan.map((x) => (x.id === id ? { ...x, f, anchor: undefined } : x));
    setPlan(next);
    if (st?.anchor) {
      // a megálló visszakerült az útvonalra: a hozzá tartozó köztes pont megszűnik, új útvonal
      const wps = withoutAnchor(st);
      setWaypoints(wps);
      void calc(wps, next);
    }
  };
  /** szabadon elengedett megálló: új köztes pont az útvonalon (a megálló oda kötődik) */
  const onStopDrop = (id: string, lng: number, lat: number) => {
    const route = rawRoutes[selected];
    if (!route) return;
    const plan = currentPlan();
    const st = plan.find((x) => x.id === id);
    const wps = withoutAnchor(st);
    if (wps.length >= 14) { setError("Legfeljebb 14 útpont engedélyezett."); return; }
    const cum = cumulative(route.geometry);
    const fNew = snapToRoute(route.geometry, cum, [lng, lat]).f;
    const fs = wps.map((w, i) => (i === 0 ? 0 : i === wps.length - 1 ? 1 : snapToRoute(route.geometry, cum, [w!.lon, w!.lat]).f));
    let at = wps.length - 1;
    for (let i = 1; i < wps.length - 1; i++) if (fs[i] > fNew) { at = i; break; }
    const wp: Waypoint = { lat, lon: lng, label: `${lat.toFixed(5)}, ${lng.toFixed(5)}` };
    const nextWps = [...wps.slice(0, at), wp, ...wps.slice(at)];
    const nextPlan = plan.map((x) => (x.id === id ? { ...x, anchor: [lng, lat] as [number, number], f: fNew } : x));
    setPlan(nextPlan);
    setWaypoints(nextWps);
    void calc(nextWps, nextPlan);
    void relabel(lat, lng);
  };
  const onAddStop = (kind: "break" | "rest") => setPlan(addStop(currentPlan(), kind));
  const onRemoveStop = (id: string) => {
    const plan = currentPlan();
    const st = plan.find((x) => x.id === id);
    const next = plan.filter((x) => x.id !== id);
    setPlan(next);
    if (st?.anchor) {
      const wps = withoutAnchor(st);
      setWaypoints(wps);
      void calc(wps, next);
    }
  };
  const onResetStops = () => {
    const anchored = currentPlan().filter((x) => x.anchor);
    setPlans((all) => { const c = { ...all }; delete c[selected]; return c; });
    if (anchored.length) {
      const wps = waypoints.filter((w) => !anchored.some((a) => sameSpot(w, a.anchor)));
      setWaypoints(wps);
      void calc(wps);
    }
  };

  const onWaypointDrag = async (i: number, lat: number, lon: number) => {
    const moved = waypoints.map((x, j) => (j === i ? { ...x, lat, lon, label: `${lat.toFixed(5)}, ${lon.toFixed(5)}` } : x));
    setWaypoints(moved);
    void calc(moved, undefined, true, true);
    try {
      const r = await fetch(`/api/geocode?lat=${lat}&lon=${lon}`);
      const j = await r.json();
      const label = j.results?.[0]?.label;
      if (label) setWaypoints((ws) => ws.map((x, k) => (k === i && x?.lat === lat ? { ...x, label } : x)));
    } catch { /* marad a koordináta */ }
  };

  /** áthaladási pont beszúrása az útvonal mentén a megfelelő helyre (f = arány) */
  const insertVia = (f: number, lat: number, lon: number): Waypoint[] | null => {
    const route = rawRoutes[selected];
    const wps = waypoints.filter((w): w is Waypoint => !!w);
    if (!route || wps.length !== waypoints.length) return null;
    const cum = cumulative(route.geometry);
    const fs = wps.map((w, i) => (i === 0 ? 0 : i === wps.length - 1 ? 1 : snapToRoute(route.geometry, cum, [w.lon, w.lat]).f));
    let at = wps.length - 1;
    for (let i = 1; i < wps.length; i++) if (fs[i] >= f) { at = i; break; }
    const wp: Waypoint = { lat, lon, label: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, via: true };
    return [...wps.slice(0, at), wp, ...wps.slice(at)];
  };

  /** élő előnézet húzás közben (csak geometria) */
  const onRoutePreview = useCallback(async (f: number, lat: number, lon: number): Promise<LngLat[] | null> => {
    const next = insertVia(f, lat, lon);
    if (!next) return null;
    previewCtrl.current?.abort();
    const ctrl = new AbortController();
    previewCtrl.current = ctrl;
    const r = await fetch("/api/preview", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: ctrl.signal,
      body: JSON.stringify({ waypoints: next, vehicle, options: { ...options, exclude } }),
    });
    if (!r.ok) return null;
    return (await r.json()).coords ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawRoutes, selected, waypoints, vehicle, options, exclude]);

  /** az útvonal megfogása és elengedése: új áthaladási pont a megfelelő helyre */
  const onRouteDrag = async (f: number, lat: number, lon: number) => {
    previewCtrl.current?.abort();
    if (waypoints.length >= 14) { setError("Legfeljebb 14 útpont engedélyezett – törölj egy áthaladási pontot (dupla kattintás)."); return; }
    const next = insertVia(f, lat, lon);
    if (!next) return;
    setWaypoints(next);
    void calc(next, undefined, true);
    void relabel(lat, lon);
  };
  /** benzinkút felvétele tankolási megállóként (a helyére az útvonal mentén) */
  const onPoiStop = (p: FuelPoi) => {
    const route = rawRoutes[selected];
    if (!route) return;
    if (waypoints.length >= 14) { setError("Legfeljebb 14 útpont engedélyezett – előbb törölj egy köztes pontot."); return; }
    const f = snapToRoute(route.geometry, cumulative(route.geometry), [p.lon, p.lat]).f;
    const next = insertVia(f, p.lat, p.lon);
    if (!next) return;
    const withStop = next.map((w) => (w.via && w.lat === p.lat && w.lon === p.lon ? { lat: p.lat, lon: p.lon, label: `⛽ ${p.brand || p.name || "Benzinkút"}${p.brand && p.name ? ` – ${p.name}` : ""}`, cargo: "none" as CargoKind, stopMin: 20, fuel: stationId(p.lat, p.lon) } : w));
    setWaypoints(withStop);
    void calc(withStop, undefined, true);
  };
  const sOnPoiStop = useStable(onPoiStop);
  const onWaypointRemove = (i: number) => {
    if (i === 0 || i === waypoints.length - 1) return;
    const gone = waypoints[i];
    if (gone?.ferry && SWEDEN_LINES.includes(gone.ferry)) { pickSweden(null); return; }
    const next = waypoints.filter((_, j) => j !== i);
    setWaypoints(next);
    void calc(next, undefined, true);
  };

  // --- a megállók legjobb sorrendje (az indulás és az érkezés marad) ---
  const [orderState, setOrderState] = useState<{ busy: boolean; text: string }>({ busy: false, text: "" });
  const realStops = waypoints.filter((w, i) => w && i > 0 && i < waypoints.length - 1 && !w.via && !w.ferry && !w.fuelAuto).length;
  const canOrder = realStops >= 2 && waypoints.every(Boolean) && !waypoints.some((w) => w?.ferry);
  const optimizeOrder = async () => {
    const all = waypoints as Waypoint[];
    const pts = [all[0], ...all.slice(1, -1).filter((w) => !w.via && !w.fuelAuto), all[all.length - 1]];
    setOrderState({ busy: true, text: "" });
    try {
      const res = await fetch("/api/order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ points: pts.map((w) => ({ lat: w.lat, lon: w.lon })), vehicle, options: { ...options, exclude } }) });
      const j = (await res.json()) as { order?: number[]; saveMin?: number; saveKm?: number; source?: "truck" | "car" | "crow"; error?: string };
      if (!res.ok || !j.order) throw new Error(j.error ?? "A sorrend most nem számolható ki.");
      if (j.order.every((x, i) => x === i)) { setOrderState({ busy: false, text: j.source === "crow" ? "Légvonalból becsülve ez a legjobb sorrend. A közúti adat most nem volt elérhető." : "Ez már a legjobb sorrend." }); return; }
      const next = j.order.map((i) => pts[i]);
      const h = Math.floor((j.saveMin ?? 0) / 60), mnt = (j.saveMin ?? 0) % 60;
      const gain = `kb. ${h ? `${h} ó ` : ""}${mnt} perccel${(j.saveKm ?? 0) > 0 ? ` és ${j.saveKm} km-rel` : ""} rövidebb`;
      setOrderState({ busy: false, text: j.source === "truck" ? `Átrendeztük: ${gain}.` : j.source === "car"
        ? `Átrendeztük: becslés szerint ${gain}. A pontos kamionos számot az új számítás mutatja.`
        : "Átrendeztük légvonal alapján, mert a közúti adat most nem volt elérhető. Nézd meg, hogy az új számítás tényleg rövidebb-e." });
      setPlans({});
      setWaypoints(next);
      void calc(next);
    } catch (e) {
      setOrderState({ busy: false, text: (e as Error).message });
    }
  };

  const presetId = useMemo(
    () => fleet.find((p) => JSON.stringify(p.v) === JSON.stringify(vehicle))?.id
      ?? VEHICLE_PRESETS.find((p) => JSON.stringify(p.v) === JSON.stringify(vehicle))?.id ?? "custom",
    [vehicle, fleet],
  );
  const fleetItem = fleet.find((f) => f.id === presetId);
  const saveToFleet = () => {
    const name = window.prompt("A jármű neve a flottában (pl. rendszám vagy típus):", fleetItem?.name ?? "");
    if (!name?.trim()) return;
    const existing = fleet.find((f) => f.name === name.trim());
    const item: FleetItem = { ...existing, id: existing?.id ?? `f${uid()}`, name: name.trim(), v: vehicle };
    setFleet((fl) => [...fl.filter((f) => f.id !== item.id), item]);
    if (!defaultFleet) setDefaultFleet(item.id);
  };

  // --- No-Go zónák ---
  const noGo = options.noGo ?? { countries: [], areas: [] };
  const setNoGo = (n: NoGo) => setOptions((o) => ({ ...o, noGo: n }));
  const toggleCountry = (cc: string) => setNoGo({ ...noGo, countries: noGo.countries.includes(cc) ? noGo.countries.filter((x) => x !== cc) : [...noGo.countries, cc] });
  const onDrawDone = (ring: LngLat[]) => {
    setDrawMode(null);
    const n = noGo.areas.length + 1;
    setNoGo({ ...noGo, areas: [...noGo.areas, { id: uid(), name: `Saját zóna ${n}`, ring }] });
  };
  // a No-Go zónák változásakor az útvonal automatikusan újraszámolódik
  const noGoKey = JSON.stringify(noGo);
  const lastNoGo = useRef(noGoKey);
  useEffect(() => {
    if (lastNoGo.current === noGoKey) return;
    lastNoGo.current = noGoKey;
    if (!rawRoutes.length || !waypoints.every(Boolean)) return;
    const t = setTimeout(() => { void calc(); }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noGoKey]);

  // --- feltételes határátkelők ---
  const crossings = options.crossings ?? NONE;
  const crossingsOff = options.crossingsOff ?? NONE_IDS;
  const setCrossing = (id: string, p: Partial<BorderCrossing>) => setOptions((o) => ({ ...o, crossings: (o.crossings ?? []).map((c) => (c.id === id ? { ...c, ...p } : c)) }));
  const removeCrossing = (id: string) => setOptions((o) => ({ ...o, crossings: (o.crossings ?? []).filter((c) => c.id !== id) }));
  const toggleBuiltin = (id: string) => setOptions((o) => ({ ...o, crossingsOff: (o.crossingsOff ?? []).includes(id) ? (o.crossingsOff ?? []).filter((x) => x !== id) : [...(o.crossingsOff ?? []), id] }));
  const exportCrossings = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ crossings }, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "hatarakelok.json";
    a.click();
    URL.revokeObjectURL(url);
  };
  const importCrossings = async (file: File) => {
    try {
      const j = JSON.parse(await file.text());
      const list = (Array.isArray(j) ? j : j.crossings) as BorderCrossing[];
      if (!Array.isArray(list)) throw new Error();
      const ok = list.filter((c) => c && typeof c.id === "string" && Number.isFinite(c.lat) && Number.isFinite(c.lon) && Array.isArray(c.countries) && Array.isArray(c.requireIn));
      setOptions((o) => {
        const byId = new Map((o.crossings ?? []).map((c) => [c.id, c]));
        for (const c of ok) byId.set(c.id, { ...c, mode: c.mode ?? "any" });
        return { ...o, crossings: [...byId.values()] };
      });
      setError(null);
    } catch {
      setError("A fájl nem érvényes határátkelő-lista (JSON).");
    }
  };
  const crossStatus = useMemo(() => new Map((routes[selected]?.crossings ?? []).map((c) => [c.id, c])), [routes, selected]);
  // az átkelők / a rakodási pontok változásakor újraszámolás
  // (a tankolás nem rakodás: a kutak be- és kikerülése nem indít külön számítást)
  const crossKey = JSON.stringify([crossings, crossingsOff, waypoints.filter((w) => !w?.fuel && !w?.ferry).map((w) => w?.cargo ?? "")]);
  const lastCross = useRef(crossKey);
  useEffect(() => {
    if (lastCross.current === crossKey) return;
    lastCross.current = crossKey;
    if (!rawRoutes.length || !waypoints.every(Boolean)) return;
    const t = setTimeout(() => { void calc(undefined, undefined, true, true); }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crossKey]);

  // --- komp / vasút ---
  /** svéd átkelés választása: a járat cseréje (nem második komp), null = közúton */
  const pickSweden = (id: string | null) => {
    setSwedenPicked(true);
    const next = withSwedenFerry(waypoints, id);
    if (next.length > 14) { setError("Legfeljebb 14 útpont engedélyezett – előbb törölj egy köztes pontot."); return; }
    setWaypoints(next);
    if (rawRoutes.length && next.every(Boolean)) void calc(next, undefined, false, true, true);
  };
  const toSweden = swedenCrossing(waypoints) >= 0;
  const swedenNow = swedenFerryOf(waypoints) ?? (!swedenPicked && swedenPreset && swedenPreset !== "road" ? swedenPreset : null);
  const addFerry = () => {
    const line = ferryById(ferrySel);
    if (!line) return;
    if (SWEDEN_LINES.includes(line.id) && swedenCrossing(waypoints) >= 0) { pickSweden(line.id); return; }
    if (waypoints.length >= 14) { setError("Legfeljebb 14 útpont engedélyezett."); return; }
    const fw = ferryWaypoint(line);
    // a legkisebb kerülőt adó helyre szúrjuk be
    const pts = waypoints.map((w) => (w ? ([w.lon, w.lat] as LngLat) : null));
    const d = (a: LngLat | null, b: LngLat | null) => (a && b ? Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) : 0);
    const me: LngLat = [fw.lon, fw.lat];
    let best = waypoints.length - 1;
    let bestCost = Infinity;
    for (let i = 1; i < waypoints.length; i++) {
      const c = d(pts[i - 1], me) + d(me, pts[i]) - d(pts[i - 1], pts[i]);
      if (c < bestCost) { bestCost = c; best = i; }
    }
    const next = [...waypoints.slice(0, best), fw, ...waypoints.slice(best)];
    setWaypoints(next);
    if (rawRoutes.length && next.every(Boolean)) void calc(next);
  };
  const setFerryOv = (id: string, patch: FerryOverride) =>
    setOptions((o) => {
      const cur = { ...(o.ferryOverrides?.[id] ?? {}), ...patch };
      for (const k of Object.keys(cur) as (keyof FerryOverride)[]) if (cur[k] === undefined || Number.isNaN(cur[k])) delete cur[k];
      return { ...o, ferryOverrides: { ...o.ferryOverrides, [id]: cur } };
    });
  const routeFerries = waypoints.filter((w): w is Waypoint => !!w?.ferry);

  // --- ideális pihenők: valós kamionparkolókhoz illesztés ---
  const onSnapParking = async () => {
    const raw = rawRoutes[selected];
    if (!raw) return;
    const plan = [...currentPlan()].sort((a, b) => a.f - b.f);
    const movable = plan.filter((p) => !p.anchor);
    if (!movable.length) { setParkStatus("Nincs áthelyezhető szünet / pihenő."); return; }
    setParkStatus("Kamionparkolók keresése az útvonal mentén…");
    const cum = cumulative(raw.geometry);
    const win = (p: PlanStop): LngLat[] => {
      const h = hoursAt(raw, p.f);
      const f0 = fractionAtHours(raw, Math.max(0, h - 2));
      const i0 = cum.findIndex((c) => c / (cum[cum.length - 1] || 1) >= f0);
      const i1 = cum.findIndex((c) => c / (cum[cum.length - 1] || 1) >= p.f);
      return raw.geometry.slice(Math.max(0, i0), Math.max(i0 + 2, i1 + 1));
    };
    try {
      const r = await fetch("/api/parkings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ windows: movable.map(win) }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      const cands = (j.parkings as { lon: number; lat: number; name: string; truck: boolean; services: boolean }[])
        .map((pk) => ({ ...pk, ...snapToRoute(raw.geometry, cum, [pk.lon, pk.lat]) }))
        .filter((pk) => pk.distKm < 1.6);
      let shiftH = 0;
      let moved = 0;
      const next = plan.map((p) => {
        if (p.anchor) return p;
        const hTarget = hoursAt(raw, p.f) - shiftH;
        const fTarget = fractionAtHours(raw, hTarget);
        const fMin = fractionAtHours(raw, Math.max(0, hTarget - (p.kind === "rest" ? 1.25 : 0.9)));
        const ok = cands.filter((c) => c.f >= fMin && c.f <= fTarget + 1e-6);
        // kamionparkoló előnyben, azon belül a legkésőbbi (a legkevesebb időveszteség)
        const best = ok.sort((a, b) => Number(b.truck) - Number(a.truck) || b.f - a.f)[0];
        if (!best) return { ...p, f: fTarget };
        shiftH += hTarget - hoursAt(raw, best.f);
        moved++;
        return { ...p, f: best.f, place: `🅿 ${best.name}` };
      });
      setPlan(next);
      setParkStatus(`${moved} / ${movable.length} megálló valós kamionparkolóhoz / pihenőhöz illesztve (${cands.length} találat az útvonal mentén).`);
    } catch (e) {
      setParkStatus((e as Error).message || "A parkolók nem tölthetők be.");
    }
  };
  const num = (k: keyof Vehicle) => (e: React.ChangeEvent<HTMLInputElement>) => setVehicle({ ...vehicle, [k]: parseFloat(e.target.value) || 0 });

  const best = routes[selected];
  const setCargo = (t: number | undefined) => setOptions((o) => ({ ...o, cargoT: t === undefined || !Number.isFinite(t) ? undefined : Math.max(0, Math.min(maxCargo(vehicle), t)) }));
  const pickDeparture = useStable((departure: string) => { setPlans({}); setOptions((o) => ({ ...o, departure })); });
  const extraCards = useMemo(() => {
    const fuel = fuels[selected];
    if (!best || !fuel) return null;
    const cargo = Math.max(0, fuel.mass - tareOf(dVehicle));
    const back = estimateFuel({ route: rawRoutes[selected], vehicle: dVehicle, cargoT: 0, elev: elevData, reverse: true });
    return (
      <>
        <ProfitCard route={best} emptyLiters={back.liters} eurHuf={dCosts.eurHuf} offer={options.offerEur} back={options.emptyBack ?? 0}
          onOffer={(offerEur) => setOptions((o) => ({ ...o, offerEur }))} onBack={(emptyBack) => setOptions((o) => ({ ...o, emptyBack }))} />
        <DepartureCard route={best} sched={sched} weight={dWeight} costs={dCosts} onPick={pickDeparture} />
        <WhatIfCard route={best} costs={dCosts} offer={options.offerEur} crew={options.crew} />
        <FuelBreakdown fuel={fuel} route={best} consumption={dVehicle.consumption} cargo={cargo} cargoGiven={dCargo !== undefined} hillsLoading={!elevSel || elevSel === "loading"} />
      </>
    );
  }, [best, fuels, selected, rawRoutes, dVehicle, dCargo, elevData, elevSel, dCosts, dWeight, sched, options.offerEur, options.emptyBack, options.crew, pickDeparture]);

  // sofőr-nézet: gombbal megnyitható, és az irányítópultról (?driver=1) automatikusan megnyílik
  const driverUrl = useDriverPageUrl(best, routeWps, options.departure);
  const autoDriver = useRef(typeof window !== "undefined" && new URLSearchParams(window.location.search).get("driver") === "1");
  useEffect(() => {
    if (!autoDriver.current || !driverUrl) return;
    autoDriver.current = false;
    window.location.replace(driverUrl);
  }, [driverUrl]);

  // stabil kezelők a memo-zott térképnek / eredmény-panelnek
  const sOnStopMove = useStable(onStopMove);
  const sOnStopDrop = useStable(onStopDrop);
  const sOnWaypointDrag = useStable(onWaypointDrag);
  const sOnRouteDrag = useStable(onRouteDrag);
  const sOnWaypointRemove = useStable(onWaypointRemove);
  const sOnDrawDone = useStable(onDrawDone);
  const sOnDrawCancel = useStable(() => setDrawMode(null));
  const sOnPickCancel = useStable(() => { setPickIdx(null); setCrossPick(false); });
  const flyData = useMemo(() => {
    if (!flyover || !best) return null;
    const ends = waypoints.filter((w): w is Waypoint => !!w && !w.via && !w.ferry);
    const short = (l: string) => l.split(/[—,]/)[0].trim();
    return flyFromRoute(best, `${short(ends[0]?.label ?? "Indulás")} → ${short(ends[ends.length - 1]?.label ?? "Érkezés")}`, options.departure);
  }, [flyover, best, waypoints, options.departure]);
  const sOnFlyoverClose = useStable(() => setFlyover(false));
  const sOnAddStop = useStable(onAddStop);
  const sOnRemoveStop = useStable(onRemoveStop);
  const sOnResetStops = useStable(onResetStops);
  const sOnSnapParking = useStable(onSnapParking);
  const sOnSectionFocus = useStable((i: number) => setZoomSection({ i, t: Date.now() }));
  const mapCrossings = useMemo(
    () => [...BUILTIN_CROSSINGS.filter((c) => !crossingsOff.includes(c.id)), ...crossings.filter((c) => !c.disabled)],
    [crossings, crossingsOff],
  );

  useEffect(() => {
    if (!cross) return;
    return onCrossReply(cross, (r) => setCrossState({ ok: r.ok, text: r.text ?? (r.ok ? "✓ Elmentve a CROSS fuvarba" : "A CROSS nem fogadta el az útvonalat.") }));
  }, [cross]);
  /** a kiszámolt útvonal vissza a CROSS fuvarba (postMessage a megnyitó CROSS ablaknak) */
  const saveToCross = () => {
    if (!cross || !best) return;
    const msg = buildCrossMessage(cross, best, routeWps, vehicle);
    if (typeof msg === "string") { setCrossState({ ok: false, text: msg }); return; }
    const err = sendToCross(cross, msg);
    setCrossState(err ? { ok: false, text: err } : { ok: true, text: SENT });
    // ha a CROSS nem igazolja vissza (pl. közben bezárták a fuvar tervezőjét), szólunk
    if (!err) setTimeout(() => setCrossState((st) => (st?.text === SENT ? { ok: false, text: "Nem jött visszaigazolás a CROSS-tól. Nyitva van még a CROSS-ban a fuvar tervezője? Ha nem, nyisd meg újra a fuvarból a „Teljes routeR” gombbal." } : st)), 6000);
  };

  /** a kiszámolt fuvar mentése a fiókba (új vagy a megnyitott frissítése) */
  const saveTrip = async () => {
    if (!best || !routeWps.length) return;
    const first = routeWps[0].label.split(/[—,]/)[0].trim();
    const last = routeWps[routeWps.length - 1].label.split(/[—,]/)[0].trim();
    let name = tripName;
    if (!tripId || !name) {
      const asked = window.prompt("A fuvar neve:", name || `${first} → ${last}`);
      if (!asked?.trim()) return;
      name = asked.trim();
    }
    const roads: string[] = [];
    for (const sec of best.sections ?? []) {
      if (sec.ref && sec.km >= 10 && roads[roads.length - 1] !== sec.label) roads.push(sec.label);
    }
    const body = {
      name,
      vehicleName: fleetItem?.name ?? "",
      waypoints: routeWps.map((w) => ({ lat: w.lat, lon: w.lon, label: w.label, ...(w.via ? { via: true } : {}), ...(w.ferry ? { ferry: w.ferry } : {}), ...(w.cargo ? { cargo: w.cargo } : {}), ...(w.fuel ? { fuel: w.fuel } : {}), ...(w.fuelAuto ? { fuelAuto: true } : {}), ...(waypoints.find((x) => x && x.lat === w.lat && x.lon === w.lon)?.stopMin ? { stopMin: waypoints.find((x) => x && x.lat === w.lat && x.lon === w.lon)!.stopMin } : {}) , ...(stopWindow(waypoints.find((x) => x && x.lat === w.lat && x.lon === w.lon)) ? { open: waypoints.find((x) => x && x.lat === w.lat && x.lon === w.lon)!.open } : {}) })),
      vehicle,
      options: { avoidTolls: options.avoidTolls, avoidHighways: options.avoidHighways, flexRules: options.flexRules, waitBans: options.waitBans, departure: options.departure, crew: options.crew, cargoT: options.cargoT, offerEur: options.offerEur, emptyBack: options.emptyBack },
      summary: {
        distanceKm: best.distanceKm, roadKm: best.roadKm, tollEur: best.tollTotalEur, totalEur: best.totalEur, drivingMin: best.drivingMin,
        fuelEur: best.fuelCostEur, driverEur: best.driverCostEur, vehicleEur: best.vehicleCostEur, ferryEur: best.ferryTotalEur,
        days: best.schedule.days, arrival: best.schedule.arrival, countries: best.countries.map((c) => c.country).filter((c, i, a) => a.indexOf(c) === i), roads: roads.slice(0, 40),
      },
    };
    setSaveState("saving");
    try {
      const res = await fetch(tripId ? `/api/trips/${tripId}` : "/api/trips", { method: tripId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Mentési hiba");
      if (!tripId && j.id) setTripId(j.id);
      setTripName(name);
      setSaveState("saved");
      setTimeout(() => setSaveState(""), 2500);
    } catch (e) {
      setSaveState("error");
      setError((e as Error).message);
    }
  };

  return (
    <div className="flex h-dvh w-full flex-col md:flex-row">
      <nav className="relative hidden w-[68px] shrink-0 flex-col items-center gap-1.5 overflow-hidden bg-[#050505] py-4 md:flex">
        <Link href="/app" title="routeR – irányítópult" className="relative mb-6"><Logo className="h-9 w-9" /></Link>
        {RAIL.map((n) => (
          <Link key={n.href} href={n.href} title={n.label} className={`relative flex h-11 w-11 items-center justify-center transition ${n.active ? "bg-[#00ff9d] text-black shadow-[3px_3px_0_0_#fff]" : "text-white/50 hover:bg-white/10 hover:text-white"}`}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={n.icon} /></svg>
          </Link>
        ))}
        <LogoutButton className="relative mt-auto flex h-11 w-11 items-center justify-center text-white/40 hover:bg-white/10 hover:text-rose-400">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" /></svg>
        </LogoutButton>
      </nav>
      <aside className={`z-10 flex w-full flex-col border-r-2 border-black bg-[#f4f4f1] md:w-[460px] md:shrink-0 dark:bg-slate-950 ${panelOpen ? "h-[64dvh] md:h-full" : "h-[68px] md:h-full"}`}>
        <header className="relative shrink-0 overflow-hidden bg-[#050505] px-4 py-4 text-white md:px-5 md:py-5">
          <RouteNet id="pl" dim={0.55} />
          <div className="relative z-10 flex items-center gap-3">
            <Link href="/app" className="flex min-w-0 flex-1 items-center gap-2.5" title="Vissza az irányítópultra">
              <span className="md:hidden"><Logo /></span>
              <div className="min-w-0">
                <div className="mb-2 hidden items-center gap-2 md:flex"><span className="h-[2px] w-7 bg-[#00ff9d]" /><span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.3em] text-[#00ff9d]">Útvonaltervező</span></div>
                <h1 className="truncate text-[22px] font-black uppercase leading-none tracking-tighter text-white md:text-[28px]" style={{ fontFamily: "var(--font-brand)" }}><span className="rr-rise inline-block">{tripName ? "Fuvar" : "Új útvonal"}<span className="text-[#00ff9d]">.</span></span></h1>
                <p className="mt-1.5 truncate font-mono text-[10.5px] uppercase tracking-[0.14em] text-white/50">{cross ? `CROSS · ${cross.t ?? "fuvar"}` : tripName ? `📁 ${tripName}` : "útvonal · útdíj · fuvarköltség"}</p>
              </div>
            </Link>
            <Link href="/app" className="btn !border-white/30 !bg-transparent !px-2.5 !py-1.5 !text-white hover:!bg-[#00ff9d] hover:!text-black md:hidden">←</Link>
            <button className="btn !border-[#00ff9d] !bg-[#00ff9d] !px-2.5 !py-1.5 md:hidden" onClick={() => setPanelOpen((o) => !o)}>
              {panelOpen ? "Térkép ▾" : "Panel ▴"}
            </button>
          </div>
        </header>

        <div className={`rr-stack flex-1 space-y-4 overflow-y-auto px-4 pb-6 pt-5 ${panelOpen ? "" : "hidden md:block"}`}>
          {routes.length > 0 && stage?.step !== "costs" && (
            <nav aria-label="Ugrás a panel részeihez" className="sticky -top-5 z-20 -mx-4 -mt-5 flex gap-1 border-b-2 border-black bg-white px-4 py-2 dark:bg-slate-900">
              {([["rr-top", "Útvonal"], ["rr-settings", "Beállítás"], ["rr-results", "Eredmény"], ["rr-fuel", "Tankolás"], ["rr-roadside", "Út mentén"]] as const).map(([id, label]) => (
                <button key={id} type="button" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                  className="flex-1 border-2 border-black/15 bg-white px-1 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.06em] text-black/70 transition hover:border-black hover:bg-black hover:text-[#00ff9d]">
                  {label}
                </button>
              ))}
            </nav>
          )}
          <span id="rr-top" className="block scroll-mt-16" />
          <Card icon="route" title="Útvonal" hint="Jobb klikk: indulás / köztes pont / cél · az útvonal a térképen megfogható és húzható">
            <div className="relative space-y-2">
              <div className="absolute bottom-4 left-[13px] top-4 w-px border-l-2 border-dashed border-black/25 dark:border-slate-600" />
              {waypoints.map((w, i) => {
                const first = i === 0;
                const last = i === waypoints.length - 1;
                return (
                  <WaypointInput
                    key={`${i}-${waypoints.length}`}
                    badge={w?.ferry ? (w.label.startsWith("🚆") ? "🚆" : "⛴") : first ? "A" : last ? "B" : w?.fuel ? "⛽" : w?.via ? "↝" : String(i)}
                    badgeClass={w?.ferry ? "bg-teal-600" : first ? "bg-emerald-500" : last ? "bg-rose-500" : "bg-slate-500"}
                    placeholder={first ? "Indulás (város, cím…)" : last ? "Érkezés" : w?.via ? "Áthaladási pont" : "Köztes pont"}
                    value={w}
                    picking={pickIdx === i}
                    onChange={(nw) => setWp(i, nw)}
                    onPickToggle={() => { setCrossPick(false); setPickIdx(pickIdx === i ? null : i); }}
                    cargo={w && !w.via && !w.ferry ? (w.cargo ?? (first ? "load" : last ? "unload" : "both")) : undefined}
                    onCargo={(k: CargoKind) => w && setWp(i, { ...w, cargo: k })}
                    stopMin={w?.stopMin}
                    onStopMin={(m) => w && setWp(i, { ...w, stopMin: m })}
                    onOpen={(o) => w && setWp(i, { ...w, open: o })}
                    onRemove={!first && !last ? () => (rawRoutes.length && w ? onWaypointRemove(i) : setWaypoints((ws) => ws.filter((_, j) => j !== i))) : undefined}
                  />
                );
              })}
            </div>
            <div className="mt-3 flex gap-2">
              <button className="btn flex-1" onClick={() => setWaypoints((ws) => [...ws.slice(0, -1), null, ws[ws.length - 1]])} disabled={waypoints.length >= 14}>
                <Ico name="plus" /> Köztes pont
              </button>
              <button className="btn flex-1" onClick={() => setWaypoints((ws) => [...ws].reverse())}>
                <Ico name="swap" className="h-4 w-4 rotate-0" /> Megfordít
              </button>
            </div>
            {canOrder && (
              <div className="mt-2">
                <button type="button" className="btn w-full" onClick={optimizeOrder} disabled={orderState.busy || loading}>
                  <Ico name="route" /> {orderState.busy ? "Sorrend keresése…" : `Legjobb sorrend a ${realStops} megállóhoz`}
                </button>
                <p className="mt-1.5 text-[11.5px] leading-snug text-black/60" aria-live="polite">{orderState.text || "Az indulás és az érkezés marad, a köztes megállókat rakjuk a leggyorsabb sorrendbe. Azt nem tudja, melyik lerakás melyik felrakáshoz tartozik."}</p>
              </div>
            )}
            {toSweden && <SwedenPicker value={swedenNow} onChange={pickSweden} preset={swedenPreset} onPreset={setSwedenPreset} overrides={options.ferryOverrides} vehicle={vehicle} />}
            {recent.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.15em] text-black/40">Legutóbbi</span>
                {recent.map((r) => (
                  <button key={r.label} className="chip" onClick={() => { setSwedenPicked(!!swedenFerryOf(r.waypoints)); setWaypoints(r.waypoints); }}>{r.label}</button>
                ))}
              </div>
            )}
          </Card>

          <Card icon="truck" title="Jármű" hint="A routing ezek alapján kerüli a tiltott utakat">
            <select
              className="field mb-3 w-full font-medium"
              value={presetId}
              onChange={(e) => {
                const p = fleet.find((x) => x.id === e.target.value) ?? VEHICLE_PRESETS.find((x) => x.id === e.target.value);
                if (p) setVehicle(p.v);
              }}
            >
              {presetId === "custom" && <option value="custom">Egyéni beállítás (nincs mentve)</option>}
              {fleet.length > 0 && (
                <optgroup label="Saját flotta">
                  {fleet.map((p) => <option key={p.id} value={p.id}>{p.id === defaultFleet ? "★ " : ""}{p.name}</option>)}
                </optgroup>
              )}
              <optgroup label="Sablonok">
                {VEHICLE_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </optgroup>
            </select>
            <div className="-mt-1.5 mb-3 flex flex-wrap gap-1.5 text-xs">
              <button className="chip" onClick={saveToFleet}>💾 {fleetItem ? "Frissítés a flottában" : "Mentés a flottába"}</button>
              {fleetItem && fleetItem.id !== defaultFleet && <button className="chip" onClick={() => setDefaultFleet(fleetItem.id)}>★ Legyen alapértelmezett</button>}
              {fleetItem && fleetItem.id === defaultFleet && <span className="px-1 py-1 text-amber-600">★ Indításkor ez töltődik be</span>}
              {fleetItem && <button className="chip" onClick={() => { setFleet((fl) => fl.filter((f) => f.id !== fleetItem.id)); if (defaultFleet === fleetItem.id) setDefaultFleet(undefined); }}>🗑 Törlés</button>}
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <Num label="Össztömeg" unit="t" value={vehicle.weight} onChange={num("weight")} step={0.5} />
              <Num label="Tengelyterh." unit="t" value={vehicle.axleLoad} onChange={num("axleLoad")} step={0.5} />
              <Num label="Tengelyek" unit="db" value={vehicle.axles} onChange={num("axles")} step={1} />
              <Num label="Magasság" unit="m" value={vehicle.height} onChange={num("height")} step={0.05} />
              <Num label="Szélesség" unit="m" value={vehicle.width} onChange={num("width")} step={0.05} />
              <Num label="Hosszúság" unit="m" value={vehicle.length} onChange={num("length")} step={0.25} />
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2.5">
              <label className="block">
                <span className="mb-1 block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-black/45 dark:text-slate-400">EURO norma</span>
                <select className="field w-full" value={vehicle.euro} onChange={(e) => setVehicle({ ...vehicle, euro: e.target.value as EuroClass })}>
                  <option value="euro6">EURO VI</option><option value="euro5">EURO V / EEV</option>
                  <option value="euro4">EURO IV</option><option value="older">EURO III vagy régebbi</option>
                </select>
              </label>
              <Num label="Fogyasztás tele" unit="l/100" value={vehicle.consumption} onChange={num("consumption")} step={0.5} />
            </div>
            <div className="mt-3 border-2 border-black/15 p-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <Num label="Rakomány" unit="t" value={options.cargoT ?? NaN} step={0.5} onChange={(e) => setCargo(e.target.value === "" ? undefined : parseFloat(e.target.value))} />
                <Num label="Üres tömeg" unit="t" value={vehicle.tare ?? defaultTare(vehicle.weight)} step={0.1} onChange={(e) => { const t = parseFloat(e.target.value); setVehicle({ ...vehicle, tare: t > 0 ? Math.min(vehicle.weight, t) : undefined }); }} />
              </div>
              <div className="mt-2 grid grid-cols-3 gap-1" role="group" aria-label="Rakomány gyorsválasztó">
                {([["Üres", 0], ["Félig", Math.round(maxCargo(vehicle)) / 2], ["Tele", undefined]] as const).map(([l, t]) => (
                  <button key={l} type="button" aria-pressed={options.cargoT === t} onClick={() => setCargo(t)} className={`border-2 py-1.5 text-[12px] font-bold transition ${options.cargoT === t ? "border-black bg-black text-[#00ff9d]" : "border-black/15 bg-white hover:border-black"}`}>{l}</button>
                ))}
              </div>
              <p className="mt-2 text-[11px] leading-snug text-black/55">Csak a gázolajat és a CO₂-t módosítja. A tiltásokat és az útdíjat az össztömeg szerint nézzük.</p>
            </div>
            <div className="mt-2.5">
              <Toggle checked={vehicle.hazmat} onChange={(v) => setVehicle({ ...vehicle, hazmat: v })} label="Veszélyes áru (ADR)" icon="ban" />
            </div>
          </Card>

          <Card icon="ban" title="No-Go zónák" hint="Az útvonal elkerüli ezeket az országokat / területeket"
            right={(noGo.countries.length + noGo.areas.length) > 0 ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-red-950 dark:text-red-300">{noGo.countries.length + noGo.areas.length}</span> : undefined}>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {QUICK_NOGO.map((cc) => (
                <button key={cc} onClick={() => toggleCountry(cc)}
                  className={`border px-2.5 py-1 transition ${noGo.countries.includes(cc) ? "border-red-500 bg-red-50 font-semibold text-red-800 dark:bg-red-950/50 dark:text-red-200" : "border-black/20 bg-white text-black/70 hover:border-red-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"}`}>
                  {flag(cc)} {COUNTRY_NAMES[cc]}{noGo.countries.includes(cc) ? " ✕" : ""}
                </button>
              ))}
              {noGo.countries.filter((cc) => !QUICK_NOGO.includes(cc)).map((cc) => (
                <button key={cc} onClick={() => toggleCountry(cc)} className="border border-red-500 bg-red-50 px-2.5 py-1 font-semibold text-red-800 dark:bg-red-950/50 dark:text-red-200">{flag(cc)} {COUNTRY_NAMES[cc] ?? cc} ✕</button>
              ))}
              <select className="field !py-1 text-xs" value="" onChange={(e) => e.target.value && toggleCountry(e.target.value)}>
                <option value="">+ ország…</option>
                {Object.entries(COUNTRY_NAMES).filter(([cc]) => !noGo.countries.includes(cc)).sort((a, b) => a[1].localeCompare(b[1], "hu")).map(([cc, n]) => <option key={cc} value={cc}>{n}</option>)}
              </select>
            </div>
            {noGo.areas.length > 0 && (
              <ul className="mt-2.5 space-y-1 text-xs">
                {noGo.areas.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 rounded-lg bg-red-50 px-2.5 py-1.5 dark:bg-red-950/30">
                    <span>⛔</span>
                    <input className="min-w-0 flex-1 bg-transparent outline-none" value={a.name} onChange={(e) => setNoGo({ ...noGo, areas: noGo.areas.map((x) => (x.id === a.id ? { ...x, name: e.target.value } : x)) })} />
                    <button className="text-slate-400 hover:text-red-600" title="Törlés" onClick={() => setNoGo({ ...noGo, areas: noGo.areas.filter((x) => x.id !== a.id) })}>✕</button>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button className={`btn ${drawMode === "poly" ? "!border-red-500 !bg-red-50 !text-red-800" : ""}`} onClick={() => setDrawMode(drawMode === "poly" ? null : "poly")}>✏️ Terület rajzolása</button>
              <button className={`btn ${drawMode === "circle" ? "!border-red-500 !bg-red-50 !text-red-800" : ""}`} onClick={() => setDrawMode(drawMode === "circle" ? null : "circle")}>◯ Kör</button>
              <label className="flex items-center gap-1 text-xs text-slate-500">
                <input type="number" min={1} max={200} className="field w-14 !py-1" value={circleKm} onChange={(e) => setCircleKm(Math.max(1, parseFloat(e.target.value) || 1))} /> km
              </label>
            </div>
            <p className="mt-2 text-[11px] leading-snug text-slate-500">Ha egy pont a zónán belül van (pl. a cél Svájcban), azt a zónát nem lehet elkerülni – erről figyelmeztetést kapsz.</p>
          </Card>

          <Card icon="ban" title="Feltételes határátkelők" hint="Csak akkor használható, ha a fuvarnak van felrakása / lerakása az adott országban – különben az útvonal elkerüli"
            right={crossings.length + BUILTIN_CROSSINGS.length > 0 ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">{crossings.filter((c) => !c.disabled).length + BUILTIN_CROSSINGS.filter((c) => !crossingsOff.includes(c.id)).length}</span> : undefined}>
            {BUILTIN_CROSSINGS.length > 0 && (
              <ul className="mb-2 space-y-1 text-xs">
                {BUILTIN_CROSSINGS.map((c) => {
                  const st = crossStatus.get(c.id);
                  return (
                    <li key={c.id} className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 ${crossingsOff.includes(c.id) ? "bg-slate-100 opacity-60 dark:bg-slate-800" : "bg-amber-50 dark:bg-amber-950/30"}`}>
                      <span>🛂</span>
                      <button className="min-w-0 flex-1 truncate text-left" onClick={() => setFocus({ lat: c.lat, lon: c.lon, t: Date.now() })} title={c.note}>
                        <b>{c.name}</b> {c.countries.map(flag).join("–")} · {c.requireIn.map((x) => COUNTRY_NAMES[x] ?? x).join("/")} {MODE_LABEL[c.mode]}
                        {st && <span className={st.used && !st.allowed ? "text-red-600" : st.allowed ? "text-emerald-600" : "text-slate-500"}> · {st.used ? (st.allowed ? "használja" : "érinti!") : st.allowed ? "használható" : "elkerülve"}</span>}
                      </button>
                      <input type="checkbox" checked={!crossingsOff.includes(c.id)} onChange={() => toggleBuiltin(c.id)} title="Érvényes" />
                    </li>
                  );
                })}
              </ul>
            )}
            {crossings.length > 0 && (
              <ul className="space-y-1.5 text-xs">
                {crossings.map((c) => {
                  const st = crossStatus.get(c.id);
                  const sides = c.countries.length ? c.countries : [];
                  return (
                    <li key={c.id} className={`rounded-lg px-2.5 py-2 ${c.disabled ? "bg-slate-100 opacity-60 dark:bg-slate-800" : "bg-amber-50 dark:bg-amber-950/30"}`}>
                      <div className="flex items-center gap-2">
                        <button title="Megmutatás a térképen" onClick={() => setFocus({ lat: c.lat, lon: c.lon, t: Date.now() })}>🛂</button>
                        <input className="min-w-0 flex-1 bg-transparent font-medium outline-none" value={c.name} onChange={(e) => setCrossing(c.id, { name: e.target.value })} />
                        <span className="shrink-0">{sides.map(flag).join("–")}</span>
                        <input type="checkbox" checked={!c.disabled} onChange={(e) => setCrossing(c.id, { disabled: !e.target.checked })} title="Érvényes" />
                        <button className="text-slate-400 hover:text-red-600" title="Törlés" onClick={() => removeCrossing(c.id)}>✕</button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-slate-500">Csak ha</span>
                        <select className="field !py-0.5 !text-xs" value={c.mode} onChange={(e) => setCrossing(c.id, { mode: e.target.value as BorderCrossing["mode"] })}>
                          <option value="any">felrakás vagy lerakás</option>
                          <option value="load">felrakás</option>
                          <option value="unload">lerakás</option>
                        </select>
                        <span className="text-slate-500">van itt:</span>
                        {sides.map((cc) => (
                          <button key={cc} onClick={() => setCrossing(c.id, { requireIn: c.requireIn.includes(cc) ? c.requireIn.filter((x) => x !== cc) : [...c.requireIn, cc] })}
                            className={`rounded-full border px-2 py-0.5 ${c.requireIn.includes(cc) ? "border-amber-500 bg-white font-semibold text-amber-800 dark:bg-slate-900 dark:text-amber-300" : "border-slate-200 text-slate-400 line-through dark:border-slate-700"}`}>
                            {flag(cc)} {COUNTRY_NAMES[cc] ?? cc}
                          </button>
                        ))}
                        <select className="field !py-0.5 !text-xs" value="" title="Ország hozzáadása" onChange={(e) => e.target.value && setCrossing(c.id, { countries: [...sides, e.target.value], requireIn: [...c.requireIn, e.target.value] })}>
                          <option value="">+</option>
                          {Object.entries(COUNTRY_NAMES).filter(([cc]) => !sides.includes(cc)).sort((a, b) => a[1].localeCompare(b[1], "hu")).map(([cc, n]) => <option key={cc} value={cc}>{n}</option>)}
                        </select>
                      </div>
                      {!c.requireIn.length && <div className="mt-1 text-amber-700">Nincs ország kijelölve: a két oldal bármelyikében elég a rakodás.</div>}
                      {st && (
                        <div className={`mt-1 ${st.used && !st.allowed ? "text-red-600" : st.allowed ? "text-emerald-700 dark:text-emerald-400" : "text-slate-500"}`}>
                          {st.used ? (st.allowed ? "✅ " : "⛔ ") : st.allowed ? "➖ " : "↪ "}{st.reason}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button className={`btn ${crossPick ? "!border-amber-500 !bg-amber-50 !text-amber-800" : ""}`} onClick={() => { setPickIdx(null); setDrawMode(null); setCrossPick((x) => !x); }}>🛂 Átkelő kijelölése a térképen</button>
              {crossings.length > 0 && <button className="chip text-xs" onClick={exportCrossings}>⬇ Export</button>}
              <label className="chip cursor-pointer text-xs">⬆ Import<input type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCrossings(f); e.target.value = ""; }} /></label>
            </div>
            <p className="mt-2 text-[11px] leading-snug text-slate-500">
              Kattints pontosan az átkelőre (a határon átmenő útra). A rakodás típusát az útpontok mellett állíthatod (alapból: indulás = felrakás, érkezés = lerakás, köztes pont = mindkettő). A lista a böngészőben marad, és a megosztott linkkel együtt utazik; JSON-ként a kollégáknak is átadható.
            </p>
          </Card>

          <Card icon="ferry" title="Komp / vasút" hint="Pontos járat kiválasztása (pl. Dover–Calais, Hoek van Holland–Harwich, RoLa)">
            <div className="flex gap-2">
              <select className="field min-w-0 flex-1" value={ferrySel} onChange={(e) => setFerrySel(e.target.value)}>
                {[...new Set(FERRIES.map((f) => f.region))].map((rg) => (
                  <optgroup key={rg} label={rg}>
                    {FERRIES.filter((f) => f.region === rg).map((f) => <option key={f.id} value={f.id}>{f.kind === "rail" ? "🚆" : "⛴"} {f.name}</option>)}
                  </optgroup>
                ))}
              </select>
              <button className="btn shrink-0" onClick={addFerry} disabled={waypoints.length >= 14}><Ico name="plus" /> Útvonalba</button>
            </div>
            {(() => {
              const f = ferryById(ferrySel);
              if (!f) return null;
              return (
                <p className="mt-1.5 text-[11px] leading-snug text-slate-500">
                  {f.operator} · {f.durationH} ó menetidő + {f.checkInH} ó beszállás · {f.departures} · {f.berth ? "fekhellyel" : "fekhely nélkül"} ·{" "}
                  <b className={f.confidence === "estimate" ? "text-amber-600" : "text-emerald-600"}>{Math.round(f.priceEur)} €{f.confidence === "estimate" ? " (becslés)" : f.confidence === "ratecard" ? " (díjtábla)" : " (hivatalos)"}</b>
                </p>
              );
            })()}
            {routeFerries.length > 0 && (
              <ul className="mt-2.5 space-y-1.5">
                {routeFerries.map((w) => {
                  const f = ferryById(w.ferry!)!;
                  const ov = options.ferryOverrides?.[f.id] ?? {};
                  return (
                    <li key={f.id} className="rounded-lg bg-teal-50 px-2.5 py-2 text-xs dark:bg-teal-950/30">
                      <div className="flex items-center justify-between gap-2 font-medium"><span>{w.label}</span>
                        <button className="text-slate-400 hover:text-red-600" title="Eltávolítás" onClick={() => { const i = waypoints.indexOf(w); if (i >= 0) onWaypointRemove(i); }}>✕</button>
                      </div>
                      <div className="mt-1.5 grid grid-cols-2 gap-2">
                        <label className="block"><span className="text-[10px] text-slate-500">Saját ár (€, üres = katalógus)</span>
                          <input type="number" className="field w-full !py-1" placeholder={String(Math.round(f.priceEur))} value={ov.priceEur ?? ""} onChange={(e) => setFerryOv(f.id, { priceEur: e.target.value === "" ? undefined : parseFloat(e.target.value) })} /></label>
                        <label className="block"><span className="text-[10px] text-slate-500">Menetidő (óra)</span>
                          <input type="number" step={0.25} className="field w-full !py-1" placeholder={String(f.durationH)} value={ov.durationH ?? ""} onChange={(e) => setFerryOv(f.id, { durationH: e.target.value === "" ? undefined : parseFloat(e.target.value) })} /></label>
                      </div>
                    </li>
                  );
                })}
                <li className="text-[11px] text-slate-500">A saját (szerződéses) árak a böngészőben megmaradnak. Az ár/idő módosítása után számold újra.</li>
              </ul>
            )}
          </Card>

          <span id="rr-settings" className="block scroll-mt-16" />
          <Card icon="sliders" title="Indulás és beállítások">
            <label className="block">
              <span className="mb-1 block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-black/45 dark:text-slate-400">Indulás ideje (a tilalmi idősávokhoz és menetrendhez)</span>
              <input type="datetime-local" className="field w-full" value={options.departure} onChange={(e) => setOptions({ ...options, departure: e.target.value })} />
            </label>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Toggle checked={options.avoidTolls} onChange={(v) => setOptions({ ...options, avoidTolls: v })} label="Útdíjmentes út" icon="coin" />
              <Toggle checked={options.avoidHighways} onChange={(v) => setOptions({ ...options, avoidHighways: v })} label="Autópálya kerülése" icon="road" />
              <Toggle checked={showRestr} onChange={setShowRestr} label="Tiltások a térképen" icon="ban" />
              <Toggle checked={showParking} onChange={setShowParking} label="Kamionparkolók" icon="parking" />
              <Toggle checked={poiSet.cams} onChange={(v) => onPoiSettings({ ...poiSet, cams: v })} label="Traffipaxok az úton" icon="crosshair" />
              <Toggle checked={poiSet.fuel} onChange={(v) => onPoiSettings({ ...poiSet, fuel: v })} label="Benzinkutak az úton" icon="pin" />
              <Toggle checked={poiSet.parks} onChange={(v) => onPoiSettings({ ...poiSet, parks: v })} label="Parkolók az úton" icon="parking" />
              <Toggle checked={poiSet.weather} onChange={(v) => onPoiSettings({ ...poiSet, weather: v })} label="Időjárás az úton" icon="clock" />
              <Toggle checked={options.waitBans !== false} onChange={(v) => setOptions({ ...options, waitBans: v })} label="Tilalmak kivárása az ETA-ban" icon="clock" />
              <Toggle checked={options.flexRules !== false} onChange={(v) => setOptions({ ...options, flexRules: v })} label="10 órás nap / 9 órás pihenő" icon="clock" />
              <Toggle checked={options.crew === 2} onChange={(v) => { setPlans({}); setOptions({ ...options, crew: v ? 2 : undefined }); }} label="Két sofőr (váltott vezetés)" icon="truck" />
            </div>
          </Card>

          <details className="card group">
            <summary className="flex cursor-pointer list-none items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center bg-black text-[#00ff9d]"><Ico name="euro" className="h-[18px] w-[18px]" /></span>
              <span className="flex-1 text-[14px] font-black uppercase tracking-tight text-black">Költségparaméterek</span>
              <Ico name="chevron" className="h-5 w-5 text-black transition duration-300 group-open:rotate-180" />
            </summary>
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <Num label="Gázolaj" unit="€/l" value={costs.fuelPrice} step={0.01} onChange={(e) => setCosts({ ...costs, fuelPrice: parseFloat(e.target.value) || 0 })} />
              <Num label="EUR/HUF" unit="Ft" value={costs.eurHuf} step={1} onChange={(e) => setCosts({ ...costs, eurHuf: parseFloat(e.target.value) || 0 })} />
              <Num label="Sofőr (munkaidő)" unit="€/óra" value={costs.driverHourly} step={0.5} onChange={(e) => setCosts({ ...costs, driverHourly: parseFloat(e.target.value) || 0 })} />
              <Num label="Napidíj, szállás" unit="€/nap" value={costs.driverDaily} step={1} onChange={(e) => setCosts({ ...costs, driverDaily: parseFloat(e.target.value) || 0 })} />
              <Num label="Gumi, szerviz, kopás" unit="€/km" value={costs.vehicleKm} step={0.01} onChange={(e) => setCosts({ ...costs, vehicleKm: parseFloat(e.target.value) || 0 })} />
              <Num label="Amortizáció, biztosítás" unit="€/nap" value={costs.vehicleDaily} step={5} onChange={(e) => setCosts({ ...costs, vehicleDaily: parseFloat(e.target.value) || 0 })} />
              <Num label="AdBlue" unit="€/l" value={costs.adbluePrice ?? 0} step={0.01} onChange={(e) => setCosts({ ...costs, adbluePrice: parseFloat(e.target.value) || 0 })} />
            </div>
            {useFuelCost && best?.fuelAvgPrice !== undefined && (
              <p className="mt-2 border-l-4 border-[#00c97b] bg-[#f4fff9] p-2 text-[11.5px] leading-snug text-black/70">Ennél a fuvarnál a saját kutak áraival számolunk (átlag {best.fuelAvgPrice.toFixed(2).replace(".", ",")} €/l). A fenti gázolajár az első tankolásig és az idegen kutaknál érvényes.</p>
            )}
            <p className="mt-2 text-[11px] leading-snug text-slate-500">
              Amortizáció / nap ≈ (vételár − maradványérték) ÷ (évek × ~240 munkanap), plusz lízing, biztosítás, gépjárműadó. Pl. 110 000 € − 35 000 € 5 év alatt ≈ 63 €/nap + biztosítás.
              A napi tételek az út naptári napjaival szorzódnak; a sofőr óradíja a vezetési + szünet + beszállási időre vonatkozik.
            </p>
          </details>

          {routes.length > 0 && stage?.step !== "costs" && (
            <>
              <button className="btn w-full" onClick={share}>
                <Ico name="link" /> {copied ? "Link a vágólapon ✓" : "Megosztható link másolása"}
              </button>
<span id="rr-results" className="block scroll-mt-16" />
                            <Results routes={routes} selected={selected} onSelect={setSelected} costs={costs} onAddStop={sOnAddStop} onRemoveStop={sOnRemoveStop} onResetStops={sOnResetStops} edited={!!plans[selected]} onSnapParking={sOnSnapParking} parkStatus={parkStatus} waypoints={routeWps} departure={options.departure} activeSection={hlSection} onSectionHover={setHlSection} onSectionFocus={sOnSectionFocus} extra={extraCards} crew={options.crew === 2} />
              <span id="rr-fuel" className="block scroll-mt-16" />
              {best && (
                <FuelPlanCard prefs={fuelPrefs} onPrefs={onFuelPrefs} plan={fuelPlan} roadKm={best.roadKm} level={poiSet.level} onLevel={onFuelLevel} basePrice={costs.fuelPrice}
                  loading={!poiSettled} off={fuelOff} onOff={onFuelOff} inRoute={fuelInRoute} edited={fuelPins.length + fuelBans.length + Object.keys(fuelPrices).length > 0} onReset={onFuelReset}
                  onSwap={onFuelSwap} onSkip={onFuelSkip} onInsert={onFuelInsert} onRemove={onFuelRemove} onPrice={onFuelPrice} onSave={onFuelSave} onFocus={onPoiFocus} error={fuelError} />
              )}
              <span id="rr-roadside" className="block scroll-mt-16" />
              {routes[selected] && (
                <Roadside route={routes[selected]} settings={poiSet} onSettings={onPoiSettings} data={poiData} status={poi.key === geom ? poi.status : "idle"}
                  wx={wxData} wxStatus={wx.key === wxKey ? wx.status : "loading"}
                  elev={elevData} elevStatus={elevSel === "error" ? "error" : elevData ? "idle" : "loading"} onFocus={onPoiFocus} onHoverPoint={setHoverPt} onAddStop={sOnPoiStop} refuels={fuelPlan?.stops.map((x) => x.station) ?? []} favIds={favIds} onFav={onFuelSave} />
              )}
            </>
          )}

        </div>

        <footer className={`shrink-0 border-t-2 border-black bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-slate-900/90 ${panelOpen ? "" : "hidden md:block"}`}>
          {error && <div className="mb-2 border-l-4 border-red-500 bg-red-50 p-2.5 text-xs text-red-900 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200">{error}</div>}
        {stage && (
          <section className="mb-2.5 border-2 border-black bg-white px-3 py-2.5 dark:border-slate-700 dark:bg-slate-900" aria-live="polite">
            <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-black/45 dark:text-slate-400">Számítás folyamatban</div>
            <ul className="space-y-1.5 text-[12.5px]">
              {[
                { on: stage.step === "route", ok: stage.step !== "route", text: stage.step === "route" ? "Útvonal keresése…" : `Útvonal megvan${rawRoutes[0] ? ` – ${km(rawRoutes[0].roadKm)}` : ""}` },
                { on: stage.step === "costs", ok: stage.step === "details", text: stage.step === "details" ? "Útdíj, költségek, menetrend kész" : "Útdíj, költségek, menetrend" },
                { on: stage.step === "details" && stage.alerts, ok: stage.step === "details" && !stage.alerts, text: stage.step === "details" && !stage.alerts ? "Engedélyköteles szakaszok ellenőrizve" : "Engedélyköteles / korlátozott szakaszok" },
                ...(stage.more || stage.step !== "details" ? [{ on: stage.step === "details" && stage.more, ok: false, text: "További útvonalak (alternatívák)" }] : []),
              ].map((x) => (
                <li key={x.text} className={`flex items-center gap-2.5 ${x.ok ? "text-black dark:text-slate-100" : x.on ? "font-semibold text-black dark:text-white" : "text-black/40 dark:text-slate-500"}`}>
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                    {x.ok ? <span className="flex h-5 w-5 items-center justify-center bg-[#00ff9d] text-[12px] font-black text-black">✓</span> : x.on ? <span className="spinner spinner-ink" /> : <span className="h-2 w-2 bg-black/20 dark:bg-slate-600" />}
                  </span>
                  {x.text}
                </li>
              ))}
            </ul>
          </section>
        )}
          {best && !loading && (
            <div className="rr-up mb-2.5 flex items-center justify-between bg-black px-3 py-2 text-xs text-white">
              <span className="font-mono text-white/60"><b className="text-white">{Math.round(best.roadKm).toLocaleString("hu-HU")} km</b> · útdíj <b className="text-amber-300">{Math.round(best.tollTotalEur).toLocaleString("hu-HU")} €</b> · {Math.floor(best.drivingMin / 60)} ó {Math.round(best.drivingMin % 60)} p</span>
              <span className="text-[15px] font-black tabular-nums text-[#00ff9d]" style={{ fontFamily: "var(--font-brand)" }}>{Math.round(best.totalEur).toLocaleString("hu-HU")} €</span>
            </div>
          )}
          {cross && best && !loading && (
            <button onClick={saveToCross} className="btn mb-2 w-full !border-black !bg-[#00ff9d] !text-black">
              ↩ Mentés a CROSS-ba
            </button>
          )}
          {cross && crossState && (
            <div role="status" className={`mb-2 border-l-4 p-2.5 text-xs ${crossState.ok ? "border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200" : "border-red-500 bg-red-50 text-red-900 dark:bg-red-950/50 dark:text-red-200"}`}>{crossState.text}</div>
          )}
          {best && !loading && (
            <button onClick={saveTrip} disabled={saveState === "saving"} className="btn mb-2 w-full">
              {saveState === "saving" ? "Mentés…" : saveState === "saved" ? "✓ Elmentve a fiókodba" : tripId ? "💾 Fuvar frissítése" : "💾 Mentés fuvarként"}
            </button>
          )}
          {best && !loading && driverUrl && (
            <a href={driverUrl} target="_blank" rel="noreferrer" className="btn mb-2 w-full !bg-black !text-white hover:!bg-[#00ff9d] hover:!text-black">
              🚚 Sofőr-nézet megnyitása
            </a>
          )}
          <button onClick={() => calc()} disabled={!ready || loading} className="cta">
            {loading ? (<><span className="spinner" /> {stage?.step === "costs" ? "Útdíj és költségek számítása…" : "Útvonal keresése…"}</>) : ready ? (<><Ico name="route" className="h-[18px] w-[18px]" /> Útvonal és költség számítása</>) : "Add meg az indulást és az érkezést"}
          </button>
        </footer>
      </aside>

      <main className={`relative min-h-0 flex-1 ${panelOpen ? "h-[36dvh] md:h-full" : "h-full"}`}>
        {best && loading && stage?.step === "costs" && (
          <div className="pointer-events-none absolute left-3 right-14 top-3 z-10 flex flex-wrap gap-2">
            {[
              { k: "Távolság", v: km(best.roadKm) },
              { k: "Vezetés (kb.)", v: dur(best.drivingMin) },
            ].map((x) => (
              <div key={x.k} className="border-2 border-black bg-white px-3.5 py-2 shadow-[3px_3px_0_0_#000]">
                <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] text-black/45">{x.k}</div>
                <div className="text-[16px] font-black tabular-nums text-black" style={{ fontFamily: "var(--font-brand)" }}>{x.v}</div>
              </div>
            ))}
            <div className="flex items-center gap-2.5 border-2 border-black bg-black px-3.5 py-2 text-white shadow-[3px_3px_0_0_#00ff9d]">
              <span className="spinner" />
              <div className="font-mono text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#00ff9d]">Útdíj és költségek…</div>
            </div>
          </div>
        )}
        {best && !loading && (
          <div className="pointer-events-none absolute left-3 right-14 top-3 z-10 flex flex-wrap gap-2">
            {[
              { k: "Távolság", v: km(best.roadKm) },
              { k: "Vezetés", v: dur(best.drivingMin) },
              { k: "Útdíj", v: eur(best.tollTotalEur) },
              { k: "Érkezés", v: dt(best.schedule.arrival) },
              ...(mapPois && poiSet.cams && poiData ? [{ k: "Traffipax", v: `${mapPois.cams.length} db` }] : []),
              ...(mapPois && poiSet.fuel && poiData ? [{ k: "Benzinkút", v: `${mapPois.fuel.length} db` }] : []),
              ...(mapPois && poiSet.parks && poiData ? [{ k: "Parkoló", v: `${mapPois.parks.length} db` }] : []),
            ].map((x) => (
              <div key={x.k} className="rr-up border-2 border-black bg-white px-3.5 py-2 shadow-[3px_3px_0_0_#000]">
                <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] text-black/45">{x.k}</div>
                <div className="text-[16px] font-black tabular-nums text-black" style={{ fontFamily: "var(--font-brand)" }}>{x.v}</div>
              </div>
            ))}
            <div className="rr-up border-2 border-black bg-black px-3.5 py-2 text-white shadow-[3px_3px_0_0_#00ff9d]">
              <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#00ff9d]">Teljes költség</div>
              <div className="text-[16px] font-black tabular-nums" style={{ fontFamily: "var(--font-brand)" }}>{eur(best.totalEur)}</div>
            </div>
          </div>
        )}
        <MapView
          waypoints={waypoints}
          routes={routes}
          selected={selected}
          vehicle={vehicle}
          showRestrictions={showRestr}
          showParking={showParking}
          onContext={onContext}
          pickMode={pickIdx ?? (crossPick ? -1 : null)}
          onPick={onPick}
          onSelectRoute={setSelected}
          onStopMove={sOnStopMove}
          onStopDrop={sOnStopDrop}
          onWaypointDrag={sOnWaypointDrag}
          onRouteDrag={sOnRouteDrag}
          onWaypointRemove={sOnWaypointRemove}
          keepView={keepView}
          zoneCountries={noGo.countries}
          zoneAreas={noGo.areas}
          drawMode={drawMode}
          circleKm={circleKm}
          onDrawDone={sOnDrawDone}
          onDrawCancel={sOnDrawCancel}
          onRoutePreview={onRoutePreview}
          crossings={mapCrossings}
          crossStatus={crossStatus}
          focus={focus}
          highlightSection={hlSection}
          zoomSection={zoomSection}
          onPickCancel={sOnPickCancel}
          flyData={flyData}
          onFlyoverClose={sOnFlyoverClose}
          pois={mapPois}
          hoverPoint={hoverPt}
          onPoiStop={sOnPoiStop}
          favs={mapFavs}
          onPoiFav={onFuelSave}
        />
        {best && !loading && !flyover && (
          <button onClick={() => setFlyover(true)} className="absolute bottom-12 left-3 z-10 flex items-center gap-2.5 border-2 border-black bg-[#00ff9d] px-4 py-3 text-[12.5px] font-extrabold uppercase tracking-[0.14em] text-black shadow-[5px_5px_0_0_#000] transition-all hover:translate-x-[5px] hover:translate-y-[5px] hover:shadow-none active:scale-95">
            <span className="flex h-7 w-7 items-center justify-center bg-black text-sm text-[#00ff9d]">▶</span> Útvonal-lejátszás
          </button>
        )}
      </main>
    </div>
  );
}
