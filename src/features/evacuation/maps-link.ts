import { isValidLatLng } from '../safe-routing/server.ts';
import type { LatLng, MapsLinkInput } from './types.ts';

export const MAX_MAPS_URL_LENGTH = 2048;
export const MAX_SEARCH_FRESHNESS_MS = 60_000;

const fmt = (p: LatLng): string => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

/**
 * Check whether a route search result is still under 60 seconds old.
 */
export function isSearchResultFresh(
  searchedAtMs: number | null,
  nowMs: number = Date.now()
): boolean {
  if (searchedAtMs === null || !Number.isFinite(searchedAtMs)) return false;
  const ageMs = nowMs - searchedAtMs;
  return ageMs >= 0 && ageMs < MAX_SEARCH_FRESHNESS_MS;
}

/**
 * Build a Google Maps deep-link matching TDD section 5.3.
 * Omits origin so Maps uses the device GPS, limits waypoints to 3 (routeStart + max 2 viaPoints),
 * and enforces the 2048-character URL limit.
 */
export function buildMapsUrl(input: MapsLinkInput): string {
  if (input.viaPoints.length > 2) {
    throw new Error('TOO_MANY_WAYPOINTS');
  }

  if (!isValidLatLng(input.routeStart) || !isValidLatLng(input.destination)) {
    throw new Error('INVALID_COORDINATE');
  }

  for (const pt of input.viaPoints) {
    if (!isValidLatLng(pt)) {
      throw new Error('INVALID_COORDINATE');
    }
  }

  const params = new URLSearchParams({
    api: '1',
    destination: fmt(input.destination),
    waypoints: [input.routeStart, ...input.viaPoints].map(fmt).join('|'),
    travelmode: input.mode,
  });

  const url = `https://www.google.com/maps/dir/?${params.toString()}`;
  if (url.length > MAX_MAPS_URL_LENGTH) {
    throw new Error('URL_TOO_LONG');
  }

  return url;
}

/**
 * Build a Google Maps deep-link only if the route search result is under 60 seconds old.
 */
export function buildFreshMapsUrl(
  input: MapsLinkInput & { searchedAtMs: number; nowMs?: number }
): string {
  const nowMs = input.nowMs ?? Date.now();
  if (!isSearchResultFresh(input.searchedAtMs, nowMs)) {
    throw new Error('SEARCH_EXPIRED');
  }

  return buildMapsUrl({
    routeStart: input.routeStart,
    viaPoints: input.viaPoints,
    destination: input.destination,
    mode: input.mode,
  });
}
