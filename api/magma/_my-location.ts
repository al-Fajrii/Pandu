import {
  isValidLatLng,
  validateMagmaMyLocationResponse,
} from '../../src/features/hazard-map/server';
import {
  fetchMagmaWithBearerRetry,
  jsonResponse,
  normalizeMagmaBaseUrl,
  readMagmaProcessEnv,
  type MagmaServerEnv,
  type MagmaTokenCacheEntry,
} from './_auth';

export interface MagmaMyLocationHandlerDeps {
  env?: MagmaServerEnv;
  fetcher?: typeof fetch;
  now?: () => Date;
}

/**
 * Menerima { lat, lng } lewat POST body agar koordinat pengguna publik
 * tidak masuk ke URL maupun log server Pandu (AGENTS-pandu.md 6.5).
 */
export function createMagmaMyLocationHandler(deps?: MagmaMyLocationHandlerDeps) {
  const tokenCache: { current: MagmaTokenCacheEntry | null } = { current: null };

  return async function handlePost(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return jsonResponse(
        { error: { code: 'METHOD_NOT_ALLOWED', message: 'Gunakan metode POST.' } },
        405
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(
        { error: { code: 'INVALID_BODY', message: 'Body JSON koordinat tidak valid.' } },
        400
      );
    }

    if (
      typeof body !== 'object' ||
      body === null ||
      Array.isArray(body) ||
      typeof (body as { lat?: unknown }).lat !== 'number' ||
      typeof (body as { lng?: unknown }).lng !== 'number'
    ) {
      return jsonResponse(
        { error: { code: 'INVALID_COORDINATES', message: 'Koordinat lat dan lng wajib berupa angka.' } },
        400
      );
    }

    const lat = (body as { lat: number }).lat;
    const lng = (body as { lng: number }).lng;
    if (!isValidLatLng({ lat, lng })) {
      return jsonResponse(
        { error: { code: 'INVALID_COORDINATES', message: 'Koordinat di luar rentang WGS84.' } },
        400
      );
    }

    const env = deps?.env ?? readMagmaProcessEnv();
    const fetcher = deps?.fetcher ?? globalThis.fetch;
    const now = deps?.now ?? (() => new Date());
    const baseUrl = normalizeMagmaBaseUrl(env.MAGMA_BASE_URL);

    try {
      const upstreamUrl = `${baseUrl}/api/public/geohazard/my-location?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`;
      const upstream = await fetchMagmaWithBearerRetry({
        url: upstreamUrl,
        env,
        fetcher,
        now,
        tokenCache,
      });

      if (upstream.status === 503 || !upstream.response) {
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

      if (!upstream.response.ok) {
        return jsonResponse(
          { error: { code: 'UPSTREAM_ERROR', message: 'Gagal memeriksa lokasi di MAGMA.' } },
          502
        );
      }

      const rawJson: unknown = await upstream.response.json();
      const validated = validateMagmaMyLocationResponse(rawJson);
      if (!validated) {
        return jsonResponse(
          { error: { code: 'UPSTREAM_ERROR', message: 'Format respons lokasi MAGMA tidak valid.' } },
          502
        );
      }

      return jsonResponse(
        {
          data: validated,
          serverTime: now().toISOString(),
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    } catch {
      return jsonResponse(
        { error: { code: 'UPSTREAM_ERROR', message: 'Koneksi ke server MAGMA gagal.' } },
        502
      );
    }
  };
}

export const POST = createMagmaMyLocationHandler();
