import assert from 'node:assert/strict';
import test from 'node:test';
import type { LineString, Polygon } from 'geojson';
import {
  buildAutomaticRouteCandidates,
  compassLabel,
  findNearestVolcano,
  getKrbZonesForVolcano,
  searchAutomaticRoutes,
} from '../../../src/features/safe-routing/auto/auto-route.ts';
import type {
  LatLng,
  ZoneLevel,
  ZoneShape,
} from '../../../src/features/safe-routing/types.ts';
import type { VolcanoSummary } from '../../../src/types/tactical.ts';

function makeBox(
  id: string,
  level: ZoneLevel,
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number
): ZoneShape {
  const geometry: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  };
  return { id, level, geometry };
}

function makeVolcano(
  code: string,
  name: string,
  lng: number,
  lat: number
): VolcanoSummary {
  return {
    code,
    name,
    province: 'Jawa Tengah',
    alertLevel: 'Level III SIAGA',
    statusCode: 3,
    coordinates: [lng, lat],
    elevationM: 2900,
    updatedAt: '2026-12-13T00:00:00Z',
  };
}

function straightRoute(destination: LatLng): LineString {
  return {
    type: 'LineString',
    coordinates: [
      [110.4, -7.52],
      [destination.lng, destination.lat],
    ],
  };
}

const volcano = makeVolcano('MER', 'Merapi', 110.4, -7.5);
const danger = makeBox('danger', 'BAHAYA', 110.39, -7.51, 110.41, -7.49);
const origin = { lat: -7.52, lng: 110.4 };

test('U-AUTO-01: kandidat tujuan berada di luar KRB III dan mengarah menjauhi puncak', () => {
  const candidates = buildAutomaticRouteCandidates({
    origin,
    volcano,
    zones: [danger],
  });

  assert.ok(candidates.length > 0);
  for (const candidate of candidates) {
    assert.ok(candidate.destination.lat < -7.51);
    assert.ok(Number.isFinite(candidate.bearing));
    assert.ok(candidate.label.length > 0);
  }
});

test('U-AUTO-02: rute otomatis yang tidak memotong KRB III diterima dan diberi label belum terverifikasi', async () => {
  const result = await searchAutomaticRoutes({
    origin,
    volcano,
    mode: 'driving',
    zones: [danger],
    blocked: [],
    limited: [],
    now: new Date('2026-12-13T03:00:00Z'),
    fetchRoute: async ({ destination }) => straightRoute(destination),
  });

  assert.equal(result.isAutomatic, true);
  assert.equal(result.originInDanger, false);
  assert.ok(result.routes.length > 0);
  assert.ok(result.routes.length <= 3);
  assert.equal(result.routes[0].isAutomatic, true);
  assert.match(result.routes[0].name, /belum terverifikasi/);
  assert.match(result.routes[0].destination.name, /luar KRB III/);
  assert.equal(result.routes[0].verifiedAt, '2026-12-13T03:00:00.000Z');
});

test('U-AUTO-03: rute otomatis yang memotong KRB III ditolak', async () => {
  const result = await searchAutomaticRoutes({
    origin,
    volcano,
    mode: 'driving',
    zones: [danger],
    blocked: [],
    limited: [],
    fetchRoute: async () => ({
      type: 'LineString',
      coordinates: [
        [110.4, -7.52],
        [110.4, -7.48],
      ],
    }),
  });

  assert.deepEqual(result.routes, []);
});

test('U-AUTO-04: asal di dalam KRB III tetap boleh keluar satu kali', async () => {
  const result = await searchAutomaticRoutes({
    origin: { lat: -7.5, lng: 110.4 },
    volcano,
    mode: 'walking',
    zones: [danger],
    blocked: [],
    limited: [],
    fetchRoute: async ({ destination }) => ({
      type: 'LineString',
      coordinates: [
        [110.4, -7.5],
        [destination.lng, destination.lat],
      ],
    }),
  });

  assert.equal(result.originInDanger, true);
  assert.ok(result.routes.length > 0);
  assert.equal(result.routes[0].mode, 'walking');
});

test('U-AUTO-05: rute yang melewati zona RAWAN diberi peringatan', async () => {
  const rawan = makeBox('rawan', 'RAWAN', 110.395, -7.528, 110.405, -7.524);
  const result = await searchAutomaticRoutes({
    origin,
    volcano,
    mode: 'driving',
    zones: [danger, rawan],
    blocked: [],
    limited: [],
    fetchRoute: async ({ destination }) => straightRoute(destination),
  });

  assert.ok(result.routes.length > 0);
  assert.ok(result.routes.some((route) => route.warnings.includes('RAWAN')));
});

test('U-AUTO-06: asal terlalu jauh dari gunung ditolak dengan pesan jelas', async () => {
  await assert.rejects(
    () =>
      searchAutomaticRoutes({
        origin: { lat: -6.2, lng: 106.8 },
        volcano,
        mode: 'driving',
        zones: [danger],
        blocked: [],
        limited: [],
      }),
    (error) =>
      error instanceof Error &&
      (error as Error & { status?: number }).status === 422 &&
      /terlalu jauh/i.test(error.message)
  );
});

test('U-AUTO-07: tanpa KRB III resmi, rute otomatis tidak dibuat', async () => {
  await assert.rejects(
    () =>
      searchAutomaticRoutes({
        origin,
        volcano,
        mode: 'driving',
        zones: [],
        blocked: [],
        limited: [],
      }),
    (error) =>
      error instanceof Error &&
      (error as Error & { status?: number }).status === 422 &&
      /KRB III resmi/i.test(error.message)
  );
});

test('U-AUTO-08: gunung terdekat dan arah kompas dihitung benar', () => {
  const merapi = makeVolcano('MER', 'Merapi', 110.442, -7.542);
  const semeru = makeVolcano('SMR', 'Semeru', 112.92, -8.108);

  assert.equal(
    findNearestVolcano({ lat: -7.55, lng: 110.45 }, [merapi, semeru])?.code,
    'MER'
  );
  assert.equal(
    findNearestVolcano({ lat: -8.1, lng: 112.9 }, [merapi, semeru])?.code,
    'SMR'
  );
  assert.equal(compassLabel(0), 'Utara');
  assert.equal(compassLabel(90), 'Timur');
  assert.equal(compassLabel(180), 'Selatan');
  assert.equal(compassLabel(270), 'Barat');
});

test('U-AUTO-09: KRB resmi tersedia untuk Merapi dan Hobal tidak memiliki poligon KRB', () => {
  const merapiZones = getKrbZonesForVolcano('MER');
  assert.ok(merapiZones.some((zone) => zone.level === 'BAHAYA'));
  assert.ok(merapiZones.some((zone) => zone.level === 'RAWAN'));
  assert.ok(merapiZones.some((zone) => zone.level === 'AMAN'));
  assert.deepEqual(getKrbZonesForVolcano('HOB'), []);
});
