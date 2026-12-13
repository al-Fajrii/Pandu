import * as turf from '@turf/turf';
import {
  CURATED_EVACUATION_POINTS,
  CURATED_VERIFIED_ROUTES,
} from '../../../data/verifiedEvacuationData.ts';
import { ok, type ApiSuccess } from '../../../shared/lib/http.ts';
import { checkRateLimit } from '../../../shared/lib/rate-limit.ts';
import {
  parseCreateSafeRouteInput,
  parseSearchRoutesInput,
} from '../schemas.ts';
import {
  SafeRoutingError,
  type BlockingReport,
  type EvacuationPointRecord,
  type RouteActor,
  type SafeRouteResultItem,
  type SearchRoutesData,
  type VerifiedSafeRouteRecord,
  type ZoneShape,
} from '../types.ts';
import {
  computeRouteTotalDistanceM,
  evaluateRoute,
  isOriginInDangerZone,
} from './evaluate-route.ts';

const SEARCH_RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;

export type ApiResponse<T> = ApiSuccess<T>;

export interface SafeRouteStore {
  listRoutes(): Promise<VerifiedSafeRouteRecord[]>;
  saveRoute(route: VerifiedSafeRouteRecord): Promise<void>;
  findEvacuationPointById(id: string): Promise<EvacuationPointRecord | undefined>;
}

export type ActiveZonesSnapshot = {
  zones: ZoneShape[];
  updatedAt: string | null;
  isSimulationData?: boolean;
};

export type ActiveReportsSnapshot = {
  blocked: BlockingReport[];
  limited: BlockingReport[];
  updatedAt: string | null;
  isSimulationData?: boolean;
};

export type SearchRoutesDeps = {
  now?: Date;
  clientKey?: string;
  rateLimiter?: RouteRateLimiter;
  store?: SafeRouteStore;
  getActiveZones: (now: Date) => Promise<ActiveZonesSnapshot>;
  getActiveReports: (now: Date) => Promise<ActiveReportsSnapshot>;
};

export type CreateSafeRouteDeps = {
  now?: Date;
  requireSarActor?: () => Promise<RouteActor>;
  store?: SafeRouteStore;
};

export interface RouteRateLimiter {
  consume(key: string, limit: number, windowMs: number, nowMs: number): void;
  reset(): void;
}

/** Create an isolated in-memory rate limiter for safe-routing tests. */
export function createRouteRateLimiter(): RouteRateLimiter {
  const buckets = new Map<string, { count: number; expiresAt: number }>();

  return {
    consume(key, limit, windowMs, nowMs) {
      const existing = buckets.get(key);
      if (!existing || existing.expiresAt <= nowMs) {
        buckets.set(key, { count: 1, expiresAt: nowMs + windowMs });
        return;
      }
      if (existing.count >= limit) {
        throw new SafeRoutingError(
          429,
          'RATE_LIMITED',
          'Terlalu banyak permintaan pencarian rute. Tunggu sebentar sebelum mencoba lagi.'
        );
      }
      existing.count += 1;
    },
    reset() {
      buckets.clear();
    },
  };
}

/** Create an in-memory safe route store seeded with curated Merapi routes. */
export function createMemorySafeRouteStore(
  initialRoutes: readonly VerifiedSafeRouteRecord[] = CURATED_VERIFIED_ROUTES,
  initialPoints: readonly EvacuationPointRecord[] = CURATED_EVACUATION_POINTS
): SafeRouteStore {
  const routes = new Map<string, VerifiedSafeRouteRecord>(
    initialRoutes.map((route) => [route.id, { ...route }])
  );
  const points = new Map<string, EvacuationPointRecord>(
    initialPoints.map((point) => [point.id, { ...point }])
  );

  return {
    async listRoutes() {
      return Array.from(routes.values());
    },
    async saveRoute(route) {
      routes.set(route.id, route);
    },
    async findEvacuationPointById(id) {
      return points.get(id);
    },
  };
}

const defaultRouteStore = createMemorySafeRouteStore();

function generateRouteId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rte-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function resolveDefaultSarActor(): Promise<RouteActor> {
  const authServer = await import('../../auth/server');
  const user = await authServer.requireRole('SAR');
  return { id: user.id, role: user.role === 'ADMIN' ? 'SAR' : user.role };
}

/**
 * Search and rank curated evacuation routes for a public origin.
 * Never logs or persists origin coordinates.
 * Fails closed if zones or field reports cannot be loaded.
 */
