import type { LineString, MultiPolygon, Polygon, Position } from 'geojson';
import type {
  HazardZoneRecord,
  VolcanoAlertLevel,
  VolcanoStatus,
  VolcanoSummary,
} from '../../types/tactical.ts';
import {
  isValidLatLng,
  type HazardKind,
  type MagmaGroundMovementItem,
  type MagmaGroundMovementLatestReport,
  type MagmaLoginResponse,
  type MagmaMapLayersResponse,
  type MagmaMyLocationResponse,
  type MagmaPressReleaseItem,
  type MagmaStatusLevelBucket,
  type MagmaVarDetailItem,
  type MagmaVarItem,
  type MagmaVarListItem,
  type MagmaVolcanoItem,
  type MagmaVolcanoListStatusResponse,
  type MagmaVolcanoStatusItem,
  type ValidatedHazardZoneRecord,
  type ZoneDataSource,
  type ZoneLevel,
} from './types.ts';

export const MAX_GEOJSON_POINTS = 2000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown, maxLength = 500): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

function isOptionalString(value: unknown, maxLength = 500): value is string | null | undefined {
  return value == null || (typeof value === 'string' && value.length <= maxLength);
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}

function isValidPosition(pos: unknown): pos is [number, number] {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const lng = pos[0];
  const lat = pos[1];
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  return isValidLatLng({ lat, lng });
}

function isRingValid(ring: unknown): ring is Position[] {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (const pt of ring) {
    if (!isValidPosition(pt)) return false;
  }
  const first = ring[0] as [number, number];
  const last = ring[ring.length - 1] as [number, number];
  return first[0] === last[0] && first[1] === last[1];
}

/**
 * Validasi geometri GeoJSON Polygon dengan batas maksimum 2000 titik.
 */
export function validatePolygonGeometry(input: unknown): Polygon | null {
  if (!isRecord(input) || input.type !== 'Polygon' || !Array.isArray(input.coordinates)) {
    return null;
  }
  if (input.coordinates.length === 0) return null;

  let totalPoints = 0;
  for (const ring of input.coordinates) {
    if (!isRingValid(ring)) return null;
    totalPoints += ring.length;
    if (totalPoints > MAX_GEOJSON_POINTS) return null;
  }

  return {
    type: 'Polygon',
    coordinates: input.coordinates as Position[][],
  };
}

/**
 * Validasi geometri GeoJSON Polygon atau MultiPolygon (maksimum 2000 titik).
 */
export function validatePolygonOrMultiPolygon(input: unknown): Polygon | MultiPolygon | null {
  const poly = validatePolygonGeometry(input);
  if (poly) return poly;

  if (!isRecord(input) || input.type !== 'MultiPolygon' || !Array.isArray(input.coordinates)) {
    return null;
  }
  if (input.coordinates.length === 0) return null;

  let totalPoints = 0;
  for (const polyRings of input.coordinates) {
    if (!Array.isArray(polyRings) || polyRings.length === 0) return null;
    for (const ring of polyRings) {
      if (!isRingValid(ring)) return null;
      totalPoints += ring.length;
      if (totalPoints > MAX_GEOJSON_POINTS) return null;
    }
  }

  return {
    type: 'MultiPolygon',
    coordinates: input.coordinates as Position[][][],
  };
}

/**
 * Validasi geometri GeoJSON LineString dengan batas maksimum 2000 titik.
 */
export function validateLineStringGeometry(input: unknown): LineString | null {
  if (!isRecord(input) || input.type !== 'LineString' || !Array.isArray(input.coordinates)) {
    return null;
  }
  if (input.coordinates.length < 2 || input.coordinates.length > MAX_GEOJSON_POINTS) {
    return null;
  }
  for (const pt of input.coordinates) {
    if (!isValidPosition(pt)) return null;
  }

  return {
    type: 'LineString',
    coordinates: input.coordinates as Position[],
  };
}

