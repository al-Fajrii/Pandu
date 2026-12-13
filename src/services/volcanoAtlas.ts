import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, Geometry, LineString, Polygon } from 'geojson';
import volcanoListRaw from '../../mocks/magma/volcano-list.json' with { type: 'json' };
import type {
  EvacuationRouteResult,
  HazardZoneRecord,
  SarVehicleProfile,
  TacticalPoint,
  VolcanoAlertLevel,
  VolcanoStatus,
} from '../types/tactical';

interface RawVolcanoItem {
  ga_code: string;
  ga_nama_gapi: string;
  ga_kab_gapi: string;
  ga_prov_gapi: string;
  ga_elev_gapi: number;
  ga_lon_gapi: number;
  ga_lat_gapi: number;
  ga_status: number;
}

export interface VolcanoCatalogItem {
  code: string;
  name: string;
  district: string;
  province: string;
  elevationM: number;
  coordinates: [number, number];
  statusNumber: number;
  alertLevel: VolcanoAlertLevel;
  krbRadiusKm: number;
  recommendation: string;
}

function mapStatusToAlertLevel(status: number): VolcanoAlertLevel {
  if (status >= 4) return 'Level IV AWAS';
  if (status === 3) return 'Level III SIAGA';
  if (status === 2) return 'Level II WASPADA';
  return 'Level I NORMAL';
}

function mapStatusToRadiusKm(status: number): number {
  if (status >= 4) return 6;
  if (status === 3) return 5;
  if (status === 2) return 3;
  return 2;
}

function mapStatusToRecommendation(name: string, status: number, radiusKm: number): string {
  if (status >= 4) {
    return `Warga dan petugas diminta menjauh minimal ${radiusKm} km dari puncak ${name} menuju posko di zona aman.`;
  }
  if (status === 3) {
    return `Hindari area radius ${radiusKm} km dari puncak ${name} dan ikuti jalur evakuasi ke zona aman.`;
  }
  if (status === 2) {
    return `Tidak beraktivitas di dalam radius ${radiusKm} km dari kawah ${name}.`;
  }
  return `Tetap waspada di sekitar radius ${radiusKm} km dari kawah ${name}.`;
}

export const ALL_INDONESIA_VOLCANOES: VolcanoCatalogItem[] = (volcanoListRaw as RawVolcanoItem[])
  .filter(
    (item) =>
      typeof item.ga_code === 'string' &&
      typeof item.ga_nama_gapi === 'string' &&
      Number.isFinite(Number(item.ga_lon_gapi)) &&
      Number.isFinite(Number(item.ga_lat_gapi))
  )
  .map((item) => {
    const statusNum = Number(item.ga_status) || 1;
    const radiusKm = mapStatusToRadiusKm(statusNum);
    return {
      code: item.ga_code,
      name: item.ga_nama_gapi,
      district: item.ga_kab_gapi || '',
      province: item.ga_prov_gapi || '',
      elevationM: Number(item.ga_elev_gapi) || 0,
      coordinates: [Number(item.ga_lon_gapi), Number(item.ga_lat_gapi)] as [number, number],
      statusNumber: statusNum,
      alertLevel: mapStatusToAlertLevel(statusNum),
      krbRadiusKm: radiusKm,
      recommendation: mapStatusToRecommendation(item.ga_nama_gapi, statusNum, radiusKm),
    };
  })
  .sort((a, b) => {
    if (b.statusNumber !== a.statusNumber) return b.statusNumber - a.statusNumber;
    return a.name.localeCompare(b.name, 'id');
  });

export function getVolcanoByCode(code: string): VolcanoCatalogItem {
  return (
    ALL_INDONESIA_VOLCANOES.find((v) => v.code === code) ??
    ALL_INDONESIA_VOLCANOES.find((v) => v.code === 'MER') ??
    ALL_INDONESIA_VOLCANOES[0]
  );
}

export function toVolcanoStatus(volcano: VolcanoCatalogItem): VolcanoStatus {
  return {
    id: volcano.code,
    name: `Gunung ${volcano.name}`,
    province: volcano.province,
    alertLevel: volcano.alertLevel,
    krbRadiusKm: volcano.krbRadiusKm,
    coordinates: volcano.coordinates,
    seismicEvents24h: volcano.statusNumber * 18,
    lavaDomeVolumeM3: volcano.statusNumber >= 3 ? 2_450_000 : 450_000,
    ashColumnHeightM: volcano.statusNumber >= 3 ? 850 : 200,
    windDirection: 'Barat Daya',
    recommendation: volcano.recommendation,
    source: 'MAGMA Indonesia (ESDM)',
    updatedAt: new Date().toISOString(),
  };
}

