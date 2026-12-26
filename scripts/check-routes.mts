import { planRoutes } from "../src/lib/planner";
import { coarsePath } from "../src/lib/longroute";
import { hav } from "../src/lib/zones";
import { DEFAULT_COSTS } from "../src/lib/presets";
const vehicle = { weight: 40, axleLoad: 11.5, height: 4, width: 2.55, length: 16.5, axles: 5, euro: "euro6", hazmat: false, consumption: 30 };
const P: Record<string, [number, number]> = { Budapest: [47.4979, 19.0402], Bécs: [48.2082, 16.3738], Pozsony: [48.1486, 17.1077], Prága: [50.0755, 14.4378], Berlin: [52.52, 13.405], Varsó: [52.2297, 21.0122], Bukarest: [44.4268, 26.1025], Zágráb: [45.815, 15.9819], Ljubljana: [46.0569, 14.5058], Graz: [47.0707, 15.4395], Linz: [48.3069, 14.2858], Nürnberg: [49.4521, 11.0767], Stuttgart: [48.7758, 9.1829], Köln: [50.9375, 6.9603], Párizs: [48.8566, 2.3522], Lyon: [45.764, 4.8357], Verona: [45.4384, 10.9916], Róma: [41.9028, 12.4964], Debrecen: [47.5316, 21.6273], Pécs: [46.0727, 18.2323], Miskolc: [48.1035, 20.7784], Győr: [47.6875, 17.6504], Sopron: [47.6817, 16.5845], Záhony: [48.4064, 22.1783], Nagykanizsa: [46.4535, 16.991], Kassa: [48.7164, 21.2611], Kolozsvár: [46.7712, 23.6236], Arad: [46.1866, 21.3123], Belgrád: [44.7866, 20.4489], Krakkó: [50.0647, 19.945], Amszterdam: [52.3676, 4.9041], Szeged: [46.253, 20.148] };
// egész Európa: nagy logisztikai csomópontok (futtatás: npx tsx scripts/check-routes.mts eu)
Object.assign(P, {
  Madrid: [40.4168, -3.7038], Barcelona: [41.3874, 2.1686], Lisszabon: [38.7223, -9.1393], Porto: [41.1579, -8.6291], Valencia: [39.4699, -0.3763], Sevilla: [37.3891, -5.9845],
  Párizs: [48.8566, 2.3522], Lyon: [45.764, 4.8357], Marseille: [43.2965, 5.3698], Bordeaux: [44.8378, -0.5792], Lille: [50.6292, 3.0573], Strasbourg: [48.5734, 7.7521],
  Brüsszel: [50.8503, 4.3517], Antwerpen: [51.2194, 4.4025], Rotterdam: [51.9244, 4.4777], Amszterdam: [52.3676, 4.9041], Luxembourg: [49.6116, 6.1319],
  Hamburg: [53.5511, 9.9937], München: [48.1351, 11.582], Frankfurt: [50.1109, 8.6821], Köln: [50.9375, 6.9603], Stuttgart: [48.7758, 9.1829], Lipcse: [51.3397, 12.3731], Duisburg: [51.4344, 6.7623],
  Milánó: [45.4642, 9.19], Róma: [41.9028, 12.4964], Nápoly: [40.8518, 14.2681], Torino: [45.0703, 7.6869], Bologna: [44.4949, 11.3426], Bari: [41.1171, 16.8719], Trieszt: [45.6495, 13.7768],
  Zürich: [47.3769, 8.5417], Genf: [46.2044, 6.1432], Innsbruck: [47.2692, 11.4041], Salzburg: [47.8095, 13.055],
  Koppenhága: [55.6761, 12.5683], Stockholm: [59.3293, 18.0686], Göteborg: [57.7089, 11.9746], Oslo: [59.9139, 10.7522], Malmö: [55.605, 13.0038], Aarhus: [56.1629, 10.2039],
  Gdańsk: [54.352, 18.6466], Poznań: [52.4064, 16.9252], Katowice: [50.2649, 19.0238], Wrocław: [51.1079, 17.0385], Vilnius: [54.6872, 25.2797], Kaunas: [54.8985, 23.9036], Riga: [56.9496, 24.1052], Tallinn: [59.437, 24.7536],
  Ljubljana: [46.0569, 14.5058], Szófia: [42.6977, 23.3219], Thesszaloniki: [40.6401, 22.9444], Athén: [37.9838, 23.7275], Szkopje: [41.9981, 21.4254], Belgrád: [44.7866, 20.4489], Szarajevó: [43.8563, 18.4131], Tirana: [41.3275, 19.8187],
  Konstanca: [44.1598, 28.6348], Kolozsvár: [46.7712, 23.6236], Temesvár: [45.7489, 21.2087], Isztambul: [41.0082, 28.9784], Brno: [49.1951, 16.6068], Ostrava: [49.8209, 18.2625], Kassa: [48.7164, 21.2611],
});
const EU = ["Madrid-Barcelona", "Lisszabon-Madrid", "Porto-Párizs", "Valencia-Lyon", "Sevilla-Madrid", "Barcelona-Milánó", "Párizs-Lyon", "Párizs-Brüsszel", "Lille-Rotterdam", "Marseille-Torino", "Bordeaux-Madrid", "Strasbourg-München",
  "Rotterdam-Duisburg", "Antwerpen-Köln", "Amszterdam-Hamburg", "Luxembourg-Frankfurt", "Hamburg-München", "Hamburg-Koppenhága", "Frankfurt-Milánó", "Stuttgart-Zürich", "Lipcse-Prága", "Köln-Varsó",
  "Milánó-Róma", "Róma-Nápoly", "Bologna-Bari", "Torino-Lyon", "Trieszt-Budapest", "München-Verona", "Innsbruck-Bologna", "Zürich-Milánó", "Genf-Lyon", "Salzburg-Ljubljana",
  "Koppenhága-Stockholm", "Göteborg-Oslo", "Malmö-Stockholm", "Aarhus-Hamburg", "Gdańsk-Varsó", "Poznań-Berlin", "Katowice-Bécs", "Wrocław-Prága", "Varsó-Vilnius", "Kaunas-Riga", "Riga-Tallinn",
  "Budapest-Szófia", "Szófia-Thesszaloniki", "Thesszaloniki-Athén", "Belgrád-Szkopje", "Szkopje-Thesszaloniki", "Zágráb-Belgrád", "Budapest-Szarajevó", "Szófia-Isztambul", "Bukarest-Konstanca", "Budapest-Kolozsvár", "Temesvár-Bukarest",
  "Brno-Katowice", "Ostrava-Budapest", "Kassa-Varsó", "Budapest-Rotterdam", "Budapest-Párizs", "Budapest-Milánó", "Budapest-Hamburg", "Budapest-Isztambul", "Varsó-Madrid", "Tirana-Belgrád"];
