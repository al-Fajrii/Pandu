import * as turf from '@turf/turf';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';
import type { VolcanoSummary } from '../types/tactical';

export type KrbLevel = 1 | 2 | 3;

export interface KrbZone {
  level: KrbLevel;
  lcode: string;
  year: number | null;
  geometry: Polygon | MultiPolygon;
}

export interface KrbVolcano {
  name: string;
  year: number | null;
  zones: KrbZone[];
}

export type KrbZonesByCode = Record<string, KrbVolcano>;

export interface KrbSource {
  name: string;
  url: string;
  retrievedAt: string;
  note: string;
}

export const RADAR_RADII_BY_STATUS: Record<1 | 2 | 3 | 4, number[]> = {
  1: [1.5],
  2: [1.5, 3],
  3: [1.5, 3, 5],
  4: [1.5, 3, 5, 7.5],
};

export interface VolcanoKrbFeatureProperties {
  volcanoCode: string;
  statusCode: 1 | 2 | 3 | 4;
  krbLevel: KrbLevel | null;
  lcode: string | null;
  krbYear: number | null;
  isSchematic: boolean;
  isKrb3Boundary: boolean;
  radiusKm: number | null;
  isCrosshair: boolean;
}

function crosshairFeatures(
  center: [number, number],
  outerKm: number,
  volcano: VolcanoSummary
): Array<Feature<Geometry, VolcanoKrbFeatureProperties>> {
  const north = turf.destination(turf.point(center), outerKm, 0, { units: 'kilometers' });
  const south = turf.destination(turf.point(center), outerKm, 180, { units: 'kilometers' });
  const east = turf.destination(turf.point(center), outerKm, 90, { units: 'kilometers' });
  const west = turf.destination(turf.point(center), outerKm, 270, { units: 'kilometers' });

  const properties: VolcanoKrbFeatureProperties = {
    volcanoCode: volcano.code,
    statusCode: volcano.statusCode,
    krbLevel: null,
    lcode: null,
    krbYear: null,
    isSchematic: true,
    isKrb3Boundary: false,
    radiusKm: outerKm,
    isCrosshair: true,
  };

  const crosshair = (
    from: Position,
    to: Position
  ): Feature<Geometry, VolcanoKrbFeatureProperties> => ({
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [from, to] },
    properties: { ...properties },
  });

  return [
    crosshair(north.geometry.coordinates, south.geometry.coordinates),
    crosshair(west.geometry.coordinates, east.geometry.coordinates),
  ];
}

export function buildVolcanoKrbGeoJsonFromDataset(
  volcanoes: VolcanoSummary[],
  zonesByCode: KrbZonesByCode
): FeatureCollection<Geometry, VolcanoKrbFeatureProperties> {
  const features: Array<Feature<Geometry, VolcanoKrbFeatureProperties>> = [];

  for (const volcano of volcanoes) {
    const krb = zonesByCode[volcano.code];

    if (krb && krb.zones.length > 0) {
      for (const zone of krb.zones) {
        features.push({
          type: 'Feature',
          geometry: zone.geometry,
          properties: {
            volcanoCode: volcano.code,
            statusCode: volcano.statusCode,
            krbLevel: zone.level,
            lcode: zone.lcode,
            krbYear: zone.year,
            isSchematic: false,
            isKrb3Boundary: zone.level === 3,
            radiusKm: null,
            isCrosshair: false,
          },
        });
      }
      continue;
    }

    const radii = RADAR_RADII_BY_STATUS[volcano.statusCode];
    for (const radiusKm of radii) {
      const circlePoly = turf.circle(volcano.coordinates, radiusKm, {
        steps: 72,
        units: 'kilometers',
      });
      const ringLine = turf.polygonToLine(circlePoly);
      if (ringLine.type === 'Feature') {
        features.push({
          type: 'Feature',
          geometry: ringLine.geometry,
          properties: {
            volcanoCode: volcano.code,
            statusCode: volcano.statusCode,
            krbLevel: null,
            lcode: null,
            krbYear: null,
            isSchematic: true,
            isKrb3Boundary: radiusKm === 5,
            radiusKm,
            isCrosshair: false,
          },
        });
      }
    }

    if (volcano.statusCode >= 3) {
      features.push(...crosshairFeatures(volcano.coordinates, radii[radii.length - 1] ?? 5, volcano));
    }
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}
