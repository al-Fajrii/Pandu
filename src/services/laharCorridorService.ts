import * as turf from '@turf/turf';
import type { Feature, LineString } from 'geojson';
import type {
  LaharCorridorCacheRecord,
  ZoneShape,
} from '../shared/contracts/geo';
import type { HazardZoneRecord, VolcanoSummary } from '../types/tactical';
import {
  getLaharCorridorsCache,
  saveLaharCorridorsCache,
} from '../db/offlineDb';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CORRIDOR_BUFFER_KM = 0.18;
const MAX_WATERWAYS = 80;
const MIN_WATERWAY_LENGTH_KM = 0.3;
const WATERWAY_TYPES = new Set(['river', 'stream', 'canal']);

export const LAHAR_CORRIDOR_SOURCE =
  'OSM waterways + KRB III resmi (perkiraan)';
export const LAHAR_CORRIDOR_DISCLAIMER =
  'Perkiraan alur lahar dari geometri sungai OpenStreetMap yang memotong KRB III resmi. Bukan peta resmi PVMBG.';

export type LaharCorridorResult = {
  zones: ZoneShape[];
  source: 'osm' | 'cache' | 'manual' | 'unavailable';
  updatedAt: string | null;
  waterwayCount: number;
  isApproximate: boolean;
  error?: string;
};

export type FetchLaharCorridorsInput = {
  volcano: VolcanoSummary;
  krbZones: readonly ZoneShape[];
  isOffline: boolean;
  now?: Date;
  fetchImpl?: typeof fetch;
};

export type OverpassWay = {
  type?: string;
  id?: number | string;
  tags?: Record<string, string | undefined>;
  geometry?: Array<{ lat?: number; lon?: number }>;
};

export type OverpassResponse = {
  elements?: OverpassWay[];
};

export type LaharWay = {
  id: string;
  waterway: string;
  name?: string;
  line: Feature<LineString>;
};

function unavailable(error: string): LaharCorridorResult {
  return {
    zones: [],
    source: 'unavailable',
    updatedAt: null,
    waterwayCount: 0,
    isApproximate: true,
    error,
  };
}

function getDangerZones(zones: readonly ZoneShape[]): ZoneShape[] {
  return zones.filter((zone) => zone.level === 'BAHAYA' && zone.kind !== 'lahar');
}

function collectMaxDangerDistanceKm(
  center: [number, number],
  zones: readonly ZoneShape[]
): number {
  const centerPoint = turf.point(center);
  let maxKm = 0;

  for (const zone of zones) {
    if (zone.level !== 'BAHAYA') continue;
    for (const ring of zone.geometry.coordinates) {
      for (const position of ring) {
        const distanceKm = turf.distance(centerPoint, turf.point(position), {
          units: 'kilometers',
        });
        if (distanceKm > maxKm) maxKm = distanceKm;
      }
    }
  }

  return maxKm;
}

export function getLaharSearchRadiusKm(
  center: [number, number],
  zones: readonly ZoneShape[]
): number {
  const maxDangerKm = collectMaxDangerDistanceKm(center, getDangerZones(zones));
  return Math.min(25, Math.max(8, Math.ceil(maxDangerKm + 5)));
}

export function buildOverpassQuery(
  center: [number, number],
  radiusKm: number
): string {
  const lat = center[1].toFixed(5);
  const lng = center[0].toFixed(5);
  const radiusM = Math.round(radiusKm * 1000);
  return `[out:json][timeout:20];way(around:${radiusM},${lat},${lng})["waterway"~"^(river|stream|canal)$"];out tags geom;`;
}

export function parseOverpassWaterways(raw: unknown): LaharWay[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const elements = (raw as OverpassResponse).elements;
  if (!Array.isArray(elements)) return [];

  const ways: LaharWay[] = [];

  for (const element of elements) {
    if (!element || element.type !== 'way') continue;
    if (!Array.isArray(element.geometry) || element.geometry.length < 2) {
      continue;
    }

    const waterway = element.tags?.waterway?.trim().toLowerCase();
    if (!waterway || !WATERWAY_TYPES.has(waterway)) continue;

    const coordinates: Array<[number, number]> = [];
    for (const point of element.geometry) {
      if (
        !point ||
        !Number.isFinite(point.lat) ||
        !Number.isFinite(point.lon)
      ) {
        continue;
      }
      coordinates.push([Number(point.lon), Number(point.lat)]);
    }
    if (coordinates.length < 2) continue;

    const id = String(element.id ?? `${waterway}-${coordinates[0].join(',')}`);
    const name = element.tags?.name?.trim() || undefined;
    ways.push({
      id,
      waterway,
      name,
      line: turf.lineString(coordinates, {
        id,
        name,
        waterway,
      }),
    });
  }

  return ways;
}