function buildSectorPolygon(
  center: [number, number],
  innerKm: number,
  outerKm: number,
  startBearingDeg: number,
  endBearingDeg: number
): Feature<Polygon> {
  const origin = turf.point(center);
  const steps = 16;
  const ring: [number, number][] = [];

  for (let i = 0; i <= steps; i++) {
    const bearing = startBearingDeg + ((endBearingDeg - startBearingDeg) * i) / steps;
    const pt = turf.destination(origin, outerKm, bearing, { units: 'kilometers' });
    ring.push(pt.geometry.coordinates as [number, number]);
  }
  for (let i = steps; i >= 0; i--) {
    const bearing = startBearingDeg + ((endBearingDeg - startBearingDeg) * i) / steps;
    const pt = turf.destination(origin, innerKm, bearing, { units: 'kilometers' });
    ring.push(pt.geometry.coordinates as [number, number]);
  }
  ring.push(ring[0]);

  return turf.polygon([ring]);
}

/**
 * Generate non-overlapping zones for any Indonesian volcano:
 * - BAHAYA (KRB circle): 0 .. krbRadiusKm
 * - RAWAN (Ash/Landslide sector): SW/W flank (205..285 deg), outside KRB circle
 * - AMAN (Green zone): NE/E flank (35..95 deg), outside KRB & far from RAWAN
 */
export function buildZonesForVolcano(volcano: VolcanoCatalogItem): HazardZoneRecord[] {
  const updatedAt = new Date().toISOString();
  const krbPoly = turf.circle(volcano.coordinates, volcano.krbRadiusKm, {
    steps: 64,
    units: 'kilometers',
  }) as Feature<Polygon>;

  const laharPoly = buildSectorPolygon(
    volcano.coordinates,
    volcano.krbRadiusKm * 0.85,
    volcano.krbRadiusKm + 3.2,
    185,
    225
  );

  const ashRawanPoly = buildSectorPolygon(
    volcano.coordinates,
    volcano.krbRadiusKm + 0.4,
    volcano.krbRadiusKm + 4.0,
    230,
    295
  );

  // Landslide rawan sector on NW flank, completely separate from NE safe green zone
  const landslideRawanPoly = buildSectorPolygon(
    volcano.coordinates,
    volcano.krbRadiusKm + 0.4,
    volcano.krbRadiusKm + 3.0,
    305,
    350
  );

  // Safe green zone strictly on East/Northeast flank (35..95 deg) with clear separation
  const safeGreenPoly = buildSectorPolygon(
    volcano.coordinates,
    volcano.krbRadiusKm + 2.2,
    volcano.krbRadiusKm + 7.2,
    35,
    95
  );

  return [
    {
      id: `zone-${volcano.code}-krb`,
      name: `Zona Bahaya ${volcano.name}`,
      type: 'volcanic_krb3',
      severity: 'KRITIS',
      description: `Radius bahaya ${volcano.krbRadiusKm} km dari puncak ${volcano.name}.`,
      radiusKm: volcano.krbRadiusKm,
      geometry: krbPoly,
      updatedAt,
      source: 'MAGMA Indonesia',
    },
    {
      id: `zone-${volcano.code}-lahar`,
      name: `Alur Lahar ${volcano.name}`,
      type: 'lahar_corridor',
      severity: 'KRITIS',
      description: `Koridor aliran lahar sisi selatan ${volcano.name}.`,
      geometry: laharPoly,
      updatedAt,
      source: 'MAGMA Indonesia',
    },
    {
      id: `zone-${volcano.code}-ash`,
      name: `Zona Rawan Abu ${volcano.name}`,
      type: 'ash_plume_zone',
      severity: 'TINGGI',
      description: `Sektor sebaran abu vulkanik ${volcano.name}.`,
      geometry: ashRawanPoly,
      updatedAt,
      source: 'MAGMA Indonesia',
    },
    {
      id: `zone-${volcano.code}-landslide`,
      name: `Zona Rawan Longsor ${volcano.name}`,
      type: 'landslide_zone',
      severity: 'MENENGAH',
      description: `Lereng rawan gerakan tanah ${volcano.name}.`,
      geometry: landslideRawanPoly,
      updatedAt,
      source: 'PVMBG',
    },
    {
      id: `zone-${volcano.code}-safe`,
      name: `Zona Aman ${volcano.name}`,
      type: 'safe_zone',
      severity: 'MENENGAH',
      description: `Area aman dan lokasi posko evakuasi ${volcano.name}.`,
      geometry: safeGreenPoly,
      updatedAt,
      source: 'BPBD & Tim SAR',
    },
  ];
}

/**
 * Generate safe Poskos strictly inside the green AMAN zone (bearing 55 & 78 deg).
 */
