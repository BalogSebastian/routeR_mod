import { z } from "zod";
import { MAX_FAV_BRANDS, MAX_FAVS, normalizePrefs, stationId, type FuelPrefs } from "@/lib/fuelprefs";
import type { Types } from "mongoose";
import { getDb } from "./models";

const station = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  brand: z.string().trim().max(60).default(""),
  name: z.string().trim().max(120).default(""),
  cc: z.string().max(4).default(""),
  flags: z.number().int().min(0).max(4095).default(0),
  price: z.number().min(0.2, "Az ár legalább 0,2 €/l legyen.").max(5, "Az ár legfeljebb 5 €/l lehet.").optional(),
  custom: z.boolean().optional(),
}).transform((s) => ({ ...s, id: stationId(s.lat, s.lon) }));

export const fuelPrefsBody = z.object({
  stations: z.array(station).max(MAX_FAVS, `Legfeljebb ${MAX_FAVS} kutat menthetsz.`),
  brands: z.array(z.object({ name: z.string().trim().min(1).max(60), cents: z.number().min(0).max(80, "A kedvezmény legfeljebb 80 cent lehet.") })).max(MAX_FAV_BRANDS, `Legfeljebb ${MAX_FAV_BRANDS} láncot menthetsz.`),
  tank: z.number().min(0).max(3000, "A tank legfeljebb 3000 liter lehet."),
  detourKm: z.number().min(0.5).max(50),
  auto: z.boolean(),
  useCost: z.boolean(),
}).transform((p) => ({
  ...p,
  stations: [...new Map(p.stations.map((s) => [s.id, s])).values()],
  brands: [...new Map(p.brands.map((b) => [b.name, b])).values()],
}));

export async function readFuelPrefs(userId: Types.ObjectId): Promise<FuelPrefs> {
  const { Settings } = await getDb();
  const s = await Settings.findOne({ userId }).select("fuel").lean();
  return normalizePrefs(JSON.parse(JSON.stringify(s?.fuel ?? {})));
}
