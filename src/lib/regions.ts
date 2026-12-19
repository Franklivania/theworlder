import { feature, mesh } from "topojson-client";
import { geoContains } from "d3-geo";
import type { Topology, GeometryCollection } from "topojson-specification";

/** States / provinces / regions of one country (Natural Earth admin-1), loaded when you land there. */
export interface Region {
  name: string;
  type: string;
  lat: number;
  lon: number;
  geo: GeoJSON.Feature;
}
export interface RegionSet {
  cc: string;
  regions: Region[];
  lines: number[][][]; // inner borders between regions, [lon, lat] polylines
}

const cache = new Map<string, Promise<RegionSet | null>>();

export function loadRegions(cc: string): Promise<RegionSet | null> {
  if (!cache.has(cc)) {
    cache.set(
      cc,
      fetch(`/regions/${cc}.json`)
        .then((r) => (r.ok ? r.json() : null))
        .then((topo: Topology | null) => {
          if (!topo) return null;
          const obj = topo.objects.regions as GeometryCollection;
          const fc = feature(topo, obj) as unknown as GeoJSON.FeatureCollection;
          const regions = fc.features.map((f) => {
            const p = (f.properties ?? {}) as { n?: string; t?: string; la?: number; lo?: number };
            return { name: p.n ?? "", type: p.t ?? "", lat: p.la ?? 0, lon: p.lo ?? 0, geo: f };
          });
          // only the borders shared by two regions: the country outline is drawn already
          const inner = mesh(topo, obj, (a, b) => a !== b);
          return { cc, regions, lines: inner.coordinates as number[][][] };
        })
        .catch(() => null),
    );
  }
  return cache.get(cc)!;
}

export function regionAt(set: RegionSet | null, lat: number, lon: number): Region | null {
  if (!set) return null;
  for (const r of set.regions) if (geoContains(r.geo, [lon, lat])) return r;
  return null;
}

/** The biggest town inside a region (rows are [name, lat, lon, pop, rank]). */
export function hubOf(r: Region, rows: [string, number, number, number, number][]) {
  let best: [string, number, number, number, number] | null = null;
  for (const c of rows) if ((!best || c[3] > best[3]) && geoContains(r.geo, [c[2], c[1]])) best = c;
  return best;
}
