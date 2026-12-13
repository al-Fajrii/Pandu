import type { Polygon } from 'geojson';
import hazardZonesMockJson from '../mocks/magma/hazard-zones.json' with { type: 'json' };
import {
  getActiveZones,
  validateHazardZonePayload,
  validatePolygonGeometry,
  type ActiveZonesResult,
  type HazardKind,
  type ValidatedHazardZoneRecord,
} from '../src/features/hazard-map/server';
import { AppHttpError, fail } from '../src/shared/lib/http';
import { requireRole, type ServerRole } from './_lib/auth';
import { dbQuery, hasDatabase } from './_lib/db';
import {
  assertSameOrigin,
  handleApiError,
  jsonResponse,
  parseJsonBody,
} from './routes/_http';

type ZoneLevel = 'AMAN' | 'RAWAN' | 'BAHAYA';

export interface HazardZonesHandlerDeps {
  now?: () => Date;
  loadRecords?: () => Promise<{
    records: ValidatedHazardZoneRecord[];
    fromDatabase: boolean;
  }>;
  requireSarActor?: (request: Request) => Promise<{ id: string; role: ServerRole }>;
  saveRecord?: (
    record: ValidatedHazardZoneRecord,
    actorId: string
  ) => Promise<ValidatedHazardZoneRecord>;
}

interface BBox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

interface HazardZoneRow {
  id: string;
  name: string;
  hazard: string;
  level: string;
  geometry: unknown;
  source: string;
  source_ref: string | null;
  source_note: string | null;
  source_updated_at: string | Date;
  is_active: boolean;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isHazardKind(value: unknown): value is HazardKind {
  return value === 'VOLCANIC' || value === 'LANDSLIDE';
}

function isZoneLevel(value: unknown): value is ZoneLevel {
  return value === 'AMAN' || value === 'RAWAN' || value === 'BAHAYA';
}

function parseGeometry(raw: unknown): Polygon | null {
  let candidate = raw;
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      return null;
    }
  }
  if (
    typeof candidate === 'object' &&
    candidate !== null &&
    'type' in candidate &&
    (candidate as { type: unknown }).type === 'Feature' &&
    'geometry' in candidate
  ) {
    candidate = (candidate as { geometry: unknown }).geometry;
  }
  return validatePolygonGeometry(candidate);
}

function toIsoTimestamp(value: string | Date): string {
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function mapRowToRecord(row: HazardZoneRow): ValidatedHazardZoneRecord | null {
  if (
    !isHazardKind(row.hazard) ||
    !isZoneLevel(row.level) ||
    (row.source !== 'MAGMA' && row.source !== 'MANUAL') ||
    typeof row.name !== 'string' ||
    row.name.trim().length === 0
  ) {
    return null;
  }

  const geometry = parseGeometry(row.geometry);
  if (!geometry) return null;

  if (row.source === 'MANUAL' && !row.source_note) return null;

  return {
    id: row.id,
    name: row.name,
    hazard: row.hazard,
    level: row.level,
    geometry,
    source: row.source,
    sourceRef: row.source_ref ?? undefined,
    sourceNote: row.source_note ?? undefined,
    sourceUpdatedAt: toIsoTimestamp(row.source_updated_at),
    isActive: row.is_active,
  };
}

function loadHazardZoneRecordsFromFixture(): ValidatedHazardZoneRecord[] {
  const records = validateHazardZonePayload(hazardZonesMockJson);
  if (!records) {
    throw new AppHttpError(502, 'UPSTREAM_ERROR', 'Data zona bahaya simulasi tidak valid.');
  }
  return records;
}

async function loadHazardZoneRecordsFromDatabase(): Promise<{
  records: ValidatedHazardZoneRecord[];
  fromDatabase: true;
}> {
  const rows = await dbQuery<HazardZoneRow>(
    `SELECT id, name, hazard, level, geometry, source, source_ref, source_note,
            source_updated_at, is_active
       FROM hazard_zones
      WHERE is_active = true
      ORDER BY source_updated_at DESC`
  );

  const records = rows
    .map(mapRowToRecord)
    .filter((record: ValidatedHazardZoneRecord | null): record is ValidatedHazardZoneRecord => record !== null);

  return { records, fromDatabase: true };
}

async function loadHazardZoneRecords(): Promise<{
  records: ValidatedHazardZoneRecord[];
  fromDatabase: boolean;
}> {
  if (hasDatabase()) {
    try {
      const result = await loadHazardZoneRecordsFromDatabase();
      if (result.records.length > 0) return result;
      // Fresh database: keep the demo usable with the validated simulation fixture.
    } catch {
      // Fall through to the fixture so GET remains available when Neon is unreachable.
    }
  }

  return {
    records: loadHazardZoneRecordsFromFixture(),
    fromDatabase: false,
  };
}

async function insertHazardZoneRecord(
  record: ValidatedHazardZoneRecord,
  actorId: string
): Promise<ValidatedHazardZoneRecord> {
  if (!hasDatabase()) {
    throw new AppHttpError(
      503,
      'UPSTREAM_ERROR',
      'Database zona bahaya belum dikonfigurasi (DATABASE_URL).'
    );
  }

  const createdBy = UUID_PATTERN.test(actorId) ? actorId : null;

  try {
    const rows = await dbQuery<HazardZoneRow>(
      `INSERT INTO hazard_zones
         (name, hazard, level, geometry, source, source_ref, source_note,
          source_updated_at, is_active, created_by)
       VALUES
         ($1, $2::hazard_type, $3::zone_level, $4::jsonb, $5::data_source,
          $6, $7, $8, true, $9)
       RETURNING id, name, hazard, level, geometry, source, source_ref, source_note,
                 source_updated_at, is_active`,
      [
        record.name,
        record.hazard,
        record.level,
        JSON.stringify(record.geometry),
        record.source,
        record.sourceRef ?? null,
        record.sourceNote ?? null,
        record.sourceUpdatedAt,
        createdBy,
      ]
    );

    const saved = rows[0] ? mapRowToRecord(rows[0]) : null;
    if (!saved) {
      throw new AppHttpError(502, 'UPSTREAM_ERROR', 'Gagal membaca zona yang baru disimpan.');
    }
    return saved;
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err) {
      const code = (err as { code?: unknown }).code;
      if (code === '23505') {
        throw new AppHttpError(
          409,
          'CONFLICT',
          'Zona dengan sumber dan referensi yang sama sudah ada.'
        );
      }
    }
    throw err;
  }
}

