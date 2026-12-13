import assert from 'node:assert/strict';
import test from 'node:test';
import { getKrbZonesForVolcano } from '../../../src/features/safe-routing/auto/auto-route.ts';
import {
  buildLaharCorridorZones,
  buildOverpassQuery,
  fetchLaharCorridorsForVolcano,
  getLaharSearchRadiusKm,
  parseOverpassWaterways,
  toLaharHazardZoneRecords,
} from '../../../src/services/laharCorridorService.ts';
import type { VolcanoSummary } from '../../../src/types/tactical.ts';

const SEMERU: VolcanoSummary = {
  code: 'SMR',
  name: 'Gunung Semeru',
  province: 'Jawa Timur',
  alertLevel: 'Level III SIAGA',
  statusCode: 3,
  coordinates: [112.92, -8.108],
  updatedAt: '2026-12-12',
};

test('laharCorridorService filters OSM waterways intersecting KRB III Semeru and buffers them', async () => {
  const krbZones = getKrbZonesForVolcano('SMR');
  assert.ok(krbZones.some((z) => z.level === 'BAHAYA'));

  const radiusKm = getLaharSearchRadiusKm(SEMERU.coordinates, krbZones);
  assert.ok(radiusKm >= 8 && radiusKm <= 25);

  const query = buildOverpassQuery(SEMERU.coordinates, radiusKm);
  assert.ok(query.includes('way(around:'));
  assert.ok(query.includes('waterway'));

  const mockOverpassPayload = {
    elements: [
      {
        type: 'way',
        id: 1001,
        tags: { waterway: 'river', name: 'Besuk Kobokan' },
        geometry: [
          { lat: -8.11, lon: 112.925 },
          { lat: -8.14, lon: 112.96 },
          { lat: -8.17, lon: 112.99 },
        ],
      },
      {
        type: 'way',
        id: 1002,
        tags: { waterway: 'stream', name: 'Sungai Jauh' },
        geometry: [
          { lat: -8.45, lon: 113.3 },
          { lat: -8.48, lon: 113.33 },
        ],
      },
    ],
  };

  const parsedWays = parseOverpassWaterways(mockOverpassPayload);
  assert.equal(parsedWays.length, 2);

  const built = buildLaharCorridorZones({
    volcano: SEMERU,
    ways: parsedWays,
    krbZones,
  });
  assert.equal(built.selectedWayCount, 1);
  assert.equal(built.zones.length, 1);
  assert.equal(built.zones[0].level, 'RAWAN');
  assert.equal(built.zones[0].kind, 'lahar');
  assert.ok(built.zones[0].label?.includes('Besuk Kobokan'));

  const records = toLaharHazardZoneRecords(built.zones, SEMERU, '2026-12-13T00:00:00Z');
  assert.equal(records.length, 1);
  assert.equal(records[0].type, 'lahar_corridor');

  const result = await fetchLaharCorridorsForVolcano({
    volcano: SEMERU,
    krbZones,
    isOffline: false,
    now: new Date('2026-12-13T00:00:00Z'),
    fetchImpl: async () =>
      new Response(JSON.stringify(mockOverpassPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });

  assert.equal(result.source, 'osm');
  assert.equal(result.waterwayCount, 1);
  assert.equal(result.zones.length, 1);
  assert.equal(result.isApproximate, true);
});

test('laharCorridorService returns unavailable when offline without cache or without KRB III', async () => {
  const noKrb = await fetchLaharCorridorsForVolcano({
    volcano: { ...SEMERU, code: 'HOB', name: 'Gunung Hobal' },
    krbZones: [],
    isOffline: false,
  });
  assert.equal(noKrb.source, 'unavailable');
  assert.equal(noKrb.zones.length, 0);

  const krbZones = getKrbZonesForVolcano('AWU');
  const offlineRes = await fetchLaharCorridorsForVolcano({
    volcano: {
      code: 'AWU',
      name: 'Gunung Awu',
      province: 'Sulawesi Utara',
      alertLevel: 'Level III SIAGA',
      statusCode: 3,
      coordinates: [125.45598, 3.682846],
      updatedAt: '2026-12-12',
    },
    krbZones,
    isOffline: true,
  });
  assert.equal(offlineRes.source, 'unavailable');
  assert.equal(offlineRes.zones.length, 0);
});