export function validateMagmaVolcanoList(raw: unknown): MagmaVolcanoItem[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.data)) return null;
  const items: MagmaVolcanoItem[] = [];

  for (const entry of raw.data) {
    if (!isRecord(entry)) return null;
    if (
      !isNonEmptyString(entry.code, 20) ||
      !isNonEmptyString(entry.name, 120) ||
      !isNonEmptyString(entry.province, 120) ||
      typeof entry.lat !== 'number' ||
      typeof entry.lng !== 'number' ||
      !isValidLatLng({ lat: entry.lat, lng: entry.lng })
    ) {
      return null;
    }
    if (
      entry.elevationM !== undefined &&
      (typeof entry.elevationM !== 'number' || !Number.isFinite(entry.elevationM) || entry.elevationM <= 0)
    ) {
      return null;
    }
    items.push({
      code: entry.code,
      name: entry.name,
      province: entry.province,
      lat: entry.lat,
      lng: entry.lng,
      elevationM: typeof entry.elevationM === 'number' ? entry.elevationM : undefined,
    });
  }

  return items.length > 0 ? items : null;
}

export function validateMagmaVolcanoStatusList(raw: unknown): MagmaVolcanoStatusItem[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.data)) return null;
  const items: MagmaVolcanoStatusItem[] = [];

  for (const entry of raw.data) {
    if (!isRecord(entry)) return null;
    if (
      !isNonEmptyString(entry.code, 20) ||
      !isNonEmptyString(entry.name, 120) ||
      !isNonEmptyString(entry.alertLevel, 60) ||
      typeof entry.statusCode !== 'number' ||
      !Number.isInteger(entry.statusCode) ||
      entry.statusCode < 1 ||
      entry.statusCode > 4 ||
      !isValidIsoTimestamp(entry.updatedAt)
    ) {
      return null;
    }
    items.push({
      code: entry.code,
      name: entry.name,
      alertLevel: entry.alertLevel,
      statusCode: entry.statusCode,
      updatedAt: entry.updatedAt,
    });
  }

  return items.length > 0 ? items : null;
}

export function validateMagmaVar(raw: unknown): MagmaVarItem | null {
  if (!isRecord(raw) || !isRecord(raw.data)) return null;
  const d = raw.data;
  if (
    !isNonEmptyString(d.code, 20) ||
    !isNonEmptyString(d.name, 120) ||
    !isNonEmptyString(d.alertLevel, 60) ||
    !isNonEmptyString(d.observationWindow, 120) ||
    !isNonEmptyString(d.recommendation, 2000) ||
    !isNonEmptyString(d.source, 120) ||
    !isValidIsoTimestamp(d.sourceUpdatedAt)
  ) {
    return null;
  }

  return {
    code: d.code,
    name: d.name,
    alertLevel: d.alertLevel,
    observationWindow: d.observationWindow,
    recommendation: d.recommendation,
    windDirection: isNonEmptyString(d.windDirection, 80) ? d.windDirection : undefined,
    source: d.source,
    sourceUpdatedAt: d.sourceUpdatedAt,
  };
}

export function validateMagmaGroundMovementList(raw: unknown): MagmaGroundMovementItem[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.data)) return null;
  const items: MagmaGroundMovementItem[] = [];

  for (const entry of raw.data) {
    if (!isRecord(entry)) return null;
    if (
      !isNonEmptyString(entry.id, 80) ||
      !isNonEmptyString(entry.title, 200) ||
      !isNonEmptyString(entry.province, 120) ||
      !isNonEmptyString(entry.regency, 120) ||
      typeof entry.lat !== 'number' ||
      typeof entry.lng !== 'number' ||
      !isValidLatLng({ lat: entry.lat, lng: entry.lng }) ||
      !isValidIsoTimestamp(entry.occurredAt) ||
      !isNonEmptyString(entry.source, 120)
    ) {
      return null;
    }
    items.push({
      id: entry.id,
      title: entry.title,
      province: entry.province,
      regency: entry.regency,
      lat: entry.lat,
      lng: entry.lng,
      occurredAt: entry.occurredAt,
      source: entry.source,
    });
  }

  return items;
}

const VALID_HAZARD_KINDS = new Set<HazardKind>(['VOLCANIC', 'LANDSLIDE']);
const VALID_ZONE_LEVELS = new Set<ZoneLevel>(['AMAN', 'RAWAN', 'BAHAYA']);
const VALID_SOURCES = new Set<ZoneDataSource>(['MAGMA', 'MANUAL']);

