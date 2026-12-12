import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Polygon } from 'geojson';
import {
  getActiveZones,
  validateHazardZonePayload,
  type ActiveZonesResult,
  type ValidatedHazardZoneRecord,
} from '../src/features/hazard-map/server.ts';
import { AppHttpError, fail } from '../src/shared/lib/http.ts';
import { handleApiError, jsonResponse } from './routes/_http.ts';

export interface HazardZonesHandlerDeps {
  now?: () => Date;
  loadRecords?: () => Promise<ValidatedHazardZoneRecord[]>;
}

interface BBox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

/**
 * Sumber zona default: fixture simulasi tervalidasi (TDD 5.2).
 * Zona MAGMA resmi tidak tersedia sebagai poligon, sehingga hanya zona manual
 * dan simulasi yang disajikan, dengan penanda `isSimulated` agar tidak menyesatkan.
 */
async function loadHazardZoneRecordsFromFixture(): Promise<ValidatedHazardZoneRecord[]> {
  const filePath = path.resolve(process.cwd(), 'mocks/magma/hazard-zones.json');
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    throw new AppHttpError(502, 'UPSTREAM_ERROR', 'Data zona bahaya belum tersedia.');
  }

  const records = validateHazardZonePayload(parsed);
  if (!records) {
    throw new AppHttpError(502, 'UPSTREAM_ERROR', 'Data zona bahaya tidak valid.');
  }
  return records;
}

function parseBBoxParam(value: string | null): BBox | null {
  if (value === null || value.trim() === '') return null;

  const parts = value.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    throw new AppHttpError(400, 'INVALID_BBOX', 'Parameter bbox tidak valid.');
  }

  const [minLng, minLat, maxLng, maxLat] = parts;
  if (
    minLng < -180 ||
    maxLng > 180 ||
    minLat < -90 ||
    maxLat > 90 ||
    minLng >= maxLng ||
    minLat >= maxLat
  ) {
    throw new AppHttpError(400, 'INVALID_BBOX', 'Parameter bbox tidak valid.');
  }

  return { minLng, minLat, maxLng, maxLat };
}

function polygonBounds(geometry: Polygon): BBox {
  let minLng = Number.POSITIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;

  for (const ring of geometry.coordinates) {
    for (const position of ring) {
      const lng = position[0];
      const lat = position[1];
      if (lng < minLng) minLng = lng;
      if (lat < minLat) minLat = lat;
      if (lng > maxLng) maxLng = lng;
      if (lat > maxLat) maxLat = lat;
    }
  }

  return { minLng, minLat, maxLng, maxLat };
}

function boundsOverlap(a: BBox, b: BBox): boolean {
  return a.minLng <= b.maxLng && a.maxLng >= b.minLng && a.minLat <= b.maxLat && a.maxLat >= b.minLat;
}

/**
 * GET /api/hazard-zones (public, optional bbox=minLng,minLat,maxLng,maxLat)
 */
export function createHazardZonesHandler(deps?: HazardZonesHandlerDeps) {
  return async function handleGet(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return jsonResponse(
        fail('BAD_REQUEST', 'Gunakan metode GET untuk daftar zona bahaya.'),
        405
      );
    }

    try {
      const url = new URL(request.url);
      const bbox = parseBBoxParam(url.searchParams.get('bbox'));

      const records = await (deps?.loadRecords ?? loadHazardZoneRecordsFromFixture)();
      const filtered = bbox
        ? records.filter((record) => boundsOverlap(polygonBounds(record.geometry), bbox))
        : records;

      const now = deps?.now ? deps.now() : new Date();
      const result: ActiveZonesResult = getActiveZones({
        now,
        records: filtered,
        useMock: true,
      });

      return jsonResponse(result, 200);
    } catch (err) {
      return handleApiError(err);
    }
  };
}

export const GET = createHazardZonesHandler();
