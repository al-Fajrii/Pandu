import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { createSyncMagmaHandler } from '../../../api/cron/sync-magma.ts';
import { createMagmaMyLocationHandler } from '../../../api/magma/_my-location.ts';
import { createMagmaStatusHandler } from '../../../api/magma/_status.ts';
import { createMagmaVolcanoesHandler } from '../../../api/magma/_volcanoes.ts';
import {
  createHazardZoneCreateHandler,
  createHazardZonesHandler,
} from '../../../api/hazard-zones.ts';
import {
  HazardZoneAuthorizationError,
  MAX_GEOJSON_POINTS,
  ManualZoneValidationError,
  assertSarRoleForHazardZoneMutation,
  createManualHazardZone,
  deactivateHazardZone,
  fetchWithValidation,
  formatCacheStaleLabel,
  getActiveZones,
  mapMagmaVarListToVolcanoSummaries,
  mapMagmaVolcanoToStatus,
  mapValidatedZonesToHazardRecords,
  validateExistingHazardZones,
  validateExistingVolcanoStatus,
  validateHazardZonePayload,
  validateMagmaGroundMovementLatestResponse,
  validateMagmaLoginResponse,
  validateMagmaMapLayersResponse,
  validateMagmaMyLocationResponse,
  validateMagmaPressReleaseResponse,
  validateMagmaVarDetailResponse,
  validateMagmaVarListResponse,
  validateMagmaVolcanoListStatusResponse,
  validatePolygonGeometry,
  validateVolcanoSummaryList,
  type ValidatedHazardZoneRecord,
} from '../../../src/features/hazard-map/server.ts';
import type { VolcanoStatus, VolcanoSummary } from '../../../src/types/tactical.ts';

function readMockJson(filename: string): unknown {
  const fullPath = resolve(process.cwd(), 'mocks', 'magma', filename);
  return JSON.parse(readFileSync(fullPath, 'utf8')) as unknown;
}

const FIXED_NOW = new Date('2026-12-12T06:30:00Z');

test('mocks/magma JSON fixtures pass official MAGMA v2 schema validation', () => {
  const volcanoes = validateMagmaVarListResponse(readMockJson('volcano-list.json'));
  assert.ok(volcanoes && volcanoes.length >= 1);
  assert.ok(volcanoes.some((volcano) => volcano.ga_code === 'MER'));

  const statusList = validateMagmaVolcanoListStatusResponse(readMockJson('volcano-status.json'));
  assert.ok(statusList && statusList.latest.length === 4);

  const pressReleases = validateMagmaPressReleaseResponse(readMockJson('press-release.json'));
  assert.ok(pressReleases && pressReleases.length >= 1);

  const varDetails = validateMagmaVarDetailResponse(readMockJson('volcano-var-merapi.json'));
  assert.ok(varDetails && varDetails[0]?.gunung_api.code === 'MER');

  const groundMovement = validateMagmaGroundMovementLatestResponse(
    readMockJson('ground-movement-latest.json')
  );
  assert.ok(groundMovement && groundMovement.id.length > 0);

  const myLocation = validateMagmaMyLocationResponse(readMockJson('my-location-merapi.json'));
  assert.ok(myLocation && myLocation.volcano?.namobj === 'MERAPI');

  const mapLayers = validateMagmaMapLayersResponse({
    success: true,
    data: { workspaces: ['pmbgi', 'stakeholder_pvmbg'], layers: [] },
  });
  assert.ok(mapLayers && mapLayers.workspaces.length === 2);

  const zones = validateHazardZonePayload(readMockJson('hazard-zones.json'));
  assert.ok(zones && zones.length === 3);

  const loginSample = validateMagmaLoginResponse({
    token: 'sample-jwt-token',
    type: 'Bearer',
    days_remaining: 1,
    expired_at: '2026-12-13 00:00:00',
  });
  assert.ok(loginSample && loginSample.type === 'Bearer');
});

