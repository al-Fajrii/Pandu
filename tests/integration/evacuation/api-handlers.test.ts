import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as turf from '@turf/turf';
import { ServerHttpError } from '../../../api/_lib/db.mjs';
import {
  createGetEvacuationPointsHandler,
  createPostEvacuationPointsHandler,
  createRouteSearchHandler,
  createSafeRouteHandler,
} from '../../../api/routes/_safe-routing.mjs';
import * as evacPointsEntry from '../../../api/evacuation-points.ts';
import * as routesEntry from '../../../api/routes/index.ts';
import * as routeSearchEntry from '../../../api/routes/search.ts';

const POINT_ID_1 = '11111111-1111-4111-8111-111111111111';
const POINT_ID_2 = '22222222-2222-4222-8222-222222222222';
const ROUTE_ID_1 = '33333333-3333-4333-8333-333333333333';
const ROUTE_ID_2 = '44444444-4444-4444-8444-444444444444';

function buildMemoryPgQuery() {
  const krb3 = turf.circle([110.4461, -7.5407], 5, {
    steps: 32,
    units: 'kilometers',
  });

  const evacuationPoints = [
    {
      id: POINT_ID_1,
      name: 'Posko Utama Desa Selo',
      address: 'Kecamatan Selo, Boyolali',
      lat: -7.4885,
      lng: 110.4585,
      capacity: 1200,
      is_active: true,
      updated_at: '2026-12-13T01:00:00.000Z',
    },
    {
      id: POINT_ID_2,
      name: 'TEA Boyolali',
      address: 'Kecamatan Cepogo, Boyolali',
      lat: -7.5175,
      lng: 110.5172,
      capacity: 3500,
      is_active: true,
      updated_at: '2026-12-13T01:00:00.000Z',
    },
  ];

  const hazardZones = [
    {
      id: '55555555-5555-4555-8555-555555555555',
      level: 'BAHAYA',
      geometry: krb3.geometry,
      source_updated_at: '2026-12-13T01:00:00.000Z',
    },
  ];

  const fieldReports = [
    {
      id: '66666666-6666-4666-8666-666666666666',
      status: 'BLOCKED',
      lat: -7.4842,
      lng: 110.4465,
      radius_m: 150,
      created_at: '2026-12-13T01:30:00.000Z',
    },
  ];

  const safeRoutes = [
    {
      id: ROUTE_ID_1,
      evacuation_point_id: POINT_ID_1,
      name: 'Jalur Samiran - Selo (Terblokir)',
      mode: 'driving',
      path: {
        type: 'LineString',
        coordinates: [
          [110.4095, -7.5015],
          [110.4465, -7.4842],
          [110.4585, -7.4885],
        ],
      },
      via_points: [{ lat: -7.4842, lng: 110.4465 }],
      distance_m: 6200,
      verified_by: '77777777-7777-4777-8777-777777777777',
      verified_at: '2026-12-13T01:00:00.000Z',
      is_active: true,
    },
    {
      id: ROUTE_ID_2,
      evacuation_point_id: POINT_ID_2,
      name: 'Koridor Barat Aman (Sawangan - Cepogo)',
      mode: 'driving',
      path: {
        type: 'LineString',
        coordinates: [
          [110.4095, -7.5015],
          [110.3945, -7.4895],
          [110.4715, -7.4725],
          [110.5172, -7.5175],
        ],
      },
      via_points: [
        { lat: -7.4895, lng: 110.3945 },
        { lat: -7.4725, lng: 110.4715 },
      ],
      distance_m: 14800,
      verified_by: '77777777-7777-4777-8777-777777777777',
      verified_at: '2026-12-13T01:00:00.000Z',
      is_active: true,
    },
  ];

  async function query(sql, params = []) {
    if (sql.includes('FROM evacuation_points') && sql.includes('WHERE is_active = true')) {
      return { rows: [...evacuationPoints] };
    }
    if (sql.includes('INSERT INTO evacuation_points')) {
      const inserted = {
        id: '88888888-8888-4888-8888-888888888888',
        name: params[0],
        address: params[1],
        lat: params[2],
        lng: params[3],
        capacity: params[4],
        is_active: true,
        updated_at: params[5] instanceof Date ? params[5].toISOString() : String(params[5]),
      };
      evacuationPoints.push(inserted);
      return { rows: [inserted] };
    }
    if (sql.includes('FROM evacuation_points') && sql.includes('WHERE id = $1')) {
      const found = evacuationPoints.find((p) => p.id === params[0]);
      return { rows: found ? [{ id: found.id, is_active: found.is_active }] : [] };
    }
    if (sql.includes('INSERT INTO safe_routes')) {
      const inserted = {
        id: '99999999-9999-4999-8999-999999999999',
        evacuation_point_id: params[0],
        name: params[1],
        mode: params[2],
        path: JSON.parse(params[3]),
        via_points: JSON.parse(params[4]),
        distance_m: params[5],
        verified_by: params[6],
        verified_at: params[7] instanceof Date ? params[7].toISOString() : String(params[7]),
        is_active: true,
      };
      safeRoutes.push(inserted);
      return { rows: [inserted] };
    }
    if (sql.includes('FROM hazard_zones')) {
      return { rows: hazardZones };
    }
    if (sql.includes('FROM field_reports')) {
      return { rows: fieldReports };
    }
    if (sql.includes('FROM safe_routes r')) {
      const mode = params[0];
      const pointId = params[1];
      const joined = safeRoutes
        .filter((r) => r.is_active && r.mode === mode && (!pointId || r.evacuation_point_id === pointId))
        .map((r) => {
          const dest = evacuationPoints.find((p) => p.id === r.evacuation_point_id);
          return {
            ...r,
            dest_name: dest?.name ?? '',
            dest_lat: dest?.lat ?? 0,
            dest_lng: dest?.lng ?? 0,
          };
        });
      return { rows: joined };
    }
    throw new Error(`Unexpected SQL in test: ${sql}`);
  }

  return { query };
}