export function validateHazardZonePayload(raw: unknown): ValidatedHazardZoneRecord[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.data)) return null;
  const records: ValidatedHazardZoneRecord[] = [];

  for (const entry of raw.data) {
    if (!isRecord(entry)) return null;
    if (
      !isNonEmptyString(entry.id, 80) ||
      !isNonEmptyString(entry.name, 160) ||
      typeof entry.hazard !== 'string' ||
      !VALID_HAZARD_KINDS.has(entry.hazard as HazardKind) ||
      typeof entry.level !== 'string' ||
      !VALID_ZONE_LEVELS.has(entry.level as ZoneLevel) ||
      typeof entry.source !== 'string' ||
      !VALID_SOURCES.has(entry.source as ZoneDataSource) ||
      !isValidIsoTimestamp(entry.sourceUpdatedAt) ||
      typeof entry.isActive !== 'boolean'
    ) {
      return null;
    }

    if (entry.source === 'MANUAL' && !isNonEmptyString(entry.sourceNote, 500)) {
      return null;
    }

    const geometry = validatePolygonGeometry(entry.geometry);
    if (!geometry) return null;

    records.push({
      id: entry.id,
      name: entry.name,
      hazard: entry.hazard as HazardKind,
      level: entry.level as ZoneLevel,
      geometry,
      source: entry.source as ZoneDataSource,
      sourceRef: isNonEmptyString(entry.sourceRef, 120) ? entry.sourceRef : undefined,
      sourceNote: isNonEmptyString(entry.sourceNote, 500) ? entry.sourceNote : undefined,
      sourceUpdatedAt: entry.sourceUpdatedAt,
      isActive: entry.isActive,
    });
  }

  return records;
}

const VALID_ALERT_LEVELS = new Set<VolcanoAlertLevel>([
  'Level I NORMAL',
  'Level II WASPADA',
  'Level III SIAGA',
  'Level IV AWAS',
]);

/**
 * Validasi respons status gunung api dari API sebelum dipakai komponen UI.
 */
export function validateExistingVolcanoStatus(
  raw: unknown,
  fallback: VolcanoStatus
): VolcanoStatus | null {
  if (!isRecord(raw)) return null;
  if (!isNonEmptyString(raw.name, 120)) return null;
  if (typeof raw.alertLevel !== 'string' || !VALID_ALERT_LEVELS.has(raw.alertLevel as VolcanoAlertLevel)) {
    return null;
  }

  let coords = fallback.coordinates;
  if (raw.coordinates !== undefined) {
    if (!isValidPosition(raw.coordinates)) return null;
    coords = raw.coordinates;
  }

  return {
    ...fallback,
    id: isNonEmptyString(raw.id, 60) ? raw.id : fallback.id,
    name: raw.name,
    province: isNonEmptyString(raw.province, 120) ? raw.province : fallback.province,
    alertLevel: raw.alertLevel as VolcanoAlertLevel,
    krbRadiusKm:
      typeof raw.krbRadiusKm === 'number' && Number.isFinite(raw.krbRadiusKm) && raw.krbRadiusKm > 0
        ? raw.krbRadiusKm
        : fallback.krbRadiusKm,
    coordinates: coords,
    seismicEvents24h:
      typeof raw.seismicEvents24h === 'number' && Number.isFinite(raw.seismicEvents24h)
        ? raw.seismicEvents24h
        : fallback.seismicEvents24h,
    lavaDomeVolumeM3:
      typeof raw.lavaDomeVolumeM3 === 'number' && Number.isFinite(raw.lavaDomeVolumeM3)
        ? raw.lavaDomeVolumeM3
        : fallback.lavaDomeVolumeM3,
    ashColumnHeightM:
      typeof raw.ashColumnHeightM === 'number' && Number.isFinite(raw.ashColumnHeightM)
        ? raw.ashColumnHeightM
        : fallback.ashColumnHeightM,
    windDirection: isNonEmptyString(raw.windDirection, 80)
      ? raw.windDirection
      : fallback.windDirection,
    recommendation: isNonEmptyString(raw.recommendation, 2000)
      ? raw.recommendation
      : fallback.recommendation,
    source: isNonEmptyString(raw.source, 120) ? raw.source : fallback.source,
    updatedAt: isValidIsoTimestamp(raw.updatedAt) ? raw.updatedAt : fallback.updatedAt,
  };
}

