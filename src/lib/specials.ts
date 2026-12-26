import type { Vehicle } from "./types";

/**
 * Alagút-, híd- és szakaszdíjak, amik a km-alapú útdíjon felül jelentkeznek.
 * Az útvonalon az OSM-élek nevei alapján ismerjük fel őket (Valhalla `edge.names`).
 * `fees` nélküli tétel: csak figyelmeztetés, a díj nincs bekalkulálva.
 */
export interface SpecialToll {
  id: string;
  name: string;
  country: string;
  /** az él nevei, országa és középpontja [lng,lat] alapján egyezik-e */
  test: (names: string[], cc: string, at: [number, number]) => boolean;
  /** a szakasz teljes hossza (km): részleges áthaladásnál arányosan számolunk */
  sectionKm?: number;
  /** a szakaszon a km-alapú országos útdíj helyett ez a díj fizetendő (AT Sondermaut, alagútdíjak) */
  replacesKm?: boolean;
  /** legalább ennyi km egyező él kell az érvényesítéshez */
  minKm: number;
  /** egy (teljes) áthaladás NETTÓ (ÁFA nélküli) ára EUR, mint a km-díjaknál: [≤3,5 t, 2 tengely, 3 tengely, 4+ tengely] */
  fees?: [number, number, number, number];
  /** a 2027.01.01-től érvényes díj (ha már ismert); az indulás napja dönti el, melyik érvényes */
  fees27?: [number, number, number, number];
  note: string;
  confidence: "official" | "source" | "estimate";
  asOf: string;
}

const any = (names: string[], re: RegExp) => names.some((n) => re.test(n));

