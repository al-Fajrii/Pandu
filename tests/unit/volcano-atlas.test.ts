import test from 'node:test';
import assert from 'node:assert/strict';
import * as turf from '@turf/turf';
import {
  ALL_INDONESIA_VOLCANOES,
  buildPoskosForVolcano,
  buildRouteToSafePosko,
  buildZonesForVolcano,
  getVolcanoByCode,
} from '../../src/services/volcanoAtlas.ts';

test('volcanoAtlas mencakup seluruh gunung di Indonesia dan memisahkan zona aman dari rawan longsor', () => {
  assert.ok(ALL_INDONESIA_VOLCANOES.length >= 60);

  for (const code of ['MER', 'SMR', 'AGU']) {
    const volcano = getVolcanoByCode(code);
    const zones = buildZonesForVolcano(volcano);
    const safeZone = zones.find((z) => z.type === 'safe_zone');
    const landslide = zones.find((z) => z.type === 'landslide_zone');

    assert.ok(safeZone, `safe_zone harus ada untuk ${code}`);
    assert.ok(landslide, `landslide_zone harus ada untuk ${code}`);
    assert.equal(
      turf.booleanDisjoint(safeZone.geometry as any, landslide.geometry as any),
      true,
      `safe_zone tidak boleh tumpang tindih dengan landslide_zone pada ${code}`
    );

    const poskos = buildPoskosForVolcano(volcano);
    assert.ok(poskos.length >= 2, `posko harus tersedia untuk ${code}`);
    for (const posko of poskos) {
      assert.equal(
        turf.booleanPointInPolygon(turf.point(posko.coordinates), safeZone.geometry as any),
        true,
        `posko ${posko.name} harus berada di dalam zona hijau ${code}`
      );
    }

    const route = buildRouteToSafePosko({
      volcano,
      destination: poskos[0],
      vehicleProfile: 'tactical_4x4',
    });
    assert.equal(route.safetyStatus, 'AMAN');
    assert.ok(route.routeGeoJson.geometry.coordinates.length >= 2);
  }
});