const VALID_RECORD_TYPES = new Set([
  'volcanic_krb3',
  'lahar_corridor',
  'ash_plume_zone',
  'landslide_zone',
  'safe_zone',
]);

const VALID_SEVERITIES = new Set(['KRITIS', 'TINGGI', 'MENENGAH']);

/**
 * Validasi daftar HazardZoneRecord dari API sebelum disimpan ke IndexedDB.
 */
export function validateExistingHazardZones(raw: unknown): HazardZoneRecord[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const result: HazardZoneRecord[] = [];

  for (const entry of raw) {
    if (!isRecord(entry)) return null;
    if (
      !isNonEmptyString(entry.id, 80) ||
      !isNonEmptyString(entry.name, 160) ||
      typeof entry.type !== 'string' ||
      !VALID_RECORD_TYPES.has(entry.type) ||
      typeof entry.severity !== 'string' ||
      !VALID_SEVERITIES.has(entry.severity) ||
      !isNonEmptyString(entry.description, 500) ||
      !isValidIsoTimestamp(entry.updatedAt) ||
      !isNonEmptyString(entry.source, 120)
    ) {
      return null;
    }

    if (!isRecord(entry.geometry) || entry.geometry.type !== 'Feature') return null;
    const validGeom = validatePolygonOrMultiPolygon(entry.geometry.geometry);
    if (!validGeom) return null;

    result.push({
      id: entry.id,
      name: entry.name,
      type: entry.type as HazardZoneRecord['type'],
      severity: entry.severity as HazardZoneRecord['severity'],
      description: entry.description,
      radiusKm:
        typeof entry.radiusKm === 'number' && Number.isFinite(entry.radiusKm) && entry.radiusKm > 0
          ? entry.radiusKm
          : undefined,
      geometry: {
        type: 'Feature',
        properties: isRecord(entry.geometry.properties) ? entry.geometry.properties : {},
        geometry: validGeom,
      },
      updatedAt: entry.updatedAt,
      source: entry.source,
    });
  }

  return result;
}

export function validateMagmaLoginResponse(raw: unknown): MagmaLoginResponse | null {
  if (!isRecord(raw)) return null;
  if (
    !isNonEmptyString(raw.token, 4096) ||
    !isNonEmptyString(raw.type, 40) ||
    typeof raw.days_remaining !== 'number' ||
    !Number.isFinite(raw.days_remaining) ||
    !isNonEmptyString(raw.expired_at, 60)
  ) {
    return null;
  }

  return {
    token: raw.token,
    type: raw.type,
    days_remaining: raw.days_remaining,
    expired_at: raw.expired_at,
  };
}

/**
 * Validasi respons resmi GET /api/v2/volcano/var (array status 69 gunung api).
 */
