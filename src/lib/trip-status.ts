/** a fuvar állapota: a Fuvaraim, a Beosztás és a Kimutatás is ezt használja */
export const TRIP_STATUSES = ["planned", "active", "done", "invoiced", "cancelled"] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];
export const STATUS_LABEL: Record<TripStatus, string> = { planned: "Tervezett", active: "Úton", done: "Teljesítve", invoiced: "Kiszámlázva", cancelled: "Lemondva" };
/** háttér- és betűszín a jelvényhez */
export const STATUS_TONE: Record<TripStatus, string> = {
  planned: "bg-black/[0.07] text-black",
  active: "bg-[#00ff9d] text-black",
  done: "bg-black text-white",
  invoiced: "bg-[#0a7d52] text-white",
  cancelled: "bg-rose-100 text-rose-800 line-through",
};
export const asStatus = (s: unknown): TripStatus => ((TRIP_STATUSES as readonly string[]).includes(s as string) ? (s as TripStatus) : "planned");

/** okmányok és határidők járművenként (ÉÉÉÉ-HH-NN) */
export const DOC_KINDS = [
  ["inspection", "Műszaki vizsga"],
  ["insurance", "Kötelező biztosítás"],
  ["tacho", "Tachográf-hitelesítés"],
  ["adr", "ADR-jóváhagyás"],
  ["service", "Szerviz"],
] as const;
export type DocKind = (typeof DOC_KINDS)[number][0];
export type VehicleDocs = Partial<Record<DocKind, string>>;
export interface DocAlert { vehicle: string; kind: DocKind; label: string; date: string; days: number }

const DAY = 86400_000;
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
/** hány nap van hátra (negatív: lejárt); `today` ÉÉÉÉ-HH-NN */
export const daysLeft = (date: string, today: string) => Math.round((dayMs(date) - dayMs(today)) / DAY);
/** a `within` napon belül lejáró és a már lejárt okmányok, a legsürgősebb elöl */
export function docAlerts(fleet: { name: string; docs?: VehicleDocs }[], today: string, within = 30): DocAlert[] {
  const out: DocAlert[] = [];
  for (const f of fleet) for (const [kind, label] of DOC_KINDS) {
    const date = f.docs?.[kind];
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(dayMs(date))) continue;
    const days = daysLeft(date, today);
    if (days <= within) out.push({ vehicle: f.name, kind, label, date, days });
  }
  return out.sort((a, b) => a.days - b.days);
}
export const docText = (days: number) => (days < 0 ? `${-days} napja lejárt` : days === 0 ? "ma jár le" : days === 1 ? "holnap jár le" : `${days} nap múlva jár le`);
