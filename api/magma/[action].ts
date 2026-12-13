import { jsonResponse } from './_auth';
import { POST as handleMyLocation } from './_my-location';
import { GET as handleStatus } from './_status';
import { GET as handleVolcanoes } from './_volcanoes';

function extractAction(request: Request): string {
  const pathname = new URL(request.url).pathname.replace(/\/+$/, '');
  const segments = pathname.split('/');
  return segments[segments.length - 1] ?? '';
}

export async function GET(request: Request): Promise<Response> {
  const action = extractAction(request);
  if (action === 'status') return handleStatus(request);
  if (action === 'volcanoes') return handleVolcanoes(request);
  if (action === 'my-location') {
    return jsonResponse(
      { error: { code: 'METHOD_NOT_ALLOWED', message: 'Gunakan metode POST.' } },
      405
    );
  }
  return jsonResponse(
    { error: { code: 'NOT_FOUND', message: 'Endpoint MAGMA tidak ditemukan.' } },
    404
  );
}

export async function POST(request: Request): Promise<Response> {
  const action = extractAction(request);
  if (action === 'my-location') return handleMyLocation(request);
  if (action === 'status' || action === 'volcanoes') {
    return jsonResponse(
      { error: { code: 'METHOD_NOT_ALLOWED', message: 'Gunakan metode GET.' } },
      405
    );
  }
  return jsonResponse(
    { error: { code: 'NOT_FOUND', message: 'Endpoint MAGMA tidak ditemukan.' } },
    404
  );
}
