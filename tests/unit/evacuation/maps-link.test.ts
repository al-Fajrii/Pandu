import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_MAPS_URL_LENGTH,
  buildFreshMapsUrl,
  buildMapsUrl,
  isSearchResultFresh,
} from '../../../src/features/evacuation/maps-link.ts';

test('U-MAP-01: URL memuat api=1, origin kosong, maksimum 3 waypoint, dan <= 2048 karakter', () => {
  const url = buildMapsUrl({
    routeStart: { lat: -7.5015, lng: 110.4095 },
    viaPoints: [
      { lat: -7.4725, lng: 110.4715 },
      { lat: -7.4825, lng: 110.5085 },
    ],
    destination: { lat: -7.5175, lng: 110.5172 },
    mode: 'driving',
  });

  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://www.google.com');
  assert.equal(parsed.pathname, '/maps/dir/');
  assert.equal(parsed.searchParams.get('api'), '1');
  assert.equal(parsed.searchParams.get('origin'), null);
  assert.equal(parsed.searchParams.get('destination'), '-7.517500,110.517200');
  assert.equal(parsed.searchParams.get('travelmode'), 'driving');

  const waypoints = (parsed.searchParams.get('waypoints') ?? '').split('|');
  assert.equal(waypoints.length, 3);
  assert.equal(waypoints[0], '-7.501500,110.409500');
  assert.equal(waypoints[1], '-7.472500,110.471500');
  assert.equal(waypoints[2], '-7.482500,110.508500');
  assert.ok(url.length <= MAX_MAPS_URL_LENGTH);

  assert.throws(
    () =>
      buildMapsUrl({
        routeStart: { lat: -7.5015, lng: 110.4095 },
        viaPoints: [
          { lat: -7.48, lng: 110.42 },
          { lat: -7.47, lng: 110.47 },
          { lat: -7.48, lng: 110.5 },
        ],
        destination: { lat: -7.5175, lng: 110.5172 },
        mode: 'walking',
      }),
    /TOO_MANY_WAYPOINTS/
  );
});

test('U-MAP-01b: tautan hanya dibuat dari hasil pencarian berumur < 60 detik', () => {
  const searchedAtMs = new Date('2026-12-12T03:00:00Z').getTime();

  assert.equal(isSearchResultFresh(searchedAtMs, searchedAtMs + 59_000), true);
  assert.equal(isSearchResultFresh(searchedAtMs, searchedAtMs + 60_000), false);
  assert.equal(isSearchResultFresh(null, searchedAtMs), false);

  const freshUrl = buildFreshMapsUrl({
    routeStart: { lat: -7.5015, lng: 110.4095 },
    viaPoints: [{ lat: -7.4842, lng: 110.4465 }],
    destination: { lat: -7.4885, lng: 110.4585 },
    mode: 'walking',
    searchedAtMs,
    nowMs: searchedAtMs + 30_000,
  });
  assert.ok(freshUrl.includes('travelmode=walking'));

  assert.throws(
    () =>
      buildFreshMapsUrl({
        routeStart: { lat: -7.5015, lng: 110.4095 },
        viaPoints: [],
        destination: { lat: -7.4885, lng: 110.4585 },
        mode: 'walking',
        searchedAtMs,
        nowMs: searchedAtMs + 61_000,
      }),
    /SEARCH_EXPIRED/
  );
});
