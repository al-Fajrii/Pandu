import * as turf from '@turf/turf';
import {
  assertSameOrigin,
  checkServerRateLimit,
  handleServerApiError,
  jsonResponse,
  parseJsonBody,
  readClientIpKey,
  requireRole,
} from '../_lib/auth.mjs';
import { ServerHttpError, dbQuery } from '../_lib/db.mjs';

const MAX_ORIGIN_TO_ROUTE_START_M = 500;
const MAX_GEOMETRY_POINTS = 2000;
const MAX_VIA_POINTS = 2;
const SEARCH_RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;
const COORD_EPSILON = 1e-9;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function okWithNow(data, now) {
  return { data, serverTime: now.toISOString() };
}

function failPayload(code, message) {
  return { error: { code, message } };
}

export function isValidLatLng(value) {
  if (!value || typeof value !== 'object') return false;
  const { lat, lng } = value;
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function assertNoUnknownKeys(obj, allowedKeys, contextLabel) {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new ServerHttpError(
        400,
        'BAD_REQUEST',
        `Field tidak dikenal pada ${contextLabel}: ${key}`
      );
    }
  }
}

function parseStrictLatLng(value, fieldName) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ServerHttpError(422, 'UNPROCESSABLE_ENTITY', `${fieldName} tidak valid.`);
  }
  assertNoUnknownKeys(value, ['lat', 'lng'], fieldName);
  if (!isValidLatLng(value)) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      `${fieldName} harus memiliki lat (-90..90) dan lng (-180..180) yang valid.`
    );
  }
  return { lat: value.lat, lng: value.lng };
}

function parseTravelMode(value) {
  if (value !== 'driving' && value !== 'walking') {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Mode perjalanan harus driving atau walking.'
    );
  }
  return value;
}

function parseUuid(value, fieldName) {
  if (typeof value !== 'string' || !UUID_REGEX.test(value.trim())) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      `${fieldName} harus berupa UUID yang valid.`
    );
  }
  return value.trim();
}

function validateLineString(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Geometri jalur harus berupa objek GeoJSON.'
    );
  }
  assertNoUnknownKeys(value, ['type', 'coordinates', 'bbox'], 'geometri jalur');

  if (value.type !== 'LineString' || !Array.isArray(value.coordinates)) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Geometri jalur wajib bertipe LineString.'
    );
  }
  if (value.coordinates.length < 2) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'LineString rute harus memiliki minimal 2 titik koordinat.'
    );
  }
  if (value.coordinates.length > MAX_GEOMETRY_POINTS) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Jumlah titik LineString melebihi batas maksimum 2000 titik.'
    );
  }

  const normalized = [];
  for (const coord of value.coordinates) {
    if (!Array.isArray(coord) || coord.length < 2) {
      throw new ServerHttpError(
        422,
        'UNPROCESSABLE_ENTITY',
        'Koordinat LineString tidak valid.'
      );
    }
    const [lng, lat] = coord;
    if (!isValidLatLng({ lat, lng })) {
      throw new ServerHttpError(
        422,
        'UNPROCESSABLE_ENTITY',
        'Koordinat LineString berada di luar rentang WGS84.'
      );
    }
    normalized.push([lng, lat]);
  }

  return { type: 'LineString', coordinates: normalized };
}

function parseJsonColumn(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
}

