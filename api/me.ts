import { ok, fail } from '../src/shared/lib/http.ts';
import { handleApiError, jsonResponse } from './routes/_http.ts';
import { requireUser } from './_lib/auth.ts';

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse(fail('BAD_REQUEST', 'Metode tidak diizinkan.'), 405);
  }

  try {
    const user = await requireUser(request);
    return jsonResponse(ok(user), 200);
  } catch (err) {
    return handleApiError(err);
  }
}
