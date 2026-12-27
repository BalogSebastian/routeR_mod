"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MLMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { poiImage } from "@/components/poi-icons";
import { FUEL_FLAGS } from "@/lib/pois";
import { stationId, type FuelFav } from "@/lib/fuelprefs";

maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");

type Fc = GeoJSON.FeatureCollection;
const fc = (features: GeoJSON.Feature[]): Fc => ({ type: "FeatureCollection", features });
const pt = (lon: number, lat: number, properties: Record<string, unknown>): GeoJSON.Feature => ({ type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] }, properties });

interface Props {
  favs: FuelFav[];
  brands: string[];
  mask: number;
  focus: { lat: number; lon: number; zoom?: number; t: number } | null;
  selected: FuelFav | null;
  /** új (saját) kút helyének kijelölése */
  picking: boolean;
  onSelect: (s: FuelFav | null) => void;
  onPick: (lat: number, lon: number) => void;
  onCount: (n: number | null) => void;
}

/** Európa kúttérképe: távolról darabszám szerint összevonva, közelítve kutanként; a saját kutak mindig látszanak */
export default function FuelMap({ favs, brands, mask, focus, selected, picking, onSelect, onPick, onCount }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState("");
  const [state, setState] = useState<"" | "loading" | "error">("");
  const [retry, setRetry] = useState(0);
  const cb = useRef({ onSelect, onPick, picking });
  useEffect(() => { cb.current = { onSelect, onPick, picking }; });

  useEffect(() => {
    if (!el.current || mapRef.current) return;
    let map: MLMap;
    try {
      map = new maplibregl.Map({
        container: el.current,
        style: {
          version: 8,
          sources: { osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 19, attribution: "© OpenStreetMap contributors" } },
          layers: [{ id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -0.55, "raster-contrast": 0.05 } }],
        },
        center: [14.5, 49.5], zoom: 3.8, minZoom: 3, maxBounds: [[-32, 28], [62, 73]],
        attributionControl: { compact: true, customAttribution: [] },
        dragRotate: false, pitchWithRotate: false,
      });
    } catch {
      // nincs WebGL: a kereső és a lista ettől még használható
      queueMicrotask(() => setState("error"));
      return;
    }
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const sync = () => {
      const b = map.getBounds();
      setView([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((x) => x.toFixed(3)).join(",") + `&z=${map.getZoom().toFixed(1)}`);
    };
    map.on("load", () => {
      map.setMissingStyleImageResolver((id) => {
        if (map.hasImage(id)) return;
        const img = poiImage(id);
        if (img) map.addImage(id, img, { pixelRatio: 2 });
      });
      for (const id of ["clusters", "stations", "favs", "sel"]) map.addSource(id, { type: "geojson", data: fc([]) });
      const size = ["interpolate", ["linear"], ["zoom"], 6, 0.6, 11, 0.85, 14, 1] as unknown as number;
      map.addLayer({ id: "clusters", type: "symbol", source: "clusters", layout: { "icon-image": ["concat", "cluster:", ["to-string", ["get", "n"]]], "icon-allow-overlap": true, "icon-ignore-placement": true } });
      map.addLayer({ id: "stations", type: "symbol", source: "stations", layout: { "icon-image": ["concat", "fuel:", ["get", "brand"]], "icon-size": size, "icon-allow-overlap": ["step", ["zoom"], false, 11, true], "icon-padding": 0, "symbol-sort-key": ["get", "rank"] } });
      map.addLayer({ id: "sel", type: "circle", source: "sel", paint: { "circle-radius": 26, "circle-color": "#00ff9d", "circle-opacity": 0.35, "circle-stroke-color": "#000", "circle-stroke-width": 2.5 } });
      map.addLayer({ id: "favs", type: "symbol", source: "favs", layout: { "icon-image": ["concat", "fav:", ["get", "brand"]], "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.6, 9, 0.85, 13, 1.05], "icon-allow-overlap": true, "icon-ignore-placement": true } });
      map.on("click", (e) => {
        if (cb.current.picking) { cb.current.onPick(e.lngLat.lat, e.lngLat.lng); return; }
        const box: [[number, number], [number, number]] = [[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]];
        const hit = map.queryRenderedFeatures(box, { layers: ["favs", "stations"] })[0];
        if (hit) { cb.current.onSelect(JSON.parse(String(hit.properties.json)) as FuelFav); return; }
        const c = map.queryRenderedFeatures(box, { layers: ["clusters"] })[0];
        if (c) { map.easeTo({ center: (c.geometry as GeoJSON.Point).coordinates as [number, number], zoom: map.getZoom() + 2 }); return; }
        cb.current.onSelect(null);
      });
      for (const id of ["clusters", "stations", "favs"]) {
        map.on("mouseenter", id, () => { if (!cb.current.picking) map.getCanvas().style.cursor = "pointer"; });
        map.on("mouseleave", id, () => { if (!cb.current.picking) map.getCanvas().style.cursor = ""; });
      }
      map.on("moveend", sync);
      setReady(true);
      sync();
    });
    return () => { map.remove(); mapRef.current = null; };
  }, []);

  // a látható terület kútjai
  const favKey = favs.map((f) => f.id).join("|");
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !view) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setState("loading");
      try {
        const q = new URLSearchParams();
        for (const b of brands) q.append("brand", b);
        if (mask) q.set("mask", String(mask));
        const r = await fetch(`/api/stations?bbox=${view}&${q}`, { signal: ctrl.signal });
        if (!r.ok) throw new Error("stations");
        const j = (await r.json()) as { points: Omit<FuelFav, "id">[]; clusters: [number, number, number][]; total: number };
        const mine = new Set(favKey.split("|"));
        (map.getSource("clusters") as GeoJSONSource | undefined)?.setData(fc(j.clusters.map(([lat, lon, n]) => pt(lon, lat, { n }))));
        (map.getSource("stations") as GeoJSONSource | undefined)?.setData(fc(j.points.map((p) => ({ ...p, id: stationId(p.lat, p.lon) })).filter((p) => !mine.has(p.id))
          .map((p) => pt(p.lon, p.lat, { brand: p.brand, rank: (p.brand ? 0 : 2) - (p.flags & FUEL_FLAGS.hgv ? 1 : 0), json: JSON.stringify(p) }))));
        onCount(j.total);
        setState("");
      } catch (e) {
        if ((e as Error).name !== "AbortError") { setState("error"); onCount(null); }
      }
    }, 180);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [ready, view, brands, mask, favKey, retry, onCount]);

  useEffect(() => {
    if (!ready) return;
    (mapRef.current?.getSource("favs") as GeoJSONSource | undefined)?.setData(fc(favs.map((f) => pt(f.lon, f.lat, { brand: f.brand, json: JSON.stringify(f) }))));
  }, [favs, ready]);
  useEffect(() => {
    if (!ready) return;
    (mapRef.current?.getSource("sel") as GeoJSONSource | undefined)?.setData(fc(selected ? [pt(selected.lon, selected.lat, {})] : []));
  }, [selected, ready]);
  useEffect(() => {
    if (ready && focus) mapRef.current?.flyTo({ center: [focus.lon, focus.lat], zoom: focus.zoom ?? 13, duration: 900 });
  }, [focus, ready]);
  // első megnyitás: ha van mentett kút, azokra áll a térkép
  const fitted = useRef(false);
  useEffect(() => {
    if (!ready || fitted.current) return;
    fitted.current = true;
    if (!favs.length) return;
    const b = new maplibregl.LngLatBounds();
    favs.forEach((f) => b.extend([f.lon, f.lat]));
    mapRef.current?.fitBounds(b, { padding: 70, maxZoom: 9, duration: 0 });
  }, [ready, favs]);
  useEffect(() => { if (ready && mapRef.current) mapRef.current.getCanvas().style.cursor = picking ? "crosshair" : ""; }, [picking, ready]);

  return (
    <div className="absolute inset-0">
      <div ref={el} className="h-full w-full" role="application" aria-label="Európai benzinkút-térkép" />
      {state === "loading" && <span className="absolute left-3 top-3 z-10 flex items-center gap-2 border-2 border-black bg-white px-2.5 py-1.5 text-[11.5px] font-bold"><span className="spinner-ink" /> Kutak betöltése…</span>}
      {state === "error" && <button onClick={() => { setState(""); setRetry((n) => n + 1); }} className="absolute left-3 top-3 z-10 border-2 border-red-600 bg-white px-2.5 py-1.5 text-[11.5px] font-bold text-red-700">A kutak nem tölthetők be. Próbáld újra ↻</button>}
    </div>
  );
}
