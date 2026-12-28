import { COUNTRY_NAMES, countryAt } from "./countries";
import { decodePolyline, encodePolyline } from "./polyline";
import { TOLL_RULES, fixedFee, isTolledFor, rateClassFor, ratePerKm } from "./tolls";
import { SPECIALS, specialFee } from "./specials";
import { ferryPath, ferryPrice, matchFerry, pathKm, splitByFerries, type FerryLine } from "./ferries";
import { buildZones, inZone } from "./zones";
import { activeCrossings, cargoOf, crossingAllowed, nearestOnLine, passesKm } from "./crossings";
import { waypointCountries } from "./wpcountry";
import { chunkLong } from "./longroute";
import { applyPlan, autoPlan, stopWindow } from "./schedule";
import { buildSections, truckSpeed, type SignAt } from "./sections";
import { DEFAULT_COSTS } from "./presets";
import { routeAlerts } from "./restrictions";
import { simplify } from "./navlinks";
import {
  guideFromPath, routeRequest, traceEdges, type Excl, type VLeg, type VTrip,
} from "./valhalla";
import type {
  BorderCrossing, CountryLeg, CrossingUse, FerryLeg, LngLat, RouteAlert, RouteRequest, RouteResult, RouteVisit, TimeProfile, TollBreakdownItem, SpecialItem,
} from "./types";

interface EdgeLike {
  km: number;
  toll: boolean;
  roadClass?: string;
  name?: string;
  names?: string[];
  /** ország a routing-szerver közigazgatási adataiból (pontos határ) */
  cc?: string;
  a: LngLat;
  b: LngLat;
  /** index range a geometria pontjaiban (tollGeometry-hez) */
  i0: number;
  i1: number;
  /** komp / autós vonat él */
  ferry?: boolean;
  /** Valhalla `use`: road, ramp, turn_channel… */
  use?: string;
  /** a routing-szerver éle sebessége és a kihelyezett korlát (km/h) */
  speed?: number;
  limit?: number;
  /** OSM út-azonosító és beépítettség (a korlátozás-figyelmeztetésekhez) */
  wayId?: number;
  density?: number;
  /** alagút vagy híd: itt az út nem a terep magasságán megy */
  level?: boolean;
}

/** Közel egymás melletti pontok ritkítása a térképes megjelenítéshez (~12 m). */
function thin(coords: LngLat[]): LngLat[] {
  if (coords.length < 3) return coords;
  const out: LngLat[] = [coords[0]];
  let last = coords[0];
  const tol = 0.00011;
  for (let i = 1; i < coords.length - 1; i++) {
    const c = coords[i];
    if (Math.abs(c[0] - last[0]) > tol * 1.5 || Math.abs(c[1] - last[1]) > tol) {
      out.push(c);
      last = c;
    }
  }
  out.push(coords[coords.length - 1]);
  return out;
}

/** két szomszédos alakpont távolsága (km, síkközelítés) */
function segKm([x1, y1]: LngLat, [x2, y2]: LngLat): number {
  return Math.hypot((x2 - x1) * Math.cos(((y1 + y2) / 2) * (Math.PI / 180)) * 111.32, (y2 - y1) * 110.57);
}

/** az út legjobb megnevezése: útszám (M1, A4, D2, S16…), nem az E-szám vagy utcanév */
function refName(names?: string[]): string | undefined {
  if (!names?.length) return undefined;
  return (
    names.find((n) => /^[A-DF-Z][A-Z]{0,2} ?\d{1,4}[a-z]?$/.test(n)) ??
    names.find((n) => /^\d{1,4}$/.test(n)) ??
    names.find((n) => /^E ?\d+$/.test(n)) ??
    names[0]
  );
}

/** a hosszú manőverek ekkora (km) darabokra vágva – ha a pontos illesztés meghiúsul, ezeknél a határoknál felezünk */
const PIECE_KM = Number(process.env.TRACE_PIECE_KM) || 165;
/**
 * Egy élelemző kérés legfeljebb ekkora: a szerver 16 000 alakpontot fogad kérésenként. Egy nagy kérés
 * (~1 mp) sokkal gyorsabb, mint sok kicsi – a nyilvános szerver a kéréseket egymás után szolgálja ki.
 */
const CHUNK_KM = Number(process.env.TRACE_CHUNK_KM) || 900;
const CHUNK_POINTS = Number(process.env.TRACE_CHUNK_POINTS) || 14000;

/**
 * Egy leg élei a routing-szerver élszintű adataival (díjköteles, útosztály, ország, sebesség…),
 * a lehető legkevesebb kérésben. `quick`: élelemzés nélkül, a manőverek adataiból (azonnali vázlat).
 */
