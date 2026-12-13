import * as turf from '@turf/turf';
import { KRB_SOURCE } from '../../../data/krbZones.ts';
import type { VolcanoSummary } from '../../../types/tactical.ts';
import {
  computeRouteTotalDistanceM,
  evaluateRoute,
  isOriginInDangerZone,
} from '../server/evaluate-route.ts';
import {
  SafeRoutingError,
  type AutomaticRouteSearchData,
  type BlockingReport,
  type LatLng,
  type SafeRouteResultItem,
  type TravelMode,
  type ZoneShape,
} from '../types.ts';
import { buildKrbZoneShapes, getMaxDangerDistanceKm } from './krb.ts';
import { fetchOsrmRoute, type OsrmRouteFetcher } from './osrm.ts';

const MAX_ORIGIN_DISTANCE_KM = 120;
const CANDIDATE_BEARING_OFFSETS = [-60, -30, 0, 30, 60];
const COMPASS_LABELS = [
  'Utara',
  'Timur Laut',
  'Timur',
  'Tenggara',
  'Selatan',
  'Barat Daya',
  'Barat',
  'Barat Laut',
];

export type AutomaticRouteCandidate = {
  bearing: number;
  label: string;
  destination: LatLng;
};

export type AutomaticRouteSearchInput = {
  origin: LatLng;
  volcano: VolcanoSummary;
  mode: TravelMode;
  zones: ZoneShape[];
  blocked: BlockingReport[];
  limited: BlockingReport[];
  now?: Date;
  fetchRoute?: OsrmRouteFetcher;
};

export function findNearestVolcano(
  origin: LatLng,
  volcanoes: readonly VolcanoSummary[]
): VolcanoSummary | undefined {
  if (volcanoes.length === 0) return undefined;

  const originPoint = turf.point([origin.lng, origin.lat]);
  let nearest: VolcanoSummary | undefined;
  let nearestKm = Infinity;

  for (const volcano of volcanoes) {
    const distanceKm = turf.distance(
      originPoint,
      turf.point(volcano.coordinates),
      { units: 'kilometers' }
    );
    if (distanceKm < nearestKm) {
      nearest = volcano;
      nearestKm = distanceKm;
    }
  }

  return nearest;
}

function normalizeBearing(bearing: number): number {
  return ((bearing % 360) + 360) % 360;
}

export function compassLabel(bearing: number): string {
  const index = Math.round(normalizeBearing(bearing) / 45) % 8;
  return COMPASS_LABELS[index];
}

function isPointInAnyDangerZone(
  point: LatLng,
  zones: readonly ZoneShape[]
): boolean {
  for (const zone of zones) {
    if (zone.level !== 'BAHAYA') continue;
    try {
      if (
        turf.booleanPointInPolygon(
          turf.point([point.lng, point.lat]),
          zone.geometry
        )
      ) {
        return true;
      }
    } catch {
      continue;
    }
  }
  return false;
}

