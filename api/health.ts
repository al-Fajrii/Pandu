import { ok } from '../src/shared/lib/http.ts';
import { jsonResponse } from './routes/_http.ts';
import { checkDbHealth } from './_lib/db.ts';

export async function GET(): Promise<Response> {
  const database = await checkDbHealth();
  return jsonResponse(ok({ status: 'ok', database }), 200);
}