test('I-MGM-01: invalid MAGMA response does not overwrite previous valid data', async () => {
  const previousZones = validateHazardZonePayload(readMockJson('hazard-zones.json'));
  assert.ok(previousZones);

  const malformedFetcher: typeof fetch = async () =>
    new Response(JSON.stringify({ data: [{ id: 'bad', level: 'UNKNOWN' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  const result = await fetchWithValidation<ValidatedHazardZoneRecord[]>({
    url: 'https://example.invalid/api/magma/hazards',
    validate: validateHazardZonePayload,
    previousData: previousZones,
    useMock: false,
    mockData: previousZones,
    fetcher: malformedFetcher,
    now: FIXED_NOW,
  });

  assert.equal(result.ok, false);
  assert.equal(result.usedFallback, true);
  assert.deepEqual(result.data, previousZones);
  assert.equal(result.updatedAt, FIXED_NOW.toISOString());
});

test('I-MGM-01: non-JSON or HTTP 502 response preserves previous valid data', async () => {
  const previousVar = validateMagmaVarDetailResponse(readMockJson('volcano-var-merapi.json'));
  assert.ok(previousVar);

  const upstreamErrorFetcher: typeof fetch = async () =>
    new Response('upstream failure stack trace', {
      status: 502,
      headers: { 'content-type': 'text/plain' },
    });

  const result = await fetchWithValidation({
    url: 'https://example.invalid/api/v2/volcano/var/MER',
    validate: validateMagmaVarDetailResponse,
    previousData: previousVar,
    useMock: false,
    mockData: previousVar,
    fetcher: upstreamErrorFetcher,
    now: FIXED_NOW,
  });

  assert.equal(result.ok, false);
  assert.equal(result.usedFallback, true);
  assert.deepEqual(result.data, previousVar);
  assert.ok(result.errorMessage && !result.errorMessage.includes('stack trace'));
});

test('MAGMA_MOCK mode returns simulated flag and mock data', async () => {
  const mockZones = validateHazardZonePayload(readMockJson('hazard-zones.json'));
  assert.ok(mockZones);

  const result = await fetchWithValidation({
    url: 'https://example.invalid/api/magma/hazards',
    validate: validateHazardZonePayload,
    previousData: [],
    useMock: true,
    mockData: mockZones,
    now: FIXED_NOW,
  });

  assert.equal(result.ok, true);
  assert.equal(result.isSimulated, true);
  assert.equal(result.sourceLabel, 'Data simulasi MAGMA Indonesia');
  assert.equal(result.data.length, mockZones.length);
});

test('getActiveZones injects now, filters inactive zones, and never synthesizes AMAN', () => {
  const allZones = validateHazardZonePayload(readMockJson('hazard-zones.json'));
  assert.ok(allZones);

  const emptyResult = getActiveZones({
    now: FIXED_NOW,
    records: [],
    useMock: false,
  });
  assert.equal(emptyResult.zones.length, 0);
  assert.equal(emptyResult.serverTime, FIXED_NOW.toISOString());

  const withInactive: ValidatedHazardZoneRecord[] = allZones.map((zone, index) =>
    index === 2 ? { ...zone, isActive: false } : zone
  );

  const activeResult = getActiveZones({
    now: FIXED_NOW,
    records: withInactive,
    useMock: true,
  });
  assert.equal(activeResult.zones.length, 2);
  assert.equal(activeResult.isSimulated, true);
  assert.equal(activeResult.zones.some((z) => z.level === 'AMAN'), false);
});

test('GeoJSON polygon validator enforces coordinate bounds and max 2000 points', () => {
  const outOfRange = validatePolygonGeometry({
    type: 'Polygon',
    coordinates: [
      [
        [190, -7.5],
        [110.4, -7.5],
        [110.4, -7.6],
        [190, -7.5],
      ],
    ],
  });
  assert.equal(outOfRange, null);

  const ring: [number, number][] = [];
  for (let i = 0; i < MAX_GEOJSON_POINTS; i += 1) {
    ring.push([110.4 + (i % 10) * 0.001, -7.5 - Math.floor(i / 10) * 0.0001]);
  }
  ring.push([ring[0][0], ring[0][1]]);

  const tooManyPoints = validatePolygonGeometry({
    type: 'Polygon',
    coordinates: [ring],
  });
  assert.equal(tooManyPoints, null);
});

test('I-SEC-01: hazard zone mutation rejects PUBLIC (403) and unauthenticated (401)', () => {
  assert.throws(
    () => assertSarRoleForHazardZoneMutation(null),
    (err: unknown) => err instanceof HazardZoneAuthorizationError && err.status === 401
  );

  assert.throws(
    () => assertSarRoleForHazardZoneMutation('PUBLIC'),
    (err: unknown) => err instanceof HazardZoneAuthorizationError && err.status === 403
  );

  assert.doesNotThrow(() => assertSarRoleForHazardZoneMutation('SAR'));
});

test('legacy API validators reject invalid status and invalid hazard zone array', () => {
  const fallbackStatus: VolcanoStatus = {
    id: 'merapi-id',
    name: 'Gunung Merapi',
    province: 'Jawa Tengah',
    alertLevel: 'Level III SIAGA',
    krbRadiusKm: 5,
    coordinates: [110.4461, -7.5407],
    seismicEvents24h: 100,
    lavaDomeVolumeM3: 1000,
    ashColumnHeightM: 500,
    windDirection: 'Barat',
    recommendation: 'Ikuti arahan PVMBG.',
    source: 'MAGMA',
    updatedAt: FIXED_NOW.toISOString(),
  };

  assert.equal(
    validateExistingVolcanoStatus({ name: 'Merapi', alertLevel: 'INVALID' }, fallbackStatus),
    null
  );
  assert.equal(validateExistingHazardZones([{ id: 'bad' }]), null);
});

test('manual hazard zone requires SAR role and non-empty sourceNote', () => {
  assert.throws(
    () =>
      createManualHazardZone({
        role: 'PUBLIC',
        name: 'Zona Uji',
        hazard: 'VOLCANIC',
        level: 'BAHAYA',
        sourceNote: 'PVMBG',
        center: { lat: -7.5407, lng: 110.4461 },
        radiusKm: 5,
        now: FIXED_NOW,
      }),
    (err: unknown) => err instanceof HazardZoneAuthorizationError && err.status === 403
  );

  assert.throws(
    () =>
      createManualHazardZone({
        role: 'SAR',
        name: 'Zona Uji',
        hazard: 'VOLCANIC',
        level: 'BAHAYA',
        sourceNote: '   ',
        center: { lat: -7.5407, lng: 110.4461 },
        radiusKm: 5,
        now: FIXED_NOW,
      }),
    (err: unknown) => err instanceof ManualZoneValidationError && err.status === 422
  );

  const created = createManualHazardZone({
    role: 'SAR',
    name: 'KRB III Merapi Resmi',
    hazard: 'VOLCANIC',
    level: 'BAHAYA',
    sourceNote: 'Rekomendasi PVMBG 2026-12-12',
    center: { lat: -7.5407, lng: 110.4461 },
    radiusKm: 5,
    now: FIXED_NOW,
  });

  assert.equal(created.source, 'MANUAL');
  assert.equal(created.level, 'BAHAYA');
  assert.equal(created.geometry.type, 'Polygon');
  assert.equal(created.sourceUpdatedAt, FIXED_NOW.toISOString());
});

test('manual hazard zone validates GeoJSON Polygon and deactivates without deleting', () => {
  const geoZone = createManualHazardZone({
    role: 'SAR',
    name: 'Longsor Sektor Timur',
    hazard: 'LANDSLIDE',
    level: 'RAWAN',
    sourceNote: 'BPBD Boyolali',
    geoJsonText: JSON.stringify({
      type: 'Polygon',
      coordinates: [
        [
          [110.47, -7.48],
          [110.5, -7.48],
          [110.5, -7.51],
          [110.47, -7.48],
        ],
      ],
    }),
    now: FIXED_NOW,
  });

  assert.equal(geoZone.isActive, true);

  assert.throws(
    () => deactivateHazardZone({ role: 'PUBLIC', zoneId: geoZone.id, records: [geoZone] }),
    (err: unknown) => err instanceof HazardZoneAuthorizationError && err.status === 403
  );

  const deactivated = deactivateHazardZone({
    role: 'SAR',
    zoneId: geoZone.id,
    records: [geoZone],
  });
  assert.equal(deactivated.length, 1);
  assert.equal(deactivated[0].isActive, false);
});

test('formatCacheStaleLabel formats HH.mm WIB according to TDD 6.2', () => {
  const label = formatCacheStaleLabel('2026-12-12T06:30:00Z');
  assert.equal(label, 'Data lama, diperbarui pukul 13.30');
});

test('api/magma/status handler authenticates via stakeholder login and maps Merapi status + detail', async () => {
  const varListMock = readMockJson('volcano-list.json');
  const varDetailMock = readMockJson('volcano-var-merapi.json');
  let sawAuthHeader = false;
  let sawLoginCall = false;

  const mockFetcher: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/login/stakeholder')) {
      sawLoginCall = true;
      assert.ok(url.includes('app_id=test-app-id'));
      assert.ok(url.includes('secret_key=test-secret'));
      return new Response(
        JSON.stringify({
          token: 'fresh-bearer-token',
          type: 'Bearer',
          days_remaining: 1,
          expired_at: '2026-12-13 00:00:00',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.endsWith('/api/v2/volcano/var')) {
      const headers = new Headers(init?.headers);
      if (headers.get('Authorization') === 'Bearer fresh-bearer-token') {
        sawAuthHeader = true;
      }
      return new Response(JSON.stringify(varListMock), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.endsWith('/api/v2/volcano/var/MER')) {
      return new Response(JSON.stringify(varDetailMock), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('Not found', { status: 404 });
  };

  const handler = createMagmaStatusHandler({
    env: {
      MAGMA_BASE_URL: 'https://vsi.esdm.go.id/data',
      MAGMA_APP_ID: 'test-app-id',
      MAGMA_APP_SECRET: 'test-secret',
    },
    fetcher: mockFetcher,
    now: () => FIXED_NOW,
  });

  const res = await handler(new Request('https://pandu.local/api/magma/status?code=MER'));
  assert.equal(res.status, 200);
  assert.equal(sawLoginCall, true);
  assert.equal(sawAuthHeader, true);

  const payload = (await res.json()) as VolcanoStatus;
  assert.equal(payload.name, 'Gunung Merapi');
  assert.equal(payload.alertLevel, 'Level III SIAGA');
  assert.deepEqual(payload.coordinates, [110.442, -7.542]);
  assert.ok(payload.recommendation.includes('guguran lava'));
  assert.equal(payload.seismicEvents24h, 2);
  assert.equal(payload.updatedAt, FIXED_NOW.toISOString());

  const volcanoes = validateMagmaVarListResponse(varListMock);
  assert.ok(volcanoes);
  const merapiEntry = volcanoes.find((volcano) => volcano.ga_code === 'MER');
  assert.ok(merapiEntry);
  const directMapped = mapMagmaVolcanoToStatus(merapiEntry, payload, FIXED_NOW);
  assert.equal(directMapped.alertLevel, 'Level III SIAGA');
});

test('api/magma/my-location uses POST body, validates coordinates, and proxies safely', async () => {
  const myLocMock = readMockJson('my-location-merapi.json');

  const handler = createMagmaMyLocationHandler({
    env: {
      MAGMA_BASE_URL: 'https://vsi.esdm.go.id/data',
      MAGMA_TOKEN: 'static-token',
    },
    fetcher: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      assert.ok(url.includes('/api/public/geohazard/my-location?lat=-7.542000&lng=110.446000'));
      return new Response(JSON.stringify(myLocMock), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
    now: () => FIXED_NOW,
  });

  const getRes = await handler(new Request('https://pandu.local/api/magma/my-location'));
  assert.equal(getRes.status, 405);

  const badCoordRes = await handler(
    new Request('https://pandu.local/api/magma/my-location', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lat: 99, lng: 110.446 }),
    })
  );
  assert.equal(badCoordRes.status, 400);

  const okRes = await handler(
    new Request('https://pandu.local/api/magma/my-location', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lat: -7.542, lng: 110.446 }),
    })
  );
  assert.equal(okRes.status, 200);
  const okBody = (await okRes.json()) as {
    data: { volcano: { namobj: string } | null; ground_movement: { unsur: string } | null };
    serverTime: string;
  };
  assert.equal(okBody.data.volcano?.namobj, 'MERAPI');
  assert.equal(okBody.data.ground_movement?.unsur, 'Tinggi');
  assert.equal(okBody.serverTime, FIXED_NOW.toISOString());
});

test('api/hazard-zones serves active simulated zones and honors bbox', async () => {
  const handler = createHazardZonesHandler({ now: () => FIXED_NOW });

  const res = await handler(new Request('https://pandu.local/api/hazard-zones'));
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    records: ValidatedHazardZoneRecord[];
    zones: Array<{ id: string; level: string }>;
    isSimulated: boolean;
    sourceLabel: string;
    serverTime: string;
  };
  assert.equal(body.records.length, 3);
  assert.equal(body.isSimulated, true);
  assert.equal(body.sourceLabel, 'Data simulasi');
  assert.equal(body.serverTime, FIXED_NOW.toISOString());
  assert.equal(body.zones.some((zone) => zone.level === 'AMAN'), true);

  const farRes = await handler(
    new Request('https://pandu.local/api/hazard-zones?bbox=0,0,1,1')
  );
  assert.equal(farRes.status, 200);
  const farBody = (await farRes.json()) as { records: unknown[] };
  assert.equal(farBody.records.length, 0);

  const badRes = await handler(
    new Request('https://pandu.local/api/hazard-zones?bbox=1,2,3')
  );
  assert.equal(badRes.status, 400);

  const postRes = await handler(
    new Request('https://pandu.local/api/hazard-zones', { method: 'POST' })
  );
  assert.equal(postRes.status, 405);
});

test('api/hazard-zones POST writes a MANUAL zone only after SAR authentication', async () => {
  const polygon: ValidatedHazardZoneRecord['geometry'] = {
    type: 'Polygon',
    coordinates: [
      [
        [110.4, -7.5],
        [110.5, -7.5],
        [110.5, -7.6],
        [110.4, -7.6],
        [110.4, -7.5],
      ],
    ],
  };

  let savedRecord: ValidatedHazardZoneRecord | null = null;
  const handler = createHazardZoneCreateHandler({
    now: () => FIXED_NOW,
    requireSarActor: async () => ({
      id: '00000000-0000-4000-8000-000000000001',
      role: 'SAR',
    }),
    saveRecord: async (record) => {
      savedRecord = { ...record, id: 'server-zone-id' };
      return savedRecord;
    },
  });

  const res = await handler(
    new Request('https://pandu.local/api/hazard-zones', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://pandu.local' },
      body: JSON.stringify({
        name: 'Zona uji SAR',
        hazard: 'LANDSLIDE',
        level: 'RAWAN',
        geometry: polygon,
        sourceNote: 'Observasi lapangan tim SAR',
      }),
    })
  );

  assert.equal(res.status, 201);
  const body = (await res.json()) as {
    data: ValidatedHazardZoneRecord;
    serverTime: string;
  };
  assert.equal(body.data.id, 'server-zone-id');
  assert.equal(body.data.source, 'MANUAL');
  assert.equal(body.data.level, 'RAWAN');
  assert.equal(body.serverTime, FIXED_NOW.toISOString());
  assert.ok(savedRecord);
});

test('api/hazard-zones POST rejects PUBLIC actors', async () => {
  const polygon: ValidatedHazardZoneRecord['geometry'] = {
    type: 'Polygon',
    coordinates: [
      [
        [110.4, -7.5],
        [110.5, -7.5],
        [110.5, -7.6],
        [110.4, -7.6],
        [110.4, -7.5],
      ],
    ],
  };

  const handler = createHazardZoneCreateHandler({
    now: () => FIXED_NOW,
    requireSarActor: async () => ({ id: 'demo-public', role: 'PUBLIC' }),
    saveRecord: async () => {
      throw new Error('Zona PUBLIC tidak boleh disimpan.');
    },
  });

  const res = await handler(
    new Request('https://pandu.local/api/hazard-zones', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://pandu.local' },
      body: JSON.stringify({
        name: 'Zona uji publik',
        hazard: 'LANDSLIDE',
        level: 'RAWAN',
        geometry: polygon,
        sourceNote: 'Tidak boleh tersimpan',
      }),
    })
  );

  assert.equal(res.status, 403);
});

test('mapValidatedZonesToHazardRecords maps levels and hazards to tactical records', () => {
  const records = validateHazardZonePayload(readMockJson('hazard-zones.json'));
  assert.ok(records);

  const mapped = mapValidatedZonesToHazardRecords(records);
  assert.equal(mapped.length, records.length);

  const krb3 = mapped.find((zone) => zone.id === 'zone-merapi-krb3');
  assert.ok(krb3);
  assert.equal(krb3.type, 'volcanic_krb3');
  assert.equal(krb3.severity, 'KRITIS');
  assert.equal(krb3.geometry.type, 'Feature');

  const safe = mapped.find((zone) => zone.id === 'zone-merapi-safe-tea');
  assert.ok(safe);
  assert.equal(safe.type, 'safe_zone');
  assert.equal(safe.severity, 'MENENGAH');

  const landslide = mapped.find((zone) => zone.id === 'zone-merapi-landslide-ne');
  assert.ok(landslide);
  assert.equal(landslide.type, 'landslide_zone');
  assert.equal(landslide.severity, 'TINGGI');
});

test('I-MGM-01: api/magma/status returns 502 without leaking upstream payload when invalid', async () => {
  const invalidUpstreamFetcher: typeof fetch = async () =>
    new Response(JSON.stringify([{ invalid: 'secret-leak-check' }]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  const handler = createMagmaStatusHandler({
    env: {
      MAGMA_BASE_URL: 'https://vsi.esdm.go.id/data',
      MAGMA_TOKEN: 'static-token',
    },
    fetcher: invalidUpstreamFetcher,
    now: () => FIXED_NOW,
  });

  const res = await handler(new Request('https://pandu.local/api/magma/status?code=MER'));
  assert.equal(res.status, 502);
  const bodyText = await res.text();
  assert.ok(!bodyText.includes('secret-leak-check'));
  assert.ok(!bodyText.includes('static-token'));

  const badCodeRes = await handler(new Request('https://pandu.local/api/magma/status?code=../x'));
  assert.equal(badCodeRes.status, 400);
});

test('GET /api/magma/volcanoes memetakan seluruh daftar gunung api dan fallback simulasi', async () => {
  const varListMock = readMockJson('volcano-list.json');
  const items = validateMagmaVarListResponse(varListMock);
  assert.ok(items);

  const summaries = mapMagmaVarListToVolcanoSummaries(items, FIXED_NOW);
  assert.equal(summaries.length, items.length);
  assert.ok(validateVolcanoSummaryList(summaries));

  const merapi = summaries.find((volcano) => volcano.code === 'MER');
  assert.ok(merapi);
  assert.equal(merapi.statusCode, 3);
  assert.equal(merapi.alertLevel, 'Level III SIAGA');
  assert.ok(merapi.name.includes('Merapi'));
  assert.equal(merapi.updatedAt, FIXED_NOW.toISOString());

  const handler = createMagmaVolcanoesHandler({ now: () => FIXED_NOW, useMock: true });
  const res = await handler(new Request('https://pandu.local/api/magma/volcanoes'));
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    data: VolcanoSummary[];
    isSimulated: boolean;
    sourceLabel: string;
    serverTime: string;
  };
  assert.equal(body.data.length, items.length);
  assert.equal(body.isSimulated, true);
  assert.equal(body.sourceLabel, 'Data simulasi');
  assert.equal(body.serverTime, FIXED_NOW.toISOString());
  assert.ok(body.data.some((volcano) => volcano.code === 'MER' && volcano.statusCode === 3));

  const postRes = await handler(
    new Request('https://pandu.local/api/magma/volcanoes', { method: 'POST' })
  );
  assert.equal(postRes.status, 405);
});

test('GET /api/magma/volcanoes memakai data live MAGMA dan fallback ke simulasi saat upstream gagal', async () => {
  const varListMock = readMockJson('volcano-list.json');

  const liveHandler = createMagmaVolcanoesHandler({
    env: {
      MAGMA_BASE_URL: 'https://vsi.esdm.go.id/data',
      MAGMA_TOKEN: 'static-token',
    },
    fetcher: async () =>
      new Response(JSON.stringify(varListMock), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    now: () => FIXED_NOW,
    useMock: false,
  });
  const liveRes = await liveHandler(new Request('https://pandu.local/api/magma/volcanoes'));
  assert.equal(liveRes.status, 200);
  const liveBody = (await liveRes.json()) as {
    data: VolcanoSummary[];
    isSimulated: boolean;
    sourceLabel: string;
  };
  assert.equal(liveBody.isSimulated, false);
  assert.equal(liveBody.sourceLabel, 'MAGMA Indonesia (PVMBG / ESDM)');
  assert.ok(liveBody.data.some((volcano) => volcano.code === 'MER'));

  const fallbackHandler = createMagmaVolcanoesHandler({
    env: {
      MAGMA_BASE_URL: 'https://vsi.esdm.go.id/data',
      MAGMA_TOKEN: 'static-token',
    },
    fetcher: async () => new Response('upstream down', { status: 502 }),
    now: () => FIXED_NOW,
    useMock: false,
  });
  const fallbackRes = await fallbackHandler(
    new Request('https://pandu.local/api/magma/volcanoes')
  );
  assert.equal(fallbackRes.status, 200);
  const fallbackBody = (await fallbackRes.json()) as {
    data: VolcanoSummary[];
    isSimulated: boolean;
  };
  assert.equal(fallbackBody.isSimulated, true);
  assert.ok(fallbackBody.data.some((volcano) => volcano.code === 'MER'));
});

test('GET /api/cron/sync-magma enforces CRON_SECRET and validates MAGMA responses', async () => {
  const varListMock = readMockJson('volcano-list.json');
  const statusListMock = readMockJson('volcano-status.json');

  const handler = createSyncMagmaHandler({
    env: {
      MAGMA_BASE_URL: 'https://vsi.esdm.go.id/data',
      MAGMA_TOKEN: 'static-token',
      CRON_SECRET: 'cron-secret-123',
    },
    fetcher: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v2/volcano/var')) {
        return new Response(JSON.stringify(varListMock), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v2/volcano/list/status')) {
        return new Response(JSON.stringify(statusListMock), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    },
    now: () => FIXED_NOW,
  });

  const unauthRes = await handler(new Request('https://pandu.local/api/cron/sync-magma'));
  assert.equal(unauthRes.status, 401);

  const okRes = await handler(
    new Request('https://pandu.local/api/cron/sync-magma', {
      headers: { Authorization: 'Bearer cron-secret-123' },
    })
  );
  assert.equal(okRes.status, 200);
  const okBody = (await okRes.json()) as {
    data: { volcanoCount: number; statusLevelsCount: number; syncedAt: string };
    serverTime: string;
  };
  assert.equal(okBody.data.volcanoCount, 69);
  assert.equal(okBody.data.statusLevelsCount, 4);
  assert.equal(okBody.serverTime, FIXED_NOW.toISOString());

  const invalidHandler = createSyncMagmaHandler({
    env: {
      MAGMA_BASE_URL: 'https://vsi.esdm.go.id/data',
      MAGMA_TOKEN: 'static-token',
      CRON_SECRET: 'cron-secret-123',
    },
    fetcher: async () =>
      new Response(JSON.stringify({ invalid: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    now: () => FIXED_NOW,
  });

  const badRes = await invalidHandler(
    new Request('https://pandu.local/api/cron/sync-magma', {
      headers: { Authorization: 'Bearer cron-secret-123' },
    })
  );
  assert.equal(badRes.status, 502);
});
