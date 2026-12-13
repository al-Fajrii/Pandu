import { ServerHttpError } from '../_lib/db.mjs';
import {
  assertSameOrigin,
  checkServerRateLimit,
  handleServerApiError,
  jsonResponse,
  loginUserInDb,
  okPayload,
  parseJsonBody,
  readClientIpKey,
} from '../_lib/auth.mjs';

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const ip = readClientIpKey(request);
    await checkServerRateLimit(`auth:login:${ip}`, 5, 60_000);

    const body = (await parseJsonBody(request)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      throw new ServerHttpError(400, 'BAD_REQUEST', 'Body JSON wajib berupa objek.');
    }

    const email = typeof body.email === 'string' ? body.email : '';
    const password = typeof body.password === 'string' ? body.password : '';

    const { user, sessionCookie } = await loginUserInDb({ email, password });
    return jsonResponse(okPayload(user), 200, { 'Set-Cookie': sessionCookie });
  } catch (err) {
    return handleServerApiError(err);
  }
}
