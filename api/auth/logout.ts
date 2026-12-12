import { ok, fail } from '../../src/shared/lib/http.ts';
import { assertSameOrigin, handleApiError, jsonResponse } from '../routes/_http.ts';
import { buildClearSessionCookie } from '../_lib/auth.ts';

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(fail('BAD_REQUEST', 'Metode tidak diizinkan.'), 405);
  }

  try {
    assertSameOrigin(request);
    return new Response(JSON.stringify(ok({ loggedOut: true })), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Set-Cookie': buildClearSessionCookie(),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
