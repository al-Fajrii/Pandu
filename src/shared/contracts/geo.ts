import type { Polygon } from 'geojson';

/**
 * Kontrak geometri lintas fitur.
 * Konversi koordinat HANYA lewat helper di file ini.
 *
 * GeoJSON memakai urutan [lng, lat].
 * Objek LatLng memakai { lat, lng }.
 */

export type LatLng = { lat: number; lng: number };

export type ZoneLevel = 'AMAN' | 'RAWAN' | 'BAHAYA';

export type ZoneKind = 'krb' | 'lahar';

export type ZoneShape = {
  id: string;
  level: ZoneLevel;
  geometry: Polygon;
  kind?: ZoneKind;
  label?: string;
};

export type LaharCorridorCacheRecord = {
  code: string;
  volcanoName: string;
  zones: ZoneShape[];
  source: string;
  updatedAt: string;
  waterwayCount: number;
};

export type BlockingReport = {
  id: string;
  location: LatLng;
  radiusM: number;
};

export function isValidLatLng(point: LatLng): boolean {
  return (
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}

/** GeoJSON [lng, lat] -> LatLng { lat, lng } */
export function fromGeoJsonCoord(coord: [number, number]): LatLng {
  return { lat: coord[1], lng: coord[0] };
}

/** LatLng { lat, lng } -> GeoJSON [lng, lat] */
export function toGeoJsonCoord(point: LatLng): [number, number] {
  return [point.lng, point.lat];
}

export function toGeoJsonPosition(point: LatLng): [number, number] {
  return toGeoJsonCoord(point);
}

export function fromGeoJsonPosition(position: [number, number]): LatLng {
  return fromGeoJsonCoord(position);
}