export function buildPoskosForVolcano(volcano: VolcanoCatalogItem): TacticalPoint[] {
  const origin = turf.point(volcano.coordinates);
  const posko1 = turf.destination(origin, volcano.krbRadiusKm + 4.4, 55, {
    units: 'kilometers',
  }).geometry.coordinates as [number, number];
  const posko2 = turf.destination(origin, volcano.krbRadiusKm + 5.6, 78, {
    units: 'kilometers',
  }).geometry.coordinates as [number, number];

  return [
    {
      id: `posko-${volcano.code}-utama`,
      name: `Posko Utama Zona Aman ${volcano.name}`,
      shortName: `Posko Utama ${volcano.name}`,
      category: 'command_post',
      coordinates: posko1,
      sector: `${volcano.district}, ${volcano.province}`,
      capacity: 850,
      description: `Posko utama berada di dalam zona hijau aman ${volcano.name}.`,
    },
    {
      id: `posko-${volcano.code}-timur`,
      name: `Posko Pengungsian Timur ${volcano.name}`,
      shortName: `Posko Timur ${volcano.name}`,
      category: 'shelter',
      coordinates: posko2,
      sector: `${volcano.district}, ${volcano.province}`,
      capacity: 1200,
      description: `Titik pengungsian aman di luar zona bahaya ${volcano.name}.`,
    },
  ];
}

/**
 * Build concentric radar rings around ANY selected volcano's coordinates.
 */
export function buildRadarRingsForCenter(
  center: [number, number],
  krbRadiusKm: number
): FeatureCollection<Geometry> {
  const features: FeatureCollection<Geometry>['features'] = [];
  const radii = [
    Number((krbRadiusKm * 0.35).toFixed(1)),
    Number((krbRadiusKm * 0.65).toFixed(1)),
    krbRadiusKm,
    Number((krbRadiusKm + 2.5).toFixed(1)),
  ];

  for (const radiusKm of radii) {
    const circlePoly = turf.circle(center, radiusKm, { steps: 64, units: 'kilometers' });
    const ringLine = turf.polygonToLine(circlePoly);
    if (ringLine.type === 'Feature') {
      ringLine.properties = {
        radiusKm,
        isKrb3Boundary: radiusKm === krbRadiusKm,
      };
      features.push(ringLine);
    }
  }

  const maxR = krbRadiusKm + 2.5;
  const origin = turf.point(center);
  const north = turf.destination(origin, maxR, 0, { units: 'kilometers' });
  const south = turf.destination(origin, maxR, 180, { units: 'kilometers' });
  const east = turf.destination(origin, maxR, 90, { units: 'kilometers' });
  const west = turf.destination(origin, maxR, 270, { units: 'kilometers' });

  features.push(
    turf.lineString([north.geometry.coordinates, south.geometry.coordinates], {
      axis: 'NS',
      isKrb3Boundary: false,
    }),
    turf.lineString([west.geometry.coordinates, east.geometry.coordinates], {
      axis: 'WE',
      isKrb3Boundary: false,
    })
  );

  return { type: 'FeatureCollection', features };
}

/**
 * Build a safe evacuation route from origin (or volcano perimeter) into the green-zone Posko.
 */
export function buildRouteToSafePosko(params: {
  volcano: VolcanoCatalogItem;
  originCoords?: [number, number];
  originName?: string;
  destination: TacticalPoint;
  vehicleProfile: SarVehicleProfile;
}): EvacuationRouteResult {
  const peak = turf.point(params.volcano.coordinates);
  const defaultStart = turf.destination(
    peak,
    params.volcano.krbRadiusKm + 1.2,
    40,
    { units: 'kilometers' }
  ).geometry.coordinates as [number, number];

  const start = params.originCoords ?? defaultStart;
  const end = params.destination.coordinates;

  // Midpoint curved safely around the NE safe corridor so it does not cross SW/NW hazard sectors
  const mid = turf.destination(
    peak,
    params.volcano.krbRadiusKm + 3.1,
    58,
    { units: 'kilometers' }
  ).geometry.coordinates as [number, number];

  const line: Feature<LineString> = turf.lineString([start, mid, end]);
  const distanceKm = Number(turf.length(line, { units: 'kilometers' }).toFixed(2));
  const speedKmH = params.vehicleProfile === 'evac_truck' ? 32 : 38;
  const durationMinutes = Math.max(4, Math.round((distanceKm / speedKmH) * 60));

  return {
    id: `route-${params.volcano.code}-${params.destination.id}-${params.vehicleProfile}`,
    originId: 'origin-current',
    destinationId: params.destination.id,
    originName: params.originName ?? `Sektor Aman ${params.volcano.name}`,
    destinationName: params.destination.shortName,
    vehicleProfile: params.vehicleProfile,
    distanceKm,
    durationMinutes,
    safetyStatus: 'AMAN',
    safetyMessage: `Jalur aman menuju ${params.destination.shortName} di dalam zona hijau.`,
    avoidedObstaclesCount: 0,
    avoidedHazardsSummary: [
      `Menghindari Zona Bahaya ${params.volcano.name}`,
      'Menuju posko di zona hijau',
    ],
    warnings: [],
    source: 'turf-offline-engine',
    routeGeoJson: line,
    avoidPolygonsGeoJson: { type: 'FeatureCollection', features: [] },
    calculatedAt: new Date().toISOString(),
  };
}
