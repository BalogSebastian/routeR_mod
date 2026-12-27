import type { RouteResult, Waypoint } from "./types";

/** a menetrend időpontjai közép-európai „falióra” szerint értendők (ISO, időzóna nélkül) */
const ms = (iso: string) => Date.parse(`${iso.slice(0, 16)}:00Z`);
const stamp = (t: number) => new Date(t).toISOString().replace(/[-:]/g, "").slice(0, 15);
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");
/** RFC 5545: a sor legfeljebb 75 bájt, a folytatás szóközzel kezdődik */
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  for (const ch of line) {
    if (enc.encode(cur + ch).length > (out.length ? 74 : 75)) { out.push(cur); cur = ""; }
    cur += ch;
  }
  out.push(cur);
  return out.join("\r\n ");
}
export const shortLabel = (l: string) => l.replace(/^[⛽⛴🚆]\s*/u, "").split(/[—,]/)[0].trim();
/** a tényleges megállók (áthaladási pont, komp és tankolás nélkül) */
export const realStops = (wps: (Waypoint | null)[]) => wps.filter((w): w is Waypoint => !!w && !w.via && !w.ferry && !w.fuel);

const STOP_TXT: Record<string, string> = { rest: "Napi pihenő", wait: "Várakozás", ferry: "Komp / vasút", dwell: "Megállás (rakodás)" };

/**
 * A fuvar naptárfájlként (.ics): maga az út, és külön bejegyzésként a pihenők, várakozások, kompok, rakodások.
 * Az időpontok időzóna nélküliek („lebegők”): minden naptár ugyanazt az órát mutatja, amit a terv.
 */
export function tripIcs(route: RouteResult, departure: string, waypoints: (Waypoint | null)[], name?: string): string {
  const stops = realStops(waypoints);
  const title = name?.trim() || (stops.length >= 2 ? `${shortLabel(stops[0].label)} → ${shortLabel(stops[stops.length - 1].label)}` : "Fuvar");
  const t0 = ms(departure), t1 = ms(route.schedule.finish ?? route.schedule.arrival);
  const now = stamp(Date.now()) + "Z";
  const ev = (id: string, from: number, to: number, summary: string, desc = "", loc = "") => [
    "BEGIN:VEVENT", `UID:${id}-${t0}@router.tesotter`, `DTSTAMP:${now}`, `DTSTART:${stamp(from)}`, `DTEND:${stamp(Math.max(to, from + 60_000))}`,
    `SUMMARY:${esc(summary)}`, ...(desc ? [`DESCRIPTION:${esc(desc)}`] : []), ...(loc ? [`LOCATION:${esc(loc)}`] : []), "END:VEVENT",
  ];
  const km = Math.round(route.roadKm).toLocaleString("hu-HU");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tesotter//routeR//HU", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    ...ev("fuvar", t0, t1, `🚚 ${title}`, `${km} km · ${route.schedule.drivingH.toFixed(1).replace(".", ",")} óra vezetés · érkezés: ${route.schedule.arrival.replace("T", " ")}\nMegállók: ${stops.map((s) => shortLabel(s.label)).join(" → ")}\nKészült: routeR by Tesotter`, stops.length ? stops[stops.length - 1].label : ""),
    ...route.stops.filter((s) => s.kind !== "break" && (s.durH ?? 0) > 0).flatMap((s, i) => {
      const from = ms(s.time);
      return ev(`megallo${i}`, from, from + (s.durH ?? 0) * 3600_000, `${s.weekly ? "Heti pihenő" : STOP_TXT[s.kind] ?? "Megálló"} · ${title}`, `${s.place ? `${s.place}\n` : ""}kb. a ${Math.round(s.km)}. km-nél (${s.country})`, `${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}`);
    }),
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

export type EtaLang = "hu" | "en" | "de" | "pl" | "ro";
export const ETA_LANGS: [EtaLang, string][] = [["hu", "Magyar"], ["en", "English"], ["de", "Deutsch"], ["pl", "Polski"], ["ro", "Română"]];
const LOCALE: Record<EtaLang, string> = { hu: "hu-HU", en: "en-GB", de: "de-DE", pl: "pl-PL", ro: "ro-RO" };

const when = (iso: string, lang: EtaLang) => {
  const d = new Date(ms(iso));
  const day = new Intl.DateTimeFormat(LOCALE[lang], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(d);
  return { day, time: `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}` };
};

/** Érkezési értesítő az ügyfélnek (rakodóhelynek) – kész, elküldhető szöveg öt nyelven */
export function etaMessage(lang: EtaLang, route: RouteResult, departure: string, waypoints: (Waypoint | null)[], o: { plate?: string; sender?: string } = {}): string {
  const stops = realStops(waypoints);
  const from = stops[0] ? shortLabel(stops[0].label) : "", to = stops.length > 1 ? shortLabel(stops[stops.length - 1].label) : "";
  const local = !!route.schedule.arrivalLocal && route.schedule.arrivalLocal !== route.schedule.arrival;
  const a = when(route.schedule.arrivalLocal ?? route.schedule.arrival, lang), d = when(departure, lang);
  const plate = o.plate?.trim(), sender = o.sender?.trim();
  const T = {
    hu: [`Tisztelt Partnerünk!`, `Fuvar: ${from} – ${to}. Várható érkezés: ${a.day}, ${a.time}${local ? " (helyi idő szerint)" : ""}.`, `Indulás: ${d.day}, ${d.time}.`, plate && `Rendszám: ${plate}.`, `Az érkezés a forgalomtól és a határátlépéstől függően eltérhet; ha változik, jelezzük.`, `Üdvözlettel:`],
    en: [`Dear Partner,`, `The estimated arrival of the ${from} – ${to} shipment is ${a.day}, ${a.time}${local ? " (local time)" : ""}.`, `Departure: ${d.day}, ${d.time}.`, plate && `Truck plate: ${plate}.`, `The arrival time may change with traffic and border crossings; we will let you know if it does.`, `Kind regards,`],
    de: [`Sehr geehrte Damen und Herren,`, `die voraussichtliche Ankunft des Transports ${from} – ${to} ist ${a.day}, ${a.time} Uhr${local ? " (Ortszeit)" : ""}.`, `Abfahrt: ${d.day}, ${d.time} Uhr.`, plate && `Kennzeichen: ${plate}.`, `Die Ankunftszeit kann sich je nach Verkehr und Grenzübertritt ändern; bei Änderungen melden wir uns.`, `Mit freundlichen Grüßen`],
    pl: [`Szanowni Państwo,`, `przewidywany przyjazd transportu ${from} – ${to}: ${a.day}, godz. ${a.time}${local ? " (czasu lokalnego)" : ""}.`, `Wyjazd: ${d.day}, godz. ${d.time}.`, plate && `Numer rejestracyjny: ${plate}.`, `Godzina przyjazdu może się zmienić w zależności od ruchu i przekraczania granicy; o zmianach poinformujemy.`, `Z poważaniem`],
    ro: [`Stimate partener,`, `Sosirea estimată a transportului ${from} – ${to}: ${a.day}, ora ${a.time}${local ? " (ora locală)" : ""}.`, `Plecare: ${d.day}, ora ${d.time}.`, plate && `Număr de înmatriculare: ${plate}.`, `Ora sosirii se poate modifica în funcție de trafic și de trecerea frontierei; vă anunțăm dacă apar schimbări.`, `Cu stimă,`],
  }[lang].filter((x): x is string => !!x);
  return [T[0], "", ...T.slice(1, -1), "", T[T.length - 1], ...(sender ? [sender] : [])].join("\n");
}