function toIsoString(value) {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function coordsNearlyEqual(a, b) {
  return Math.abs(a[0] - b[0]) <= COORD_EPSILON && Math.abs(a[1] - b[1]) <= COORD_EPSILON;
}

function buildTestPositions(origin, path) {
  const raw = [[origin.lng, origin.lat], ...path.coordinates];
  const deduped = [];
  for (const pos of raw) {
    const prev = deduped[deduped.length - 1];
    if (!prev || !coordsNearlyEqual(prev, pos)) {
      deduped.push([pos[0], pos[1]]);
    }
  }
  return deduped;
}

function isPointInZone(pos, zone) {
  try {
    return turf.booleanPointInPolygon(turf.point(pos), zone.geometry);
  } catch {
    return false;
  }
}

function isPointInAnyZone(pos, zones) {
  for (const zone of zones) {
    if (isPointInZone(pos, zone)) return true;
  }
  return false;
}

function lineIntersectsAnyZone(line, zones) {
  for (const zone of zones) {
    try {
      if (turf.booleanIntersects(line, zone.geometry)) return true;
    } catch {
      // Ignore malformed geometry without loosening safety verdict
    }
  }
  return false;
}

function isLineWithinAnyReport(line, reports) {
  for (const report of reports) {
    const pt = turf.point([report.location.lng, report.location.lat]);
    const distanceM = turf.pointToLineDistance(pt, line, { units: 'meters' });
    if (distanceM <= report.radiusM) return true;
  }
  return false;
}

function splitSegmentByZoneBoundaries(start, end, zones) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= COORD_EPSILON * COORD_EPSILON) {
    return [start, end];
  }

  const segLine = turf.lineString([start, end]);
  const candidates = [
    { t: 0, pos: start },
    { t: 1, pos: end },
  ];

  for (const zone of zones) {
    const rings = zone.geometry?.coordinates;
    if (!Array.isArray(rings)) continue;
    for (const ring of rings) {
      if (!Array.isArray(ring) || ring.length < 2) continue;
      const ringLine = turf.lineString(ring);
      const intersections = turf.lineIntersect(segLine, ringLine);
      for (const feature of intersections.features) {
        const pos = feature.geometry.coordinates;
        const t = ((pos[0] - start[0]) * dx + (pos[1] - start[1]) * dy) / lenSq;
        if (t > 0 && t < 1) {
          candidates.push({ t, pos: [pos[0], pos[1]] });
        }
      }
    }
  }

  candidates.sort((a, b) => a.t - b.t);
  const ordered = [];
  for (const item of candidates) {
    const prev = ordered[ordered.length - 1];
    if (!prev || !coordsNearlyEqual(prev, item.pos)) {
      ordered.push(item.pos);
    }
  }
  return ordered;
}

function exitsOriginDangerOnceWithoutReentry(positions, originDangerZones) {
  let hasExitedOriginDanger = false;

  for (let i = 0; i < positions.length - 1; i += 1) {
    const splitPoints = splitSegmentByZoneBoundaries(
      positions[i],
      positions[i + 1],
      originDangerZones
    );

    for (let j = 0; j < splitPoints.length - 1; j += 1) {
      const a = splitPoints[j];
      const b = splitPoints[j + 1];
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

      const midInside = isPointInAnyZone(mid, originDangerZones);
      if (midInside) {
        if (hasExitedOriginDanger) return false;
      } else {
        hasExitedOriginDanger = true;
      }

      if (hasExitedOriginDanger && isPointInAnyZone(b, originDangerZones)) {
        return false;
      }
    }
  }

  return hasExitedOriginDanger;
}

export function evaluateRoute({ origin, path, zones, blocked, limited }) {
  if (!path || !Array.isArray(path.coordinates) || path.coordinates.length < 2) {
    return { usable: false, reason: 'TOO_FAR' };
  }

  const originPos = [origin.lng, origin.lat];
  const distanceToStartM = turf.distance(
    turf.point(originPos),
    turf.point(path.coordinates[0]),
    { units: 'meters' }
  );
  if (distanceToStartM > MAX_ORIGIN_TO_ROUTE_START_M) {
    return { usable: false, reason: 'TOO_FAR' };
  }

  const testPositions = buildTestPositions(origin, path);
  if (testPositions.length < 2) {
    return { usable: false, reason: 'DANGER_ZONE' };
  }
  const testLine = turf.lineString(testPositions);

  if (isLineWithinAnyReport(testLine, blocked)) {
    return { usable: false, reason: 'BLOCKED' };
  }

  const dangerZones = zones.filter((zone) => zone.level === 'BAHAYA');
  const endPos = path.coordinates[path.coordinates.length - 1];
  if (isPointInAnyZone(endPos, dangerZones)) {
    return { usable: false, reason: 'DANGER_ZONE' };
  }

  const originDangerZones = dangerZones.filter((zone) =>
    isPointInZone(originPos, zone)
  );
  const otherDangerZones = dangerZones.filter(
    (zone) => !originDangerZones.includes(zone)
  );

  if (lineIntersectsAnyZone(testLine, otherDangerZones)) {
    return { usable: false, reason: 'DANGER_ZONE' };
  }

  if (originDangerZones.length > 0) {
    if (!exitsOriginDangerOnceWithoutReentry(testPositions, originDangerZones)) {
      return { usable: false, reason: 'DANGER_ZONE' };
    }
  }

  const warnings = [];
  const rawanZones = zones.filter((zone) => zone.level === 'RAWAN');
  if (lineIntersectsAnyZone(testLine, rawanZones)) {
    warnings.push('RAWAN');
  }
  if (isLineWithinAnyReport(testLine, limited)) {
    warnings.push('LIMITED');
  }

  return { usable: true, warnings };
}

