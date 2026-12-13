import { ok } from '../src/shared/lib/http.ts';
import { handleApiError, jsonResponse } from './routes/_http.ts';
import { requireUser } from './_lib/auth.ts';

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireUser(request);
    return jsonResponse(ok(user), 200);
  } catch (err) {
    return handleApiError(err);
  }
}
