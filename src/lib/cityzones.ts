import type { LngLat, Vehicle, Waypoint } from "./types";
import type { Zone } from "./zones";

/**
 * Városi teherforgalmi övezetek: olyan városok, ahová nehéz tehergépjárművel csak behajtási
 * engedéllyel / célforgalomban lehet bemenni, és átmenő forgalomban tilos keresztülhajtani.
 *
 * Az OpenStreetMap-ben ezek az övezetek jellemzően nincsenek felcímkézve (Budapesten egyáltalán
 * nem), ezért a routing magától átvinné a kamiont a városon. A katalógus alapján:
 *  - átmenő fuvarnál az útvonal elkerüli az övezetet (a körgyűrűn megy),
 *  - ha a fel- / lerakás az övezetben van, a legközelebbi autópálya-kivezetésen (kapun) megy ki / be,
 *    így a városi szakasz a lehető legrövidebb,
 *  - és mindig figyelmeztet, hogy a szakasz engedélyköteles lehet.
 */
export interface CityGate { name: string; lat: number; lon: number }

export interface CityZone {
  id: string;
  city: string;
  country: string;
  /** e fölötti megengedett össztömegnél (t) érvényes az útvonal-módosítás */
  minWeight: number;
  /** e fölött (t) már figyelmeztetünk (kisebb övezetek a városon belül) */
  warnWeight: number;
  /** zárt gyűrű [lng,lat][] – a körgyűrűn belül */
  ring: LngLat[];
  /** a sugárirányú utak kilépőpontjai közvetlenül az övezet határán kívül */
  gates: CityGate[];
  rule: string;
  permit: string;
}

export const CITY_ZONES: CityZone[] = [
  {
    id: "hu-budapest",
    city: "Budapest",
    country: "HU",
    minWeight: 12,
    warnWeight: 3.5,
    // az M0 gyűrűn belül (kb. 1,8 km-rel beljebb), nyugaton a város határa; az M0 és az M1/M7 budaörsi szakasza kívül marad
    ring: [
      [18.9753, 47.4243], [18.9933, 47.4123], [19.0213, 47.4136], [19.0306, 47.3948], [19.0682, 47.3949], [19.1071, 47.3835],
      [19.2949, 47.413], [19.2951, 47.4267], [19.3097, 47.447], [19.3078, 47.4724], [19.2894, 47.4865], [19.2796, 47.5043],
      [19.2441, 47.5084], [19.2235, 47.5286], [19.2047, 47.5255], [19.1662, 47.5399], [19.1313, 47.5788], [19.0991, 47.5846],
      [19.0784, 47.5967], [19.035, 47.598], [18.99, 47.585], [18.957, 47.56], [18.935, 47.532], [18.945, 47.5],
      [18.972, 47.478], [18.975, 47.455], [18.9753, 47.4243],
    ],
    gates: [
      { name: "M3 bevezető", lat: 47.5705, lon: 19.15269 },
      { name: "M1 / M7 bevezető (Budaörs)", lat: 47.45337, lon: 18.96757 },
      { name: "6-os út / M6", lat: 47.40266, lon: 19.01673 },
      { name: "M5 bevezető", lat: 47.38571, lon: 19.17576 },
      { name: "51-es út (Soroksár)", lat: 47.37831, lon: 19.10338 },
      { name: "M4 / 4-es út", lat: 47.408, lon: 19.29879 },
      { name: "31-es út (Pesti út)", lat: 47.46384, lon: 19.31585 },
      { name: "2-es út / M2", lat: 47.5956, lon: 19.09128 },
      { name: "11-es út (Szentendrei út)", lat: 47.60298, lon: 19.05864 },
      { name: "10-es út (Bécsi út)", lat: 47.58899, lon: 18.98881 },
    ],
    rule: "Budapest teherforgalmi korlátozott övezetei (3,5 / 7,5 / 12 t): 12 t felett a város szinte teljes területére behajtási hozzájárulás kell, átmenő forgalomban tilos keresztülhajtani – az M0-n kell kerülni.",
    permit: "Behajtási hozzájárulás: Budapest Közút (behajtas.budapestkozut.hu).",
  },
];

function inRing(x: number, y: number, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const inCity = (z: CityZone, p: LngLat) => inRing(p[0], p[1], z.ring);

/** a járműre az útvonalat is módosító övezetek */
export function routedCityZones(v: Pick<Vehicle, "weight">): CityZone[] {
  return CITY_ZONES.filter((z) => v.weight > z.minWeight);
}

/** a járműre legalább figyelmeztetést adó övezetek */
export function warnedCityZones(v: Pick<Vehicle, "weight">): CityZone[] {
  return CITY_ZONES.filter((z) => v.weight > z.warnWeight);
}

/** az övezet a No-Go gépezet formátumában (átmenő forgalom kizárása) */
export function asZone(z: CityZone): Zone {
  let minX = 180, minY = 90, maxX = -180, maxY = -90;
  for (const [x, y] of z.ring) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { id: `city:${z.id}`, name: `${z.city} (teherforgalmi övezet)`, polys: [[z.ring]], bbox: [minX, minY, maxX, maxY] };
}

/** a megálló (nem áthaladási / komp pont) az övezetben van-e */
export const stopInCity = (z: CityZone, w: Waypoint) => !w.ferry && inCity(z, [w.lon, w.lat]);