export async function searchSafeRoutes(
  rawInput: unknown,
  deps: SearchRoutesDeps
): Promise<ApiResponse<SearchRoutesData>> {
  const now = deps.now ?? new Date();
  const rateKey = `routes-search:${deps.clientKey ?? 'anonymous'}`;
  if (deps.rateLimiter) {
    deps.rateLimiter.consume(rateKey, SEARCH_RATE_LIMIT, RATE_WINDOW_MS, now.getTime());
  } else {
    checkRateLimit(rateKey, SEARCH_RATE_LIMIT, RATE_WINDOW_MS, now.getTime());
  }

  const input = parseSearchRoutesInput(rawInput);

  let zonesSnapshot: ActiveZonesSnapshot;
  let reportsSnapshot: ActiveReportsSnapshot;

  try {
    [zonesSnapshot, reportsSnapshot] = await Promise.all([
      deps.getActiveZones(now),
      deps.getActiveReports(now),
    ]);
  } catch (err) {
    if (err instanceof SafeRoutingError) throw err;
    throw new SafeRoutingError(
      502,
      'UPSTREAM_ERROR',
      'Gagal memuat zona bahaya atau laporan lapangan. Pencarian rute dibatalkan demi keselamatan.'
    );
  }

  if (
    !zonesSnapshot ||
    !Array.isArray(zonesSnapshot.zones) ||
    !reportsSnapshot ||
    !Array.isArray(reportsSnapshot.blocked) ||
    !Array.isArray(reportsSnapshot.limited)
  ) {
    throw new SafeRoutingError(
      502,
      'UPSTREAM_ERROR',
      'Data zona atau laporan lapangan tidak lengkap. Pencarian rute dibatalkan.'
    );
  }

  const store = deps.store ?? defaultRouteStore;
  const allRoutes = await store.listRoutes();

  const originInDanger = isOriginInDangerZone(input.origin, zonesSnapshot.zones);

  const candidates = allRoutes.filter((route) => {
    if (!route.isActive) return false;
    if (route.mode !== input.mode) return false;
    if (input.evacuationPointId && route.evacuationPointId !== input.evacuationPointId) {
      return false;
    }
    return true;
  });

  const usableRoutes: SafeRouteResultItem[] = [];

  for (const candidate of candidates) {
    const destinationPoint = await store.findEvacuationPointById(
      candidate.evacuationPointId
    );
    if (!destinationPoint || !destinationPoint.isActive) continue;

    const verdict = evaluateRoute({
      origin: input.origin,
      path: candidate.path,
      zones: zonesSnapshot.zones,
      blocked: reportsSnapshot.blocked,
      limited: reportsSnapshot.limited,
    });

    if (!verdict.usable) continue;

    const totalDistanceM = computeRouteTotalDistanceM(input.origin, candidate.path);

    usableRoutes.push({
      id: candidate.id,
      name: candidate.name,
      distanceM: candidate.distanceM,
      totalDistanceM,
      warnings: verdict.warnings,
      verifiedAt: candidate.verifiedAt,
      destination: {
        id: destinationPoint.id,
        name: destinationPoint.name,
        lat: destinationPoint.lat,
        lng: destinationPoint.lng,
      },
      path: candidate.path,
      viaPoints: candidate.viaPoints,
      mode: candidate.mode,
    });
  }

  usableRoutes.sort((a, b) => {
    const aHasWarn = a.warnings.length > 0 ? 1 : 0;
    const bHasWarn = b.warnings.length > 0 ? 1 : 0;
    if (aHasWarn !== bHasWarn) {
      return aHasWarn - bHasWarn;
    }
    if (a.totalDistanceM !== b.totalDistanceM) {
      return a.totalDistanceM - b.totalDistanceM;
    }
    return a.warnings.length - b.warnings.length;
  });

  return ok(
    {
      originInDanger,
      routes: usableRoutes.slice(0, 3),
      isSimulationData: Boolean(
        zonesSnapshot.isSimulationData || reportsSnapshot.isSimulationData
      ),
      zonesUpdatedAt: zonesSnapshot.updatedAt,
      reportsUpdatedAt: reportsSnapshot.updatedAt,
    },
    now
  );
}

/**
 * Create a new SAR-verified evacuation route.
 * Requires SAR role via requireRole('SAR'); server assigns verifiedBy and verifiedAt.
 */
export async function createSafeRoute(
  rawInput: unknown,
  deps: CreateSafeRouteDeps = {}
): Promise<ApiResponse<VerifiedSafeRouteRecord>> {
  const requireSarActor = deps.requireSarActor ?? resolveDefaultSarActor;
  const actor = await requireSarActor();
  if (actor.role !== 'SAR') {
    throw new SafeRoutingError(
      403,
      'FORBIDDEN',
      'Hanya petugas SAR terverifikasi yang dapat menambahkan rute evakuasi.'
    );
  }

  const input = parseCreateSafeRouteInput(rawInput);
  const store = deps.store ?? defaultRouteStore;

  const destination = await store.findEvacuationPointById(input.evacuationPointId);
  if (!destination || !destination.isActive) {
    throw new SafeRoutingError(
      404,
      'NOT_FOUND',
      'Titik evakuasi tujuan tidak ditemukan atau tidak aktif.'
    );
  }

  const now = deps.now ?? new Date();
  const distanceM = Math.max(
    1,
    Math.round(turf.length(turf.lineString(input.path.coordinates), { units: 'meters' }))
  );

  const created: VerifiedSafeRouteRecord = {
    id: generateRouteId(),
    evacuationPointId: input.evacuationPointId,
    name: input.name,
    mode: input.mode,
    path: input.path,
    viaPoints: input.viaPoints,
    distanceM,
    verifiedBy: actor.id,
    verifiedAt: now.toISOString(),
    isActive: true,
  };

  await store.saveRoute(created);

  return ok(created, now);
}
