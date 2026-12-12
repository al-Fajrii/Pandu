import assert from 'node:assert/strict';
import test from 'node:test';
import type { LineString, Polygon } from 'geojson';
import { evaluateRoute } from '../../../src/features/safe-routing/server/evaluate-route.ts';
import type {
  BlockingReport,
  ZoneShape,
} from '../../../src/features/safe-routing/types.ts';

function makeBoxPolygon(
  id: string,
  level: ZoneShape['level'],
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

test('U-RTE-01: rute memotong zona BAHAYA ditolak dengan alasan DANGER_ZONE', () => {
  const origin = { lat: -7.5, lng: 110.4 };
  const path: LineString = {
    type: 'LineString',
    coordinates: [
      [110.4005, -7.5],
      [110.42, -7.5],
    ],
  };
  const dangerZone = makeBoxPolygon(
    'danger-1',
    'BAHAYA',
    110.405,
    -7.505,
    110.415,
    -7.495
  );

  const verdict = evaluateRoute({
    origin,
    path,
    zones: [dangerZone],
    blocked: [],
    limited: [],
  });

  assert.deepEqual(verdict, { usable: false, reason: 'DANGER_ZONE' });
});

test('U-RTE-02: rute dalam radius laporan BLOCKED ditolak dengan alasan BLOCKED', () => {
  const origin = { lat: -7.5, lng: 110.4 };
  const path: LineString = {
    type: 'LineString',
    coordinates: [
      [110.4002, -7.5],
      [110.42, -7.5],
    ],
  };
  const blocked: BlockingReport[] = [
    {
      id: 'rep-block-1',
      location: { lat: -7.5003, lng: 110.41 },
      radiusM: 120,
    },
  ];

  const verdict = evaluateRoute({
    origin,
    path,
    zones: [],
    blocked,
    limited: [],
  });

  assert.deepEqual(verdict, { usable: false, reason: 'BLOCKED' });
});

test('U-RTE-03: asal di zona BAHAYA boleh keluar satu kali, masuk kembali atau akhir di dalam ditolak', () => {
  const dangerZone = makeBoxPolygon(
    'danger-origin',
    'BAHAYA',
    110.395,
    -7.505,
    110.405,
    -7.495
  );
  const origin = { lat: -7.5, lng: 110.4 };

  // 1. Keluar satu kali dan berakhir di luar -> diterima
  const singleExitPath: LineString = {
    type: 'LineString',
    coordinates: [
      [110.401, -7.5],
      [110.41, -7.5],
    ],
  };
  assert.deepEqual(
    evaluateRoute({
      origin,
      path: singleExitPath,
      zones: [dangerZone],
      blocked: [],
      limited: [],
    }),
    { usable: true, warnings: [] }
  );

  // 2. Keluar lalu masuk kembali ke zona BAHAYA yang sama -> ditolak
  const reentryPath: LineString = {
    type: 'LineString',
    coordinates: [
      [110.401, -7.5],
      [110.408, -7.5],
      [110.408, -7.498],
      [110.402, -7.498],
      [110.412, -7.498],
    ],
  };
  assert.deepEqual(
    evaluateRoute({
      origin,
      path: reentryPath,
      zones: [dangerZone],
      blocked: [],
      limited: [],
    }),
    { usable: false, reason: 'DANGER_ZONE' }
  );

  // 3. Keluar dari zona BAHAYA asal lalu masuk zona BAHAYA lain -> ditolak
  const secondDanger = makeBoxPolygon(
    'danger-second',
    'BAHAYA',
    110.408,
    -7.505,
    110.415,
    -7.495
  );
  assert.deepEqual(
    evaluateRoute({
      origin,
      path: singleExitPath,
      zones: [dangerZone, secondDanger],
      blocked: [],
      limited: [],
    }),
    { usable: false, reason: 'DANGER_ZONE' }
  );

  // 4. Titik akhir tetap di dalam zona BAHAYA -> ditolak
  const insideEndPath: LineString = {
    type: 'LineString',
    coordinates: [
      [110.401, -7.5],
      [110.404, -7.5],
    ],
  };
  assert.deepEqual(
    evaluateRoute({
      origin,
      path: insideEndPath,
      zones: [dangerZone],
      blocked: [],
      limited: [],
    }),
    { usable: false, reason: 'DANGER_ZONE' }
  );
});

test('U-RTE-04: ruas penghubung asal ke awal rute ikut diperiksa', () => {
  // 1. Jarak asal ke awal rute > 500 m -> TOO_FAR
  const farOrigin = { lat: -7.51, lng: 110.4 };
  const routePath: LineString = {
    type: 'LineString',
    coordinates: [
      [110.4, -7.5],
      [110.41, -7.5],
    ],
  };
  assert.deepEqual(
    evaluateRoute({
      origin: farOrigin,
      path: routePath,
      zones: [],
      blocked: [],
      limited: [],
    }),
    { usable: false, reason: 'TOO_FAR' }
  );

  // 2. Ruas penghubung memotong laporan BLOCKED meski jalur utama aman -> BLOCKED
  const closeOrigin = { lat: -7.503, lng: 110.4 }; // ~333m selatan awal rute
  const connectorBlock: BlockingReport[] = [
    {
      id: 'rep-conn-block',
      location: { lat: -7.5015, lng: 110.4 },
      radiusM: 80,
    },
  ];
  assert.deepEqual(
    evaluateRoute({
      origin: closeOrigin,
      path: routePath,
      zones: [],
      blocked: connectorBlock,
      limited: [],
    }),
    { usable: false, reason: 'BLOCKED' }
  );

  // 3. Ruas penghubung memotong zona RAWAN dan laporan LIMITED -> lolos dengan peringatan
  const rawanOnConnector = makeBoxPolygon(
    'rawan-conn',
    'RAWAN',
    110.399,
    -7.5025,
    110.401,
    -7.501
  );
  const limitedOnRoute: BlockingReport[] = [
    {
      id: 'rep-limited-1',
      location: { lat: -7.5, lng: 110.405 },
      radiusM: 50,
    },
  ];

  assert.deepEqual(
    evaluateRoute({
      origin: closeOrigin,
      path: routePath,
      zones: [rawanOnConnector],
      blocked: [],
      limited: limitedOnRoute,
    }),
    { usable: true, warnings: ['RAWAN', 'LIMITED'] }
  );
});