export function buildAutomaticRouteCandidates(input: {
  origin: LatLng;
  volcano: VolcanoSummary;
  zones: readonly ZoneShape[];
}): AutomaticRouteCandidate[] {
  const { origin, volcano, zones } = input;
  const maxDangerKm = getMaxDangerDistanceKm(
    { lat: volcano.coordinates[1], lng: volcano.coordinates[0] },
    zones
  );
  const baseRadiusKm = Math.max(maxDangerKm + 2, 5);
  const awayBearing = turf.bearing(
    turf.point(volcano.coordinates),
    turf.point([origin.lng, origin.lat])
  );
  const startBearing = Number.isFinite(awayBearing) ? awayBearing : 180;

  const candidates: AutomaticRouteCandidate[] = [];
  const seen = new Set<string>();

  for (const offset of CANDIDATE_BEARING_OFFSETS) {
    const bearing = normalizeBearing(startBearing + offset);
    let radiusKm = baseRadiusKm;
    let destination: LatLng | null = null;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const point = turf.destination(
        turf.point(volcano.coordinates),
        radiusKm,
        bearing,
        { units: 'kilometers' }
      );
      const candidate = {
        lat: point.geometry.coordinates[1],
        lng: point.geometry.coordinates[0],
      };
      if (!isPointInAnyDangerZone(candidate, zones)) {
        destination = candidate;
        break;
      }
      radiusKm += 2;
    }

    if (!destination) continue;

    const key = `${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    candidates.push({
      bearing,
      label: compassLabel(bearing),
      destination,
    });
  }

  return candidates;
}

export async function searchAutomaticRoutes(
  input: AutomaticRouteSearchInput
): Promise<AutomaticRouteSearchData> {
  const { origin, volcano, mode, zones, blocked, limited } = input;
  const now = input.now ?? new Date();
  const fetchRoute = input.fetchRoute ?? fetchOsrmRoute;

  const dangerZones = zones.filter((zone) => zone.level === 'BAHAYA');
  if (dangerZones.length === 0) {
    throw new SafeRoutingError(
      422,
      'UNPROCESSABLE_ENTITY',
      `Zona KRB III resmi untuk ${volcano.name} belum tersedia. Rute otomatis tidak dapat dibuat.`
    );
  }

  const originToVolcanoKm = turf.distance(
    turf.point([origin.lng, origin.lat]),
    turf.point(volcano.coordinates),
    { units: 'kilometers' }
  );

  if (originToVolcanoKm > MAX_ORIGIN_DISTANCE_KM) {
    throw new SafeRoutingError(
      422,
      'UNPROCESSABLE_ENTITY',
      `Titik asal terlalu jauh dari ${volcano.name}. Gunakan GPS atau pilih titik di peta sekitar gunung.`
    );
  }

  const originInDanger = isOriginInDangerZone(origin, zones);
  const candidates = buildAutomaticRouteCandidates({ origin, volcano, zones });

  const fetched = await Promise.all(
    candidates.map(async (candidate) => {
      try {
        const geometry = await fetchRoute({
          origin,
          destination: candidate.destination,
          mode,
        });
        return { candidate, geometry };
      } catch {
        return null;
      }
    })
  );

  const routes: SafeRouteResultItem[] = [];

  for (const item of fetched) {
    if (!item || item.geometry.coordinates.length < 2) continue;
    const { candidate, geometry } = item;

    const verdict = evaluateRoute({
      origin,
      path: geometry,
      zones,
      blocked,
      limited,
    });
    if (!verdict.usable) continue;

    const endpoint = geometry.coordinates[geometry.coordinates.length - 1];
    const distanceM = Math.round(
      turf.length(turf.lineString(geometry.coordinates), { units: 'meters' })
    );
    const totalDistanceM = computeRouteTotalDistanceM(origin, geometry);
    const bearingKey = Math.round(candidate.bearing);

    routes.push({
      id: `auto-${volcano.code}-${bearingKey}-${Math.round(totalDistanceM)}`,
      name: `Rute otomatis (belum terverifikasi) - arah ${candidate.label}`,
      distanceM,
      totalDistanceM,
      warnings: verdict.warnings,
      verifiedAt: now.toISOString(),
      destination: {
        id: `auto-target-${volcano.code}-${bearingKey}`,
        name: `Titik luar KRB III - arah ${candidate.label}`,
        lat: endpoint[1],
        lng: endpoint[0],
      },
      path: geometry,
      viaPoints: [],
      mode,
      isAutomatic: true,
    });
  }

  routes.sort((a, b) => {
    const aWarn = a.warnings.length > 0 ? 1 : 0;
    const bWarn = b.warnings.length > 0 ? 1 : 0;
    if (aWarn !== bWarn) return aWarn - bWarn;
    return a.totalDistanceM - b.totalDistanceM;
  });

  return {
    originInDanger,
    routes: routes.slice(0, 3),
    isSimulationData: false,
    zonesUpdatedAt: KRB_SOURCE.retrievedAt,
    reportsUpdatedAt: null,
    isAutomatic: true,
  };
}

export function getKrbZonesForVolcano(volcanoCode: string): ZoneShape[] {
  return buildKrbZoneShapes(volcanoCode);
}