async function legEdges(
  leg: VLeg,
  v: RouteRequest["vehicle"],
  o: RouteRequest["options"],
  quick = false,
): Promise<{ coords: LngLat[]; edges: EdgeLike[]; exact: boolean; signs: SignAt[] }> {
  const coords = decodePolyline(leg.shape);
  type Ms = typeof leg.maneuvers;
  // a hosszú manővereket (pl. 180 km egy autópályán) a geometria mentén ~PIECE_KM-es darabokra vágjuk
  // (ha a pontos illesztés meghiúsul, ezek mentén bontunk tovább)
  const pseudo: Ms = [];
  for (const m of leg.maneuvers ?? []) {
    if (m.end_shape_index <= m.begin_shape_index) continue;
    const target = m.length <= PIECE_KM * 1.1 ? Infinity : m.length / Math.ceil(m.length / PIECE_KM);
    let from = m.begin_shape_index;
    let acc = 0;
    let done = 0;
    for (let i = m.begin_shape_index; i < m.end_shape_index; i++) {
      acc += segKm(coords[i], coords[i + 1]);
      const last = i + 1 === m.end_shape_index;
      if (!last && acc < target * 0.999) continue;
      const km = last ? Math.max(0, m.length - done) : Math.min(acc, Math.max(0, m.length - done));
      pseudo.push(from === m.begin_shape_index && last ? m : { ...m, begin_shape_index: from, end_shape_index: i + 1, length: km, time: m.length > 0 ? (m.time * km) / m.length : 0 });
      done += km;
      from = i + 1;
      acc = 0;
    }
  }
  const chunks: Ms[] = [];
  let cur: Ms = [];
  let curKm = 0;
  for (const m of pseudo) {
    // a darab a szerver pontszám-limitje és ~900 km alatt marad
    if (cur.length && (curKm + m.length > CHUNK_KM || m.end_shape_index - cur[0].begin_shape_index > CHUNK_POINTS)) {
      chunks.push(cur);
      cur = [];
      curKm = 0;
    }
    cur.push(m);
    curKm += m.length;
  }
  if (cur.length) chunks.push(cur);

  let exact = true;
  const edges: EdgeLike[] = [];
  type Traced = Awaited<ReturnType<typeof traceEdges>>;
  /** `idx`: a szervernek küldött (ismétlődő pontoktól megtisztított) alakpontok eredeti indexe */
  type Piece = { from: number; res?: Traced; ms: typeof leg.maneuvers; idx?: number[] };
  /**
   * A darab alakja a szervernek. Az egymást követő azonos pontokat kihagyjuk: a routing az áthaladási
   * pontoknál megismétli a pontot, és a pontos (edge_walk) illesztés ilyen alakon mindig meghiúsul.
   */
  const sub = (ms: typeof leg.maneuvers) => {
    const from = ms[0].begin_shape_index;
    const to = ms[ms.length - 1].end_shape_index;
    const pts: LngLat[] = [];
    const idx: number[] = [];
    for (let i = from; i <= to; i++) {
      const p = coords[i];
      const q = pts[pts.length - 1];
      // (az illesztésnél a pont a kerekítés miatt 1e-6 fokkal el is térhet: ~0,3 m-en belül azonosnak vesszük)
      if (q && Math.abs(q[0] - p[0]) < 3e-6 && Math.abs(q[1] - p[1]) < 3e-6) continue;
      pts.push(p);
      idx.push(i);
    }
    return { leg: { ...leg, shape: encodePolyline(pts) }, idx };
  };
  /**
   * Egy darab élei: pontos (edge_walk) illesztés egyben. Ha a szerver nem találja az utat (pl. a térképen
   * „csak célforgalom” jelölésű kamionsáv / autópálya-szakasz – ez a hiba gyors, ~0,1 mp), a darabot ~150 km-es részekre bontjuk,
   * és azokat párhuzamosan a „pontos, ha lehet, különben közelítő” (walk_or_snap, legfeljebb 200 km) móddal kérjük le.
   */
  const piece = async (ms: typeof leg.maneuvers, mode: "edge_walk" | "walk_or_snap"): Promise<Piece> => {
    try {
      const { leg: part, idx } = sub(ms);
      const res = await traceEdges(part, v, o, mode);
      if (res.edges?.length) return { from: ms[0].begin_shape_index, res, ms, idx };
    } catch { /* a hívó dönt a tartalékról */ }
    return { from: ms[0].begin_shape_index, ms };
  };
  const trace = async (ms: typeof leg.maneuvers): Promise<Piece[]> => {
    if (quick) return [{ from: ms[0].begin_shape_index, ms }];
    const whole = await piece(ms, "edge_walk");
    if (whole.res) return [whole];
    const groups: (typeof leg.maneuvers)[] = [];
    let g: typeof leg.maneuvers = [];
    let gKm = 0;
    for (const m of ms) {
      if (g.length && gKm + m.length > PIECE_KM * 1.15) { groups.push(g); g = []; gKm = 0; }
      g.push(m);
      gKm += m.length;
    }
    if (g.length) groups.push(g);
    return Promise.all(groups.map((x) => piece(x, "walk_or_snap")));
  };
  const pieces: Piece[] = (await Promise.all(chunks.map((c) => trace(c)))).flat();
  // a ferry élek a 'use' mezőből jönnek; manőver-szinten a típus (28/29 = komp be/ki)
  for (const c of pieces) {
    if (c.res) {
      const sh = decodePolyline(c.res.shape);
      const admins = c.res.admins ?? [];
      // pontos illesztésnél a válasz alakja a küldött alak: az indexek visszavezethetők az eredeti pontokra;
      // közelítő (térképre illesztett) alaknál marad a darab elejéhez mért eltolás
      const last = c.ms[c.ms.length - 1].end_shape_index;
      const same = c.idx && c.idx.length === sh.length ? c.idx : undefined;
      const at = (i: number) => (same ? same[Math.min(i, same.length - 1)] : Math.min(last, c.from + i));
      // a darab élhosszainak összege a routing-szerver saját manőver-hosszához igazítva (a félig lefedett szélső élek miatt)
      const want = c.ms.reduce((t, m) => t + m.length, 0);
      const have = c.res.edges.reduce((t, e) => t + e.length, 0);
      const k = have > 0 && want > 0 && Math.abs(want / have - 1) < 0.15 ? want / have : 1;
      for (const e of c.res.edges) {
        const ai = e.end_node?.admin_index;
        const cc = ai !== undefined ? admins[ai]?.country_code : undefined;
        const ferry = e.use === "ferry" || e.use === "rail-ferry";
        edges.push({
          ferry, km: e.length * k, toll: !!e.toll, roadClass: e.road_class, use: e.use, speed: e.speed, limit: typeof e.speed_limit === "number" ? e.speed_limit : undefined, wayId: e.way_id, density: e.density, level: !!(e.tunnel || e.bridge), name: refName(e.names), names: e.names, cc: cc || undefined,
          a: sh[e.begin_shape_index], b: sh[e.end_shape_index],
          i0: at(e.begin_shape_index), i1: at(e.end_shape_index),
        });
      }
    } else {
      exact = false;
      for (const m of c.ms) {
        if (m.end_shape_index <= m.begin_shape_index) continue;
        edges.push({
          ferry: !!m.ferry, km: m.length, toll: !!m.toll, roadClass: m.highway ? "motorway" : undefined, name: m.street_names?.[0], names: m.street_names,
          a: coords[m.begin_shape_index], b: coords[m.end_shape_index],
          i0: m.begin_shape_index, i1: m.end_shape_index,
        });
      }
    }
  }
  const txt = (xs?: { text: string }[]) => xs?.map((x) => x.text).filter(Boolean).join(" / ") || undefined;
  const signs: SignAt[] = leg.maneuvers
    .filter((m) => m.sign && (m.sign.exit_number_elements?.length || m.sign.exit_toward_elements?.length))
    .map((m) => ({ i: m.begin_shape_index, exit: txt(m.sign!.exit_number_elements), toward: txt(m.sign!.exit_toward_elements) }));
  return { coords, edges, exact, signs };
}