function parseListEvacuationPointsQuery(requestUrl) {
  const url = new URL(requestUrl);
  const latParam = url.searchParams.get('lat');
  const lngParam = url.searchParams.get('lng');

  if (latParam === null && lngParam === null) {
    return {};
  }
  if (latParam === null || lngParam === null) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Parameter lat dan lng harus diisi berpasangan.'
    );
  }

  const lat = Number(latParam);
  const lng = Number(lngParam);
  if (!isValidLatLng({ lat, lng })) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Koordinat lat/lng berada di luar rentang WGS84.'
    );
  }

  return { lat, lng };
}

function parseCreateEvacuationPointBody(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ServerHttpError(
      400,
      'BAD_REQUEST',
      'Payload titik evakuasi tidak valid.'
    );
  }
  assertNoUnknownKeys(
    raw,
    ['name', 'address', 'lat', 'lng', 'capacity'],
    'pembuatan titik evakuasi'
  );

  if (typeof raw.name !== 'string' || raw.name.trim().length < 2 || raw.name.trim().length > 120) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Nama titik evakuasi wajib diisi antara 2 sampai 120 karakter.'
    );
  }
  if (
    typeof raw.address !== 'string' ||
    raw.address.trim().length < 3 ||
    raw.address.trim().length > 240
  ) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Alamat titik evakuasi wajib diisi antara 3 sampai 240 karakter.'
    );
  }
  if (!isValidLatLng({ lat: raw.lat, lng: raw.lng })) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Koordinat titik evakuasi harus berada dalam rentang WGS84 yang valid.'
    );
  }

  let capacity = null;
  if (raw.capacity !== undefined && raw.capacity !== null) {
    if (
      typeof raw.capacity !== 'number' ||
      !Number.isInteger(raw.capacity) ||
      raw.capacity <= 0
    ) {
      throw new ServerHttpError(
        422,
        'UNPROCESSABLE_ENTITY',
        'Kapasitas harus berupa bilangan bulat positif.'
      );
    }
    capacity = raw.capacity;
  }

  return {
    name: raw.name.trim(),
    address: raw.address.trim(),
    lat: raw.lat,
    lng: raw.lng,
    capacity,
  };
}

function parseSearchRoutesBody(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Payload pencarian rute tidak valid.');
  }
  assertNoUnknownKeys(raw, ['origin', 'mode', 'evacuationPointId'], 'pencarian rute');

  const origin = parseStrictLatLng(raw.origin, 'origin');
  const mode = parseTravelMode(raw.mode);
  const evacuationPointId =
    raw.evacuationPointId !== undefined
      ? parseUuid(raw.evacuationPointId, 'evacuationPointId')
      : undefined;

  return { origin, mode, evacuationPointId };
}

