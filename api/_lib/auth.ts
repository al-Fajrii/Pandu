import { AppHttpError } from '../../src/shared/lib/http';

export type ServerRole = 'PUBLIC' | 'SAR';

export interface ServerSessionUser {
  id: string;
  role: ServerRole;
}

interface SessionTokenPayload extends ServerSessionUser {
  exp: number;
}

const SESSION_COOKIE_NAME = 'pandu_session';

function getSessionToken(request: Request): string | null {
  const authorization = request.headers.get('authorization');
  if (authorization?.startsWith('Bearer ')) {
    const bearer = authorization.slice('Bearer '.length).trim();
    if (bearer.length > 0) return bearer;
  }

  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) return null;

  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rawValue] = part.trim().split('=');
    if (rawName !== SESSION_COOKIE_NAME) continue;
    const value = rawValue.join('=').trim();
    if (value.length === 0) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  return null;
}

async function getWebCrypto(): Promise<Crypto> {
  if (globalThis.crypto?.subtle) return globalThis.crypto;
  const nodeCrypto = await import('node:crypto');
  return nodeCrypto.webcrypto as unknown as Crypto;
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const buffer = Buffer.from(padded, 'base64');
  const bytes = new Uint8Array(new ArrayBuffer(buffer.byteLength));
  bytes.set(buffer);
  return bytes;
}

function bytesToBase64Url(value: Uint8Array): string {
  return Buffer.from(value)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const webcrypto = await getWebCrypto();
  return webcrypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/** Create a signed session token for tests or a future server-side login flow. */
export async function createSessionToken(
  user: ServerSessionUser,
  secret: string,
  expiresAtSeconds: number
): Promise<string> {
  const payload: SessionTokenPayload = {
    id: user.id,
    role: user.role,
    exp: expiresAtSeconds,
  };
  const encodedPayload = bytesToBase64Url(
    new TextEncoder().encode(JSON.stringify(payload))
  );
  const key = await importHmacKey(secret);
  const webcrypto = await getWebCrypto();
  const signature = await webcrypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(encodedPayload)
  );
  return `${encodedPayload}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

async function verifySessionToken(
  token: string,
  secret: string
): Promise<SessionTokenPayload> {
  const [encodedPayload, encodedSignature] = token.split('.');
  if (!encodedPayload || !encodedSignature) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Sesi tidak valid. Silakan masuk kembali.');
  }

  const key = await importHmacKey(secret);
  const webcrypto = await getWebCrypto();
  const valid = await webcrypto.subtle.verify(
    'HMAC',
    key,
    base64UrlToBytes(encodedSignature),
    new TextEncoder().encode(encodedPayload)
  );

  if (!valid) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Sesi tidak valid. Silakan masuk kembali.');
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(encodedPayload)));
  } catch {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Sesi tidak valid. Silakan masuk kembali.');
  }

  if (
    typeof payload !== 'object' ||
    payload === null ||
    typeof (payload as { id?: unknown }).id !== 'string' ||
    ((payload as { role?: unknown }).role !== 'PUBLIC' &&
      (payload as { role?: unknown }).role !== 'SAR') ||
    typeof (payload as { exp?: unknown }).exp !== 'number'
  ) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Sesi tidak valid. Silakan masuk kembali.');
  }

  const session = payload as SessionTokenPayload;
  if (session.exp * 1000 <= Date.now()) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Sesi kedaluwarsa. Silakan masuk kembali.');
  }

  return session;
}

/**
 * Request-based role guard for Vercel functions.
 *
 * Accepted credentials:
 * - Signed session token in `Authorization: Bearer <token>` or `pandu_session` cookie.
 * - `PANDU_SAR_API_TOKEN` static bearer token for server-to-server calls.
 * - `demo-sar` / `demo-public` only when `PANDU_DEMO_AUTH=1` (local demo only).
 */
export async function requireRole(
  request: Request,
  requiredRole: ServerRole
): Promise<ServerSessionUser> {
  const token = getSessionToken(request);
  if (!token) {
    throw new AppHttpError(
      401,
      'UNAUTHORIZED',
      'Autentikasi diperlukan untuk mengubah data zona bahaya.'
    );
  }

  let session: ServerSessionUser;

  const staticSarToken = process.env.PANDU_SAR_API_TOKEN?.trim();
  if (staticSarToken && token === staticSarToken) {
    session = { id: 'service-sar', role: 'SAR' };
  } else if (process.env.PANDU_DEMO_AUTH === '1' && token === 'demo-sar') {
    session = { id: 'demo-sar', role: 'SAR' };
  } else if (process.env.PANDU_DEMO_AUTH === '1' && token === 'demo-public') {
    session = { id: 'demo-public', role: 'PUBLIC' };
  } else {
    const secret = process.env.AUTH_SECRET?.trim();
    if (!secret) {
      throw new AppHttpError(
        503,
        'UPSTREAM_ERROR',
        'Autentikasi server belum dikonfigurasi (AUTH_SECRET).'
      );
    }
    session = await verifySessionToken(token, secret);
  }

  if (session.role !== requiredRole) {
    throw new AppHttpError(
      403,
      'FORBIDDEN',
      'Aksi ini hanya dapat dilakukan oleh petugas SAR terverifikasi.'
    );
  }

  return session;
}