/** egy útvonal-rész: közúti (Valhalla) vagy kiválasztott komp / vasúti járat */
type Part = { kind: "road"; trip: VTrip } | { kind: "ferry"; line: FerryLine; reverse: boolean };

const CONF_WEIGHT = { official: 0.99, source: 0.95, estimate: 0.8, none: 0.7 } as const;

interface CrossCtx { all: BorderCrossing[]; status: Map<string, { allowed: boolean; reason: string }> }

interface Analysed {
  route: RouteResult;
  /** az engedélyköteles / korlátozott szakaszok külön tölthetők (lassabb: sok élszintű lekérdezés) */
  loadAlerts: () => Promise<RouteAlert[]>;
}

/**
 * Egy útvonal teljes elemzése. `quick`: azonnali vázlat a manőverek adataiból (élelemzés és
 * figyelmeztetések nélkül) – a pontos számítás ugyanezzel a függvénnyel, `quick` nélkül fut.
 */
async function analyse(parts: Part[], req: RouteRequest, id: number, unavoidable: string[], cx: CrossCtx, quick = false): Promise<Analysed> {
  const { vehicle: v, costs: c0, options: o } = req;
  const c = { ...DEFAULT_COSTS, ...c0 };
  const depMs = Date.parse(`${o.departure}:00Z`);
  const tAn = Date.now();

  // --- geometria + élek ---
  const fullCoords: LngLat[] = [];
  const edges: EdgeLike[] = [];
  let accuracy: "edge" | "maneuver" = "edge";
  let valhallaRoadMin = 0;
  const chosen: { line: FerryLine; reverse: boolean; i0: number; i1: number }[] = [];
  const maneuvers: RouteResult["maneuvers"] = [];
  const signs: SignAt[] = [];

  for (const part of parts) {
    const base = fullCoords.length ? fullCoords.length - 1 : 0;
    if (part.kind === "ferry") {
      const path = ferryPath(part.line, part.reverse);
      const km = pathKm(path);
      edges.push({ ferry: true, km, toll: false, roadClass: "ferry", a: path[0], b: path[path.length - 1], i0: base, i1: base + path.length - 1 });
      chosen.push({ ...part, i0: base, i1: base + path.length - 1 });
      fullCoords.push(...(fullCoords.length ? path.slice(1) : path));
      const dep = part.reverse ? part.line.b : part.line.a;
      const arr = part.reverse ? part.line.a : part.line.b;
      maneuvers.push({ text: `${part.line.kind === "rail" ? "🚆" : "⛴"} ${part.line.name}: ${dep.name} → ${arr.name} (${part.line.operator})`, km, min: part.line.durationH * 60 });
      continue;
    }
    valhallaRoadMin += part.trip.summary.time / 60;
    for (const [leg, r] of await Promise.all(part.trip.legs.map(async (leg) => [leg, await legEdges(leg, v, o, quick)] as const))) {
      const b0 = fullCoords.length ? fullCoords.length - 1 : 0;
      if (!r.exact) accuracy = "maneuver";
      for (const e of r.edges) edges.push({ ...e, i0: e.i0 + b0, i1: e.i1 + b0 });
      signs.push(...r.signs.map((x) => ({ ...x, i: x.i + b0 })));
      fullCoords.push(...(fullCoords.length ? r.coords.slice(1) : r.coords));
      const pi = parts.indexOf(part);
      const joinBefore = parts[pi - 1]?.kind === "road" && leg === part.trip.legs[0];
      const joinAfter = parts[pi + 1]?.kind === "road" && leg === part.trip.legs[part.trip.legs.length - 1];
      const ms = (leg.maneuvers ?? []).filter((m, mi) => !(joinBefore && mi === 0 && m.length < 0.05) && !((joinAfter || leg.join) && mi === leg.maneuvers.length - 1 && m.length < 0.05));
      maneuvers.push(...ms.map((m) => ({ text: m.instruction, km: m.length, min: m.time / 60, street: m.street_names?.[0] })));
    }
  }

  // --- geometriai arány (0..1) a pontokhoz ---
  const cumG: number[] = [0];
  for (let i = 1; i < fullCoords.length; i++) {
    const [x1, y1] = fullCoords[i - 1];
    const [x2, y2] = fullCoords[i];
    const dx = (x2 - x1) * Math.cos(((y1 + y2) / 2) * (Math.PI / 180)) * 111.32;
    cumG.push(cumG[i - 1] + Math.hypot(dx, (y2 - y1) * 110.57));
  }
  const geoKm = cumG[cumG.length - 1] || 1;
  const fAt = (i: number) => Math.min(1, cumG[Math.min(i, cumG.length - 1)] / geoKm);

  // --- országok, díjköteles km-ek ---
  let curCountry = countryAt(fullCoords[0]) ?? "??";
  interface Visit { country: string; km: number; tollKm: number; startKm: number; cost: number }
  const visits: Visit[] = [];
  const tollRuns: [number, number][] = [];
  let cumKm = 0;
  let totalKm = 0;
  let roadKm = 0;
  for (const e of edges) { totalKm += e.km; if (!e.ferry) roadKm += e.km; }

  const perCountry = new Map<string, { km: number; tollKm: number; cost: number; repKm?: number }>();
  const roadKmBy = new Map<string, Map<string, number>>();
  const specialKm = new Map<string, number>();
  const zones = buildZones(o.noGo);
  const zoneKm = new Map<string, number>();
  const autoFerries: { i0: number; i1: number; km: number }[] = [];
  // országok + díjköteles élek előre: a felhajtók / lehajtók (ramp) a szomszédos díjköteles szakasz részei
  const ccs: (string | undefined)[] = [];
  const tolledAt: boolean[] = [];
  {
    let cur = curCountry;
    for (const e of edges) {
      if (e.ferry) { ccs.push(undefined); tolledAt.push(false); continue; }
      const mid: LngLat = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
      cur = e.cc ?? countryAt(mid) ?? countryAt(e.a) ?? cur;
      ccs.push(cur);
      const rule = TOLL_RULES[cur];
      tolledAt.push(rule ? isTolledFor(cur, rule, { roadClass: e.roadClass, osmToll: e.toll, names: e.names, use: e.use, at: mid }) : false);
    }
    const isRamp = (e: EdgeLike) => e.use === "ramp" || e.use === "turn_channel";
    // egy menetben, mindkét irányban: a ramp díjköteles, ha a szomszédos nem-ramp él az ugyanabban az országban
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        if (e.ferry || tolledAt[i] || !isRamp(e) || !TOLL_RULES[ccs[i]!]?.classes.length) continue;
        const near = [i - 1, i + 1].some((j) => edges[j] && !edges[j].ferry && ccs[j] === ccs[i] && tolledAt[j] && !isRamp(edges[j]) && edges[j].roadClass !== undefined && ["motorway", "trunk"].includes(edges[j].roadClass!));
        if (near) tolledAt[i] = true;
      }
    }
  }

  const edgeCost: number[] = edges.map(() => 0);
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    if (e.ferry) {
      // a routing által választott (nem a felhasználó által kijelölt) komp
      if (!chosen.some((x) => e.i0 >= x.i0 && e.i1 <= x.i1)) {
        const last = autoFerries[autoFerries.length - 1];
        if (last && last.i1 === e.i0) { last.i1 = e.i1; last.km += e.km; }
        else autoFerries.push({ i0: e.i0, i1: e.i1, km: e.km });
      }
      cumKm += e.km;
      continue;
    }
    const mid: LngLat = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
    const cc = e.cc ?? countryAt(mid) ?? countryAt(e.a) ?? curCountry;
    curCountry = cc;
    for (const z of zones) {
      if (z.country ? z.country === cc : inZone(z, mid)) zoneKm.set(z.id, (zoneKm.get(z.id) ?? 0) + e.km);
    }
    let replaced = false;
    if (e.names?.length) {
      for (const sp of SPECIALS) {
        if (!sp.test(e.names, cc, mid)) continue;
        specialKm.set(sp.id, (specialKm.get(sp.id) ?? 0) + e.km);
        if (sp.replacesKm) replaced = true;
      }
    }
    const rule = TOLL_RULES[cc];
    const tolled = tolledAt[ei];
    const rateClass = rateClassFor(cc, { roadClass: e.roadClass, osmToll: e.toll, names: e.names });
    const cost = tolled && rule && !replaced ? e.km * ratePerKm(rule, v, rateClass, c.eurHuf, mid, depMs) : 0;
    edgeCost[ei] = cost;
    let last = visits[visits.length - 1];
    if (!last || last.country !== cc) {
      last = { country: cc, km: 0, tollKm: 0, startKm: cumKm, cost: 0 };
      visits.push(last);
    }
    last.km += e.km;
    const agg = perCountry.get(cc) ?? { km: 0, tollKm: 0, cost: 0 };
    agg.km += e.km;
    if (tolled) {
      last.tollKm += e.km;
      last.cost += cost;
      agg.tollKm += e.km;
      agg.cost += cost;
      // szakaszdíjjal kiváltott km (alagút, koncesszió): a km-átlagba nem számít bele
      if (replaced) agg.repKm = (agg.repKm ?? 0) + e.km;
      if (e.name) {
        const m = roadKmBy.get(cc) ?? new Map<string, number>();
        m.set(e.name, (m.get(e.name) ?? 0) + e.km);
        roadKmBy.set(cc, m);
      }
      const lastRun = tollRuns[tollRuns.length - 1];
      if (lastRun && lastRun[1] === e.i0) lastRun[1] = e.i1;
      else tollRuns.push([e.i0, e.i1]);
    }
    perCountry.set(cc, agg);
    cumKm += e.km;
  }

  // határ menti "villogás" kisimítása: a rövid (<8 km) szakaszt beolvasztjuk, ha előtte és utána ugyanaz az ország
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < visits.length; i++) {
      const cur = visits[i];
      const prev = visits[i - 1];
      const next = visits[i + 1];
      if (cur.km >= 8 || (!prev && !next)) continue;
      if (prev && next && prev.country === next.country) {
        prev.km += cur.km + next.km;
        prev.tollKm += cur.tollKm + next.tollKm;
        prev.cost += cur.cost + next.cost;
        visits.splice(i, 2);
        changed = true;
        break;
      }
    }
  }

  // --- útdíj ---
  const tollBreakdown: TollBreakdownItem[] = [];
  for (const [cc, a] of perCountry) {
    const rule = TOLL_RULES[cc];
    const name = COUNTRY_NAMES[cc] ?? cc;
    if (!rule) {
      tollBreakdown.push({ country: cc, tollKm: 0, perKm: 0, fixed: 0, total: 0, note: `${name}: nincs kamion-útdíj (vagy nincs modellezve).`, roads: [], confidence: "none", asOf: "" });
      continue;
    }
    const kmBased = a.tollKm - (a.repKm ?? 0);
    // ha minden díjköteles km szakaszdíjas (pl. A12/A13), a km-díj sor üres – a szakaszdíj külön tétel
    const perKm = kmBased > 0.5 ? a.cost / kmBased : (rule.fixedFn && !rule.rate) || a.repKm ? 0 : ratePerKm(rule, v, "motorway", c.eurHuf, undefined, depMs);
    const fixed = a.km > 0 && (rule.fixed || rule.fixedFn) ? fixedFee(rule, v, depMs) : 0;
    tollBreakdown.push({
      country: cc, tollKm: Math.max(0, kmBased), perKm, fixed,
      total: a.cost + fixed,
      note: `${rule.system}. ${rule.note}`,
      roads: [...(roadKmBy.get(cc)?.entries() ?? [])].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([n]) => n),
      confidence: rule.confidence,
      asOf: rule.asOf,
    });
  }
  const specials: SpecialItem[] = [];
  for (const sp of SPECIALS) {
    const km = specialKm.get(sp.id) ?? 0;
    if (km < sp.minKm) continue;
    const fee = specialFee(sp, v, km, depMs);
    specials.push({ id: sp.id, name: sp.name, country: sp.country, km, fee, modelled: !!sp.fees, note: sp.note, confidence: sp.confidence, asOf: sp.asOf });
  }
  const specialsTotalEur = specials.reduce((s, x) => s + x.fee, 0);
  const tollTotalEur = tollBreakdown.reduce((s, t) => s + t.total, 0) + specialsTotalEur;
  const tollKm = tollBreakdown.reduce((s, t) => s + t.tollKm, 0);
  // becsült pontosság: a tarifák megbízhatóságával súlyozva
  let wSum = 0;
  let wConf = 0;
  for (const t of tollBreakdown) { wSum += t.total; wConf += t.total * CONF_WEIGHT[t.confidence]; }
  for (const sp of specials) {
    const w = sp.modelled ? sp.fee : 150;
    wSum += w;
    wConf += w * (sp.modelled ? CONF_WEIGHT[sp.confidence] : 0.5);
  }
  let tollConfidence = wSum > 0 ? wConf / wSum : 1;
  if (accuracy === "maneuver") tollConfidence *= 0.95;

  // --- kompok / vasúti járatok ---
  const ferries: FerryLeg[] = [];
  // a kikötői pont a kompvonal végére is illeszkedhet: a kiválasztott járathoz csatlakozó pár száz méternyi „komp”
  // a járat része, nem külön átkelés (különben kétszer számolnánk beszállást)
  const stub = (x: { i0: number; i1: number; km: number }) => x.km < 3 && chosen.some((c) => Math.abs(cumG[x.i1] - cumG[c.i0]) < 3 || Math.abs(cumG[x.i0] - cumG[c.i1]) < 3);
  const legOf = (line: FerryLine | null, reverse: boolean, i0: number, i1: number, km: number): FerryLeg => {
    const ov = line ? o.ferryOverrides?.[line.id] : undefined;
    const dep = line ? (reverse ? line.b : line.a) : null;
    const arr = line ? (reverse ? line.a : line.b) : null;
    return {
      id: line?.id ?? `auto${i0}`,
      name: line?.name ?? "Komp (a katalógusban nem szereplő járat)",
      kind: line?.kind ?? "ferry",
      from: dep?.name ?? "?", to: arr?.name ?? "?",
      f0: fAt(i0), f1: fAt(i1), km,
      durationH: ov?.durationH ?? line?.durationH ?? Math.max(0.5, km / 28),
      checkInH: line?.checkInH ?? 1,
      priceEur: line ? ferryPrice(line, v, ov, reverse) : 0,
      berth: line?.berth ?? false,
      priced: !line ? "estimate" : ov?.priceEur !== undefined ? "user" : "catalog",
      note: line ? `${line.operator}. ${line.note}` : "A routing kompot választott, de a járat nincs a katalógusban – a díj nincs bekalkulálva. Válaszd ki a járatot a Komp / vasút kártyán.",
      geometry: fullCoords.slice(i0, i1 + 1),
    };
  };
  for (const x of chosen) ferries.push(legOf(x.line, x.reverse, x.i0, x.i1, edges.find((e) => e.ferry && e.i0 === x.i0)?.km ?? 0));
  for (const x of autoFerries) {
    if (stub(x)) continue;
    const m = matchFerry(fullCoords[x.i0], fullCoords[x.i1]);
    ferries.push(legOf(m?.line ?? null, m?.reverse ?? false, x.i0, x.i1, x.km));
  }
  ferries.sort((a, b) => a.f0 - b.f0);
  const ferryTotalEur = ferries.reduce((s, f) => s + f.priceEur, 0);

  // --- idő-profil: útvonal-arány → vezetési óra (kamionos sebességmodell útosztályonként) ---
  // Ha nincs élszintű adat: a Valhalla ideje +20%.
  // élenként: a routing-szerver sebessége / kihelyezett korlát, az ország kamion-sebességkorlátjával (sections.ts)
  const edgeH: number[] = edges.map((e, i) => (e.ferry ? 0 : e.km / truckSpeed(e, ccs[i], v)));
  const roadModelMin = edgeH.reduce((sum, h) => sum + h * 60, 0);
  const scale = accuracy === "edge" || !roadModelMin ? 1 : (valhallaRoadMin * 1.2) / roadModelMin;
  const profile: TimeProfile = [[0, 0]];
  let hAcc = 0;
  let lastF = 0;
  edges.forEach((e, i) => {
    if (!e.ferry) { edgeH[i] *= scale; hAcc += edgeH[i]; }
    const f = fAt(e.i1);
    if (f - lastF > 0.0015 || e.ferry) { profile.push([f, hAcc]); lastF = f; }
  });
  if (profile[profile.length - 1][0] < 1) profile.push([1, hAcc]);
  const drivingMin = hAcc * 60;

  // --- alagutak, hidak (≥ 150 m, a szomszédosak összevonva): a magasságprofil itt a két végpont közötti egyenes ---
  const structures: [number, number][] = [];
  if (!quick) {
    const gapF = 0.08 / (geoKm || 1), minF = 0.15 / (geoKm || 1);
    const runs: [number, number][] = [];
    for (const e of edges) {
      if (!e.level || e.ferry) continue;
      const a = fAt(e.i0), b = fAt(e.i1), last = runs[runs.length - 1];
      if (last && a - last[1] <= gapF) last[1] = Math.max(last[1], b); else runs.push([a, b]);
    }
    for (const [a, b] of runs) if (b - a >= minF) structures.push([+a.toFixed(6), +b.toFixed(6)]);
  }

  const countries: CountryLeg[] = visits.map((vis) => ({
    country: vis.country, startKm: vis.startKm, km: vis.km, tollKm: vis.tollKm, toll: vis.cost, enter: "", leave: "",
  }));

  // --- No-Go zónák ellenőrzése (pontos, élszintű országadattal) ---
  const noGo = zones
    .map((z) => ({ name: z.name, km: zoneKm.get(z.id) ?? 0, unavoidable: unavoidable.includes(z.name) }))
    .filter((z) => z.km > 0.5);

  // --- feltételes határátkelők az útvonal mentén ---
  const crossings: CrossingUse[] = [];
  for (const cr of cx.all) {
    const st = cx.status.get(cr.id);
    if (!st) continue;
    const n = nearestOnLine(fullCoords, [cr.lon, cr.lat]);
    if (n.km > 40) continue;
    const used = n.km <= passesKm(cr);
    crossings.push({
      id: cr.id, name: cr.name, countries: cr.countries, allowed: st.allowed, used, distKm: n.km,
      reason: used && !st.allowed
        ? `${st.reason.replace(/, ezért elkerüljük\.$/, ".")} Nem sikerült elkerülni – nincs más engedélyezett út, vagy egy útpont az átkelőnél van.`
        : st.reason,
    });
  }
  crossings.sort((a, b) => Number(b.used && !b.allowed) - Number(a.used && !a.allowed) || Number(b.used) - Number(a.used) || a.distKm - b.distKm);

  // --- a megállók helye az útvonalon (megállási idők, figyelmeztetések) ---
  const stopVisits: RouteVisit[] = [];
  const stopIdx: number[] = [];
  {
    const stops = req.waypoints.map((w, k) => ({ w, k })).filter(({ w }) => !w.via && !w.ferry && !w.gate && w.split === undefined);
    let from = 0;
    stops.forEach(({ w, k }, n) => {
      let i = n === 0 ? 0 : n === stops.length - 1 ? fullCoords.length - 1 : from;
      if (n > 0 && n < stops.length - 1) {
        let bd = Infinity;
        for (let j = from; j < fullCoords.length; j++) {
          const d = (fullCoords[j][0] - w.lon) ** 2 + (fullCoords[j][1] - w.lat) ** 2;
          if (d < bd) { bd = d; i = j; }
        }
      }
      from = i;
      stopIdx.push(i);
      stopVisits.push({ n, f: fAt(i), label: w.label.split(/[—,]/)[0].trim(), cargo: cargoOf(w, k, req.waypoints.length) });
    });
  }

  // --- engedélyköteles / korlátozott szakaszok (külön tölthető) ---
  let alertsP: Promise<RouteAlert[]> | undefined;
  const loadAlerts = () => (alertsP ??= quick ? Promise.resolve([]) : (async () => {
    const tAl = Date.now();
    const a = await routeAlerts(
      edges, fullCoords, fAt,
      stopVisits.map((x, n) => ({ p: fullCoords[stopIdx[n]], label: x.label, i: stopIdx[n] })),
      v, o,
    ).catch(() => [] as RouteAlert[]);
    if (process.env.ROUTER_DEBUG === "1") console.log(`[plan] alerts ${Date.now() - tAl} ms`);
    return a;
  })());
  if (process.env.ROUTER_DEBUG === "1") console.log(`[plan] élek ${Date.now() - tAn} ms${quick ? " (vázlat)" : ""}`);

  // --- irányító pontok a navigációs apphoz: az útvonal „alakját” rögzítő pontok (~6 km tűréssel),
  //     így a személyautós navigáció sem vág át a városon ott, ahol a kamion a körgyűrűn kerül ---
  const guides = simplify(fullCoords, 0.075, 60).slice(1, -1).map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)] as LngLat);

  // --- közvetlen költségek (a sofőr és a napi költség a menetrendből jön: applyPlan) ---
  const fuelLiters = (roadKm * v.consumption) / 100;
  const fuelCostEur = fuelLiters * c.fuelPrice;
  const tollGeometry = tollRuns.map(([i0, i1]) => fullCoords.slice(i0, i1 + 1));

  const base: RouteResult = {
    id,
    distanceKm: totalKm,
    roadKm,
    tollKm,
    drivingMin,
    geometry: thin(fullCoords),
    tollGeometry: tollGeometry.map(thin).filter((g) => g.length > 1),
    countries,
    tollBreakdown,
    tollTotalEur,
    tollConfidence,
    specials,
    specialsTotalEur,
    ferries: ferries.map((f) => ({ ...f, geometry: thin(f.geometry) })),
    ferryTotalEur,
    profile,
    noGo,
    crossings,
    fuelLiters,
    fuelCostEur,
    driverCostEur: 0,
    vehicleCostEur: roadKm * c.vehicleKm,
    totalEur: 0,
    schedule: { drivingH: hAcc, breaks45: 0, dailyRests: 0, totalH: hAcc, days: 1, arrival: o.departure, waitH: 0, ferryH: 0 },
    stops: [],
    warnings: [],
    highways: parts.some((p) => p.kind === "road" && !!p.trip.summary.has_highway),
    ferry: ferries.length > 0,
    tollAccuracy: accuracy,
    maneuvers: quick ? [] : maneuvers,
    sections: quick ? [] : buildSections(edges, ccs, tolledAt, edgeH, edgeCost, fAt, signs),
    visits: stopVisits,
    guides,
    structures,
  };
  // alap menetrend (szünetek, pihenők, tilalmak, érkezés) – a kliens ugyanezzel számol újra
  return { route: applyPlan(base, autoPlan(base, o, v.weight), o, v.weight, c), loadAlerts };
}

