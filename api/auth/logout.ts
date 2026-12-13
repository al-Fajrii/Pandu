import {
  assertSameOrigin,
  buildClearSessionCookie,
  handleServerApiError,
  jsonResponse,
  okPayload,
} from '../_lib/auth.mjs';

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    return jsonResponse(okPayload({ loggedOut: true }), 200, {
      'Set-Cookie': buildClearSessionCookie(),
    });
  } catch (err) {
    return handleServerApiError(err);
  }
}
