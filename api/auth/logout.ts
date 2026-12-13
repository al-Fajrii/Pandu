import {
  assertSameOrigin,
  buildClearSessionCookie,
  clearUserLocation,
  handleServerApiError,
  jsonResponse,
  okPayload,
  parseCookieHeader,
  verifySessionToken,
} from '../_lib/auth.mjs';

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const token = parseCookieHeader(request.headers.get('cookie'), 'pandu_session');
    if (token) {
      const payload = verifySessionToken(token);
      if (payload?.sub) {
        await clearUserLocation(payload.sub);
      }
    }
    return jsonResponse(okPayload({ loggedOut: true }), 200, {
      'Set-Cookie': buildClearSessionCookie(),
    });
  } catch (err) {
    return handleServerApiError(err);
  }
}
