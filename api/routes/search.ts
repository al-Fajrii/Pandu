import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  searchSafeRoutes,
  type ActiveReportsSnapshot,
  type ActiveZonesSnapshot,
  type RouteRateLimiter,
  type SafeRouteStore,
  type ZoneShape,
} from '../../src/features/safe-routing/server.ts';
import { AppHttpError, fail } from '../../src/shared/lib/http.ts';
import {
  handleApiError,
  jsonResponse,
  parseJsonBody,
  readClientIpKey,
} from './_http.ts';

export interface RouteSearchHandlerDeps {
  now?: () => Date;
  rateLimiter?: RouteRateLimiter;
  store?: SafeRouteStore;
  getActiveZones?: (now: Date) => Promise<ActiveZonesSnapshot>;
  getActiveReports?: (now: Date) => Promise<ActiveReportsSnapshot>;
}

type MockZonesFile = {
  data?: Array<{
    id: string;
    level: 'AMAN' | 'RAWAN' | 'BAHAYA';
    geometry: ZoneShape['geometry'];
    isActive?: boolean;
    sourceUpdatedAt?: string;
  }>;
  sourceUpdatedAt?: string;
};

async function loadMockZonesFallback(): Promise<ActiveZonesSnapshot> {
  if (process.env.MAGMA_MOCK !== '1') {
    throw new AppHttpError(
      502,
      'UPSTREAM_ERROR',
      'Sumber zona bahaya belum terhubung dan MAGMA_MOCK tidak aktif.'
    );
  }

  const filePath = path.resolve(process.cwd(), 'mocks/magma/hazard-zones.json');
  const raw = await readFile(filePath, 'utf8');
  const parsed = JSON.parse(raw) as MockZonesFile;
  if (!Array.isArray(parsed.data)) {
    throw new AppHttpError(502, 'UPSTREAM_ERROR', 'Data zona simulasi tidak valid.');
  }

  const zones: ZoneShape[] = parsed.data
    .filter((item) => item.isActive !== false)
    .map((item) => ({
      id: item.id,
      level: item.level,
      geometry: item.geometry,
    }));

  return {
    zones,
    updatedAt: parsed.sourceUpdatedAt ?? null,
    isSimulationData: true,
  };
}

async function loadMockReportsFallback(): Promise<ActiveReportsSnapshot> {
  if (process.env.MAGMA_MOCK !== '1') {
    throw new AppHttpError(
      502,
      'UPSTREAM_ERROR',
      'Sumber laporan lapangan belum terhubung dan MAGMA_MOCK tidak aktif.'
    );
  }

  return {
    blocked: [],
    limited: [],
    updatedAt: null,
    isSimulationData: true,
  };
}

/**
 * POST /api/routes/search
 * Reads origin from POST JSON body so user coordinates never enter URLs or logs.
 */
export function createRouteSearchHandler(deps?: RouteSearchHandlerDeps) {
  return async function handlePost(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return jsonResponse(
        fail('BAD_REQUEST', 'Gunakan metode POST untuk pencarian rute.'),
        405
      );
    }

    try {
      const body = await parseJsonBody(request);
      const now = deps?.now ? deps.now() : new Date();
      const clientKey = readClientIpKey(request);

      const result = await searchSafeRoutes(body, {
        now,
        clientKey,
        rateLimiter: deps?.rateLimiter,
        store: deps?.store,
        getActiveZones: deps?.getActiveZones ?? loadMockZonesFallback,
        getActiveReports: deps?.getActiveReports ?? loadMockReportsFallback,
      });

      return jsonResponse(result, 200);
    } catch (err) {
      return handleApiError(err);
    }
  };
}

export const POST = createRouteSearchHandler();