export function validateMagmaVarListResponse(raw: unknown): MagmaVarListItem[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const items: MagmaVarListItem[] = [];

  for (const entry of raw) {
    if (!isRecord(entry) || !isRecord(entry.since)) return null;
    if (
      !isNonEmptyString(entry.ga_code, 20) ||
      typeof entry.smithsonian_id !== 'number' ||
      !Number.isFinite(entry.smithsonian_id) ||
      !isNonEmptyString(entry.ga_nama_gapi, 120) ||
      !isOptionalString(entry.ga_kab_gapi, 160) ||
      !isNonEmptyString(entry.ga_prov_gapi, 160) ||
      !isOptionalString(entry.ga_koter_gapi, 160) ||
      typeof entry.ga_elev_gapi !== 'number' ||
      !Number.isFinite(entry.ga_elev_gapi) ||
      typeof entry.ga_lon_gapi !== 'number' ||
      typeof entry.ga_lat_gapi !== 'number' ||
      !isValidLatLng({ lat: entry.ga_lat_gapi, lng: entry.ga_lon_gapi }) ||
      typeof entry.ga_status !== 'number' ||
      !Number.isInteger(entry.ga_status) ||
      entry.ga_status < 1 ||
      entry.ga_status > 4 ||
      typeof entry.has_vona !== 'boolean' ||
      !isNonEmptyString(entry.url, 300) ||
      !isNonEmptyString(entry.since.date, 40) ||
      typeof entry.since.timezone_type !== 'number' ||
      !isNonEmptyString(entry.since.timezone, 80)
    ) {
      return null;
    }

    items.push({
      ga_code: entry.ga_code,
      smithsonian_id: entry.smithsonian_id,
      ga_nama_gapi: entry.ga_nama_gapi,
      ga_kab_gapi: typeof entry.ga_kab_gapi === 'string' ? entry.ga_kab_gapi : '',
      ga_prov_gapi: entry.ga_prov_gapi,
      ga_koter_gapi: typeof entry.ga_koter_gapi === 'string' ? entry.ga_koter_gapi : '',
      ga_elev_gapi: entry.ga_elev_gapi,
      ga_lon_gapi: entry.ga_lon_gapi,
      ga_lat_gapi: entry.ga_lat_gapi,
      ga_status: entry.ga_status as 1 | 2 | 3 | 4,
      has_vona: entry.has_vona,
      url: entry.url,
      since: {
        date: entry.since.date,
        timezone_type: entry.since.timezone_type,
        timezone: entry.since.timezone,
      },
    });
  }

  return items;
}

/**
 * Validasi respons resmi GET /api/v2/volcano/list/status.
 */
export function validateMagmaVolcanoListStatusResponse(
  raw: unknown
): MagmaVolcanoListStatusResponse | null {
  if (!isRecord(raw) || !isNonEmptyString(raw.url, 200) || !Array.isArray(raw.latest)) {
    return null;
  }

  const latest: MagmaStatusLevelBucket[] = [];
  for (const bucket of raw.latest) {
    if (!isRecord(bucket)) return null;
    if (
      typeof bucket.level !== 'number' ||
      !Number.isInteger(bucket.level) ||
      bucket.level < 1 ||
      bucket.level > 4 ||
      !isNonEmptyString(bucket.status, 80) ||
      typeof bucket.jumlah !== 'number' ||
      !Number.isInteger(bucket.jumlah) ||
      bucket.jumlah < 0 ||
      !Array.isArray(bucket.daftar_gunungapi)
    ) {
      return null;
    }

    const names: string[] = [];
    for (const name of bucket.daftar_gunungapi) {
      if (!isNonEmptyString(name, 120)) return null;
      names.push(name);
    }

    latest.push({
      level: bucket.level as 1 | 2 | 3 | 4,
      status: bucket.status,
      jumlah: bucket.jumlah,
      daftar_gunungapi: names,
    });
  }

  return latest.length > 0 ? { url: raw.url, latest } : null;
}

/**
 * Validasi respons resmi GET /api/v2/press-release.
 */
export function validateMagmaPressReleaseResponse(raw: unknown): MagmaPressReleaseItem[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.data)) return null;
  const items: MagmaPressReleaseItem[] = [];

  for (const entry of raw.data) {
    if (!isRecord(entry) || !isRecord(entry.volcano)) return null;
    if (
      !isNonEmptyString(entry.id, 100) ||
      !isNonEmptyString(entry.title, 300) ||
      !isValidIsoTimestamp(entry.date) ||
      !isNonEmptyString(entry.volcano.code, 20) ||
      !isNonEmptyString(entry.volcano.name, 120) ||
      !isNonEmptyString(entry.detail_url, 400)
    ) {
      return null;
    }

    items.push({
      id: entry.id,
      title: entry.title,
      route: isNonEmptyString(entry.route, 300) ? entry.route : undefined,
      letter_number: isNonEmptyString(entry.letter_number, 120) ? entry.letter_number : undefined,
      date: entry.date,
      author: isNonEmptyString(entry.author, 160) ? entry.author : undefined,
      volcano: {
        code: entry.volcano.code,
        name: entry.volcano.name,
      },
      thumbnail: isNonEmptyString(entry.thumbnail, 400) ? entry.thumbnail : undefined,
      detail_url: entry.detail_url,
    });
  }

  return items;
}

