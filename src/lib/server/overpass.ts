/**
 * Közös Overpass-kliens: több tükör párhuzamosan, tükrönként újrapróbálással.
 * A nyilvános tükrök gyakran túlterheltek (429/502/504), vagy HTTP 200 mellett HTML-hibaoldalt adnak –
 * ezért a választ csak akkor fogadjuk el, ha valódi JSON és van benne `elements`.
 */
const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const RETRY = new Set([429, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class OverpassError extends Error {
  constructor(public detail: string[]) { super("Overpass nem érhető el"); }
}

async function askOne<T>(ep: string, q: string, deadline: number): Promise<{ elements: T[] }> {
  let last = "nincs válasz";
  for (let attempt = 0; attempt < 4; attempt++) {
    const left = deadline - Date.now();
    if (left < 1500) break;
    try {
      const res = await fetch(ep, {
        method: "POST",
        body: "data=" + encodeURIComponent(q),
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "User-Agent": "tesotter-truck-planner/1.2" },
        signal: AbortSignal.timeout(left),
        cache: "no-store",
      });
      if (res.ok) {
        const text = await res.text();
        try {
          const json = JSON.parse(text) as { elements?: T[]; remark?: string };
          // időtúllépés / memóriahiány esetén a szerver 200-zal, részleges adattal és `remark`-kal felel
          if (Array.isArray(json.elements) && !/runtime error/i.test(json.remark ?? "")) return { elements: json.elements };
          last = json.remark ? "futási hiba" : "hiányos válasz";
        } catch {
          last = "nem JSON válasz"; // a tükör adatbázisa hibás: nincs értelme újrapróbálni
          break;
        }
      } else {
        last = `HTTP ${res.status}`;
        if (!RETRY.has(res.status)) break;
      }
    } catch (e) {
      last = (e as Error).name === "TimeoutError" ? "időtúllépés" : "hálózati hiba";
    }
    await sleep(Math.min(600 * 2 ** attempt, Math.max(0, deadline - Date.now() - 1500)));
  }
  throw new Error(`${ep.split("/")[2]}: ${last}`);
}

/** a leggyorsabb működő tükör nyer; ha egyik sem felel a határidőig: OverpassError */
export async function overpass<T>(q: string, timeoutMs: number): Promise<{ elements: T[] }> {
  const deadline = Date.now() + timeoutMs;
  try {
    return await Promise.any(ENDPOINTS.map((ep) => askOne<T>(ep, q, deadline)));
  } catch (e) {
    throw new OverpassError(e instanceof AggregateError ? e.errors.map((x) => (x as Error).message) : [String(e)]);
  }
}
