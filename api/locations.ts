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

export async function GET(request: Request): Promise<Response> {
  try {
    await requireRole(request, 'ADMIN');
    const locations = await listUserLocations();
    return jsonResponse(okPayload(locations), 200);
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
