import { checkDbHealth } from './_lib/db.mjs';
import { jsonResponse, okPayload } from './_lib/auth.mjs';

export async function GET(): Promise<Response> {
  const database = await checkDbHealth();
  return jsonResponse(okPayload({ status: 'ok', database }), 200);
}
