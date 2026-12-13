import { ServerHttpError, dbQuery } from './_lib/db.mjs';
import {
  assertSameOrigin,
  checkServerRateLimit,
  handleServerApiError,
  jsonResponse,
  parseJsonBody,
  requireRole,
} from './_lib/auth.mjs';
import type {
  CreateReportPayload,
  FieldReport,
  PatchReportPayload,
  RoadStatus,
  ValidHours,
} from '../src/features/field-reports/types';

const VALID_STATUSES = new Set<RoadStatus>(['CLEAR', 'LIMITED', 'BLOCKED']);
const VALID_HOURS = new Set<ValidHours>([1, 3, 6, 12]);
const ALLOWED_CREATE_KEYS = new Set([
  'status',
  'lat',
  'lng',
  'radiusM',
  'note',
  'validHours',
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface FieldReportBBox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface FieldReportActor {
  id: string;
  role: 'PUBLIC' | 'SAR';
}

export interface FieldReportsStore {
  listActive(now: Date, bbox?: FieldReportBBox | null): Promise<FieldReport[]>;
  create(
    authorId: string,
    payload: CreateReportPayload,
    now: Date
  ): Promise<FieldReport>;
  resolve(id: string, now: Date): Promise<FieldReport | null>;
  extend(id: string, validHours: ValidHours, now: Date): Promise<FieldReport | null>;
}

export interface FieldReportsHandlerDeps {
  now?: () => Date;
  store?: FieldReportsStore;
  requireSarActor?: (request: Request) => Promise<FieldReportActor>;
  checkRateLimit?: (
    key: string,
    limit: number,
    windowMs: number,
    nowMs: number
  ) => Promise<void>;
}

interface FieldReportRow {
  id: string;
  status: RoadStatus;
  lat: number;
  lng: number;
  radius_m: number;
  note: string;
  created_at: string | Date;
  valid_until: string | Date;
  resolved_at: string | Date | null;
}

function toIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapRow(row: FieldReportRow): FieldReport {
  return {
    id: row.id,
    status: row.status,
    lat: Number(row.lat),
    lng: Number(row.lng),
    radiusM: Number(row.radius_m),
    note: row.note,
    createdAt: toIso(row.created_at),
    validUntil: toIso(row.valid_until),
    resolvedAt: row.resolved_at ? toIso(row.resolved_at) : undefined,
  };
}

const postgresFieldReportsStore: FieldReportsStore = {
  async listActive(now, bbox) {
    if (bbox) {
      const res = await dbQuery(
        `SELECT id, status, lat, lng, radius_m, note, created_at, valid_until, resolved_at
         FROM field_reports
         WHERE resolved_at IS NULL
           AND valid_until > $1
           AND lng BETWEEN $2 AND $4
           AND lat BETWEEN $3 AND $5
         ORDER BY created_at DESC
         LIMIT 200`,
        [now, bbox.minLng, bbox.minLat, bbox.maxLng, bbox.maxLat]
      );
      return (res.rows as FieldReportRow[]).map(mapRow);
    }

    const res = await dbQuery(
      `SELECT id, status, lat, lng, radius_m, note, created_at, valid_until, resolved_at
       FROM field_reports
       WHERE resolved_at IS NULL
         AND valid_until > $1
       ORDER BY created_at DESC
       LIMIT 200`,
      [now]
    );
    return (res.rows as FieldReportRow[]).map(mapRow);
  },

  async create(authorId, payload, now) {
    const validUntil = new Date(now.getTime() + payload.validHours * 60 * 60 * 1000);
    const res = await dbQuery(
      `INSERT INTO field_reports (author_id, status, lat, lng, radius_m, note, created_at, valid_until)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, status, lat, lng, radius_m, note, created_at, valid_until, resolved_at`,
      [
        authorId,
        payload.status,
        payload.lat,
        payload.lng,
        payload.radiusM,
        payload.note,
        now,
        validUntil,
      ]
    );
    return mapRow(res.rows[0] as FieldReportRow);
  },

  async resolve(id, now) {
    const res = await dbQuery(
      `UPDATE field_reports
       SET resolved_at = $1
       WHERE id = $2
         AND resolved_at IS NULL
       RETURNING id, status, lat, lng, radius_m, note, created_at, valid_until, resolved_at`,
      [now, id]
    );
    const row = res.rows[0] as FieldReportRow | undefined;
    return row ? mapRow(row) : null;
  },

  async extend(id, validHours, now) {
    const res = await dbQuery(
      `UPDATE field_reports
       SET valid_until = GREATEST(valid_until, $1::timestamptz) + ($2 * interval '1 hour')
       WHERE id = $3
         AND resolved_at IS NULL
       RETURNING id, status, lat, lng, radius_m, note, created_at, valid_until, resolved_at`,
      [now, validHours, id]
    );
    const row = res.rows[0] as FieldReportRow | undefined;
    return row ? mapRow(row) : null;
  },
};

function parseBBoxParam(value: string | null): FieldReportBBox | null {
  if (value === null || value.trim() === '') return null;
  const parts = value.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Parameter bbox tidak valid.');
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
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Parameter bbox di luar rentang koordinat.');
  }
  return { minLng, minLat, maxLng, maxLat };
}

function parseCreateBody(raw: unknown): CreateReportPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Body JSON laporan wajib berupa objek.');
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_CREATE_KEYS.has(key)) {
      throw new ServerHttpError(400, 'BAD_REQUEST', `Field tidak diizinkan: ${key}.`);
    }
  }

  const status = obj.status;
  if (typeof status !== 'string' || !VALID_STATUSES.has(status as RoadStatus)) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Status jalan tidak valid.');
  }

  const lat = obj.lat;
  const lng = obj.lng;
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Koordinat lat/lng di luar rentang valid.');
  }

  const radiusM = obj.radiusM;
  if (
    typeof radiusM !== 'number' ||
    !Number.isInteger(radiusM) ||
    radiusM < 20 ||
    radiusM > 2000
  ) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Radius harus bilangan bulat 20 sampai 2000 meter.');
  }

  const note = typeof obj.note === 'string' ? obj.note.trim() : '';
  if (note.length < 1 || note.length > 280) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Catatan harus 1 sampai 280 karakter.');
  }

  const validHours = obj.validHours;
  if (typeof validHours !== 'number' || !VALID_HOURS.has(validHours as ValidHours)) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Durasi berlaku harus 1, 3, 6, atau 12 jam.');
  }

  return {
    status: status as RoadStatus,
    lat,
    lng,
    radiusM,
    note,
    validHours: validHours as ValidHours,
  };
}

