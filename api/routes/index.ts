import {
  createSafeRoute,
  type RouteActor,
  type SafeRouteStore,
} from '../../src/features/safe-routing/server.ts';
import { fail } from '../../src/shared/lib/http.ts';
import {
  assertSameOrigin,
  handleApiError,
  jsonResponse,
  parseJsonBody,
} from './_http.ts';

export interface CreateRouteHandlerDeps {
  now?: () => Date;
  requireSarActor?: () => Promise<RouteActor>;
  store?: SafeRouteStore;
}

/**
 * POST /api/routes (SAR only)
 */
export function createSafeRouteHandler(deps?: CreateRouteHandlerDeps) {
  return async function handlePost(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return jsonResponse(
        fail('BAD_REQUEST', 'Gunakan metode POST untuk menambah rute.'),
        405
      );
    }

    try {
      assertSameOrigin(request);
      const body = await parseJsonBody(request);
      const now = deps?.now ? deps.now() : new Date();

      const result = await createSafeRoute(body, {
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

export const POST = createSafeRouteHandler();
