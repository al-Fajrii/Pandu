import { ok } from '../../src/shared/lib/http.ts';
import { assertSameOrigin, handleApiError } from '../routes/_http.ts';
import { buildClearSessionCookie } from '../_lib/auth.ts';

export async function POST(request: Request): Promise<Response> {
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
