import type { HazardZoneRecord } from '../../../types/tactical.ts';
import type {
  ActiveZonesResult,
  ValidatedHazardZoneRecord,
  ZoneLevel,
  ZoneShape,
} from '../types.ts';

export class HazardZoneAuthorizationError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'HazardZoneAuthorizationError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Penjaga otorisasi mutasi zona bahaya: hanya role SAR yang diizinkan (I-SEC-01).
 */
export function assertSarRoleForHazardZoneMutation(
  role: 'PUBLIC' | 'SAR' | null | undefined
): void {
  if (!role) {
    throw new HazardZoneAuthorizationError(
      401,
      'UNAUTHORIZED',
      'Autentikasi diperlukan untuk mengubah zona bahaya.'
    );
  }
  if (role !== 'SAR') {
    throw new HazardZoneAuthorizationError(
      403,
      'FORBIDDEN',
      'Hanya petugas SAR yang dapat mengubah data zona bahaya.'
    );
  }
}

/**
 * Mengembalikan daftar zona aktif pada waktu `now` yang disuntikkan.
 * Area tanpa zona tidak pernah disintesis sebagai Zona Aman (TDD 0.7).
 */
export function getActiveZones(input: {
  now?: Date;
  records?: ValidatedHazardZoneRecord[];
  useMock?: boolean;
}): ActiveZonesResult {
  const now = input.now ?? new Date();
  const sourceRecords = input.records ?? [];
  const activeRecords = sourceRecords.filter((record) => record.isActive);

  const zones: ZoneShape[] = activeRecords.map((record) => ({
    id: record.id,
    level: record.level,
    geometry: record.geometry,
  }));

  const isSimulated = Boolean(input.useMock);
  const latestSourceUpdatedAt =
    activeRecords.length > 0
      ? activeRecords.reduce(
          (latest, item) =>
            Date.parse(item.sourceUpdatedAt) > Date.parse(latest)
              ? item.sourceUpdatedAt
              : latest,
          activeRecords[0].sourceUpdatedAt
        )
      : now.toISOString();

  return {
    zones,
    records: activeRecords,
    serverTime: now.toISOString(),
    isSimulated,
    sourceLabel: isSimulated ? 'Data simulasi' : 'MAGMA Indonesia dan Petugas SAR',
    updatedAt: latestSourceUpdatedAt,
  };
}

function mapLegacyTypeToZoneLevel(type: HazardZoneRecord['type']): ZoneLevel {
  if (type === 'volcanic_krb3' || type === 'lahar_corridor') return 'BAHAYA';
  if (type === 'safe_zone') return 'AMAN';
  return 'RAWAN';
}

/**
 * Konversi HazardZoneRecord eksisting menjadi kontrak ZoneShape untuk MapView.
 */
export function mapLegacyRecordsToZoneShapes(records: HazardZoneRecord[]): ZoneShape[] {
  const shapes: ZoneShape[] = [];
  for (const record of records) {
    if (record.geometry.geometry.type !== 'Polygon') continue;
    shapes.push({
      id: record.id,
      level: mapLegacyTypeToZoneLevel(record.type),
      geometry: record.geometry.geometry,
    });
  }
  return shapes;
}

const ZONE_LEVEL_TO_SEVERITY: Record<ZoneLevel, HazardZoneRecord['severity']> = {
  BAHAYA: 'KRITIS',
  RAWAN: 'TINGGI',
  AMAN: 'MENENGAH',
};

function mapValidatedRecordToType(
  record: ValidatedHazardZoneRecord
): HazardZoneRecord['type'] {
  if (record.level === 'AMAN') return 'safe_zone';
  if (record.hazard === 'LANDSLIDE') return 'landslide_zone';
  return 'volcanic_krb3';
}

/**
 * Konversi zona tervalidasi menjadi HazardZoneRecord untuk lapisan peta taktis.
 */
export function mapValidatedZonesToHazardRecords(
  records: ValidatedHazardZoneRecord[]
): HazardZoneRecord[] {
  return records.map((record) => ({
    id: record.id,
    name: record.name,
    type: mapValidatedRecordToType(record),
    severity: ZONE_LEVEL_TO_SEVERITY[record.level],
    description: record.sourceNote ?? `${record.name} (${record.level}).`,
    geometry: {
      type: 'Feature',
      properties: { id: record.id, name: record.name, level: record.level },
      geometry: record.geometry,
    },
    updatedAt: record.sourceUpdatedAt,
    source:
      record.source === 'MANUAL'
        ? `Manual${record.sourceRef ? `: ${record.sourceRef}` : ''}`
        : 'MAGMA Indonesia / PVMBG',
  }));
}

/**
 * Format label data cache sesuai TDD bagian 6.2: "Data lama, diperbarui pukul HH.mm".
 */
export function formatCacheStaleLabel(isoTimestamp: string): string {
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) {
    return 'Data lama, diperbarui pukul --.--';
  }
  const formatted = new Date(parsed).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });
  return `Data lama, diperbarui pukul ${formatted.replace(':', '.')}`;
}
