import { ServerHttpError } from '../_lib/db.mjs';
import {
  assertSameOrigin,
  checkServerRateLimit,
  handleServerApiError,
  jsonResponse,
  okPayload,
  parseJsonBody,
  readClientIpKey,
  registerUserInDb,
} from '../_lib/auth.mjs';

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const ip = readClientIpKey(request);
    await checkServerRateLimit(`auth:register:${ip}`, 5, 60_000);

    const body = (await parseJsonBody(request)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      throw new ServerHttpError(400, 'BAD_REQUEST', 'Body JSON wajib berupa objek.');
    }

    const name = typeof body.name === 'string' ? body.name : '';
    const email = typeof body.email === 'string' ? body.email : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const sarInviteCode =
      typeof body.sarInviteCode === 'string' ? body.sarInviteCode : undefined;

    const { user, sessionCookie } = await registerUserInDb({
      name,
      email,
      password,
      sarInviteCode,
    });

    return jsonResponse(okPayload(user), 201, { 'Set-Cookie': sessionCookie });
  } catch (err) {
    return handleServerApiError(err);
  }
}
