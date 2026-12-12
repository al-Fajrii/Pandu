import {
  createEvacuationPoint,
  listEvacuationPoints,
  type EvacuationPointStore,
} from '../src/features/evacuation/server.ts';
import type { RouteActor } from '../src/features/safe-routing/server.ts';
import { fail } from '../src/shared/lib/http.ts';
import {
  assertSameOrigin,
  handleApiError,
  jsonResponse,
  parseJsonBody,
} from './routes/_http.ts';

export interface EvacuationPointsHandlerDeps {
  now?: () => Date;
  requireSarActor?: () => Promise<RouteActor>;
  store?: EvacuationPointStore;
  isSimulationData?: boolean;
}

/**
 * GET /api/evacuation-points (public, optional lat & lng query params)
 */
export function createGetEvacuationPointsHandler(
  deps?: EvacuationPointsHandlerDeps
) {
  return async function handleGet(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return jsonResponse(
        fail('BAD_REQUEST', 'Gunakan metode GET untuk daftar titik evakuasi.'),
        405
      );
    }

    try {
      const url = new URL(request.url);
      const latParam = url.searchParams.get('lat');
      const lngParam = url.searchParams.get('lng');

      const query: Record<string, unknown> = {};
      if (latParam !== null) {
        query.lat = Number(latParam);
      }
      if (lngParam !== null) {
        query.lng = Number(lngParam);
      }

      const now = deps?.now ? deps.now() : new Date();
      const result = await listEvacuationPoints(
        Object.keys(query).length > 0 ? query : undefined,
        {
          now,
          store: deps?.store,
          isSimulationData: deps?.isSimulationData,
        }
      );

      return jsonResponse(result, 200);
    } catch (err) {
      return handleApiError(err);
    }
  };
}

/**
 * POST /api/evacuation-points (SAR only)
 */
export function createPostEvacuationPointsHandler(
  deps?: EvacuationPointsHandlerDeps
) {
  return async function handlePost(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return jsonResponse(
        fail('BAD_REQUEST', 'Gunakan metode POST untuk menambah titik evakuasi.'),
        405
      );
    }

    try {
      assertSameOrigin(request);
      const body = await parseJsonBody(request);
      const now = deps?.now ? deps.now() : new Date();

      const result = await createEvacuationPoint(body, {
        now,
        requireSarActor: deps?.requireSarActor,
        store: deps?.store,
      });

      return jsonResponse(result, 201);
    } catch (err) {
      return handleApiError(err);
    }
  };
}

export const GET = createGetEvacuationPointsHandler();
export const POST = createPostEvacuationPointsHandler();
