import * as turf from '@turf/turf';
import type {
  BlockingReport,
  EvacuationPointRecord,
  LatLng,
  VerifiedSafeRouteRecord,
  ZoneLevel,
  ZoneShape,
} from '../features/safe-routing/types.ts';
import type { HazardZoneRecord, RoadReport } from '../types/tactical.ts';

/**
 * Titik evakuasi terverifikasi untuk operasi Merapi (Selo, Cepogo, Pakem).
 */
export const CURATED_EVACUATION_POINTS: EvacuationPointRecord[] = [
  {
    id: 'shelter-selo',
    name: 'Posko Utama Desa Selo',
    address: 'Kecamatan Selo, Kabupaten Boyolali, Jawa Tengah',
    lat: -7.4885,
    lng: 110.4585,
    capacity: 1200,
    isActive: true,
    updatedAt: '2026-12-11T02:00:00Z',
  },
  {
    id: 'shelter-tea-boyolali',
    name: 'TEA Boyolali (Cepogo Safe Hub)',
    address: 'Kecamatan Cepogo, Kabupaten Boyolali, Jawa Tengah',
    lat: -7.5175,
    lng: 110.5172,
    capacity: 3500,
    isActive: true,
    updatedAt: '2026-12-11T02:00:00Z',
  },
  {
    id: 'shelter-pakem',
    name: 'Posko Evakuasi Pakem Sleman',
    address: 'Kecamatan Pakem, Kabupaten Sleman, DI Yogyakarta',
    lat: -7.6612,
    lng: 110.4198,
    capacity: 2400,
    isActive: true,
    updatedAt: '2026-12-11T02:00:00Z',
  },
];

/**
 * Titik asal referensi untuk pemilih manual bila GPS ditolak atau belum aktif.
 */
export const MANUAL_ORIGIN_PRESETS: Array<{
  id: string;
  name: string;
  sector: string;
  location: LatLng;
}> = [
  {
    id: 'origin-klakah',
    name: 'Dusun Klakah (Sektor Barat Laut)',
    sector: 'Selo, Boyolali',
    location: { lat: -7.5015, lng: 110.4095 },
  },
  {
    id: 'origin-jrakah',
    name: 'Dusun Jrakah (Sektor Utara)',
    sector: 'Selo, Boyolali',
    location: { lat: -7.4932, lng: 110.4328 },
  },
  {
    id: 'origin-turgo',
    name: 'Dusun Turgo (Sektor Selatan)',
    sector: 'Pakem, Sleman',
    location: { lat: -7.5895, lng: 110.4225 },
  },
];

function computeLineDistanceM(coordinates: [number, number][]): number {
  return Math.round(
    turf.length(turf.lineString(coordinates), { units: 'meters' })
  );
}

const KLAKAH_TO_TEA_NORTH_COORDS: [number, number][] = [
  [110.4095, -7.5015],
  [110.4082, -7.4938],
  [110.4115, -7.4848],
  [110.4198, -7.4816],
  [110.4295, -7.4825],
  [110.4382, -7.4828],
  [110.4465, -7.4842],
  [110.4582, -7.4765],
  [110.4715, -7.4725],
  [110.4905, -7.4742],
  [110.5085, -7.4825],
  [110.5158, -7.4995],
  [110.5172, -7.5175],
];

const KLAKAH_TO_SELO_COORDS: [number, number][] = [
  [110.4095, -7.5015],
  [110.4082, -7.4938],
  [110.4115, -7.4848],
  [110.4198, -7.4816],
  [110.4295, -7.4825],
  [110.4382, -7.4828],
  [110.4465, -7.4842],
  [110.4526, -7.4864],
  [110.4585, -7.4885],
];

const KLAKAH_TO_TEA_LENCOH_COORDS: [number, number][] = [
  [110.4095, -7.5015],
  [110.4082, -7.4938],
  [110.4115, -7.4848],
  [110.4295, -7.4825],
  [110.4465, -7.4842],
  [110.4585, -7.4885],
  [110.4785, -7.4955],
  [110.5045, -7.5045],
  [110.5172, -7.5175],
];

const KLAKAH_TO_PAKEM_WEST_COORDS: [number, number][] = [
  [110.4095, -7.5015],
  [110.4018, -7.4956],
  [110.3945, -7.4895],
  [110.3778, -7.5025],
  [110.3625, -7.5165],
  [110.3655, -7.5435],
  [110.3585, -7.5685],
  [110.3685, -7.5985],
  [110.3865, -7.6245],
  [110.3965, -7.6265],
  [110.4135, -7.6275],
  [110.4265, -7.6295],
  [110.4198, -7.6612],
];

const JRAKAH_TO_SELO_COORDS: [number, number][] = [
  [110.4328, -7.4932],
  [110.4398, -7.4888],
  [110.4465, -7.4842],
  [110.4526, -7.4864],
  [110.4585, -7.4885],
];