test('Vercel API entrypoints: named export GET/POST tanpa export default dan tanpa impor relatif .ts', async () => {
  assert.equal(typeof evacPointsEntry.GET, 'function');
  assert.equal(typeof evacPointsEntry.POST, 'function');
  assert.equal('default' in evacPointsEntry, false);

  assert.equal(typeof routesEntry.POST, 'function');
  assert.equal('default' in routesEntry, false);

  assert.equal(typeof routeSearchEntry.POST, 'function');
  assert.equal('default' in routeSearchEntry, false);

  for (const relPath of [
    'api/evacuation-points.ts',
    'api/routes/index.ts',
    'api/routes/search.ts',
  ]) {
    const content = await readFile(relPath, 'utf8');
    assert.equal(/from\s+['"][^'"]+\.ts['"]/.test(content), false, `${relPath} must not import .ts`);
    assert.equal(/\bexport\s+default\b/.test(content), false, `${relPath} must not export default`);
  }
});

test('API handlers: GET/POST /api/evacuation-points terhubung ke query Neon & requireRole SAR', async () => {
  const now = new Date('2026-12-13T02:00:00Z');
  const db = buildMemoryPgQuery();

  const handleGet = createGetEvacuationPointsHandler({
    now: () => now,
    query: db.query,
  });

  const getRes = await handleGet(
    new Request('https://pandu.example.com/api/evacuation-points?lat=-7.5015&lng=110.4095')
  );
  assert.equal(getRes.status, 200);
  const getJson = (await getRes.json()) as {
    data: { points: Array<{ id: string; distanceM: number }>; isSimulationData: boolean };
    serverTime: string;
  };
  assert.equal(getJson.data.isSimulationData, false);
  assert.equal(getJson.data.points[0].id, POINT_ID_1);
  assert.ok(getJson.data.points[0].distanceM <= getJson.data.points[1].distanceM);

  // Unpaired lat/lng query rejected with 422
  const badQueryRes = await handleGet(
    new Request('https://pandu.example.com/api/evacuation-points?lat=-7.5015')
  );
  assert.equal(badQueryRes.status, 422);

  // Guest rejected 401, PUBLIC rejected 403, cross-origin rejected 403
  const handlePostGuest = createPostEvacuationPointsHandler({
    now: () => now,
    query: db.query,
    requireSarActor: async () => {
      throw new ServerHttpError(401, 'UNAUTHORIZED', 'Autentikasi diperlukan.');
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

  const handlePostPublic = createPostEvacuationPointsHandler({
    now: () => now,
    query: db.query,
    requireSarActor: async () => {
      throw new ServerHttpError(403, 'FORBIDDEN', 'Khusus petugas SAR.');
    },
  });
  const publicRes = await handlePostPublic(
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
  assert.equal(publicRes.status, 403);

  const handlePostSar = createPostEvacuationPointsHandler({
    now: () => now,
    query: db.query,
    requireSarActor: async () => ({
      id: '77777777-7777-4777-8777-777777777777',
      role: 'SAR',
    }),
  });

  const crossOriginRes = await handlePostSar(
    new Request('https://pandu.example.com/api/evacuation-points', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example.com',
      },
      body: JSON.stringify({
        name: 'Posko Cepogo',
        address: 'Cepogo, Boyolali',
        lat: -7.51,
        lng: 110.51,
      }),
    })
  );
  assert.equal(crossOriginRes.status, 403);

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
  const sarJson = (await sarRes.json()) as { data: { name: string } };
  assert.equal(sarJson.data.name, 'Posko Cepogo Baru');
});

test('API handlers: POST /api/routes/search menyaring rute berdasar DB hazard_zones & field_reports dan POST /api/routes menyimpan ke safe_routes', async () => {
  const now = new Date('2026-12-13T02:00:00Z');
  const db = buildMemoryPgQuery();

  const handleSearch = createRouteSearchHandler({
    now: () => now,
    query: db.query,
    checkRateLimit: async () => {},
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
    data: {
      originInDanger: boolean;
      isSimulationData: boolean;
      routes: Array<{ id: string }>;
    };
  };
  assert.equal(searchJson.data.originInDanger, false);
  assert.equal(searchJson.data.isSimulationData, false);
  assert.deepEqual(
    searchJson.data.routes.map((r) => r.id),
    [ROUTE_ID_2]
  );

  // Kegagalan DB pada pencarian rute menggagalkan respons (502), bukan daftar kosong
  const handleSearchFail = createRouteSearchHandler({
    now: () => now,
    checkRateLimit: async () => {},
    query: async () => {
      throw new ServerHttpError(502, 'UPSTREAM_ERROR', 'Koneksi DB gagal.');
    },
  });
  const failRes = await handleSearchFail(
    new Request('https://pandu.example.com/api/routes/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { lat: -7.5015, lng: 110.4095 },
        mode: 'driving',
      }),
    })
  );
  assert.equal(failRes.status, 502);

  // POST /api/routes oleh SAR berhasil (201) dan invalid UUID ditolak (422)
  const handleCreateRoute = createSafeRouteHandler({
    now: () => now,
    query: db.query,
    requireSarActor: async () => ({
      id: '77777777-7777-4777-8777-777777777777',
      role: 'SAR',
    }),
  });

  const badUuidRes = await handleCreateRoute(
    new Request('https://pandu.example.com/api/routes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://pandu.example.com',
      },
      body: JSON.stringify({
        evacuationPointId: 'not-a-uuid',
        name: 'Jalur Uji',
        mode: 'driving',
        path: {
          type: 'LineString',
          coordinates: [
            [110.4585, -7.4885],
            [110.5172, -7.5175],
          ],
        },
        viaPoints: [],
      }),
    })
  );
  assert.equal(badUuidRes.status, 422);

  const createRes = await handleCreateRoute(
    new Request('https://pandu.example.com/api/routes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://pandu.example.com',
      },
      body: JSON.stringify({
        evacuationPointId: POINT_ID_2,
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
  const createJson = (await createRes.json()) as {
    data: { verifiedBy: string; evacuationPointId: string };
  };
  assert.equal(createJson.data.verifiedBy, '77777777-7777-4777-8777-777777777777');
  assert.equal(createJson.data.evacuationPointId, POINT_ID_2);
});
