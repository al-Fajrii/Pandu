import assert from 'node:assert/strict';
import test from 'node:test';
import * as turf from '@turf/turf';
import {
  CURATED_EVACUATION_POINTS,
  CURATED_VERIFIED_ROUTES,
} from '../../../src/data/verifiedEvacuationData.ts';
import { buildMapsUrl } from '../../../src/features/evacuation/maps-link.ts';
import {
  createEvacuationPoint,
  createMemoryEvacuationPointStore,
  listEvacuationPoints,
} from '../../../src/features/evacuation/server/evacuation-point-service.ts';
import {
  createMemorySafeRouteStore,
  createRouteRateLimiter,
  createSafeRoute,
  searchSafeRoutes,
} from '../../../src/features/safe-routing/server/route-service.ts';
import {
  SafeRoutingError,
  type ZoneShape,
} from '../../../src/features/safe-routing/types.ts';
import { AppHttpError } from '../../../src/shared/lib/http.ts';

function buildMerapiTestZones(): ZoneShape[] {
  const krb3 = turf.circle([110.4461, -7.5407], 5, {
    steps: 48,
    units: 'kilometers',
  });
  const landslideSelo = turf.polygon([
    [
      [110.472, -7.482],
      [110.498, -7.486],
      [110.506, -7.503],
      [110.489, -7.512],
      [110.468, -7.501],
      [110.472, -7.482],
    ],
  ]);

  return [
    { id: 'krb3-merapi-5km', level: 'BAHAYA', geometry: krb3.geometry },
    {
      id: 'landslide-ne-selo',
      level: 'RAWAN',
      geometry: landslideSelo.geometry,
    },
  ];
}

test('I-SEC-01: PUBLIC mendapat 403 dan tamu mendapat 401 pada mutasi titik evakuasi & rute SAR', async () => {
  const now = new Date('2026-12-12T03:00:00Z');
  const pointStore = createMemoryEvacuationPointStore();
  const routeStore = createMemorySafeRouteStore();

  const validPointPayload = {
    name: 'Posko Darurat Cepogo',
    address: 'Jl. Raya Cepogo KM 2, Boyolali',
    lat: -7.515,
    lng: 110.51,
    capacity: 800,
  };

  const validRoutePayload = {
    evacuationPointId: 'shelter-tea-boyolali',
    name: 'Jalur Alternatif Utara',
    mode: 'driving',
    path: {
      type: 'LineString',
      coordinates: [
        [110.4585, -7.4885],
        [110.5085, -7.4825],
        [110.5172, -7.5175],
      ],
    },
    viaPoints: [{ lat: -7.4825, lng: 110.5085 }],
  };

  await assert.rejects(
    () =>
      createEvacuationPoint(validPointPayload, {
        now,
        store: pointStore,
        requireSarActor: async () => {
          throw new SafeRoutingError(401, 'UNAUTHORIZED', 'Harus masuk terlebih dahulu.');
        },
      }),
    (err: unknown) => err instanceof SafeRoutingError && err.status === 401
  );

  await assert.rejects(
    () =>
      createEvacuationPoint(validPointPayload, {
        now,
        store: pointStore,
        requireSarActor: async () => ({ id: 'user-public', role: 'PUBLIC' }),
      }),
    (err: unknown) => err instanceof SafeRoutingError && err.status === 403
  );

  await assert.rejects(
    () =>
      createSafeRoute(validRoutePayload, {
        now,
        store: routeStore,
        requireSarActor: async () => ({ id: 'user-public', role: 'PUBLIC' }),
      }),
    (err: unknown) => err instanceof SafeRoutingError && err.status === 403
  );

  const createdPoint = await createEvacuationPoint(validPointPayload, {
    now,
    store: pointStore,
    requireSarActor: async () => ({ id: 'sar-01', role: 'SAR' }),
  });
  assert.equal(createdPoint.data.name, 'Posko Darurat Cepogo');

  const createdRoute = await createSafeRoute(validRoutePayload, {
    now,
    store: routeStore,
    requireSarActor: async () => ({ id: 'sar-01', role: 'SAR' }),
  });
  assert.equal(createdRoute.data.verifiedBy, 'sar-01');
  assert.equal(createdRoute.data.verifiedAt, '2026-12-12T03:00:00.000Z');
});

