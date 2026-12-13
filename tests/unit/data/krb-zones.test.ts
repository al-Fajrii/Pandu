import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  RADAR_RADII_BY_STATUS,
  buildVolcanoKrbGeoJsonFromDataset,
  type KrbZonesByCode,
} from '../../../src/data/krbZonesCore.ts';
import type { VolcanoSummary } from '../../../src/types/tactical.ts';

function readJson(...segments: string[]): unknown {
  return JSON.parse(readFileSync(resolve(process.cwd(), ...segments), 'utf8')) as unknown;
}

const krbDataset = readJson('src', 'data', 'krb', 'krb-zones.json') as {
  source: { name: string; url: string; retrievedAt: string; note: string };
  volcanoes: KrbZonesByCode;
};

const magmaList = readJson('mocks', 'magma', 'volcano-list.json') as Array<{
  ga_code: string;
  ga_nama_gapi: string;
  ga_lon_gapi: number;
  ga_lat_gapi: number;
  ga_elev_gapi: number;
  ga_status: number;
}>;

function toSummary(magma: (typeof magmaList)[number]): VolcanoSummary {
  return {
    code: magma.ga_code,
    name: `Gunung ${magma.ga_nama_gapi}`,
    province: '-',
    alertLevel: 'Level I NORMAL',
    statusCode: 3,
    coordinates: [magma.ga_lon_gapi, magma.ga_lat_gapi],
    elevationM: magma.ga_elev_gapi,
    updatedAt: '2026-12-13T00:00:00.000Z',
  };
}

test('dataset KRB resmi mencakup 68 gunung dan memakai kode MAGMA', () => {
  const codes = Object.keys(krbDataset.volcanoes);
  assert.equal(codes.length, 68);
  assert.ok(codes.includes('MER'));
  assert.ok(codes.includes('BOL'));
  assert.ok(codes.includes('LEW'));
  assert.equal(codes.includes('HOB'), false);

  const magmaCodes = new Set(magmaList.map((volcano) => volcano.ga_code));
  for (const code of codes) {
    assert.ok(magmaCodes.has(code), `kode KRB ${code} tidak ada di daftar MAGMA`);
    const volcano = krbDataset.volcanoes[code];
    assert.ok(volcano.zones.length > 0);
    const levels = new Set<number>();
    for (const zone of volcano.zones) {
      levels.add(zone.level);
      assert.ok(zone.level === 1 || zone.level === 2 || zone.level === 3);
      assert.equal(
        zone.geometry.type === 'Polygon' || zone.geometry.type === 'MultiPolygon',
        true
      );
    }
    assert.deepEqual([...levels].sort(), [1, 2, 3], `KRB ${code} harus punya AMAN/WASPADA/BAHAYA`);
  }

  assert.ok(krbDataset.source.url.includes('kspservices.big.go.id'));
  assert.ok(krbDataset.volcanoes.MER.zones.some((zone) => zone.level === 3));
});

test('builder memakai geometri KRB resmi, bukan cincin skematik', () => {
  const merapi = magmaList.find((volcano) => volcano.ga_code === 'MER');
  assert.ok(merapi);

  const features = buildVolcanoKrbGeoJsonFromDataset([toSummary(merapi)], krbDataset.volcanoes)
    .features;

  assert.equal(features.length, krbDataset.volcanoes.MER.zones.length);
  assert.ok(features.every((feature) => feature.properties?.isSchematic === false));
  const levels = new Set(features.map((feature) => feature.properties?.krbLevel));
  assert.ok(levels.has(1));
  assert.ok(levels.has(2));
  assert.ok(levels.has(3));
  assert.ok(features.every((feature) => feature.geometry.type !== 'LineString'));
});

test('builder jatuh ke cincin skematik hanya saat poligon resmi tidak tersedia', () => {
  const hobal = magmaList.find((volcano) => volcano.ga_code === 'HOB');
  assert.ok(hobal);

  const summary = { ...toSummary(hobal), statusCode: 2 as const };
  const features = buildVolcanoKrbGeoJsonFromDataset([summary], krbDataset.volcanoes).features;

  assert.equal(features.length, RADAR_RADII_BY_STATUS[2].length);
  assert.ok(features.every((feature) => feature.properties?.isSchematic === true));
  assert.ok(features.every((feature) => feature.properties?.radiusKm !== null));
});
