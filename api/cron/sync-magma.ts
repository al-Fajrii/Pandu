import {
  validateMagmaVarListResponse,
  validateMagmaVolcanoListStatusResponse,
} from '../../src/features/hazard-map/server.ts';
import {
  fetchMagmaWithBearerRetry,
  jsonResponse,
  normalizeMagmaBaseUrl,
  readMagmaProcessEnv,
  type MagmaServerEnv,
  type MagmaTokenCacheEntry,
} from '../magma/_auth.ts';

export interface CronSyncServerEnv extends MagmaServerEnv {
  CRON_SECRET?: string;
}

export interface CronSyncHandlerDeps {
  env?: CronSyncServerEnv;
  fetcher?: typeof fetch;
  now?: () => Date;
}

function readCronProcessEnv(): CronSyncServerEnv {
  const proc = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process;
  return {
    ...readMagmaProcessEnv(),
    CRON_SECRET: proc?.env?.CRON_SECRET,
  };
}

/**
 * Endpoint sinkronisasi MAGMA terjadwal/manual yang dilindungi Bearer CRON_SECRET (TDD 5.2).
 */
export function createSyncMagmaHandler(deps?: CronSyncHandlerDeps) {
  const tokenCache: { current: MagmaTokenCacheEntry | null } = { current: null };

  return async function handleGet(request: Request): Promise<Response> {
    const env = deps?.env ?? readCronProcessEnv();
    const cronSecret = env.CRON_SECRET?.trim() ?? '';
    const authHeader = request.headers.get('authorization')?.trim() ?? '';

    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return jsonResponse(
        { error: { code: 'UNAUTHORIZED', message: 'Token sinkronisasi tidak sah.' } },
        401
      );
    }

    const fetcher = deps?.fetcher ?? globalThis.fetch;
    const now = deps?.now ?? (() => new Date());
    const baseUrl = normalizeMagmaBaseUrl(env.MAGMA_BASE_URL);

    try {
      const [varFetch, statusFetch] = await Promise.all([
        fetchMagmaWithBearerRetry({
          url: `${baseUrl}/api/v2/volcano/var`,
          env,
          fetcher,
          now,
          tokenCache,
        }),
        fetchMagmaWithBearerRetry({
          url: `${baseUrl}/api/v2/volcano/list/status`,
          env,
          fetcher,
          now,
          tokenCache,
        }),
      ]);

      if (
        varFetch.status === 503 ||
        statusFetch.status === 503 ||
        !varFetch.response ||
        !statusFetch.response
      ) {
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

      if (!varFetch.response.ok || !statusFetch.response.ok) {
        return jsonResponse(
          { error: { code: 'UPSTREAM_ERROR', message: 'Gagal menyinkronkan data MAGMA.' } },
          502
        );
      }

      const rawVar: unknown = await varFetch.response.json();
      const rawStatus: unknown = await statusFetch.response.json();
      const validVar = validateMagmaVarListResponse(rawVar);
      const validStatus = validateMagmaVolcanoListStatusResponse(rawStatus);

      if (!validVar || !validStatus) {
        return jsonResponse(
          {
            error: {
              code: 'UPSTREAM_ERROR',
              message: 'Respons MAGMA tidak valid. Data sebelumnya dipertahankan.',
            },
          },
          502
        );
      }

      const syncedAt = now().toISOString();
      return jsonResponse(
        {
          data: {
            volcanoCount: validVar.length,
            statusLevelsCount: validStatus.latest.length,
            syncedAt,
          },
          serverTime: syncedAt,
        },
        200
      );
    } catch {
      return jsonResponse(
        { error: { code: 'UPSTREAM_ERROR', message: 'Koneksi ke server MAGMA gagal.' } },
        502
      );
    }
  };
}

export const GET = createSyncMagmaHandler();