const pairs = process.argv[2] === "eu" ? EU : process.argv.slice(2).length ? process.argv.slice(2) : ["Budapest-Bécs", "Bécs-Budapest", "Budapest-Pozsony", "Budapest-Prága", "Budapest-Berlin", "Budapest-Varsó", "Budapest-Bukarest", "Budapest-Zágráb", "Budapest-Graz", "Budapest-Linz", "Budapest-Nürnberg", "Budapest-Stuttgart", "Budapest-Köln", "Budapest-Verona", "Debrecen-Bécs", "Pécs-Bécs", "Miskolc-Krakkó", "Sopron-Budapest", "Záhony-Győr", "Szeged-Kolozsvár", "Nagykanizsa-Ljubljana", "Budapest-Belgrád", "Győr-Linz", "Budapest-Lyon", "Debrecen-Kassa"];
for (const pr of pairs) {
  const [a, b] = pr.split("-");
  const waypoints = [a, b].map((n) => ({ lat: P[n][0], lon: P[n][1], label: n }));
  const t = Date.now();
  let at = "";
  try {
    const [{ routes }, car] = await Promise.all([
      planRoutes({ waypoints, vehicle, costs: DEFAULT_COSTS, options: { avoidTolls: false, avoidHighways: false, departure: "2027-01-12T06:00" } } as never, (e) => { if (e.type === "route") at = ((Date.now() - t) / 1000).toFixed(1); }),
      coarsePath(waypoints as never),
    ]);
    const carKm = car ? car.slice(1).reduce((s, p, i) => s + hav(car[i], p), 0) : 0;
    const r = routes[0];
    const ratio = carKm ? r.distanceKm / carKm : 0;
    console.log(`${ratio > 1.07 ? "⚠" : " "} ${pr.padEnd(22)} ${r.distanceKm.toFixed(0).padStart(5)} km (autó ${carKm.toFixed(0)}, ×${ratio.toFixed(2)})  ${(r.drivingMin / 60).toFixed(1)} h  ${(r.distanceKm / (r.drivingMin / 60)).toFixed(0)} km/h  díj ${r.tollTotalEur.toFixed(0)} €  ${r.tollAccuracy}  pontos ${at}s kész ${((Date.now() - t) / 1000).toFixed(1)}s  ${r.countries.map((c) => `${c.country}${c.km.toFixed(0)}`).join(">")}${routes.length > 1 ? `  | alt: ${routes.slice(1).map((x) => x.distanceKm.toFixed(0)).join(",")}` : ""}`);
  } catch (e) { console.log("HIBA", pr, (e as Error).message); }
  await new Promise((r) => setTimeout(r, 1500));
}
