import {
  mapMagmaVarDetailToStatus,
  mapMagmaVolcanoToStatus,
  validateMagmaVarDetailResponse,
  validateMagmaVarListResponse,
} from '../../src/features/hazard-map/server';
import type { VolcanoStatus } from '../../src/types/tactical';
import {
  fetchMagmaWithBearerRetry,
  jsonResponse,
  normalizeMagmaBaseUrl,
  readMagmaProcessEnv,
  type MagmaServerEnv,
  type MagmaTokenCacheEntry,
} from './_auth';

export interface MagmaStatusHandlerDeps {
  env?: MagmaServerEnv;
  fetcher?: typeof fetch;
  now?: () => Date;
}

const DEFAULT_MERAPI_FALLBACK: VolcanoStatus = {
  id: 'mer',
  name: 'Gunung Merapi',
  province: 'Daerah Istimewa Yogyakarta dan Jawa Tengah',
  alertLevel: 'Level III SIAGA',
  krbRadiusKm: 5,
  coordinates: [110.442, -7.542],
  seismicEvents24h: 0,
  lavaDomeVolumeM3: 0,
  ashColumnHeightM: 0,
  windDirection: 'Belum tersedia',
  recommendation: 'Ikuti arahan resmi BPBD, PVMBG, dan petugas setempat.',
  source: 'MAGMA Indonesia (PVMBG / ESDM)',
  updatedAt: '2026-12-12T00:00:00.000Z',
};

export function createMagmaStatusHandler(deps?: MagmaStatusHandlerDeps) {
  const tokenCache: { current: MagmaTokenCacheEntry | null } = { current: null };

  return async function handleGet(request: Request): Promise<Response> {
    const env = deps?.env ?? readMagmaProcessEnv();
    const fetcher = deps?.fetcher ?? globalThis.fetch;
    const now = deps?.now ?? (() => new Date());
    const baseUrl = normalizeMagmaBaseUrl(env.MAGMA_BASE_URL);

    const urlObj = new URL(request.url);
    const requestedCode = (urlObj.searchParams.get('code') ?? 'MER').trim().toUpperCase();
    if (!/^[A-Z0-9]{2,8}$/.test(requestedCode)) {
      return jsonResponse(
        { error: { code: 'INVALID_CODE', message: 'Kode gunung api tidak valid.' } },
        400
      );
    }

    try {
      const listFetch = await fetchMagmaWithBearerRetry({
        url: `${baseUrl}/api/v2/volcano/var`,
        env,
        fetcher,
        now,
        tokenCache,
      });

      if (listFetch.status === 503 || !listFetch.response) {
        return jsonResponse(
          {
            error: {
              code: 'MAGMA_NOT_CONFIGURED',
              message: 'Kredensial server MAGMA belum dikonfigurasi.',
            },
          },
          503
        );
      }

      if (!listFetch.response.ok) {
        return jsonResponse(
          { error: { code: 'UPSTREAM_ERROR', message: 'Gagal memuat status dari MAGMA.' } },
          502
        );
      }

      const rawList: unknown = await listFetch.response.json();
      const validatedList = validateMagmaVarListResponse(rawList);
      if (!validatedList) {
        return jsonResponse(
          { error: { code: 'UPSTREAM_ERROR', message: 'Format data MAGMA tidak valid.' } },
          502
        );
      }

      const target = validatedList.find((item) => item.ga_code === requestedCode);
      if (!target) {
        return jsonResponse(
          { error: { code: 'NOT_FOUND', message: 'Data gunung api tidak ditemukan.' } },
          404
        );
      }

      let mapped = mapMagmaVolcanoToStatus(target, DEFAULT_MERAPI_FALLBACK, now());

      // Lengkapi teks rekomendasi dan klimatologi dari /api/v2/volcano/var/:code bila tersedia
      try {
        const detailFetch = await fetchMagmaWithBearerRetry({
          url: `${baseUrl}/api/v2/volcano/var/${encodeURIComponent(requestedCode)}`,
          env,
          fetcher,
          now,
          tokenCache,
        });

        if (detailFetch.response && detailFetch.response.ok) {
          const rawDetail: unknown = await detailFetch.response.json();
          const validatedDetail = validateMagmaVarDetailResponse(rawDetail);
          if (validatedDetail && validatedDetail.length > 0) {
            mapped = mapMagmaVarDetailToStatus(validatedDetail[0], mapped, now());
          }
        }
      } catch {
        // Pertahankan ringkasan daftar bila endpoint detail belum tersedia atau gagal
      }

      return jsonResponse(mapped, 200, {
        'Cache-Control': 's-maxage=120, stale-while-revalidate=60',
      });
    } catch {
      return jsonResponse(
        { error: { code: 'UPSTREAM_ERROR', message: 'Koneksi ke server MAGMA gagal.' } },
        502
      );
    }
  };
}

export const GET = createMagmaStatusHandler();