const STATUS_CODE_TO_ALERT_LEVEL: Record<1 | 2 | 3 | 4, VolcanoAlertLevel> = {
  1: 'Level I NORMAL',
  2: 'Level II WASPADA',
  3: 'Level III SIAGA',
  4: 'Level IV AWAS',
};

/**
 * Memetakan satu item gunung api dari /api/v2/volcano/var menjadi VolcanoStatus UI
 * tanpa mengubah makna level resmi atau mengekstrak angka radius dari teks.
 */
export function mapMagmaVolcanoToStatus(
  item: MagmaVarListItem,
  fallback: VolcanoStatus,
  now: Date = new Date()
): VolcanoStatus {
  const alertLevel = STATUS_CODE_TO_ALERT_LEVEL[item.ga_status];
  return {
    ...fallback,
    id: item.ga_code.toLowerCase(),
    name: `Gunung ${item.ga_nama_gapi}`,
    province: item.ga_prov_gapi,
    alertLevel,
    coordinates: [item.ga_lon_gapi, item.ga_lat_gapi],
    source: 'MAGMA Indonesia (PVMBG / ESDM)',
    updatedAt: now.toISOString(),
  };
}

/**
 * Memetakan seluruh daftar gunung api MAGMA menjadi ringkasan peta nasional.
 */
export function mapMagmaVarListToVolcanoSummaries(
  items: MagmaVarListItem[],
  now: Date = new Date()
): VolcanoSummary[] {
  const updatedAt = now.toISOString();
  return items.map((item) => ({
    code: item.ga_code,
    name: `Gunung ${item.ga_nama_gapi}`,
    province: item.ga_prov_gapi,
    alertLevel: STATUS_CODE_TO_ALERT_LEVEL[item.ga_status],
    statusCode: item.ga_status,
    coordinates: [item.ga_lon_gapi, item.ga_lat_gapi],
    elevationM: item.ga_elev_gapi,
    updatedAt,
  }));
}

/**
 * Validasi daftar ringkasan gunung api dari API sebelum dirender di peta.
 */
export function validateVolcanoSummaryList(raw: unknown): VolcanoSummary[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const result: VolcanoSummary[] = [];

  for (const entry of raw) {
    if (!isRecord(entry)) return null;
    if (
      !isNonEmptyString(entry.code, 20) ||
      !isNonEmptyString(entry.name, 120) ||
      !isNonEmptyString(entry.province, 160) ||
      typeof entry.alertLevel !== 'string' ||
      !VALID_ALERT_LEVELS.has(entry.alertLevel as VolcanoAlertLevel) ||
      typeof entry.statusCode !== 'number' ||
      !Number.isInteger(entry.statusCode) ||
      entry.statusCode < 1 ||
      entry.statusCode > 4 ||
      !isValidPosition(entry.coordinates) ||
      typeof entry.elevationM !== 'number' ||
      !Number.isFinite(entry.elevationM) ||
      !isValidIsoTimestamp(entry.updatedAt)
    ) {
      return null;
    }

    result.push({
      code: entry.code,
      name: entry.name,
      province: entry.province,
      alertLevel: entry.alertLevel as VolcanoAlertLevel,
      statusCode: entry.statusCode as 1 | 2 | 3 | 4,
      coordinates: [entry.coordinates[0], entry.coordinates[1]],
      elevationM: entry.elevationM,
      updatedAt: entry.updatedAt,
    });
  }

  return result;
}

/**
 * Validasi respons resmi GET /api/v2/volcano/var/:code (aktivitasgunung.json).
 */
