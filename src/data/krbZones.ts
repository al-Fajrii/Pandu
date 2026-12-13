import type { FeatureCollection, Geometry } from 'geojson';
import type { VolcanoSummary } from '../types/tactical';
import krbZonesJson from './krb/krb-zones.json' with { type: 'json' };
import {
  buildVolcanoKrbGeoJsonFromDataset,
  type KrbSource,
  type KrbVolcano,
  type KrbZonesByCode,
  type VolcanoKrbFeatureProperties,
} from './krbZonesCore';

export * from './krbZonesCore';

export const KRB_SOURCE = krbZonesJson.source as KrbSource;

export const KRB_ZONES_BY_CODE = krbZonesJson.volcanoes as unknown as KrbZonesByCode;

export function getKrbVolcano(code: string): KrbVolcano | undefined {
  return KRB_ZONES_BY_CODE[code];
}

export function buildVolcanoKrbGeoJson(
  volcanoes: VolcanoSummary[]
): FeatureCollection<Geometry, VolcanoKrbFeatureProperties> {
  return buildVolcanoKrbGeoJsonFromDataset(volcanoes, KRB_ZONES_BY_CODE);
}