export const SPECIALS: SpecialToll[] = [
  {
    id: "frejus", name: "Fréjus közúti alagút (T4, IT–FR, 12,9 km)", country: "FR/IT",
    // csak maga az alagút (név vagy T4 jelzés) a portálok környékén – az „Autostrada del Frejus” (A32) nem
    test: (n, cc, [x, y]) => (cc === "IT" || cc === "FR") && x > 6.6 && x < 6.75 && y > 45.06 && y < 45.22 && any(n, /(traforo|tunnel)[^,]*fr[eé]jus|^T ?4$/i),
    // az alagút díja a km-alapú autópályadíjat váltja ki (az alagút km-ét nem számoljuk kétszer)
    minKm: 8, replacesKm: true,
    fees: [46.2, 167.9, 337.4, 337.4],
    note: "Egy irányra, nettó 337,40 € (ÁFA-val: 411,60 € olasz / 404,90 € francia oldalon). 4. osztály (≥3 tengely, EURO 5–6): 411,60 € bruttó (SITAF, 2026.01.01-től, olasz oldal; francia oldalon ~404,90 €). 2 tengely: 204,80 €. EURO 0–4 kamion kitiltva.",
    confidence: "official", asOf: "2026.01.01 (SITAF)",
  },
  {
    id: "montblanc", name: "Mont Blanc alagút (FR–IT, 11,6 km)", country: "FR/IT",
    test: (n) => any(n, /tunnel du mont[- ]blanc|traforo del monte bianco/i),
    // az alagút díja a km-alapú autópályadíjat váltja ki (az alagút km-ét nem számoljuk kétszer)
    minKm: 8, replacesKm: true,
    fees: [46.2, 167.9, 337.4, 337.4],
    note: "Egy irányra, nettó ~337,40 € (ÁFA-val). 4. osztály: ~411,60 € (olasz oldal) / ~404,90 € (francia oldal) – a 2025-ös hivatalos díj +1,19% (2026). EURO 0–4 kamion kitiltva.",
    confidence: "source", asOf: "2026 (ATMB/GEIE-TMB 2025 × 1,0119)",
  },
  {
    id: "gsb", name: "Nagy Szent Bernát alagút (CH–IT, 5,8 km)", country: "CH/IT",
    test: (n) => any(n, /gr(an|and)[- ]s(ain)?t?[- ]?bernard|gran san bernardo/i),
    minKm: 3,
    fees: [30, 101, 150, 202],
    note: "4. osztály (≥4 tengely, >3 m): 202,00 € / 192,50 CHF egy irányra (hivatalos, 2026.02.01-től). A 2–3 tengelyes díj becslés.",
    confidence: "official", asOf: "2026.02.01 (letunnel.com)",
  },
  {
    id: "felbertauern", name: "Felbertauern alagút (AT, 5,3 km)", country: "AT",
    test: (n, cc) => cc === "AT" && any(n, /felbertauern/i),
    minKm: 3,
    fees: [10, 30, 45, 60],
    note: "Bruttó (ÁFA-val): 2 tengely 36 €, 3 tengely 54 €, ≥4 tengely 72,00 € egy irányra (nettó 60 €) (hivatalos; GO-Box nem használható). A 2–3 tengelyes díj becslés. A 40 t-s tranzit-szabályokat ellenőrizd.",
    confidence: "official", asOf: "2026 (felbertauern.at)",
  },
  {
    id: "oresund", name: "Øresund híd (DK–SE)", country: "DK/SE",
    // a tenger fölötti / alatti szakasz helye alapján is (a térképen az élnek gyakran csak útszáma van, neve nincs)
    test: (n, cc, [x, y]) => (x > 12.69 && x < 12.88 && y > 55.53 && y < 55.63) || ((cc === "SE" || cc === "DK") && x > 12.55 && x < 12.95 && y > 55.5 && y < 55.65 && any(n, /[øöo]resunds?(bron|broen|bridge|förbindelsen|forbindelsen)?/i)),
    minKm: 3,
    fees: [60, 78.4, 78.4, 78.4],
    note: "ØresundBUSINESS (1–500 út/hó, >9 m kamionnál éves díj nélkül): 78,40 € ÁFA nélkül. Kapunál fizetve: 1324 DKK (~177 €).",
    confidence: "official", asOf: "2026 (oresundsbron.com)",
  },
  {
    id: "storebaelt", name: "Storebælt híd (DK)", country: "DK",
    // név vagy hely alapján (Nyborg – Korsør közötti tengeri szakasz; az élnek gyakran csak „E 20” útszáma van)
    test: (n, _cc, [x, y]) => any(n, /storeb[æe]lt|great belt|[øo]stbroen|vestbroen/i) || (x > 10.86 && x < 11.09 && y > 55.28 && y < 55.38),
    minKm: 6,
    fees: [40, 109, 109, 109],
    note: "Kamion 10–20 m: 1020 DKK listaár ÁFA-val (~137 €; nettó ~109 €). Üzleti szerződéssel, EURO 6-tal 887 DKK.",
    confidence: "official", asOf: "2026 (storebaelt.dk)",
  },
  {
    id: "liefkenshoek", name: "Liefkenshoek alagút (Antwerpen, BE)", country: "BE",
    test: (n, cc) => cc === "BE" && any(n, /liefkenshoek/i),
    minKm: 1,
    fees: [5.12, 14.55, 14.55, 14.55],
    note: "Nettó 14,55 € (ÁFA-val 17,60 €). 2. kategória, nappal (06–22 h) Teletol-lal 17,60 € (kártyával 21,90 €, készpénz 25 €); éjjel az autós díj (4,40 €). A Viapass km-díj külön.",
    confidence: "source", asOf: "2026 (ADAC)",
  },
  {
    id: "westerschelde", name: "Westerschelde alagút (NL)", country: "NL",
    test: (n, cc) => cc === "NL" && any(n, /westerschelde/i),
    minKm: 3,
    fees: [0, 20.66, 20.66, 20.66],
    note: "Nettó 20,66 € (ÁFA-val 25 €). 4. kategória (>12 m): 25,00 € (T-Tag-gel 15,00 €). Személyautóknak 2024 óta ingyenes.",
    confidence: "official", asOf: "2026 (westerscheldetunnel.nl)",
  },
  {
    id: "herrentunnel", name: "Herrentunnel (Lübeck, DE)", country: "DE",
    test: (n, cc) => cc === "DE" && any(n, /herrentunnel/i),
    minKm: 0.5,
    fees: [2.52, 8.4, 11.76, 14.79],
    note: "Nettó 14,79 € (ÁFA-val 17,60 €). D osztály (≥4 tengely): 17,60 € készpénz / 14,60 € Quick-Box-szal (2025.03.01 óta).",
    confidence: "official", asOf: "2025.03.01 (herrentunnel.de)",
  },
  {
    id: "warnow", name: "Warnowtunnel (Rostock, DE)", country: "DE",
    test: (n, cc) => cc === "DE" && any(n, /warnow ?tunnel/i),
    minKm: 0.5,
    fees: [4.2, 10.08, 12.61, 17.06],
    note: "Nettó 17,06 € (ÁFA-val 20,30 €). ≥4 tengely: készpénz 23,00 € (máj.–okt.) / 20,30 € (nov.–ápr.); kártyával / boxszal 17,07 €.",
    confidence: "official", asOf: "2025/26 (warnowquerung.de)",
  },
  {
    id: "giurgiu-ruse", name: "Duna-híd Giurgiu – Ruse (RO–BG)", country: "RO/BG",
    test: (_n, cc, [x, y]) => (cc === "RO" || cc === "BG") && x > 25.96 && x < 26.02 && y > 43.86 && y < 43.9,
    minKm: 1,
    fees: [6, 25, 37, 37],
    note: "A román oldali díj 2026.10.01-től megszűnt; a bolgár oldal (Ruse → Giurgiu irány) díjköteles, ~37 € (>12 t, ≥4 tengely – becslés a párhuzamos hídból).",
    confidence: "estimate", asOf: "2026.10",
  },
  {
    id: "calafat-vidin", name: "Duna-híd 2 Calafat – Vidin (RO–BG)", country: "RO/BG",
    test: (_n, cc, [x, y]) => (cc === "RO" || cc === "BG") && x > 22.93 && x < 22.99 && y > 43.92 && y < 43.99,
    minKm: 1,
    fees: [6, 25, 37, 37],
    note: ">12 t, ≥4 tengely: 37,00 € mindkét irányban (hivatalos).",
    confidence: "official", asOf: "2026 (vidincalafatbridge.bg)",
  },
  {
    id: "dartford", name: "Dartford Crossing (UK)", country: "GB",
    test: (n, cc) => cc === "GB" && any(n, /dartford|queen elizabeth ii bridge/i),
    minKm: 1,
    fees: [4.05, 4.85, 9.7, 9.7],
    note: "Dart Charge (ÁFA-mentes): C osztály (2 tengely) 4,20 £, D osztály (>2 tengely) 8,40 £ (~9,70 €), 06–22 h; éjjel ingyenes.",
    confidence: "official", asOf: "2026 (gov.uk Dart Charge)",
  },
  {
    id: "humber", name: "Humber híd (UK)", country: "GB",
    test: (n, cc) => cc === "GB" && any(n, /humber bridge/i),
    minKm: 1,
    fees: [2, 17.5, 17.5, 17.5],
    note: "Kamion: 15,00 £ (~17,50 €) számla nélkül / 12,00 £ számlával; 2026.02 óta rendszámfelismeréses.",
    confidence: "source", asOf: "2026",
  },
  // --- Balkán, Görögország, Törökország ---
  {
    id: "al-kalimash", name: "A1 Milot – Morinë, Kalimash alagút (AL)", country: "AL",
    test: (_n, cc, [x, y]) => cc === "AL" && x > 20.25 && x < 20.36 && y > 42.03 && y < 42.12,
    minKm: 2,
    fees: [4.2, 13.5, 13.5, 18.75],
    note: "Kapudíj: nehéz kamion (4+ tengely) 22,50 €, közepes 16,20 € ÁFA-val (2018-as induló tarifa, a személyautós díj 2026-ban is változatlan 5 €) – nettó 18,75 / 13,50 €.",
    confidence: "estimate", asOf: "2018 (sajtó; hivatalos díjtábla nem elérhető)",
  },
  {
    id: "al-thumane", name: "A1 Thumanë – Kashar (AL, 20 km)", country: "AL",
    test: (n, cc, [x, y]) => cc === "AL" && x > 19.6 && x < 19.8 && y > 41.36 && y < 41.57 && any(n, /^A ?1$/i),
    minKm: 8,
    fees: [1.9, 5.2, 5.2, 7.3],
    note: "4+ tengely 870 lek (~8,75 €), 2–3 tengely 620 lek ÁFA-val (2025.01, sajtó).",
    confidence: "source", asOf: "2025.01 (sajtó)",
  },
  {
    id: "me-sozina", name: "Sozina alagút (ME, 4,2 km)", country: "ME",
    test: (n, cc, [x, y]) => cc === "ME" && (any(n, /sozina/i) || (x > 19.03 && x < 19.11 && y > 42.17 && y < 42.24)),
    minKm: 3,
    fees: [2.1, 8.26, 8.26, 14.88],
    note: "V. kategória (4+ tengely) 18 €, IV. kategória (2–3 tengely) 10 € ÁFA-val (21%) – nettó 14,88 / 8,26 €.",
    confidence: "source", asOf: "2026 (monteput.me)",
  },
  {
    id: "gr-rio", name: "Río – Antírio híd (GR)", country: "GR",
    test: (_n, cc, [x, y]) => cc === "GR" && x > 21.74 && x < 21.81 && y > 38.3 && y < 38.35,
    minKm: 1.5,
    fees: [12.1, 16.9, 33.9, 41.05],
    note: "4+ tengely: 50,90 € ÁFA-val (24%) – nettó 41,05 €. A 2–3 tengelyes díj becslés.",
    confidence: "source", asOf: "2026 (gefyra.gr)",
  },
  {
    id: "tr-o7", name: "O-7 Észak-Marmara autópálya (Kınalı – Akyazı, Yavuz Sultan Selim híddal)", country: "TR",
    test: (n, cc) => cc === "TR" && any(n, /^O-? ?7$/i),
    minKm: 10, sectionKm: 400, replacesKm: true,
    fees: [13.59, 34.72, 43.03, 57.14],
    note: "4. osztály (4–5 tengely), 2026.07.01-i tarifa ÁFA-val: Kınalı–Odayeri 630 + Odayeri–Kurnaköy (híddal) 1735 + Kurnaköy–Akyazı 1420 = 3785 TL (~68,60 €; nettó ~57 €), a megtett km arányában. A 2–3 tengelyes díj becslés. Európa és Anatólia között kamionnal ez az átkelés (a Boszporusz két régi hídja tilos).",
    confidence: "source", asOf: "2026.07.01 (kgm.gov.tr)",
  },
  {
    id: "tr-osmangazi", name: "Osmangazi híd (TR, İzmiti-öböl)", country: "TR",
    test: (_n, cc, [x, y]) => cc === "TR" && x > 29.48 && x < 29.55 && y > 40.72 && y < 40.79,
    minKm: 2,
    fees: [12.0, 22.64, 31.7, 44.54],
    note: "4. osztály: 2950 TL ÁFA-val (~53,40 €; nettó ~44,50 €), 2026.07.01-től. A 2–3 tengelyes díj becslés.",
    confidence: "source", asOf: "2026.07.01 (kgm.gov.tr)",
  },
  {
    id: "tr-canakkale", name: "1915 Çanakkale híd (TR)", country: "TR",
    test: (_n, cc, [x, y]) => cc === "TR" && x > 26.58 && x < 26.68 && y > 40.3 && y < 40.38,
    minKm: 3,
    fees: [12.0, 22.64, 31.7, 44.16],
    note: "4. osztály: 2925 TL ÁFA-val (~53 €; nettó ~44,20 €), 2026.07.01-től. A 2–3 tengelyes díj becslés.",
    confidence: "source", asOf: "2026.07.01 (kgm.gov.tr)",
  },
  // --- Ausztria, Sondermaut-szakaszok: hivatalos GO-Maut 2026 tarifa és a 2027-es (Mauttarifverordnung 2026, BGBl. II 331/2026: §4 szakasz-résztarifák + §8–9 km-arányos környezeti díj) (EUR, nettó, EURO VI, CO₂-osztály 1, >3,5 t) ---
  // forrás: go-maut.at „GO-Maut Tarife 2026 Streckenmaut” (érvényes 2026.01.01-től)
  {
    id: "a13", name: "A13 Brenner autópálya (Innsbruck-Amras – Brenner, 35 km)", country: "AT",
    test: (n, cc) => cc === "AT" && any(n, /^A ?13$/i),
    minKm: 5, sectionKm: 35, replacesKm: true,
    fees: [12.5, 27.63, 38.57, 57.65],
    fees27: [12.5, 28.11, 39.25, 58.67],
    note: "Hivatalos szakaszdíj, nappal: 2027.01.01-től 58,67 € (4+ tengely; BGBl. II 331/2026: 54,58 € infrastruktúra-rész + 11,70 ct/km környezeti díj), éjjel (22–05 óra) 113,25 €. 2026-ban 57,65 € / éjjel 110,34 €. A km-alapú GO-Maut helyett fizetendő.",
    confidence: "official", asOf: "2026.01.01 (ASFINAG) és 2027.01.01 (BGBl. II 331/2026)",
  },
  {
    id: "a12", name: "A12 Inntal autópálya (Kufstein – Innsbruck-Amras, 75 km)", country: "AT",
    test: (n, cc, [x]) => cc === "AT" && x > 11.42 && any(n, /^A ?12$/i),
    minKm: 5, sectionKm: 75, replacesKm: true,
    fees: [0, 25.0, 34.78, 51.71],
    fees27: [0, 25.79, 35.89, 53.37],
    note: "Emelt tarifájú szakasz (25% felár az infrastruktúra-díjon): 2027.01.01-től 71,16 ct/km 4+ tengelynél (2026: ~69 ct/km), a megtett km arányában.",
    confidence: "official", asOf: "2026.01.01 (ASFINAG) és 2027.01.01 (BGBl. II 331/2026)",
  },
  {
    id: "a10", name: "A10 Tauern autópálya (Flachau – Rennweg, Tauern + Katschberg alagút, 47 km)", country: "AT",
    test: (n, cc, [, y]) => cc === "AT" && y < 47.36 && y > 46.9 && any(n, /^A ?10$/i),
    minKm: 5, sectionKm: 47, replacesKm: true,
    fees: [0, 23.9, 33.35, 49.74],
    fees27: [0, 24.79, 34.57, 51.56],
    note: "Hivatalos szakaszdíj: 2027.01.01-től 51,56 € (4+ tengely; BGBl. II 331/2026), 2026-ban 49,74 €. A km-alapú GO-Maut helyett fizetendő.",
    confidence: "official", asOf: "2026.01.01 (ASFINAG) és 2027.01.01 (BGBl. II 331/2026)",
  },
  {
    id: "gleinalm", name: "A9 Gleinalm alagút (St. Michael – Übelbach, 25 km)", country: "AT",
    test: (n, cc, [, y]) => cc === "AT" && y < 47.345 && y > 47.2 && any(n, /^A ?9$/i),
    minKm: 4, sectionKm: 25, replacesKm: true,
    fees: [0, 13.51, 18.84, 28.11],
    fees27: [0, 14.02, 19.55, 29.17],
    note: "Hivatalos szakaszdíj: 2027.01.01-től 29,17 € (4+ tengely), 2026-ban 28,11 €.", confidence: "official", asOf: "2026.01.01 (ASFINAG) és 2027.01.01 (BGBl. II 331/2026)",
  },
  {
    id: "bosruck", name: "A9 Bosruck alagút (Spital/Pyhrn – Ardning, 10 km)", country: "AT",
    test: (n, cc, [, y]) => cc === "AT" && y < 47.67 && y > 47.58 && any(n, /^A ?9$/i),
    minKm: 2, sectionKm: 10, replacesKm: true,
    fees: [0, 5.54, 7.74, 11.54],
    fees27: [0, 5.74, 8.01, 11.95],
    note: "Hivatalos szakaszdíj: 2027.01.01-től 11,95 € (4+ tengely), 2026-ban 11,54 €.", confidence: "official", asOf: "2026.01.01 (ASFINAG) és 2027.01.01 (BGBl. II 331/2026)",
  },
  {
    id: "karawanken", name: "A11 Karawanken alagút (St. Jakob – országhatár, 10 km)", country: "AT",
    test: (n, cc, [, y]) => cc === "AT" && y < 46.56 && any(n, /^A ?11$/i),
    minKm: 2, sectionKm: 10, replacesKm: true,
    fees: [0, 10.0, 13.98, 20.91],
    fees27: [0, 10.38, 14.5, 21.69],
    note: "Hivatalos szakaszdíj (osztrák rész): 2027.01.01-től 21,69 € (4+ tengely), 2026-ban 20,91 €. A szlovén oldal a DarsGo díjában.", confidence: "official", asOf: "2026.01.01 (ASFINAG) és 2027.01.01 (BGBl. II 331/2026)",
  },
  {
    id: "arlberg", name: "S16 Arlberg alagút (St. Anton – Langen, 16 km)", country: "AT",
    test: (n, cc, [x]) => cc === "AT" && x > 10.08 && x < 10.32 && any(n, /^S ?16$|arlberg/i),
    minKm: 3, sectionKm: 16, replacesKm: true,
    fees: [0, 10.28, 14.35, 21.43],
    fees27: [0, 10.64, 14.86, 22.19],
    note: "Hivatalos szakaszdíj: 2027.01.01-től 22,19 € (4+ tengely), 2026-ban 21,43 €.", confidence: "official", asOf: "2026.01.01 (ASFINAG) és 2027.01.01 (BGBl. II 331/2026)",
  },
  // --- Lengyelország: koncessziós autópályák (az e-TOLL helyett, kapus díj, bruttó → nettó) ---
  {
    id: "pl-a2", name: "A2 Świecko – Konin koncessziós autópálya (PL, 255 km)", country: "PL",
    test: (n, cc, [x]) => cc === "PL" && x < 18.25 && any(n, /^A ?2$/i),
    minKm: 5, sectionKm: 255, replacesKm: true,
    fees: [27, 48.4, 69.6, 102.3],
    note: "Autostrada Wielkopolska (2026.09.11-től, hivatalos): teljes Świecko–Konin bruttó 1. kat. 141 / 2. kat. 253 / 3. kat. 364 / 4. kat. 535 zł (≈ 27 / 48 / 70 / 102 € nettó), a megtett km arányában. Ebből Świecko–Nowy Tomyśl 40 zł, Nowy Tomyśl–Konin 3 × 165 zł.",
    confidence: "official", asOf: "2026.09.11 (autostrada-a2.pl)",
  },
  {
    id: "pl-a4", name: "A4 Katowice – Kraków koncessziós autópálya (PL, 61 km)", country: "PL",
    test: (n, cc, [x]) => cc === "PL" && x > 19.12 && x < 19.81 && any(n, /^A ?4$/i),
    minKm: 5, sectionKm: 61, replacesKm: true,
    fees: [10, 12.3, 21.1, 21.1],
    note: "Stalexport, 4–5. kategória: 2 kapu × 55 zł = 110 zł bruttó (≈ 21 € nettó), 2026.04.01-től.",
    confidence: "official", asOf: "2026.04.01 (autostrada-a4.com.pl)",
  },
  {
    id: "pl-a1", name: "A1 Rusocin – Nowa Wieś (Toruń) koncessziós autópálya (PL, 152 km)", country: "PL",
    test: (n, cc, [, y]) => cc === "PL" && y > 53.05 && any(n, /^A ?1$/i),
    minKm: 5, sectionKm: 152, replacesKm: true,
    fees: [6, 13.6, 13.6, 13.6],
    note: "AmberOne, 2–4. kategória: 71 zł bruttó a teljes szakaszra (≈ 13,60 € nettó).",
    confidence: "source", asOf: "a1.com.pl díjtábla (2026-ban is ennyi)",
  },
  {
    id: "si-karavanke", name: "Karavanke alagút – szlovén oldal (SI)", country: "SI",
    test: (n, cc, [, y]) => cc === "SI" && y > 46.42 && any(n, /karavank|^A ?2$/i) && y < 46.47,
    minKm: 1.5, sectionKm: 4, replacesKm: true,
    fees: [2.46, 4.85, 5.38, 10.76],
    note: "Átalánydíj áthaladásonként, ÁFA-val: R2 5,92 / R3 6,56 / R4 13,13 € (nettó R4 10,76 €; másodlagos forrás).",
    confidence: "source", asOf: "2026",
  },
  // --- csak figyelmeztetés: a díj nincs bekalkulálva ---
  { id: "lascera", name: "Munt la Schera alagút (CH–IT)", country: "CH/IT", test: (n) => any(n, /munt la schera/i), minKm: 1, note: "3,60 m magasságkorlát, egysávos – 4 m-es nyerges szerelvénynek alkalmatlan!", confidence: "estimate", asOf: "" },
];

