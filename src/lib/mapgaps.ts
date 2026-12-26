import type { LngLat } from "./types";

/**
 * Ismert térképhibák: olyan autópálya-szakaszok, ahol az OpenStreetMap tévesen tiltja a tehergépjárművet
 * (jellemzően volt határellenőrző pont: a személyautós sáv „hgv=no”, a kamionsáv pedig a schengeni
 * csatlakozás óta le van zárva a térképen), miközben a valóságban a kamionok ott közlekednek.
 * Itt a tervező az autós nyomvonalon „áthidalja” a rövid szakaszt, különben nagy kerülőt adna.
 *
 * Csak ellenőrzött helyet vegyél fel: a pont a tiltottnak jelölt pályatesten legyen, a `heading`
 * a menetirány (fok) – az ellenirányú pályatestre nem vonatkozik.
 */
export interface MapGap {
  id: string;
  name: string;
  at: LngLat;
  heading: number;
}

export const MAP_GAPS: MapGap[] = [
  // M7 → A4, Magyarország → Horvátország: a Mura-híd előtti pályatest „hgv=no” (kamionnal Szlovénián át, +40 km lenne)
  { id: "letenye-gorican", name: "Letenye – Goričan (M7 / A4)", at: [16.7333, 46.4142], heading: 245 },
  // M4, Berettyóújfalu – Nagykereki (a 2020-ban átadott szakasz ~500 m-es darabja mindkét irányban „hgv=no”):
  // enélkül a kamionos útvonal Kolozsvár felé Aradon át kerülne (+100 km)
  { id: "m4-nagykereki-k", name: "M4 Berettyóújfalu – Nagykereki", at: [21.7447, 47.21202], heading: 92 },
  { id: "m4-nagykereki-ny", name: "M4 Nagykereki – Berettyóújfalu", at: [21.74287, 47.21217], heading: 272 },
  // A4, Szerbia → Bulgária (Gradina – Kalotina): a határállomás pályateste mindkét irányban „hgv=no”
  // (kamionnal Észak-Macedónián át kerülne, Szófia felé +150 km lenne) – ez a fő kamionos átkelő Törökország felé
  { id: "gradina-kalotina-k", name: "Gradina – Kalotina (A4 / A8)", at: [22.82708, 42.99971], heading: 112 },
  { id: "gradina-kalotina-ny", name: "Kalotina – Gradina (A8 / A4)", at: [22.8248, 43.00033], heading: 282 },
  // D-100 → A4, Törökország → Bulgária (Kapıkule – Kapitan Andreevo): nyugat felé a határállomás minden sávja „hgv=no”
  // (kamionnal Görögországon át kerülne, +170 km lenne); kelet felé a kamionsáv a térképen járható
  { id: "kapikule-ny", name: "Kapıkule – Kapitan Andreevo (D-100 / A4)", at: [26.34921, 41.71798], heading: 280 },
  // A4 (PL) ↔ M10 (UA), Korczowa – Krakovec: a határállomás pályateste mindkét irányban „hgv=no” (+45 km kerülő lenne)
  { id: "korczowa-k", name: "Korczowa – Krakovec (A4 / M10)", at: [23.11289, 49.95472], heading: 107 },
  { id: "korczowa-ny", name: "Krakovec – Korczowa (M10 / A4)", at: [23.11631, 49.95651], heading: 271 },
  // A7 (CH) → B33 (DE), Kreuzlingen – Konstanz autópálya-vámhivatal: észak felé a pályatest „hgv=no”, dél felé járható (+55 km kerülő lenne)
  { id: "kreuzlingen-konstanz", name: "Kreuzlingen – Konstanz (A7 / B33)", at: [9.16002, 47.65677], heading: 17 },
];
