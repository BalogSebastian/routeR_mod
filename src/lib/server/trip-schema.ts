import { z } from "zod";

export const tripSchema = z.object({
  name: z.string().trim().min(1, "Adj nevet a fuvarnak.").max(120),
  waypoints: z.array(z.object({
    lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), label: z.string().max(200),
    via: z.boolean().optional(), ferry: z.string().max(60).optional(), cargo: z.string().max(10).optional(), stopMin: z.number().min(0).max(4320).optional(),
    open: z.object({ from: z.string().regex(/^\d{1,2}:\d{2}$/), to: z.string().regex(/^\d{1,2}:\d{2}$/), wd: z.boolean().optional() }).optional(),
    fuel: z.string().max(40).optional(), fuelAuto: z.boolean().optional(),
  })).min(2).max(14),
  vehicle: z.record(z.string(), z.unknown()),
  /** a flottából választott jármű neve (üres: nincs hozzárendelve) */
  vehicleName: z.string().trim().max(60).optional(),
  options: z.record(z.string(), z.unknown()),
  summary: z.object({
    distanceKm: z.number(), roadKm: z.number(), tollEur: z.number(), totalEur: z.number(), drivingMin: z.number(),
    fuelEur: z.number().optional(), driverEur: z.number().optional(), vehicleEur: z.number().optional(), ferryEur: z.number().optional(),
    days: z.number(), arrival: z.string().max(40), countries: z.array(z.string().max(4)).max(30), roads: z.array(z.string().max(30)).max(40),
  }),
});
