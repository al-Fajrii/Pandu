import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  mapMagmaVarListToVolcanoSummaries,
  validateMagmaVarListResponse,
} from '../../src/features/hazard-map/server.ts';
import type { VolcanoSummary } from '../../src/types/tactical.ts';
import {
  fetchMagmaWithBearerRetry,
  jsonResponse,
  normalizeMagmaBaseUrl,
  readMagmaProcessEnv,
  type MagmaServerEnv,
  type MagmaTokenCacheEntry,
} from './_auth.ts';

export interface MagmaVolcanoesHandlerDeps {
  env?: MagmaServerEnv;
  fetcher?: typeof fetch;
  now?: () => Date;
  useMock?: boolean;
}

function isMagmaMockEnv(): boolean {
  const proc = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process;
  return proc?.env?.MAGMA_MOCK === '1';
}

async function loadSimulatedVolcanoes(now: Date): Promise<VolcanoSummary[]> {
  const filePath = path.resolve(process.cwd(), 'mocks/magma/volcano-list.json');
  const raw: unknown = JSON.parse(await readFile(filePath, 'utf8'));
  const list = validateMagmaVarListResponse(raw);
  if (!list) {
    throw new Error('Data simulasi gunung api tidak valid');
  }
  return mapMagmaVarListToVolcanoSummaries(list, now);
}

function volcanoListResponse(
  data: VolcanoSummary[],
  now: Date,
  isSimulated: boolean
): Response {
  return jsonResponse(
    {
      data,
      serverTime: now.toISOString(),
      isSimulated,
      sourceLabel: isSimulated ? 'Data simulasi' : 'MAGMA Indonesia (PVMBG / ESDM)',
    },
    200,
    { 'Cache-Control': 's-maxage=120, stale-while-revalidate=60' }
  );
}

/**
 * GET /api/magma/volcanoes
 * Daftar seluruh gunung api MAGMA beserta level terbaru untuk peta nasional.
 */
export function createMagmaVolcanoesHandler(deps?: MagmaVolcanoesHandlerDeps) {
  const tokenCache: { current: MagmaTokenCacheEntry | null } = { current: null };

  return async function handleGet(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return jsonResponse(
        { error: { code: 'BAD_REQUEST', message: 'Gunakan metode GET untuk daftar gunung api.' } },
        405
      );
    }

    const now = deps?.now ?? (() => new Date());
    const useMock = deps?.useMock ?? isMagmaMockEnv();

    if (!useMock) {
      const env = deps?.env ?? readMagmaProcessEnv();
      const fetcher = deps?.fetcher ?? globalThis.fetch;
      const baseUrl = normalizeMagmaBaseUrl(env.MAGMA_BASE_URL);

      try {
        const listFetch = await fetchMagmaWithBearerRetry({
          url: `${baseUrl}/api/v2/volcano/var`,
          env,
          fetcher,
          now,
          tokenCache,
        });

        if (listFetch.response && listFetch.response.ok) {
          const validated = validateMagmaVarListResponse(await listFetch.response.json());
          if (validated) {
            return volcanoListResponse(
              mapMagmaVarListToVolcanoSummaries(validated, now()),
              now(),
              false
            );
          }
        }
      } catch {
        // Lanjut ke data simulasi agar peta nasional tetap terisi (I-MGM-01)
      }
    }

    try {
      return volcanoListResponse(await loadSimulatedVolcanoes(now()), now(), true);
    } catch {
      return jsonResponse(
        { error: { code: 'UPSTREAM_ERROR', message: 'Gagal memuat daftar gunung api MAGMA.' } },
        502
      );
    }
  };
}

export const GET = createMagmaVolcanoesHandler();
