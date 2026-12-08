import mongoose, { Schema, type Model } from "mongoose";
import { getDb } from "./models";

/**
 * A sofőr telefonjának helyzete egy sofőr-linkhez. Csak akkor keletkezik adat, ha a sofőr a
 * sofőr-oldalon maga kapcsolja be a helymegosztást; 30 nap után magától törlődik.
 */
export interface TrackPoint { lat: number; lon: number; t: number; acc?: number; spd?: number }
export interface IDriverTrack {
  _id: string;
  points: TrackPoint[];
  last?: TrackPoint;
  updatedAt: Date;
  createdAt: Date;
}

export const MAX_TRACK_POINTS = 3000;

const point = { lat: Number, lon: Number, t: Number, acc: Number, spd: Number, _id: false } as const;
const schema = new Schema<IDriverTrack>(
  {
    _id: String,
    points: { type: [point], default: [] },
    last: point,
    updatedAt: { type: Date, default: Date.now },
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 30 },
  },
  { versionKey: false },
);

export async function trackModel(): Promise<Model<IDriverTrack>> {
  await getDb(); // kapcsolat
  return (mongoose.models.DriverTrack as Model<IDriverTrack>) ?? mongoose.model<IDriverTrack>("DriverTrack", schema, "drivertracks");
}