function parseCreateSafeRouteBody(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Payload pembuatan rute tidak valid.');
  }
  assertNoUnknownKeys(
    raw,
    ['evacuationPointId', 'name', 'mode', 'path', 'viaPoints'],
    'pembuatan rute'
  );

  const evacuationPointId = parseUuid(raw.evacuationPointId, 'evacuationPointId');

  if (typeof raw.name !== 'string' || raw.name.trim().length < 2 || raw.name.trim().length > 120) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Nama rute wajib diisi antara 2 sampai 120 karakter.'
    );
  }

  const mode = parseTravelMode(raw.mode);
  const path = validateLineString(raw.path);

  if (!Array.isArray(raw.viaPoints)) {
    throw new ServerHttpError(422, 'UNPROCESSABLE_ENTITY', 'viaPoints harus berupa array.');
  }
  if (raw.viaPoints.length > MAX_VIA_POINTS) {
    throw new ServerHttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Maksimum 2 titik via diperbolehkan agar kompatibel dengan batas waypoint Google Maps.'
    );
  }

  const viaPoints = raw.viaPoints.map((pt, idx) =>
    parseStrictLatLng(pt, `viaPoints[${idx}]`)
  );

  return {
    evacuationPointId,
    name: raw.name.trim(),
    mode,
    path,
    viaPoints,
  };
}

