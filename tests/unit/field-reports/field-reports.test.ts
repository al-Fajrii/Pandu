import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFieldReportsHandlers,
  type FieldReportsStore,
} from '../../../api/field-reports.ts';
import { ServerHttpError } from '../../../api/_lib/db.mjs';
import { getBlockingReports } from '../../../src/features/field-reports/server/report-rules.ts';
import type { FieldReport } from '../../../src/features/field-reports/types.ts';

function createMemoryReportsStore(): FieldReportsStore {
  const rows = new Map<string, FieldReport>();
  let seq = 1;

  return {
    async listActive(now, bbox) {
      return Array.from(rows.values()).filter((r) => {
        if (r.resolvedAt) return false;
        if (new Date(r.validUntil).getTime() <= now.getTime()) return false;
        if (bbox) {
          if (r.lng < bbox.minLng || r.lng > bbox.maxLng) return false;
          if (r.lat < bbox.minLat || r.lat > bbox.maxLat) return false;
        }
        return true;
      });
    },
    async create(_authorId, payload, now) {
      const id = `11111111-1111-4111-8111-${String(seq++).padStart(12, '0')}`;
      const report: FieldReport = {
        id,
        status: payload.status,
        lat: payload.lat,
        lng: payload.lng,
        radiusM: payload.radiusM,
        note: payload.note,
        createdAt: now.toISOString(),
        validUntil: new Date(now.getTime() + payload.validHours * 3_600_000).toISOString(),
        resolvedAt: null,
      };
      rows.set(id, report);
      return report;
    },
    async resolve(id, now) {
      const existing = rows.get(id);
      if (!existing || existing.resolvedAt) return null;
      const updated: FieldReport = { ...existing, resolvedAt: now.toISOString() };
      rows.set(id, updated);
      return updated;
    },
    async extend(id, validHours, now) {
      const existing = rows.get(id);
      if (!existing || existing.resolvedAt) return null;
      const baseMs = Math.max(new Date(existing.validUntil).getTime(), now.getTime());
      const updated: FieldReport = {
        ...existing,
        validUntil: new Date(baseMs + validHours * 3_600_000).toISOString(),
      };
      rows.set(id, updated);
      return updated;
    },
  };
}

test('I-RPT-01: laporan BLOCKED yang kedaluwarsa atau selesai tidak menyaring rute', () => {
  const now = new Date('2026-12-13T09:00:00Z');
  const reports: FieldReport[] = [
    {
      id: 'active-blocked',
      status: 'BLOCKED',
      lat: -7.51,
      lng: 110.44,
      radiusM: 120,
      note: 'Longsor aktif',
      createdAt: '2026-12-13T08:00:00Z',
      validUntil: '2026-12-13T11:00:00Z',
      resolvedAt: null,
    },
    {
      id: 'expired-blocked',
      status: 'BLOCKED',
      lat: -7.52,
      lng: 110.45,
      radiusM: 150,
      note: 'Longsor kedaluwarsa',
      createdAt: '2026-12-13T05:00:00Z',
      validUntil: '2026-12-13T08:59:59Z',
      resolvedAt: null,
    },
    {
      id: 'resolved-blocked',
      status: 'BLOCKED',
      lat: -7.53,
      lng: 110.46,
      radiusM: 100,
      note: 'Sudah dibersihkan',
      createdAt: '2026-12-13T07:00:00Z',
      validUntil: '2026-12-13T12:00:00Z',
      resolvedAt: '2026-12-13T08:30:00Z',
    },
  ];

  const blocking = getBlockingReports(reports, now);
  assert.equal(blocking.length, 1);
  assert.equal(blocking[0].id, 'active-blocked');
});

test('I-SEC-01 & API field-reports: POST/PATCH menolak guest 401 dan PUBLIC 403, SAR berhasil 201/200', async () => {
  const now = new Date('2026-12-13T09:00:00Z');
  const store = createMemoryReportsStore();

  const guestHandlers = createFieldReportsHandlers({
    now: () => now,
    store,
    requireSarActor: async () => {
      throw new ServerHttpError(401, 'UNAUTHORIZED', 'Autentikasi diperlukan.');
    },
    checkRateLimit: async () => {},
  });

  const guestRes = await guestHandlers.handlePost(
    new Request('https://pandu.example.com/api/field-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'CLEAR',
        lat: -7.54,
        lng: 110.44,
        radiusM: 100,
        note: 'Lancar',
        validHours: 3,
      }),
    })
  );
  assert.equal(guestRes.status, 401);

  const publicHandlers = createFieldReportsHandlers({
    now: () => now,
    store,
    requireSarActor: async () => ({ id: 'pub-1', role: 'PUBLIC' }),
    checkRateLimit: async () => {},
  });

  const publicRes = await publicHandlers.handlePost(
    new Request('https://pandu.example.com/api/field-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'CLEAR',
        lat: -7.54,
        lng: 110.44,
        radiusM: 100,
        note: 'Lancar',
        validHours: 3,
      }),
    })
  );
  assert.equal(publicRes.status, 403);

  const sarHandlers = createFieldReportsHandlers({
    now: () => now,
    store,
    requireSarActor: async () => ({ id: 'sar-fajri', role: 'SAR' }),
    checkRateLimit: async () => {},
  });

  // Unknown field rejected with 400
  const unknownFieldRes = await sarHandlers.handlePost(
    new Request('https://pandu.example.com/api/field-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'CLEAR',
        lat: -7.54,
        lng: 110.44,
        radiusM: 100,
        note: 'Lancar',
        validHours: 3,
        authorId: 'spoofed',
      }),
    })
  );
  assert.equal(unknownFieldRes.status, 400);

  // Valid SAR POST succeeds with 201
  const createRes = await sarHandlers.handlePost(
    new Request('https://pandu.example.com/api/field-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'CLEAR',
        lat: -7.54,
        lng: 110.44,
        radiusM: 100,
        note: 'Lancar',
        validHours: 3,
      }),
    })
  );
  assert.equal(createRes.status, 201);
  const createdJson = (await createRes.json()) as { data: FieldReport; serverTime: string };
  assert.equal(createdJson.data.status, 'CLEAR');
  assert.equal(createdJson.data.note, 'Lancar');
  assert.equal(createdJson.data.validUntil, '2026-12-13T12:00:00.000Z');

  // GET returns active report
  const listRes = await sarHandlers.handleGet(
    new Request('https://pandu.example.com/api/field-reports')
  );
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as { data: FieldReport[] };
  assert.equal(listJson.data.length, 1);

  // PATCH EXTEND
  const extendRes = await sarHandlers.handlePatch(
    new Request(`https://pandu.example.com/api/field-reports?id=${createdJson.data.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'EXTEND', validHours: 3 }),
    })
  );
  assert.equal(extendRes.status, 200);
  const extendedJson = (await extendRes.json()) as { data: FieldReport };
  assert.equal(extendedJson.data.validUntil, '2026-12-13T15:00:00.000Z');

  // PATCH RESOLVE
  const resolveRes = await sarHandlers.handlePatch(
    new Request(`https://pandu.example.com/api/field-reports?id=${createdJson.data.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'RESOLVE' }),
    })
  );
  assert.equal(resolveRes.status, 200);

  // GET after resolve is empty
  const afterResolveRes = await sarHandlers.handleGet(
    new Request('https://pandu.example.com/api/field-reports')
  );
  const afterResolveJson = (await afterResolveRes.json()) as { data: FieldReport[] };
  assert.equal(afterResolveJson.data.length, 0);
});