const JRAKAH_TO_TEA_NORTH_COORDS: [number, number][] = [
  [110.4328, -7.4932],
  [110.4312, -7.4878],
  [110.4295, -7.4825],
  [110.4465, -7.4842],
  [110.4715, -7.4725],
  [110.5085, -7.4825],
  [110.5172, -7.5175],
];

const TURGO_TO_PAKEM_WEST_COORDS: [number, number][] = [
  [110.4225, -7.5895],
  [110.4105, -7.5912],
  [110.3985, -7.5935],
  [110.3972, -7.6105],
  [110.3965, -7.6265],
  [110.4135, -7.6275],
  [110.4265, -7.6295],
  [110.4198, -7.6612],
];

/**
 * Rute evakuasi terkurasi petugas SAR.
 * Setiap rute memiliki maksimum 2 viaPoints agar total waypoint Maps <= 3.
 */
export const CURATED_VERIFIED_ROUTES: VerifiedSafeRouteRecord[] = [
  {
    id: 'rte-klakah-selo-driving',
    evacuationPointId: 'shelter-selo',
    name: 'Jalur Utara Klakah - Posko Utama Selo',
    mode: 'driving',
    path: { type: 'LineString', coordinates: KLAKAH_TO_SELO_COORDS },
    viaPoints: [
      { lat: -7.4825, lng: 110.4295 },
      { lat: -7.4842, lng: 110.4465 },
    ],
    distanceM: computeLineDistanceM(KLAKAH_TO_SELO_COORDS),
    verifiedBy: 'sar-seed-01',
    verifiedAt: '2026-12-11T02:00:00Z',
    isActive: true,
  },
  {
    id: 'rte-klakah-tea-north-driving',
    evacuationPointId: 'shelter-tea-boyolali',
    name: 'Koridor Lingkar Merbabu (Klakah - Tarubatang - TEA Boyolali)',
    mode: 'driving',
    path: { type: 'LineString', coordinates: KLAKAH_TO_TEA_NORTH_COORDS },
    viaPoints: [
      { lat: -7.4725, lng: 110.4715 },
      { lat: -7.4825, lng: 110.5085 },
    ],
    distanceM: computeLineDistanceM(KLAKAH_TO_TEA_NORTH_COORDS),
    verifiedBy: 'sar-seed-01',
    verifiedAt: '2026-12-11T02:00:00Z',
    isActive: true,
  },
  {
    id: 'rte-klakah-tea-lencoh-driving',
    evacuationPointId: 'shelter-tea-boyolali',
    name: 'Jalur Provinsi Tebing Lencoh (Klakah - Cepogo)',
    mode: 'driving',
    path: { type: 'LineString', coordinates: KLAKAH_TO_TEA_LENCOH_COORDS },
    viaPoints: [
      { lat: -7.4885, lng: 110.4585 },
      { lat: -7.4955, lng: 110.4785 },
    ],
    distanceM: computeLineDistanceM(KLAKAH_TO_TEA_LENCOH_COORDS),
    verifiedBy: 'sar-seed-01',
    verifiedAt: '2026-12-11T02:00:00Z',
    isActive: true,
  },
  {
    id: 'rte-klakah-pakem-west-driving',
    evacuationPointId: 'shelter-pakem',
    name: 'Koridor Lingkar Barat (Klakah - Sawangan - Pakem)',
    mode: 'driving',
    path: { type: 'LineString', coordinates: KLAKAH_TO_PAKEM_WEST_COORDS },
    viaPoints: [
      { lat: -7.5165, lng: 110.3625 },
      { lat: -7.5985, lng: 110.3685 },
    ],
    distanceM: computeLineDistanceM(KLAKAH_TO_PAKEM_WEST_COORDS),
    verifiedBy: 'sar-seed-01',
    verifiedAt: '2026-12-11T02:00:00Z',
    isActive: true,
  },
  {
    id: 'rte-klakah-selo-walking',
    evacuationPointId: 'shelter-selo',
    name: 'Jalur Jalan Kaki Klakah - Samiran - Posko Selo',
    mode: 'walking',
    path: { type: 'LineString', coordinates: KLAKAH_TO_SELO_COORDS },
    viaPoints: [
      { lat: -7.4825, lng: 110.4295 },
      { lat: -7.4842, lng: 110.4465 },
    ],
    distanceM: computeLineDistanceM(KLAKAH_TO_SELO_COORDS),
    verifiedBy: 'sar-seed-01',
    verifiedAt: '2026-12-11T02:00:00Z',
    isActive: true,
  },
  {
    id: 'rte-jrakah-selo-driving',
    evacuationPointId: 'shelter-selo',
    name: 'Jalur Jrakah - Samiran - Posko Selo',
    mode: 'driving',
    path: { type: 'LineString', coordinates: JRAKAH_TO_SELO_COORDS },
    viaPoints: [{ lat: -7.4842, lng: 110.4465 }],
    distanceM: computeLineDistanceM(JRAKAH_TO_SELO_COORDS),
    verifiedBy: 'sar-seed-01',
    verifiedAt: '2026-12-11T02:00:00Z',
    isActive: true,
  },
  {
    id: 'rte-jrakah-tea-north-driving',
    evacuationPointId: 'shelter-tea-boyolali',
    name: 'Koridor Utara Merbabu (Jrakah - Tarubatang - TEA Boyolali)',
    mode: 'driving',
    path: { type: 'LineString', coordinates: JRAKAH_TO_TEA_NORTH_COORDS },
    viaPoints: [
      { lat: -7.4725, lng: 110.4715 },
      { lat: -7.4825, lng: 110.5085 },
    ],
    distanceM: computeLineDistanceM(JRAKAH_TO_TEA_NORTH_COORDS),
    verifiedBy: 'sar-seed-01',
    verifiedAt: '2026-12-11T02:00:00Z',
    isActive: true,
  },
  {
    id: 'rte-jrakah-selo-walking',
    evacuationPointId: 'shelter-selo',
    name: 'Jalur Jalan Kaki Jrakah - Samiran - Posko Selo',
    mode: 'walking',
    path: { type: 'LineString', coordinates: JRAKAH_TO_SELO_COORDS },
    viaPoints: [{ lat: -7.4842, lng: 110.4465 }],
    distanceM: computeLineDistanceM(JRAKAH_TO_SELO_COORDS),
    verifiedBy: 'sar-seed-01',
    verifiedAt: '2026-12-11T02:00:00Z',
    isActive: true,
  },
  {
    id: 'rte-turgo-pakem-west-driving',
    evacuationPointId: 'shelter-pakem',
    name: 'Jalur Barat Turgo - Turi - Posko Pakem',
    mode: 'driving',
    path: { type: 'LineString', coordinates: TURGO_TO_PAKEM_WEST_COORDS },
    viaPoints: [
      { lat: -7.5935, lng: 110.3985 },
      { lat: -7.6265, lng: 110.3965 },
    ],
    distanceM: computeLineDistanceM(TURGO_TO_PAKEM_WEST_COORDS),
    verifiedBy: 'sar-seed-01',
    verifiedAt: '2026-12-11T02:00:00Z',
    isActive: true,
  },
  {
    id: 'rte-turgo-pakem-west-walking',
    evacuationPointId: 'shelter-pakem',
    name: 'Jalur Jalan Kaki Turgo - Turi - Posko Pakem',
    mode: 'walking',
    path: { type: 'LineString', coordinates: TURGO_TO_PAKEM_WEST_COORDS },
    viaPoints: [
      { lat: -7.5935, lng: 110.3985 },
      { lat: -7.6265, lng: 110.3965 },
    ],
    distanceM: computeLineDistanceM(TURGO_TO_PAKEM_WEST_COORDS),
    verifiedBy: 'sar-seed-01',
    verifiedAt: '2026-12-11T02:00:00Z',
    isActive: true,
  },
];