export function validateMagmaVarDetailResponse(raw: unknown): MagmaVarDetailItem[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.data) || raw.data.length === 0) return null;
  const items: MagmaVarDetailItem[] = [];

  for (const entry of raw.data) {
    if (!isRecord(entry) || !isRecord(entry.gunung_api) || !isRecord(entry.laporan_terakhir)) {
      return null;
    }

    const ga = entry.gunung_api;
    const lap = entry.laporan_terakhir;
    if (
      !isNonEmptyString(ga.code, 20) ||
      !isNonEmptyString(ga.nama, 120) ||
      !isNonEmptyString(ga.deskripsi, 1000) ||
      typeof ga.status !== 'number' ||
      !Number.isInteger(ga.status) ||
      ga.status < 1 ||
      ga.status > 4 ||
      !isRecord(ga.koordinat) ||
      typeof ga.koordinat.latitude !== 'number' ||
      typeof ga.koordinat.longitude !== 'number' ||
      !isValidLatLng({ lat: ga.koordinat.latitude, lng: ga.koordinat.longitude }) ||
      typeof ga.elevation !== 'number' ||
      !Number.isFinite(ga.elevation) ||
      !isNonEmptyString(lap.noticenumber, 40) ||
      !isNonEmptyString(lap.tanggal, 40) ||
      !isNonEmptyString(lap.dibuat_oleh, 160) ||
      !isRecord(lap.visual) ||
      !isNonEmptyString(lap.visual.deskripsi, 2000) ||
      !isRecord(lap.klimatologi) ||
      !isNonEmptyString(lap.klimatologi.deskripsi, 2000) ||
      !isRecord(lap.gempa) ||
      !Array.isArray(lap.gempa.deskripsi) ||
      !isNonEmptyString(lap.rekomendasi, 5000) ||
      !isNonEmptyString(entry.url, 400)
    ) {
      return null;
    }

    const gempaLines: string[] = [];
    for (const line of lap.gempa.deskripsi) {
      if (!isNonEmptyString(line, 500)) return null;
      gempaLines.push(line);
    }

    items.push({
      gunung_api: {
        code: ga.code,
        nama: ga.nama,
        deskripsi: ga.deskripsi,
        status: ga.status as 1 | 2 | 3 | 4,
        koordinat: {
          latitude: ga.koordinat.latitude,
          longitude: ga.koordinat.longitude,
        },
        elevation: ga.elevation,
      },
      laporan_terakhir: {
        noticenumber: lap.noticenumber,
        tanggal: lap.tanggal,
        dibuat_oleh: lap.dibuat_oleh,
        visual: {
          deskripsi: lap.visual.deskripsi,
          lainnya: isNonEmptyString(lap.visual.lainnya, 500) ? lap.visual.lainnya : undefined,
          foto: isNonEmptyString(lap.visual.foto, 400) ? lap.visual.foto : undefined,
        },
        klimatologi: {
          deskripsi: lap.klimatologi.deskripsi,
        },
        gempa: {
          deskripsi: gempaLines,
        },
        rekomendasi: lap.rekomendasi,
      },
      url: entry.url,
    });
  }

  return items;
}

/**
 * Memperkaya VolcanoStatus dengan teks rekomendasi resmi VAR tanpa ekstraksi radius otomatis.
 */
export function mapMagmaVarDetailToStatus(
  detail: MagmaVarDetailItem,
  baseStatus: VolcanoStatus,
  now: Date = new Date()
): VolcanoStatus {
  const alertLevel = STATUS_CODE_TO_ALERT_LEVEL[detail.gunung_api.status];
  return {
    ...baseStatus,
    id: detail.gunung_api.code.toLowerCase(),
    name: `Gunung ${detail.gunung_api.nama}`,
    alertLevel,
    coordinates: [detail.gunung_api.koordinat.longitude, detail.gunung_api.koordinat.latitude],
    seismicEvents24h: detail.laporan_terakhir.gempa.deskripsi.length,
    windDirection: detail.laporan_terakhir.klimatologi.deskripsi.slice(0, 80),
    recommendation: detail.laporan_terakhir.rekomendasi.slice(0, 2000),
    source: 'MAGMA Indonesia / PVMBG (VAR Resmi)',
    updatedAt: now.toISOString(),
  };
}

/**
 * Validasi respons resmi GET /api/v2/ground-movement/latest (gerakantanah.json).
 */