export interface PlanResult { routes: RouteResult[]; exclude: Excl[] }

/**
 * A számítás lépései, ahogy elkészülnek (a felület ezekből tölti fel a panelt):
 *  - draft:  az útvonal megvan (nyomvonal, km, becsült idő) – az útdíj még közelítő
 *  - route:  a fő útvonal pontos számítása (útdíj, országok, menetrend, szakaszok)
 *  - alerts: a fő útvonal engedélyköteles / korlátozott szakaszai
 *  - done:   minden útvonal (alternatívákkal), a végleges sorrendben; `primary` a fő útvonal új sorszáma
 */
export type PlanEvent =
  | { type: "draft"; route: RouteResult }
  | { type: "route"; route: RouteResult; more: boolean }
  | { type: "alerts"; alerts: RouteAlert[] }
  | { type: "done"; routes: RouteResult[]; primary: number; exclude: Excl[] };
export type PlanEmit = (e: PlanEvent) => void;

/** a fuvar pontjai alapján: mely feltételes átkelők használhatók, melyek zárulnak le */
async function crossingContext(req: RouteRequest): Promise<CrossCtx> {
  const all = activeCrossings(req.options.crossings, req.options.crossingsOff);
  const status = new Map<string, { allowed: boolean; reason: string }>();
  if (all.length) {
    const wpCc = await waypointCountries(req.waypoints);
    for (const c of all) status.set(c.id, crossingAllowed(c, req.waypoints, wpCc));
  }
  return { all, status };
}