function mapHazardTypeToZoneLevel(zone: HazardZoneRecord): ZoneLevel {
  if (zone.type === 'volcanic_krb3' || zone.type === 'lahar_corridor') {
    return 'BAHAYA';
  }
  if (zone.type === 'safe_zone') {
    return 'AMAN';
  }
  return 'RAWAN';
}

/**
 * Convert tactical HazardZoneRecord entries into ZoneShape[] contracts.
 * MultiPolygons are expanded into individual Polygons with deterministic IDs.
 */
export function mapHazardZonesToZoneShapes(
  records: readonly HazardZoneRecord[]
): ZoneShape[] {
  const shapes: ZoneShape[] = [];

  for (const record of records) {
    const level = mapHazardTypeToZoneLevel(record);
    const geom = record.geometry.geometry;

    if (geom.type === 'Polygon') {
      shapes.push({
        id: record.id,
        level,
        geometry: geom,
      });
    } else if (geom.type === 'MultiPolygon') {
      geom.coordinates.forEach((polyCoords, idx) => {
        shapes.push({
          id: `${record.id}#${idx}`,
          level,
          geometry: {
            type: 'Polygon',
            coordinates: polyCoords,
          },
        });
      });
    }
  }

  return shapes;
}

/**
 * Partition tactical RoadReport entries into blocked and limited lists.
 */
export function mapRoadReportsToRoutingReports(
  reports: readonly RoadReport[]
): { blocked: BlockingReport[]; limited: BlockingReport[] } {
  const blocked: BlockingReport[] = [];
  const limited: BlockingReport[] = [];

  for (const report of reports) {
    if (report.type === 'route_clear') continue;
    const item: BlockingReport = {
      id: report.id,
      location: {
        lat: report.coordinates[1],
        lng: report.coordinates[0],
      },
      radiusM: Math.max(report.bufferMeters || 100, 20),
    };

    if (report.isBlocking) {
      blocked.push(item);
    } else {
      limited.push(item);
    }
  }

  return { blocked, limited };
}
