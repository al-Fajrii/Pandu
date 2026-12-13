import type { CreateReportPayload, FieldReport, PatchReportPayload } from './types';
import { generateMockFieldReports, MOCK_IDS } from './mock-data';

const BASE = '/api/field-reports';
const LOCAL_REPORTS_KEY = 'pandu_local_field_reports_v1';
const CACHED_USER_KEY = 'pandu_cached_user';

function assertLocalSarRole(isSar?: boolean): void {
  if (isSar === true) return;
  if (isSar === false) {
    throw new Error('Hanya SAR yang dapat membuat atau mengubah laporan');
  }
  if (typeof window === 'undefined') {
    throw new Error('Hanya SAR yang dapat mengubah laporan');
  }
  try {
    const raw = window.localStorage.getItem(CACHED_USER_KEY);
    if (!raw) throw new Error('Silakan masuk sebagai petugas SAR terlebih dahulu');
    const user = JSON.parse(raw) as { role?: string };
    if (user.role !== 'SAR') {
      throw new Error('Hanya SAR yang dapat membuat atau mengubah laporan');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('SAR')) throw err;
    throw new Error('Hanya SAR yang dapat membuat atau mengubah laporan');
  }
}

function readLocalReports(): FieldReport[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_REPORTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as FieldReport[];
    if (!Array.isArray(parsed)) return [];
    const nowMs = Date.now();
    const resolvedRetentionMs = 24 * 60 * 60 * 1000;
    return parsed.filter((r) => {
      if (r.resolvedAt) {
        return nowMs - new Date(r.resolvedAt).getTime() <= resolvedRetentionMs;
      }
      return new Date(r.validUntil).getTime() > nowMs;
    });
  } catch {
    return [];
  }
}

function writeLocalReports(reports: FieldReport[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_REPORTS_KEY, JSON.stringify(reports));
  } catch {
    // Abaikan jika penyimpanan lokal penuh
  }
}

async function safeFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) throw new Error('Non-JSON response');
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

/** GET /api/field-reports?bbox=... - fallback ke simulasi lokal jika API server belum berjalan */
export async function fetchFieldReports(bbox?: {
  minLng: number; minLat: number; maxLng: number; maxLat: number;
}): Promise<{ reports: FieldReport[]; isMock: boolean }> {
  const url = new URL(BASE, window.location.origin);
  if (bbox) url.searchParams.set('bbox', `${bbox.minLng},${bbox.minLat},${bbox.maxLng},${bbox.maxLat}`);
  try {
    const json = await safeFetch<{ data: FieldReport[] }>(url.toString(), { credentials: 'include' });
    return { reports: json.data, isMock: false };
  } catch {
    return {
      reports: [...readLocalReports(), ...generateMockFieldReports()],
      isMock: true,
    };
  }
}

/** POST /api/field-reports - SAR only (fallback lokal saat vite dev / 404 tanpa API server) */
export async function createFieldReport(
  payload: CreateReportPayload,
  options?: { isSar?: boolean }
): Promise<FieldReport> {
  const res = await fetch(BASE, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 404) {
    assertLocalSarRole(options?.isSar);
    const now = new Date();
    const localReport: FieldReport = {
      id: `local-fr-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
      status: payload.status,
      lat: payload.lat,
      lng: payload.lng,
      radiusM: payload.radiusM,
      note: payload.note,
      createdAt: now.toISOString(),
      validUntil: new Date(now.getTime() + payload.validHours * 3_600_000).toISOString(),
      resolvedAt: null,
    };
    writeLocalReports([localReport, ...readLocalReports()]);
    return localReport;
  }
  if (res.status === 401) throw new Error('Sesi berakhir, silakan masuk kembali');
  if (res.status === 403) throw new Error('Hanya SAR yang dapat membuat laporan');
  if (res.status === 429) throw new Error('Terlalu banyak permintaan, coba lagi sebentar');
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(err.error?.message ?? `Gagal membuat laporan (${res.status})`);
  }
  const json = (await res.json()) as { data: FieldReport };
  return json.data;
}

/** PATCH /api/field-reports?id=... - SAR only */
export async function patchFieldReport(
  id: string,
  payload: PatchReportPayload,
  options?: { isSar?: boolean }
): Promise<FieldReport> {
  if (MOCK_IDS.has(id)) throw new Error('Tidak dapat mengubah data simulasi');

  const localList = readLocalReports();
  const localIdx = localList.findIndex((r) => r.id === id);

  const res = await fetch(`${BASE}?id=${encodeURIComponent(id)}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 404 && localIdx !== -1) {
    assertLocalSarRole(options?.isSar);
    const target = localList[localIdx];
    const now = new Date();
    const updated: FieldReport =
      payload.action === 'RESOLVE'
        ? { ...target, resolvedAt: now.toISOString() }
        : {
            ...target,
            validUntil: new Date(
              Math.max(new Date(target.validUntil).getTime(), now.getTime()) +
                payload.validHours * 3_600_000
            ).toISOString(),
          };
    const next = [...localList];
    next[localIdx] = updated;
    writeLocalReports(next);
    return updated;
  }
  if (res.status === 401) throw new Error('Sesi berakhir, silakan masuk kembali');
  if (res.status === 403) throw new Error('Hanya SAR yang dapat mengubah laporan');
  if (res.status === 404) throw new Error('Laporan tidak ditemukan');
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(err.error?.message ?? `Gagal memperbarui laporan (${res.status})`);
  }
  const json = (await res.json()) as { data: FieldReport };
  return json.data;
}
