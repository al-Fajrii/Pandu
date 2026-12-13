import * as turf from '@turf/turf';
import type { Position } from 'geojson';
import { getKrbVolcano, type KrbLevel } from '../../../data/krbZones.ts';
import type { LatLng, ZoneLevel, ZoneShape } from '../types.ts';

const LEVEL_MAP: Record<KrbLevel, ZoneLevel> = {
  1: 'AMAN',
  2: 'RAWAN',
  3: 'BAHAYA',
};

export function buildKrbZoneShapes(volcanoCode: string): ZoneShape[] {
  const krb = getKrbVolcano(volcanoCode);
  if (!krb) return [];

  const shapes: ZoneShape[] = [];

  for (const zone of krb.zones) {
    const level = LEVEL_MAP[zone.level];
    if (zone.geometry.type === 'Polygon') {
      shapes.push({
        id: `krb-${volcanoCode}-${zone.level}-${zone.lcode}-0`,
        level,
        geometry: zone.geometry,
      });
      continue;
    }

    zone.geometry.coordinates.forEach((polyCoords, idx) => {
      shapes.push({
        id: `krb-${volcanoCode}-${zone.level}-${zone.lcode}-${idx}`,
        level,
        geometry: {
          type: 'Polygon',
          coordinates: polyCoords,
        },
      });
    });
  }

  return shapes;
}

function collectRingPositions(zone: ZoneShape): Position[] {
  const positions: Position[] = [];
  for (const ring of zone.geometry.coordinates) {
    for (const position of ring) {
      positions.push(position);
    }
  }
  return positions;
}

export function getMaxDangerDistanceKm(
  center: LatLng,
  zones: readonly ZoneShape[]
): number {
  const centerPoint = turf.point([center.lng, center.lat]);
  let maxKm = 0;

  for (const zone of zones) {
    if (zone.level !== 'BAHAYA') continue;
    for (const position of collectRingPositions(zone)) {
      const distanceKm = turf.distance(centerPoint, turf.point(position), {
        units: 'kilometers',
      });
      if (distanceKm > maxKm) {
        maxKm = distanceKm;
      }
    }
  }

  return maxKm;
}
