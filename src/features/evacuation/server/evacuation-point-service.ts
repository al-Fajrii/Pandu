import * as turf from '@turf/turf';
import { CURATED_EVACUATION_POINTS } from '../../../data/verifiedEvacuationData.ts';
import { ok, type ApiSuccess } from '../../../shared/lib/http.ts';
import { SafeRoutingError, type RouteActor } from '../../safe-routing/server.ts';
import {
  parseCreateEvacuationPointInput,
  parseListEvacuationPointsInput,
} from '../schemas.ts';
import type {
  EvacuationPointListItem,
  EvacuationPointRecord,
} from '../types.ts';

export type EvacuationApiResponse<T> = ApiSuccess<T>;

export interface EvacuationPointStore {
  listPoints(): Promise<EvacuationPointRecord[]>;
  savePoint(point: EvacuationPointRecord): Promise<void>;
}

/** Create an in-memory evacuation point store seeded with curated Merapi shelters. */
export function createMemoryEvacuationPointStore(
  initialPoints: readonly EvacuationPointRecord[] = CURATED_EVACUATION_POINTS
): EvacuationPointStore {
  const points = new Map<string, EvacuationPointRecord>(
    initialPoints.map((point) => [point.id, { ...point }])
  );

  return {
    async listPoints() {
      return Array.from(points.values());
    },
    async savePoint(point) {
      points.set(point.id, point);
    },
  };
}

const defaultPointStore = createMemoryEvacuationPointStore();

function generatePointId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `shelter-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function resolveDefaultSarActor(): Promise<RouteActor> {
  const authServer = await import('../../auth/server');
  const user = await authServer.requireRole('SAR');
  return { id: user.id, role: user.role === 'ADMIN' ? 'SAR' : user.role };
}

/**
 * List active evacuation points, optionally ordered by distance from (lat, lng).
 * Never stores or logs user coordinates.
 */
export async function listEvacuationPoints(
  rawQuery?: unknown,
  deps?: {
    now?: Date;
    store?: EvacuationPointStore;
    isSimulationData?: boolean;
  }
): Promise<
  EvacuationApiResponse<{
    points: EvacuationPointListItem[];
    isSimulationData: boolean;
    updatedAt: string | null;
  }>
> {
  const now = deps?.now ?? new Date();
  const query = parseListEvacuationPointsInput(rawQuery);
  const store = deps?.store ?? defaultPointStore;

  const activePoints = (await store.listPoints()).filter((point) => point.isActive);

  let items: EvacuationPointListItem[] = activePoints.map((point) => ({ ...point }));

  if (query.lat !== undefined && query.lng !== undefined) {
    const userPt = turf.point([query.lng, query.lat]);
    items = items
      .map((point) => ({
        ...point,
        distanceM: Math.round(
          turf.distance(userPt, turf.point([point.lng, point.lat]), {
            units: 'meters',
          })
        ),
      }))
      .sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
  }

  const sortedTimestamps = items.map((p) => p.updatedAt).sort();
  const latestUpdatedAt =
    sortedTimestamps.length > 0
      ? sortedTimestamps[sortedTimestamps.length - 1]
      : null;

  return ok(
    {
      points: items,
      isSimulationData: deps?.isSimulationData ?? true,
      updatedAt: latestUpdatedAt,
    },
    now
  );
}

/**
 * Create a new evacuation point. Restricted to SAR role via requireRole('SAR').
 */
export async function createEvacuationPoint(
  rawInput: unknown,
  deps: {
    now?: Date;
    requireSarActor?: () => Promise<RouteActor>;
    store?: EvacuationPointStore;
  } = {}
): Promise<EvacuationApiResponse<EvacuationPointRecord>> {
  const requireSarActor = deps.requireSarActor ?? resolveDefaultSarActor;
  const actor = await requireSarActor();
  if (actor.role !== 'SAR') {
    throw new SafeRoutingError(
      403,
      'FORBIDDEN',
      'Hanya petugas SAR terverifikasi yang dapat menambah titik evakuasi.'
    );
  }

  const input = parseCreateEvacuationPointInput(rawInput);
  const now = deps.now ?? new Date();
  const store = deps.store ?? defaultPointStore;

  const created: EvacuationPointRecord = {
    id: generatePointId(),
    name: input.name,
    address: input.address,
    lat: input.lat,
    lng: input.lng,
    capacity: input.capacity ?? null,
    isActive: true,
    updatedAt: now.toISOString(),
  };

  await store.savePoint(created);

  return ok(created, now);
}
