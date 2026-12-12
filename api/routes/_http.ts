import { AppHttpError, fail } from '../../src/shared/lib/http.ts';

/** Create a JSON UTF-8 response without exposing stack traces. */
export function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/** Verify same-origin for mutating requests when Origin header is present. */
export function assertSameOrigin(request: Request): void {
  const originHeader = request.headers.get('origin');
  if (!originHeader) return;

  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(request.url).origin;
  } catch {
    throw new AppHttpError(403, 'FORBIDDEN', 'Origin permintaan tidak valid.');
  }

  if (originHeader !== expectedOrigin) {
    throw new AppHttpError(403, 'FORBIDDEN', 'Origin permintaan tidak diizinkan.');
  }
}

/** Extract client IP key for rate limiting without logging user coordinates. */
export function readClientIpKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip')?.trim() || 'anonymous';
}

/** Safely parse JSON body and return 400 on malformed JSON. */
export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Body JSON tidak valid.');
  }
}

/** Convert known AppHttpError or unknown exceptions into safe API responses. */
export function handleApiError(err: unknown): Response {
  if (err instanceof AppHttpError) {
    return jsonResponse(fail(err.code, err.message), err.status);
  }
  return jsonResponse(
    fail('UPSTREAM_ERROR', 'Terjadi kesalahan pada layanan Pandu.'),
    502
  );
}
