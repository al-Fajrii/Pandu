import { ok, fail } from '../src/shared/lib/http.ts';
import { jsonResponse } from './routes/_http.ts';
import { checkDbHealth } from './_lib/db.ts';

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse(fail('BAD_REQUEST', 'Metode tidak diizinkan.'), 405);
  }

  const database = await checkDbHealth();
  return jsonResponse(ok({ status: 'ok', database }), 200);
}
