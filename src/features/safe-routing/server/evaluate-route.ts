import * as turf from '@turf/turf';
import type { Feature, LineString, Position } from 'geojson';
import { toGeoJsonPosition } from '../schemas.ts';
import type {
  BlockingReport,
  LatLng,
  RouteVerdict,
  RouteWarning,
  ZoneShape,
} from '../types.ts';

const MAX_ORIGIN_TO_ROUTE_START_M = 500;
const COORD_EPSILON = 1e-9;

function coordsNearlyEqual(a: Position, b: Position): boolean {
  return Math.abs(a[0] - b[0]) <= COORD_EPSILON && Math.abs(a[1] - b[1]) <= COORD_EPSILON;
}

function buildTestPositions(origin: LatLng, path: LineString): Position[] {
  const raw: Position[] = [toGeoJsonPosition(origin), ...path.coordinates];
  const deduped: Position[] = [];
  for (const pos of raw) {
    const prev = deduped[deduped.length - 1];
    if (!prev || !coordsNearlyEqual(prev, pos)) {
      deduped.push([pos[0], pos[1]]);
    }
  }
  return deduped;
}

function isPointInZone(pos: Position, zone: ZoneShape): boolean {
  try {
    return turf.booleanPointInPolygon(turf.point(pos), zone.geometry);
  } catch {
    return false;
  }
}

function isPointInAnyZone(pos: Position, zones: readonly ZoneShape[]): boolean {
  for (const zone of zones) {
    if (isPointInZone(pos, zone)) return true;
  }
  return false;
}

function lineIntersectsAnyZone(
  line: Feature<LineString>,
  zones: readonly ZoneShape[]
): boolean {
  for (const zone of zones) {
    try {
      if (turf.booleanIntersects(line, zone.geometry)) {
        return true;
      }
    } catch {
      // Ignore malformed geometry safely without loosening verdict
    }
  }
  return false;
}

function isLineWithinAnyReport(
  line: Feature<LineString>,
  reports: readonly BlockingReport[]
): boolean {
  for (const report of reports) {
    const pt = turf.point(toGeoJsonPosition(report.location));
    const distanceM = turf.pointToLineDistance(pt, line, { units: 'meters' });
    if (distanceM <= report.radiusM) {
      return true;
    }
  }
  return false;
}

function splitSegmentByZoneBoundaries(
  start: Position,
  end: Position,
  zones: readonly ZoneShape[]
): Position[] {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= COORD_EPSILON * COORD_EPSILON) {
    return [start, end];
  }

  const segLine = turf.lineString([start, end]);
  const candidates: Array<{ t: number; pos: Position }> = [
    { t: 0, pos: start },
    { t: 1, pos: end },
  ];

  for (const zone of zones) {
    for (const ring of zone.geometry.coordinates) {
      if (ring.length < 2) continue;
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

  const ordered: Position[] = [];
  for (const item of candidates) {
    const prev = ordered[ordered.length - 1];
    if (!prev || !coordsNearlyEqual(prev, item.pos)) {
      ordered.push(item.pos);
    }
  }
  return ordered;
}

function exitsOriginDangerOnceWithoutReentry(
  positions: readonly Position[],
  originDangerZones: readonly ZoneShape[]
): boolean {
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
      const mid: Position = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

      const midInside = isPointInAnyZone(mid, originDangerZones);
      if (midInside) {
        if (hasExitedOriginDanger) {
          return false;
        }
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

/** Check whether a coordinate lies inside any active BAHAYA zone. */
export function isOriginInDangerZone(
  origin: LatLng,
  zones: readonly ZoneShape[]
): boolean {
  const dangerZones = zones.filter((zone) => zone.level === 'BAHAYA');
  return isPointInAnyZone(toGeoJsonPosition(origin), dangerZones);
}

/** Compute total route distance in meters including origin-to-routeStart connector. */
export function computeRouteTotalDistanceM(
  origin: LatLng,
  path: LineString
): number {
  const positions = buildTestPositions(origin, path);
  if (positions.length < 2) return 0;
  return Math.round(
    turf.length(turf.lineString(positions), { units: 'meters' })
  );
}

/**
 * Pure safe-routing evaluation function (TDD section 4).
 * Evaluates connector segment + curated path against danger zones and field reports.
 */
export function evaluateRoute(input: {
  origin: LatLng;
  path: LineString;
  zones: ZoneShape[];
  blocked: BlockingReport[];
  limited: BlockingReport[];
}): RouteVerdict {
  const { origin, path, zones, blocked, limited } = input;

  if (path.coordinates.length < 2) {
    return { usable: false, reason: 'TOO_FAR' };
  }

  const originPos = toGeoJsonPosition(origin);
  const routeStartPos = path.coordinates[0];
  const distanceToStartM = turf.distance(
    turf.point(originPos),
    turf.point(routeStartPos),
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
    const validSingleExit = exitsOriginDangerOnceWithoutReentry(
      testPositions,
      originDangerZones
    );
    if (!validSingleExit) {
      return { usable: false, reason: 'DANGER_ZONE' };
    }
  }

  const warnings: RouteWarning[] = [];
  const rawanZones = zones.filter((zone) => zone.level === 'RAWAN');
  if (lineIntersectsAnyZone(testLine, rawanZones)) {
    warnings.push('RAWAN');
  }

  if (isLineWithinAnyReport(testLine, limited)) {
    warnings.push('LIMITED');
  }

  return {
    usable: true,
    warnings,
  };
}