function parsePatchBody(raw: unknown): PatchReportPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Body JSON pembaruan wajib berupa objek.');
  }
  const obj = raw as Record<string, unknown>;
  const keys = Object.keys(obj);

  if (obj.action === 'RESOLVE') {
    if (keys.length !== 1) {
      throw new ServerHttpError(400, 'BAD_REQUEST', 'Field tambahan tidak diizinkan untuk RESOLVE.');
    }
    return { action: 'RESOLVE' };
  }

  if (obj.action === 'EXTEND') {
    if (keys.length !== 2 || !keys.includes('validHours')) {
      throw new ServerHttpError(400, 'BAD_REQUEST', 'Aksi EXTEND hanya menerima action dan validHours.');
    }
    const validHours = obj.validHours;
    if (typeof validHours !== 'number' || !VALID_HOURS.has(validHours as ValidHours)) {
      throw new ServerHttpError(400, 'BAD_REQUEST', 'Durasi perpanjangan harus 1, 3, 6, atau 12 jam.');
    }
    return { action: 'EXTEND', validHours: validHours as ValidHours };
  }

  throw new ServerHttpError(400, 'BAD_REQUEST', 'Aksi pembaruan laporan tidak valid.');
}

function extractReportId(request: Request): string {
  const url = new URL(request.url);
  const fromQuery = url.searchParams.get('id')?.trim();
  if (fromQuery) {
    if (!UUID_PATTERN.test(fromQuery)) {
      throw new ServerHttpError(400, 'BAD_REQUEST', 'ID laporan tidak valid.');
    }
    return fromQuery;
  }

  const segments = url.pathname.replace(/\/+$/, '').split('/');
  const last = segments[segments.length - 1] ?? '';
  if (last && last !== 'field-reports') {
    if (!UUID_PATTERN.test(last)) {
      throw new ServerHttpError(400, 'BAD_REQUEST', 'ID laporan tidak valid.');
    }
    return last;
  }

  throw new ServerHttpError(400, 'BAD_REQUEST', 'ID laporan wajib disertakan.');
}

