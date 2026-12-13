import {
  handleServerApiError,
  jsonResponse,
  okPayload,
  requireUser,
} from './_lib/auth.mjs';

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireUser(request);
    return jsonResponse(okPayload(user), 200);
  } catch (err) {
    return handleServerApiError(err);
  }
}