test('E2E-01 & E2E-02: laporan BLOCKED menghilangkan rute terdampak, hasil max 3 terurut, dan tautan Maps valid', async () => {
  const now = new Date('2026-12-12T03:00:00Z');
  const zones = buildMerapiTestZones();
  const rateLimiter = createRouteRateLimiter();

  // Pencarian awal dari Dusun Klakah
  const initialSearch = await searchSafeRoutes(
    {
      origin: { lat: -7.5015, lng: 110.4095 },
      mode: 'driving',
    },
    {
      now,
      rateLimiter,
      getActiveZones: async () => ({
        zones,
        updatedAt: now.toISOString(),
        isSimulationData: true,
      }),
      getActiveReports: async () => ({
        blocked: [],
        limited: [],
        updatedAt: now.toISOString(),
        isSimulationData: true,
      }),
    }
  );

  assert.equal(initialSearch.data.originInDanger, false);
  assert.ok(initialSearch.data.routes.length > 0 && initialSearch.data.routes.length <= 3);
  // Rute tanpa peringatan harus berada di peringkat sebelum rute dengan peringatan RAWAN
  assert.deepEqual(initialSearch.data.routes[0].warnings, []);

  // Tambah laporan BLOCKED pada Simpang Samiran (memblokir jalur Klakah -> Selo & Klakah -> TEA utara)
  const afterBlocked = await searchSafeRoutes(
    {
      origin: { lat: -7.5015, lng: 110.4095 },
      mode: 'driving',
    },
    {
      now,
      rateLimiter,
      getActiveZones: async () => ({
        zones,
        updatedAt: now.toISOString(),
        isSimulationData: true,
      }),
      getActiveReports: async () => ({
        blocked: [
          {
            id: 'rep-samiran-blocked',
            location: { lat: -7.4842, lng: 110.4465 },
            radiusM: 150,
          },
        ],
        limited: [],
        updatedAt: now.toISOString(),
        isSimulationData: true,
      }),
    }
  );

  const returnedIds = afterBlocked.data.routes.map((r) => r.id);
  assert.equal(returnedIds.includes('rte-klakah-selo-driving'), false);
  assert.equal(returnedIds.includes('rte-klakah-tea-north-driving'), false);
  assert.equal(returnedIds.includes('rte-klakah-pakem-west-driving'), true);

  // Bangun tautan Google Maps dari rute hasil pencarian
  const chosenRoute = afterBlocked.data.routes[0];
  const [startLng, startLat] = chosenRoute.path.coordinates[0];
  const mapsUrl = buildMapsUrl({
    routeStart: { lat: startLat, lng: startLng },
    viaPoints: chosenRoute.viaPoints,
    destination: {
      lat: chosenRoute.destination.lat,
      lng: chosenRoute.destination.lng,
    },
    mode: chosenRoute.mode,
  });
  assert.ok(mapsUrl.startsWith('https://www.google.com/maps/dir/?api=1'));
});

test('Aturan keselamatan: kegagalan memuat zona/laporan menggagalkan pencarian rute dan daftar titik evakuasi urut jarak', async () => {
  const now = new Date('2026-12-12T03:00:00Z');

  await assert.rejects(
    () =>
      searchSafeRoutes(
        { origin: { lat: -7.5015, lng: 110.4095 }, mode: 'driving' },
        {
          now,
          rateLimiter: createRouteRateLimiter(),
          getActiveZones: async () => {
            throw new Error('DB down');
          },
          getActiveReports: async () => ({
            blocked: [],
            limited: [],
            updatedAt: null,
          }),
        }
      ),
    (err: unknown) => err instanceof SafeRoutingError && err.status === 502
  );

  const listRes = await listEvacuationPoints(
    { lat: -7.5015, lng: 110.4095 },
    { now }
  );
  assert.equal(listRes.data.points.length, CURATED_EVACUATION_POINTS.length);
  assert.ok(
    (listRes.data.points[0].distanceM ?? 0) <= (listRes.data.points[1].distanceM ?? 0)
  );
  assert.ok(CURATED_VERIFIED_ROUTES.length >= 6);
});

test('Kontrak tambahan TDD: originInDanger, rate limit 30/menit, dan AppHttpError', async () => {
  const now = new Date('2026-12-12T03:00:00Z');
  const zones = buildMerapiTestZones();
  const rateLimiter = createRouteRateLimiter();

  // Origin di dalam KRB III (radius 5 KM dari puncak Merapi [110.4461, -7.5407])
  const dangerRes = await searchSafeRoutes(
    {
      origin: { lat: -7.52, lng: 110.4461 },
      mode: 'driving',
    },
    {
      now,
      clientKey: 'ip-test-danger',
      rateLimiter,
      getActiveZones: async () => ({
        zones,
        updatedAt: now.toISOString(),
        isSimulationData: true,
      }),
      getActiveReports: async () => ({
        blocked: [],
        limited: [],
        updatedAt: now.toISOString(),
        isSimulationData: true,
      }),
    }
  );
  assert.equal(dangerRes.data.originInDanger, true);
  assert.equal(dangerRes.data.routes.length, 0);

  // Rate limit: 30 permintaan diizinkan, permintaan ke-31 ditolak dengan 429 AppHttpError
  for (let i = 0; i < 30; i += 1) {
    await searchSafeRoutes(
      { origin: { lat: -7.5015, lng: 110.4095 }, mode: 'driving' },
      {
        now,
        clientKey: 'ip-rate-test',
        rateLimiter,
        getActiveZones: async () => ({
          zones,
          updatedAt: now.toISOString(),
        }),
        getActiveReports: async () => ({
          blocked: [],
          limited: [],
          updatedAt: now.toISOString(),
        }),
      }
    );
  }

  await assert.rejects(
    () =>
      searchSafeRoutes(
        { origin: { lat: -7.5015, lng: 110.4095 }, mode: 'driving' },
        {
          now,
          clientKey: 'ip-rate-test',
          rateLimiter,
          getActiveZones: async () => ({
            zones,
            updatedAt: now.toISOString(),
          }),
          getActiveReports: async () => ({
            blocked: [],
            limited: [],
            updatedAt: now.toISOString(),
          }),
        }
      ),
    (err: unknown) => err instanceof AppHttpError && err.status === 429 && err.code === 'RATE_LIMITED'
  );
});