export function validateMagmaGroundMovementLatestResponse(
  raw: unknown
): MagmaGroundMovementLatestReport | null {
  if (!isRecord(raw) || raw.success !== true || !isRecord(raw.data) || !isRecord(raw.data.laporan)) {
    return null;
  }

  const lap = raw.data.laporan;
  if (
    !isNonEmptyString(lap.id, 100) ||
    !isNonEmptyString(lap.pelapor, 160) ||
    !isNonEmptyString(lap.judul, 400) ||
    !isNonEmptyString(lap.local_datetime, 40) ||
    !isValidIsoTimestamp(lap.iso_datetime) ||
    !isNonEmptyString(lap.updated_at, 160) ||
    !Array.isArray(raw.data.rekomendasi)
  ) {
    return null;
  }

  const rekomendasi: string[] = [];
  for (const item of raw.data.rekomendasi) {
    if (typeof item === 'string' && item.trim().length > 0) {
      rekomendasi.push(item);
    }
  }

  const shareUrl =
    isRecord(raw.data.share) && isNonEmptyString(raw.data.share.url, 400)
      ? raw.data.share.url
      : undefined;

  return {
    id: lap.id,
    pelapor: lap.pelapor,
    judul: lap.judul,
    local_datetime: lap.local_datetime,
    iso_datetime: lap.iso_datetime,
    updated_at: lap.updated_at,
    rekomendasi,
    detailUrl: shareUrl,
  };
}

/**
 * Validasi respons resmi GET /api/public/geohazard/my-location (geospital.json).
 */
export function validateMagmaMyLocationResponse(raw: unknown): MagmaMyLocationResponse | null {
  if (!isRecord(raw) || raw.success !== true || !isRecord(raw.data)) return null;
  const d = raw.data;

  if (!isNonEmptyString(d.provinsi, 120) || !isNonEmptyString(d.kab_kota, 120)) {
    return null;
  }

  let volcano: MagmaMyLocationResponse['volcano'] = null;
  if (d.volcano !== null && d.volcano !== undefined) {
    if (!isRecord(d.volcano)) return null;
    if (
      typeof d.volcano.id !== 'number' ||
      !isNonEmptyString(d.volcano.namobj, 120) ||
      !isNonEmptyString(d.volcano.remark, 600) ||
      typeof d.volcano.indga !== 'number'
    ) {
      return null;
    }
    volcano = {
      id: d.volcano.id,
      namobj: d.volcano.namobj,
      remark: d.volcano.remark,
      indga: d.volcano.indga,
    };
  }

  let groundMovement: MagmaMyLocationResponse['ground_movement'] = null;
  if (d.ground_movement !== null && d.ground_movement !== undefined) {
    if (!isRecord(d.ground_movement)) return null;
    if (
      typeof d.ground_movement.id !== 'number' ||
      !isNonEmptyString(d.ground_movement.unsur, 80) ||
      !isNonEmptyString(d.ground_movement.keterangan, 1000) ||
      !isNonEmptyString(d.ground_movement.wilayah, 120) ||
      !isNonEmptyString(d.ground_movement.zona, 40)
    ) {
      return null;
    }
    groundMovement = {
      id: d.ground_movement.id,
      unsur: d.ground_movement.unsur,
      keterangan: d.ground_movement.keterangan,
      wilayah: d.ground_movement.wilayah,
      zona: d.ground_movement.zona,
    };
  }

  let earthquake: MagmaMyLocationResponse['earthquake'] = null;
  if (d.earthquake !== null && d.earthquake !== undefined) {
    if (!isRecord(d.earthquake)) return null;
    if (!isNonEmptyString(d.earthquake.kelas, 160) || !isNonEmptyString(d.earthquake.namobj, 500)) {
      return null;
    }
    earthquake = {
      kelas: d.earthquake.kelas,
      namobj: d.earthquake.namobj,
    };
  }

  return {
    provinsi: d.provinsi,
    kab_kota: d.kab_kota,
    volcano,
    ground_movement: groundMovement,
    earthquake,
    tsunami: d.tsunami ?? null,
  };
}

/**
 * Validasi respons resmi GET /api/public/geohazard/map-layer/layers (geospitalwork.json).
 */
export function validateMagmaMapLayersResponse(raw: unknown): MagmaMapLayersResponse | null {
  if (!isRecord(raw) || raw.success !== true || !isRecord(raw.data)) return null;
  if (!Array.isArray(raw.data.workspaces) || !Array.isArray(raw.data.layers)) return null;

  const workspaces: string[] = [];
  for (const ws of raw.data.workspaces) {
    if (!isNonEmptyString(ws, 120)) return null;
    workspaces.push(ws);
  }

  return {
    workspaces,
    layers: raw.data.layers,
  };
}
