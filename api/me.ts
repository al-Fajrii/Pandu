import { ServerHttpError } from './_lib/db.mjs';
import {
  assertSameOrigin,
  handleServerApiError,
  jsonResponse,
  listUserLocations,
  okPayload,
  parseJsonBody,
  requireRole,
  requireUser,
  upsertUserLocation,
} from './_lib/auth.mjs';

function isLocationsScope(request: Request): boolean {
  const url = new URL(request.url);
  return (
    url.searchParams.get('scope') === 'locations' ||
    url.pathname.replace(/\/+$/, '').endsWith('/locations')
  );
}

interface UserLocationRecord {
  userId: string;
  name: string;
  role: string;
  lat: number;
  lng: number;
  inDangerZone: boolean;
  volcanoName: string | null;
  updatedAt: string;
}

export async function GET(request: Request): Promise<Response> {
  try {
    if (isLocationsScope(request)) {
      const actor = await requireRole(request, ['ADMIN', 'SAR']);
      const locations = (await listUserLocations()) as UserLocationRecord[];
      const visibleLocations =
        actor.role === 'SAR'
          ? locations.filter((item: UserLocationRecord) => item.role === 'PUBLIC')
          : locations.filter((item: UserLocationRecord) => item.userId !== actor.id);
      return jsonResponse(okPayload(visibleLocations), 200);
    }

    const user = await requireUser(request);
    return jsonResponse(okPayload(user), 200);
  } catch (err) {
    return handleServerApiError(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const user = await requireUser(request);
    const body = (await parseJsonBody(request)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      throw new ServerHttpError(400, 'BAD_REQUEST', 'Body JSON wajib berupa objek.');
    }
    const updated = await upsertUserLocation(user, {
      lat: body.lat,
      lng: body.lng,
      inDangerZone: body.inDangerZone,
      volcanoName: body.volcanoName,
    });
    return jsonResponse(okPayload(updated), 200);
  } catch (err) {
    return handleServerApiError(err);
  }
}