export function createFieldReportsHandlers(deps?: FieldReportsHandlerDeps) {
  const getNow = deps?.now ?? (() => new Date());
  const store = deps?.store ?? postgresFieldReportsStore;
  const requireSarActor =
    deps?.requireSarActor ??
    ((request: Request) => requireRole(request, 'SAR') as Promise<FieldReportActor>);
  const checkRateLimit = deps?.checkRateLimit ?? checkServerRateLimit;

  async function handleGet(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      const bbox = parseBBoxParam(url.searchParams.get('bbox'));
      const now = getNow();
      const reports = await store.listActive(now, bbox);
      return jsonResponse({ data: reports, serverTime: now.toISOString() }, 200);
    } catch (err) {
      return handleServerApiError(err);
    }
  }

  async function handlePost(request: Request): Promise<Response> {
    try {
      assertSameOrigin(request);
      const actor = await requireSarActor(request);
      if (actor.role !== 'SAR') {
        throw new ServerHttpError(
          403,
          'FORBIDDEN',
          'Aksi ini hanya dapat dilakukan oleh petugas SAR terverifikasi.'
        );
      }

      const now = getNow();
      await checkRateLimit(`field-reports:create:${actor.id}`, 20, 60_000, now.getTime());

      const body = await parseJsonBody(request);
      const payload = parseCreateBody(body);
      const created = await store.create(actor.id, payload, now);

      return jsonResponse({ data: created, serverTime: now.toISOString() }, 201);
    } catch (err) {
      return handleServerApiError(err);
    }
  }

  async function handlePatch(request: Request): Promise<Response> {
    try {
      assertSameOrigin(request);
      const actor = await requireSarActor(request);
      if (actor.role !== 'SAR') {
        throw new ServerHttpError(
          403,
          'FORBIDDEN',
          'Aksi ini hanya dapat dilakukan oleh petugas SAR terverifikasi.'
        );
      }

      const id = extractReportId(request);
      const body = await parseJsonBody(request);
      const payload = parsePatchBody(body);
      const now = getNow();

      const updated =
        payload.action === 'RESOLVE'
          ? await store.resolve(id, now)
          : await store.extend(id, payload.validHours, now);

      if (!updated) {
        throw new ServerHttpError(404, 'NOT_FOUND', 'Laporan tidak ditemukan atau sudah selesai.');
      }

      return jsonResponse({ data: updated, serverTime: now.toISOString() }, 200);
    } catch (err) {
      return handleServerApiError(err);
    }
  }

  return { handleGet, handlePost, handlePatch };
}

const defaultHandlers = createFieldReportsHandlers();

export async function GET(request: Request): Promise<Response> {
  return defaultHandlers.handleGet(request);
}

export async function POST(request: Request): Promise<Response> {
  return defaultHandlers.handlePost(request);
}

export async function PATCH(request: Request): Promise<Response> {
  return defaultHandlers.handlePatch(request);
}