function mapEvacuationPointRow(row) {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    lat: Number(row.lat),
    lng: Number(row.lng),
    capacity: row.capacity === null || row.capacity === undefined ? null : Number(row.capacity),
    isActive: Boolean(row.is_active),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapSafeRouteRow(row) {
  return {
    id: row.id,
    evacuationPointId: row.evacuation_point_id,
    name: row.name,
    mode: row.mode,
    path: parseJsonColumn(row.path, null),
    viaPoints: parseJsonColumn(row.via_points, []),
    distanceM: Number(row.distance_m),
    verifiedBy: row.verified_by,
    verifiedAt: toIsoString(row.verified_at),
    isActive: Boolean(row.is_active),
  };
}

export function createGetEvacuationPointsHandler(deps = {}) {
  const query = deps.query ?? dbQuery;
  const nowFn = deps.now ?? (() => new Date());

  return async function handleGet(request) {
    if (request.method !== 'GET') {
      return jsonResponse(
        failPayload('BAD_REQUEST', 'Gunakan metode GET untuk daftar titik evakuasi.'),
        405
      );
    }

    try {
      const coords = parseListEvacuationPointsQuery(request.url);
      const now = nowFn();

      const result = await query(
        `SELECT id, name, address, lat, lng, capacity, is_active, updated_at
         FROM evacuation_points
         WHERE is_active = true
         ORDER BY updated_at DESC`
      );

      let points = result.rows.map(mapEvacuationPointRow);
      if (coords.lat !== undefined && coords.lng !== undefined) {
        const userPt = turf.point([coords.lng, coords.lat]);
        points = points
          .map((point) => ({
            ...point,
            distanceM: Math.round(
              turf.distance(userPt, turf.point([point.lng, point.lat]), {
                units: 'meters',
              })
            ),
          }))
          .sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
      }

      const sortedTimestamps = points.map((p) => p.updatedAt).sort();
      const updatedAt =
        sortedTimestamps.length > 0
          ? sortedTimestamps[sortedTimestamps.length - 1]
          : null;

      return jsonResponse(
        okWithNow(
          {
            points,
            isSimulationData: false,
            updatedAt,
          },
          now
        ),
        200
      );
    } catch (err) {
      return handleServerApiError(err);
    }
  };
}

export function createPostEvacuationPointsHandler(deps = {}) {
  const query = deps.query ?? dbQuery;
  const nowFn = deps.now ?? (() => new Date());
  const requireSar =
    deps.requireSarActor ?? ((req) => requireRole(req, ['SAR', 'ADMIN']));

  return async function handlePost(request) {
    if (request.method !== 'POST') {
      return jsonResponse(
        failPayload('BAD_REQUEST', 'Gunakan metode POST untuk menambah titik evakuasi.'),
        405
      );
    }

    try {
      assertSameOrigin(request);
      await requireSar(request);
      const rawBody = await parseJsonBody(request);
      const input = parseCreateEvacuationPointBody(rawBody);
      const now = nowFn();

      const inserted = await query(
        `INSERT INTO evacuation_points (name, address, lat, lng, capacity, is_active, updated_at)
         VALUES ($1, $2, $3, $4, $5, true, $6)
         RETURNING id, name, address, lat, lng, capacity, is_active, updated_at`,
        [input.name, input.address, input.lat, input.lng, input.capacity, now]
      );

      const created = mapEvacuationPointRow(inserted.rows[0]);
      return jsonResponse(okWithNow(created, now), 201);
    } catch (err) {
      return handleServerApiError(err);
    }
  };
}

export function createSafeRouteHandler(deps = {}) {
  const query = deps.query ?? dbQuery;
  const nowFn = deps.now ?? (() => new Date());
  const requireSar =
    deps.requireSarActor ?? ((req) => requireRole(req, ['SAR', 'ADMIN']));

  return async function handlePost(request) {
    if (request.method !== 'POST') {
      return jsonResponse(
        failPayload('BAD_REQUEST', 'Gunakan metode POST untuk menambah rute.'),
        405
      );
    }

    try {
      assertSameOrigin(request);
      const actor = await requireSar(request);
      const rawBody = await parseJsonBody(request);
      const input = parseCreateSafeRouteBody(rawBody);
      const now = nowFn();

      const pointResult = await query(
        `SELECT id, is_active
         FROM evacuation_points
         WHERE id = $1
         LIMIT 1`,
        [input.evacuationPointId]
      );

      const destinationRow = pointResult.rows[0];
      if (!destinationRow || !destinationRow.is_active) {
        throw new ServerHttpError(
          404,
          'NOT_FOUND',
          'Titik evakuasi tujuan tidak ditemukan atau tidak aktif.'
        );
      }

      const distanceM = Math.max(
        1,
        Math.round(
          turf.length(turf.lineString(input.path.coordinates), { units: 'meters' })
        )
      );

      const inserted = await query(
        `INSERT INTO safe_routes (
           evacuation_point_id, name, mode, path, via_points,
           distance_m, verified_by, verified_at, is_active
         )
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, true)
         RETURNING id, evacuation_point_id, name, mode, path, via_points, distance_m, verified_by, verified_at, is_active`,
        [
          input.evacuationPointId,
          input.name,
          input.mode,
          JSON.stringify(input.path),
          JSON.stringify(input.viaPoints),
          distanceM,
          actor.id,
          now,
        ]
      );

      const created = mapSafeRouteRow(inserted.rows[0]);
      return jsonResponse(okWithNow(created, now), 201);
    } catch (err) {
      return handleServerApiError(err);
    }
  };
}

export function createRouteSearchHandler(deps = {}) {
  const query = deps.query ?? dbQuery;
  const nowFn = deps.now ?? (() => new Date());
  const checkLimit =
    deps.checkRateLimit ??
    ((key, limit, windowMs, nowMs) =>
      checkServerRateLimit(key, limit, windowMs, nowMs));

  return async function handlePost(request) {
    if (request.method !== 'POST') {
      return jsonResponse(
        failPayload('BAD_REQUEST', 'Gunakan metode POST untuk pencarian rute.'),
        405
      );
    }

    try {
      const now = nowFn();
      const ip = readClientIpKey(request);
      await checkLimit(`routes:search:${ip}`, SEARCH_RATE_LIMIT, RATE_WINDOW_MS, now.getTime());

      const rawBody = await parseJsonBody(request);
      const input = parseSearchRoutesBody(rawBody);

      const routeSql = input.evacuationPointId
        ? `SELECT r.id, r.evacuation_point_id, r.name, r.mode, r.path, r.via_points, r.distance_m, r.verified_at,
                  p.name AS dest_name, p.lat AS dest_lat, p.lng AS dest_lng
           FROM safe_routes r
           JOIN evacuation_points p ON p.id = r.evacuation_point_id
           WHERE r.is_active = true AND p.is_active = true AND r.mode = $1 AND r.evacuation_point_id = $2`
        : `SELECT r.id, r.evacuation_point_id, r.name, r.mode, r.path, r.via_points, r.distance_m, r.verified_at,
                  p.name AS dest_name, p.lat AS dest_lat, p.lng AS dest_lng
           FROM safe_routes r
           JOIN evacuation_points p ON p.id = r.evacuation_point_id
           WHERE r.is_active = true AND p.is_active = true AND r.mode = $1`;
      const routeParams = input.evacuationPointId
        ? [input.mode, input.evacuationPointId]
        : [input.mode];

      const [zonesResult, reportsResult, routesResult] = await Promise.all([
        query(
          `SELECT id, level, geometry, source_updated_at
           FROM hazard_zones
           WHERE is_active = true`
        ),
        query(
          `SELECT id, status, lat, lng, radius_m, created_at
           FROM field_reports
           WHERE resolved_at IS NULL AND valid_until > $1`,
          [now]
        ),
        query(routeSql, routeParams),
      ]);

      const zones = [];
      let zonesUpdatedAt = null;
      for (const row of zonesResult.rows) {
        const geometry = parseJsonColumn(row.geometry, null);
        if (!geometry || geometry.type !== 'Polygon') continue;
        zones.push({
          id: row.id,
          level: row.level,
          geometry,
        });
        const updatedIso = toIsoString(row.source_updated_at);
        if (!zonesUpdatedAt || updatedIso > zonesUpdatedAt) {
          zonesUpdatedAt = updatedIso;
        }
      }

      const blocked = [];
      const limited = [];
      let reportsUpdatedAt = null;
      for (const row of reportsResult.rows) {
        const item = {
          id: row.id,
          location: { lat: Number(row.lat), lng: Number(row.lng) },
          radiusM: Number(row.radius_m),
        };
        if (row.status === 'BLOCKED') {
          blocked.push(item);
        } else if (row.status === 'LIMITED') {
          limited.push(item);
        }
        const createdIso = toIsoString(row.created_at);
        if (!reportsUpdatedAt || createdIso > reportsUpdatedAt) {
          reportsUpdatedAt = createdIso;
        }
      }

      const originDangerZones = zones.filter(
        (zone) =>
          zone.level === 'BAHAYA' &&
          isPointInZone([input.origin.lng, input.origin.lat], zone)
      );
      const originInDanger = originDangerZones.length > 0;

      const usableRoutes = [];
      for (const row of routesResult.rows) {
        const path = parseJsonColumn(row.path, null);
        const viaPoints = parseJsonColumn(row.via_points, []);
        if (!path || path.type !== 'LineString' || !Array.isArray(path.coordinates)) {
          continue;
        }

        const verdict = evaluateRoute({
          origin: input.origin,
          path,
          zones,
          blocked,
          limited,
        });
        if (!verdict.usable) continue;

        const positions = buildTestPositions(input.origin, path);
        const totalDistanceM = Math.round(
          turf.length(turf.lineString(positions), { units: 'meters' })
        );

        usableRoutes.push({
          id: row.id,
          name: row.name,
          distanceM: Number(row.distance_m),
          totalDistanceM,
          warnings: verdict.warnings,
          verifiedAt: toIsoString(row.verified_at),
          destination: {
            id: row.evacuation_point_id,
            name: row.dest_name,
            lat: Number(row.dest_lat),
            lng: Number(row.dest_lng),
          },
          path,
          viaPoints: Array.isArray(viaPoints) ? viaPoints : [],
          mode: row.mode,
        });
      }

      usableRoutes.sort((a, b) => {
        const aHasWarn = a.warnings.length > 0 ? 1 : 0;
        const bHasWarn = b.warnings.length > 0 ? 1 : 0;
        if (aHasWarn !== bHasWarn) return aHasWarn - bHasWarn;
        if (a.totalDistanceM !== b.totalDistanceM) return a.totalDistanceM - b.totalDistanceM;
        return a.warnings.length - b.warnings.length;
      });

      return jsonResponse(
        okWithNow(
          {
            originInDanger,
            routes: usableRoutes.slice(0, 3),
            isSimulationData: false,
            zonesUpdatedAt,
            reportsUpdatedAt,
          },
          now
        ),
        200
      );
    } catch (err) {
      return handleServerApiError(err);
    }
  };
}