function parseBBoxParam(value: string | null): BBox | null {
  if (value === null || value.trim() === '') return null;

  const parts = value.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Parameter bbox tidak valid.');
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
    throw new AppHttpError(400, 'BAD_REQUEST', 'Parameter bbox tidak valid.');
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
  return (
    a.minLng <= b.maxLng &&
    a.maxLng >= b.minLng &&
    a.minLat <= b.maxLat &&
    a.maxLat >= b.minLat
  );
}

function parseManualZoneBody(raw: unknown): {
  name: string;
  hazard: HazardKind;
  level: ZoneLevel;
  geometry: Polygon;
  sourceNote: string;
  sourceRef?: string;
} {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Body zona bahaya tidak valid.');
  }

  const body = raw as Record<string, unknown>;

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 3 || name.length > 160) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Nama zona harus antara 3 hingga 160 karakter.');
  }

  if (!isHazardKind(body.hazard)) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Jenis bahaya harus VOLCANIC atau LANDSLIDE.');
  }

  if (!isZoneLevel(body.level)) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Level zona harus AMAN, RAWAN, atau BAHAYA.');
  }

  const sourceNote = typeof body.sourceNote === 'string' ? body.sourceNote.trim() : '';
  if (sourceNote.length === 0 || sourceNote.length > 500) {
    throw new AppHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Catatan sumber resmi (sourceNote) wajib diisi untuk zona manual.'
    );
  }

  if (body.source !== undefined && body.source !== 'MANUAL') {
    throw new AppHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Zona baru dari endpoint ini harus bersumber MANUAL.'
    );
  }

  const geometry = parseGeometry(body.geometry ?? body.geoJsonText);
  if (!geometry) {
    throw new AppHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'GeoJSON harus berupa Polygon tertutup dengan koordinat sah dan maksimal 2000 titik.'
    );
  }

  const sourceRef =
    typeof body.sourceRef === 'string' && body.sourceRef.trim().length > 0
      ? body.sourceRef.trim()
      : undefined;

  return { name, hazard: body.hazard, level: body.level, geometry, sourceNote, sourceRef };
}

/**
 * GET /api/hazard-zones (public, optional bbox=minLng,minLat,maxLng,maxLat)
 *
 * Reads active zones from PostgreSQL Neon through `dbQuery` when DATABASE_URL is
 * configured, otherwise falls back to the validated simulation fixture.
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

      const { records, fromDatabase } = await (
        deps?.loadRecords ?? loadHazardZoneRecords
      )();
      const filtered = bbox
        ? records.filter((record) => boundsOverlap(polygonBounds(record.geometry), bbox))
        : records;

      const now = deps?.now ? deps.now() : new Date();
      const result: ActiveZonesResult = getActiveZones({
        now,
        records: filtered,
        useMock: !fromDatabase,
      });

      return jsonResponse(result, 200);
    } catch (err) {
      return handleApiError(err);
    }
  };
}

/** POST /api/hazard-zones (SAR only) */
export function createHazardZoneCreateHandler(deps?: HazardZonesHandlerDeps) {
  return async function handleCreate(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return jsonResponse(
        fail('BAD_REQUEST', 'Gunakan metode POST untuk menambah zona bahaya.'),
        405
      );
    }
    return handlePost(request, deps);
  };
}

async function handlePost(
  request: Request,
  deps?: HazardZonesHandlerDeps
): Promise<Response> {
  try {
    assertSameOrigin(request);

    const authenticate =
      deps?.requireSarActor ?? ((req: Request) => requireRole(req, 'SAR'));
    const actor = await authenticate(request);

    if (actor.role !== 'SAR') {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Hanya petugas SAR terverifikasi yang dapat menambah zona bahaya.'
      );
    }

    const body = await parseJsonBody(request);
    const input = parseManualZoneBody(body);
    const now = deps?.now ? deps.now() : new Date();

    const record: ValidatedHazardZoneRecord = {
      id: `manual-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
      name: input.name,
      hazard: input.hazard,
      level: input.level,
      geometry: input.geometry,
      source: 'MANUAL',
      sourceRef: input.sourceRef,
      sourceNote: input.sourceNote,
      sourceUpdatedAt: now.toISOString(),
      isActive: true,
    };

    const saveRecord = deps?.saveRecord ?? insertHazardZoneRecord;
    const saved = await saveRecord(record, actor.id);

    return jsonResponse({ data: saved, serverTime: now.toISOString() }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

export const GET = createHazardZonesHandler();
export const POST = createHazardZoneCreateHandler();
