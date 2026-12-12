import assert from 'node:assert/strict';
import test from 'node:test';
import * as turf from '@turf/turf';
import {
  createGetEvacuationPointsHandler,
  createPostEvacuationPointsHandler,
} from '../../../api/evacuation-points.ts';
import { createSafeRouteHandler } from '../../../api/routes/index.ts';
import { createRouteSearchHandler } from '../../../api/routes/search.ts';
import { createMemoryEvacuationPointStore } from '../../../src/features/evacuation/server/evacuation-point-service.ts';
import {
  createMemorySafeRouteStore,
  createRouteRateLimiter,
} from '../../../src/features/safe-routing/server/route-service.ts';
import type { ZoneShape } from '../../../src/shared/contracts/geo.ts';
import { AppHttpError } from '../../../src/shared/lib/http.ts';

function buildZones(): ZoneShape[] {
  const krb3 = turf.circle([110.4461, -7.5407], 5, {
    steps: 32,
    units: 'kilometers',
  });
  return [{ id: 'krb3', level: 'BAHAYA', geometry: krb3.geometry }];
}

test('API handlers: GET/POST /api/evacuation-points menegakkan role SAR dan validasi', async () => {
  const now = new Date('2026-12-12T04:00:00Z');
  const store = createMemoryEvacuationPointStore();
  const handleGet = createGetEvacuationPointsHandler({
    now: () => now,
    store,
  });

  const getRes = await handleGet(
    new Request('https://pandu.example.com/api/evacuation-points?lat=-7.5015&lng=110.4095')
  );
  assert.equal(getRes.status, 200);
  const getJson = (await getRes.json()) as {
    data: { points: Array<{ id: string }> };
    serverTime: string;
  };
  assert.ok(getJson.data.points.length >= 3);
  assert.equal(getJson.serverTime, '2026-12-12T04:00:00.000Z');

  // Cross-origin mutation rejected with 403
  const handlePostSar = createPostEvacuationPointsHandler({
    now: () => now,
    store,
    requireSarActor: async () => ({ id: 'sar-1', role: 'SAR' }),
  });
  const crossOriginRes = await handlePostSar(
    new Request('https://pandu.example.com/api/evacuation-points', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example.com',
      },
      body: JSON.stringify({
        name: 'Posko Baru',
        address: 'Cepogo, Boyolali',
        lat: -7.51,
        lng: 110.51,
      }),
    })
  );
  assert.equal(crossOriginRes.status, 403);

  // PUBLIC actor rejected with 403
  const handlePostPublic = createPostEvacuationPointsHandler({
    now: () => now,
    store,
    requireSarActor: async () => ({ id: 'pub-1', role: 'PUBLIC' }),
  });
  const pubRes = await handlePostPublic(
    new Request('https://pandu.example.com/api/evacuation-points', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Posko Publik',
        address: 'Cepogo, Boyolali',
        lat: -7.51,
        lng: 110.51,
      }),
    })
  );
  assert.equal(pubRes.status, 403);

  // Guest rejected with 401
  const handlePostGuest = createPostEvacuationPointsHandler({
    now: () => now,
    store,
    requireSarActor: async () => {
      throw new AppHttpError(401, 'UNAUTHORIZED', 'Harus masuk.');
    },
  });
  const guestRes = await handlePostGuest(
    new Request('https://pandu.example.com/api/evacuation-points', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
  );
  assert.equal(guestRes.status, 401);

  // SAR succeeds with 201
  const sarRes = await handlePostSar(
    new Request('https://pandu.example.com/api/evacuation-points', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://pandu.example.com',
      },
      body: JSON.stringify({
        name: 'Posko Cepogo Baru',
        address: 'Kecamatan Cepogo, Boyolali',
        lat: -7.515,
        lng: 110.512,
        capacity: 600,
      }),
    })
  );
  assert.equal(sarRes.status, 201);
});

test('API handlers: POST /api/routes/search dan POST /api/routes sesuai kontrak TDD', async () => {
  const now = new Date('2026-12-12T04:00:00Z');
  const zones = buildZones();
  const rateLimiter = createRouteRateLimiter();
  const store = createMemorySafeRouteStore();

  const handleSearch = createRouteSearchHandler({
    now: () => now,
    rateLimiter,
    store,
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
  });

  const searchRes = await handleSearch(
    new Request('https://pandu.example.com/api/routes/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { lat: -7.5015, lng: 110.4095 },
        mode: 'driving',
      }),
    })
  );
  assert.equal(searchRes.status, 200);
  const searchJson = (await searchRes.json()) as {
    data: { originInDanger: boolean; routes: Array<{ id: string }> };
    serverTime: string;
  };
  assert.equal(searchJson.data.originInDanger, false);
  assert.ok(searchJson.data.routes.length > 0 && searchJson.data.routes.length <= 3);

  // Unknown field rejected with 400
  const badFieldRes = await handleSearch(
    new Request('https://pandu.example.com/api/routes/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { lat: -7.5015, lng: 110.4095 },
        mode: 'driving',
        extra: true,
      }),
    })
  );
  assert.equal(badFieldRes.status, 400);

  // POST /api/routes SAR succeeds with 201
  const handleCreateRoute = createSafeRouteHandler({
    now: () => now,
    store,
    requireSarActor: async () => ({ id: 'sar-2', role: 'SAR' }),
  });
  const createRes = await handleCreateRoute(
    new Request('https://pandu.example.com/api/routes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://pandu.example.com',
      },
      body: JSON.stringify({
        evacuationPointId: 'shelter-tea-boyolali',
        name: 'Koridor Verifikasi SAR 02',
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
      }),
    })
  );
  assert.equal(createRes.status, 201);
});