export function buildLaharCorridorZones(input: {
  volcano: Pick<VolcanoSummary, 'code' | 'name' | 'coordinates'>;
  ways: readonly LaharWay[];
  krbZones: readonly ZoneShape[];
}): { zones: ZoneShape[]; selectedWayCount: number } {
  const dangerZones = getDangerZones(input.krbZones);
  if (dangerZones.length === 0) {
    return { zones: [], selectedWayCount: 0 };
  }

  const candidates = input.ways
    .map((way) => ({
      way,
      lengthKm: turf.length(way.line, { units: 'kilometers' }),
      intersectsKrb: dangerZones.some((zone) => {
        try {
          return turf.booleanIntersects(way.line, zone.geometry);
        } catch {
          return false;
        }
      }),
    }))
    .filter(
      (candidate) =>
        candidate.lengthKm >= MIN_WATERWAY_LENGTH_KM &&
        candidate.intersectsKrb
    )
    .sort((a, b) => b.lengthKm - a.lengthKm)
    .slice(0, MAX_WATERWAYS);

  const zones: ZoneShape[] = [];

  for (const { way } of candidates) {
    let buffered: ReturnType<typeof turf.buffer>;
    try {
      buffered = turf.buffer(way.line, CORRIDOR_BUFFER_KM, {
        units: 'kilometers',
        steps: 8,
      });
    } catch {
      continue;
    }

    if (!buffered) continue;

    if (buffered.geometry.type === 'Polygon') {
      zones.push({
        id: `lahar-osm-${input.volcano.code}-${way.id}-0`,
        level: 'RAWAN',
        kind: 'lahar',
        label: way.name
          ? `Alur lahar perkiraan ${way.name}`
          : `Alur lahar perkiraan ${input.volcano.name}`,
        geometry: buffered.geometry,
      });
      continue;
    }

    buffered.geometry.coordinates.forEach((polygonCoords, index) => {
      zones.push({
        id: `lahar-osm-${input.volcano.code}-${way.id}-${index}`,
        level: 'RAWAN',
        kind: 'lahar',
        label: way.name
          ? `Alur lahar perkiraan ${way.name}`
          : `Alur lahar perkiraan ${input.volcano.name}`,
        geometry: {
          type: 'Polygon',
          coordinates: polygonCoords,
        },
      });
    });
  }

  return { zones, selectedWayCount: candidates.length };
}

export function toLaharHazardZoneRecords(
  zones: readonly ZoneShape[],
  volcano: Pick<VolcanoSummary, 'code' | 'name'>,
  updatedAt?: string | null
): HazardZoneRecord[] {
  const timestamp = updatedAt ?? new Date().toISOString();
  return zones.map((zone, index) => ({
    id: zone.id,
    name:
      zone.label ??
      `Alur lahar perkiraan ${volcano.name} ${index + 1}`,
    type: 'lahar_corridor',
    severity: 'TINGGI',
    description: LAHAR_CORRIDOR_DISCLAIMER,
    geometry: {
      type: 'Feature',
      properties: {
        id: zone.id,
        name: zone.label ?? `Alur lahar perkiraan ${volcano.name}`,
        type: 'lahar_corridor',
      },
      geometry: zone.geometry,
    },
    updatedAt: timestamp,
    source: LAHAR_CORRIDOR_SOURCE,
  }));
}

async function fetchOverpassJson(
  query: string,
  fetchImpl: typeof fetch
): Promise<unknown> {
  let lastError: unknown = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!response.ok) {
        lastError = new Error(`HTTP ${response.status}`);
        continue;
      }
      return (await response.json()) as unknown;
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Layanan Overpass tidak merespons.');
}