export async function blockedCrossings(req: Pick<RouteRequest, "waypoints" | "options">): Promise<BorderCrossing[]> {
  const cx = await crossingContext(req as RouteRequest);
  return cx.all.filter((c) => cx.status.get(c.id)?.allowed === false);
}

export async function planRoutes(req0: RouteRequest, emit?: PlanEmit): Promise<PlanResult> {
  // a megállási idők a megállók sorrendjében (a menetrend ebből számol)
  const stopMins = req0.waypoints.filter((w) => !w.via && !w.ferry).map((w) => Math.max(0, Math.min(72 * 60, Number(w.stopMin) || 0)));
  const stopWindows = req0.waypoints.filter((w) => !w.via && !w.ferry).map((w) => stopWindow(w));
  const req: RouteRequest = { ...req0, options: { ...req0.options, stopMins, stopWindows } };
  const dbg = process.env.ROUTER_DEBUG === "1";
  const t0 = Date.now();
  const cx = await crossingContext(req);
  const blocked = cx.all.filter((c) => cx.status.get(c.id)?.allowed === false);
  const seg = splitByFerries(req.waypoints);

  /** egy útvonal: vázlat → pontos számítás → figyelmeztetések, a lépéseket menet közben kiküldve */
  const staged = async (parts: Part[], unavoidable: string[], more: boolean): Promise<Analysed> => {
    if (emit) {
      const draft = await analyse(parts, req, 0, unavoidable, cx, true);
      emit({ type: "draft", route: draft.route });
      if (dbg) console.log(`[plan] vázlat kiküldve ${Date.now() - t0} ms`);
    }
    const exact = await analyse(parts, req, 0, unavoidable, cx);
    emit?.({ type: "route", route: exact.route, more });
    if (dbg) console.log(`[plan] pontos fő útvonal ${Date.now() - t0} ms`);
    return exact;
  };

  // --- egyszerű eset: nincs komp, és a fuvar belefér a szerver 1500 km-es kéréslimitjébe ---
  const roadChunks = seg.ferries.length ? null : await Promise.all(seg.roads.map(chunkLong));
  if (roadChunks && !roadChunks.some((c) => c.length > 1)) {
    const set = await routeRequest(req.waypoints, req.vehicle, req.options, { blocked });
    if (dbg) console.log(`[plan] routeRequest ${Date.now() - t0} ms, ${set.trips.length} trip`);
    // az érdemben (15%-nál jobban) lassabb alternatívákat nem elemezzük végig: nem valódi választás, csak lassítja a számítást
    const fastest = Math.min(...set.trips.map((t) => t.summary.time));
    const worth = set.trips.filter((t, i) => i === 0 || t.summary.time <= fastest * 1.15).slice(0, 3);
    const main = await staged([{ kind: "road", trip: worth[0] }], set.unavoidable, worth.length > 1);
    // a fő útvonal figyelmeztetései és az alternatívák párhuzamosan
    const [, alts] = await Promise.all([
      main.loadAlerts().then((alerts) => { main.route.alerts = alerts; emit?.({ type: "alerts", alerts }); }),
      Promise.all(worth.slice(1).map(async (t, i) => {
        const a = await analyse([{ kind: "road", trip: t }], req, i + 1, set.unavoidable, cx);
        a.route.alerts = await a.loadAlerts();
        return a.route;
      })),
    ]);
    // az első a legjobb idő–távolság arányú: kamionos menetidő + 30 mp minden km-re (ugyanaz a mérce, mint a jelöltek
    // kiválasztásánál) – egy 100 km-rel hosszabb út csak akkor kerül előre, ha legalább 50 perccel gyorsabb
    const rank = (r: { drivingMin: number; distanceKm: number }) => r.drivingMin + r.distanceKm * 0.5;
    const sorted = [main.route, ...alts].sort((a, b) => rank(a) - rank(b));
    const routes = sorted.map((r, i) => ({ ...r, id: i }));
    if (dbg) console.log(`[plan] kész ${Date.now() - t0} ms, ${routes.length} útvonal`);
    emit?.({ type: "done", routes, primary: sorted.indexOf(main.route), exclude: set.exclude });
    return { routes, exclude: set.exclude };
  }

  // --- komppal / vasúttal, vagy hosszú (darabolt) fuvar: a közúti szakaszok külön tervezve, egy útvonal ---
  // (a darabolt fuvarnál az iránytű a durva autós nyomvonal: nem kell darabonként külön autós útvonalat kérni)
  const roads = roadChunks ?? seg.roads.map((r) => [{ wps: r } as { wps: typeof r; legs?: LngLat[][] }]);
  const sets = await Promise.all(roads.map((cs) => Promise.all(cs.map((c) => routeRequest(c.wps, req.vehicle, req.options, { alternates: false, blocked, guide: c.legs ? guideFromPath(c.legs) : undefined })))));
  if (dbg) console.log(`[plan] routeRequest ${Date.now() - t0} ms, ${sets.flat().length} darab`);
  const parts: Part[] = [];
  let ri = 0;
  let fi = 0;
  for (const k of seg.order) {
    if (k === "r") for (const s of sets[ri++]) parts.push({ kind: "road", trip: s.trips[0] });
    else parts.push({ kind: "ferry", ...seg.ferries[fi++] });
  }
  const all = sets.flat();
  const exclude = all.flatMap((s) => s.exclude).slice(0, 50);
  const main = await staged(parts, [...new Set(all.flatMap((s) => s.unavoidable))], false);
  main.route.alerts = await main.loadAlerts();
  emit?.({ type: "alerts", alerts: main.route.alerts });
  if (dbg) console.log(`[plan] kész ${Date.now() - t0} ms`);
  emit?.({ type: "done", routes: [main.route], primary: 0, exclude });
  return { routes: [main.route], exclude };
}
