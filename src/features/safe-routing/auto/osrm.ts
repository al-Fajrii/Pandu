import type { LineString } from 'geojson';
import type { LatLng, TravelMode } from '../types.ts';

type OsrmResponse = {
  code?: string;
  routes?: Array<{
    geometry?: LineString;
  }>;
};

const PROFILE_PATH: Record<TravelMode, string> = {
  driving: 'routed-car',
  walking: 'routed-foot',
};

const OSRM_BASE_URL = 'https://routing.openstreetmap.de';

export type OsrmRouteFetcher = (input: {
  origin: LatLng;
  destination: LatLng;
  mode: TravelMode;
}) => Promise<LineString>;

export async function fetchOsrmRoute(input: {
  origin: LatLng;
  destination: LatLng;
} & { mode: TravelMode }): Promise<LineString> {
  const profile = PROFILE_PATH[input.mode];
  const coordinates = [
    `${input.origin.lng.toFixed(5)},${input.origin.lat.toFixed(5)}`,
    `${input.destination.lng.toFixed(5)},${input.destination.lat.toFixed(5)}`,
  ].join(';');

  const url = `${OSRM_BASE_URL}/${profile}/route/v1/driving/${coordinates}?overview=full&geometries=geojson`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error('Layanan rute OSRM tidak merespons.');
    }

    const data = (await response.json()) as OsrmResponse;
    const geometry = data.routes?.[0]?.geometry;
    if (
      data.code !== 'Ok' ||
      !geometry ||
      geometry.type !== 'LineString' ||
      geometry.coordinates.length < 2
    ) {
      throw new Error('Rute OSRM tidak ditemukan untuk titik tersebut.');
    }

    return geometry;
  } finally {
    clearTimeout(timer);
  }
}