export async function fetchLaharCorridorsForVolcano(
  input: FetchLaharCorridorsInput
): Promise<LaharCorridorResult> {
  const code = input.volcano.code.trim().toUpperCase();
  const now = input.now ?? new Date();

  if (code === 'MER') {
    return {
      zones: [],
      source: 'manual',
      updatedAt: null,
      waterwayCount: 0,
      isApproximate: false,
    };
  }

  const dangerZones = getDangerZones(input.krbZones);
  if (dangerZones.length === 0) {
    return unavailable(
      `Zona KRB III resmi untuk ${input.volcano.name} belum tersedia. Alur lahar perkiraan tidak dapat difilter.`
    );
  }

  let cached: LaharCorridorCacheRecord | undefined;
  try {
    cached = await getLaharCorridorsCache(code);
  } catch {
    cached = undefined;
  }
  const cachedAtMs = cached ? Date.parse(cached.updatedAt) : Number.NaN;
  const cacheIsFresh =
    Number.isFinite(cachedAtMs) &&
    now.getTime() - cachedAtMs >= 0 &&
    now.getTime() - cachedAtMs < CACHE_MAX_AGE_MS;

  if (input.isOffline) {
    if (cached && cached.zones.length > 0) {
      return {
        zones: cached.zones,
        source: 'cache',
        updatedAt: cached.updatedAt,
        waterwayCount: cached.waterwayCount,
        isApproximate: true,
      };
    }
    return unavailable(
      'Alur lahar OSM belum tersedia di cache offline. Tampilkan peringatan lahar resmi MAGMA.'
    );
  }

  if (cached && cacheIsFresh && cached.zones.length > 0) {
    return {
      zones: cached.zones,
      source: 'cache',
      updatedAt: cached.updatedAt,
      waterwayCount: cached.waterwayCount,
      isApproximate: true,
    };
  }

  try {
    const radiusKm = getLaharSearchRadiusKm(
      input.volcano.coordinates,
      dangerZones
    );
    const raw = await fetchOverpassJson(
      buildOverpassQuery(input.volcano.coordinates, radiusKm),
      input.fetchImpl ?? fetch
    );
    const ways = parseOverpassWaterways(raw);
    const built = buildLaharCorridorZones({
      volcano: input.volcano,
      ways,
      krbZones: dangerZones,
    });

    if (built.zones.length === 0) {
      if (cached && cached.zones.length > 0) {
        return {
          zones: cached.zones,
          source: 'cache',
          updatedAt: cached.updatedAt,
          waterwayCount: cached.waterwayCount,
          isApproximate: true,
          error:
            'Tidak ada sungai OSM baru yang memotong KRB III. Menampilkan cache terakhir.',
        };
      }
      return unavailable(
        `Tidak ada sungai OpenStreetMap yang memotong KRB III ${input.volcano.name}. Tetap ikuti peringatan lahar resmi MAGMA/PVMBG.`
      );
    }

    const record: LaharCorridorCacheRecord = {
      code,
      volcanoName: input.volcano.name,
      zones: built.zones,
      source: LAHAR_CORRIDOR_SOURCE,
      updatedAt: now.toISOString(),
      waterwayCount: built.selectedWayCount,
    };
    try {
      await saveLaharCorridorsCache(record);
    } catch {
      // Tetap tampilkan hasil meski cache IndexedDB tidak tersedia.
    }

    return {
      zones: built.zones,
      source: 'osm',
      updatedAt: record.updatedAt,
      waterwayCount: built.selectedWayCount,
      isApproximate: true,
    };
  } catch {
    if (cached && cached.zones.length > 0) {
      return {
        zones: cached.zones,
        source: 'cache',
        updatedAt: cached.updatedAt,
        waterwayCount: cached.waterwayCount,
        isApproximate: true,
        error:
          'Gagal memperbarui alur lahar OSM. Menampilkan cache terakhir; verifikasi dengan peta KRB resmi.',
      };
    }
    return unavailable(
      'Gagal memuat alur lahar OSM. Gunakan peta KRB resmi PVMBG dan ikuti arahan petugas.'
    );
  }
}
