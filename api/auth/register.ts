import { ok, fail, AppHttpError } from '../../src/shared/lib/http.ts';
import {
  assertSameOrigin,
  handleApiError,
  jsonResponse,
  parseJsonBody,
  readClientIpKey,
} from '../routes/_http.ts';
import { checkServerRateLimit, registerUserInDb } from '../_lib/auth.ts';

function jsonWithCookie(body: unknown, status: number, cookie: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Set-Cookie': cookie,
    },
  });
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(fail('BAD_REQUEST', 'Metode tidak diizinkan.'), 405);
  }

  try {
    assertSameOrigin(request);
    const ip = readClientIpKey(request);
    await checkServerRateLimit(`auth:register:${ip}`, 5, 60_000);

    const body = (await parseJsonBody(request)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      throw new AppHttpError(400, 'BAD_REQUEST', 'Body JSON wajib berupa objek.');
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

    return jsonWithCookie(ok(user), 201, sessionCookie);
  } catch (err) {
    return handleApiError(err);
  }
}