// a szakaszdíjaknál (Sondermaut) az EURO-osztály csak a külső költség részt érinti – ASFINAG 2026-os táblázat aránya
const AT_EURO: Record<Vehicle["euro"], number> = { euro6: 1, euro5: 1.003, euro4: 1.038, older: 1.058 };

/** a szakaszdíj; részleges áthaladásnál a megtett km arányában */
export function specialFee(sp: SpecialToll, v: Vehicle, km?: number, depMs = Date.now()): number {
  if (!sp.fees) return 0;
  const fees = sp.fees27 && depMs >= Date.UTC(2027, 0, 1) ? sp.fees27 : sp.fees;
  let fee: number;
  if (v.weight <= 3.5) fee = fees[0];
  else if (v.axles <= 2) fee = fees[1];
  else if (v.axles === 3) fee = fees[2];
  else fee = fees[3];
  // 2027-től a régebbi EURO-osztályok környezeti díja nagyobb (EURO V 4,00, IV 7,00, 0–III 10,30 ct/km a VI-os 1,00 helyett)
  if (sp.replacesKm && sp.country === "AT" && v.weight > 3.5) fee *= (fees === sp.fees27 ? { euro6: 1, euro5: 1.018, euro4: 1.036, older: 1.055 } : AT_EURO)[v.euro];
  if (sp.sectionKm && km !== undefined) fee *= Math.min(1, km / sp.sectionKm);
  return fee;
}
