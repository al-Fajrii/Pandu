import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { AppHttpError } from '../../src/shared/lib/http.ts';
import { checkRateLimit } from '../../src/shared/lib/rate-limit.ts';
import { dbQuery, isDatabaseConfigured } from './db.ts';

export type ServerUserRole = 'PUBLIC' | 'SAR';

export interface ServerUser {
  id: string;
  name: string;
  email: string;
  role: ServerUserRole;
  createdAt: string;
}

interface DbUserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: ServerUserRole;
  created_at: Date | string;
}

interface SessionPayload {
  sub: string;
  role: ServerUserRole;
  exp: number;
}

const SESSION_COOKIE_NAME = 'pandu_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24;
const DEV_FALLBACK_SECRET = 'pandu-dev-auth-secret-change-in-prod';

function getAuthSecret(): string {
  const configured = process.env.AUTH_SECRET?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new AppHttpError(
      502,
      'UPSTREAM_ERROR',
      'Konfigurasi keamanan sesi server belum lengkap.'
    );
  }
  return DEV_FALLBACK_SECRET;
}

function getSarInviteCode(): string | undefined {
  return process.env.SAR_INVITE_CODE?.trim() || undefined;
}

export function hashServerPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyServerPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

function signData(encodedPayload: string, secret: string): string {
  return createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

export function createSessionToken(
  userId: string,
  role: ServerUserRole,
  nowMs: number = Date.now()
): string {
  const payload: SessionPayload = {
    sub: userId,
    role,
    exp: Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signData(encoded, getAuthSecret());
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string,
  nowMs: number = Date.now()
): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  let expectedSig: string;
  try {
    expectedSig = signData(encoded, getAuthSecret());
  } catch {
    return null;
  }

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.sub || !parsed.role || typeof parsed.exp !== 'number') return null;
    if (parsed.exp <= Math.floor(nowMs / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(eqIndex + 1).trim());
    }
  }
  return null;
}

export function buildSessionCookie(token: string): string {
  const isProd = process.env.NODE_ENV === 'production';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isProd) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookie(): string {
  const isProd = process.env.NODE_ENV === 'production';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isProd) parts.push('Secure');
  return parts.join('; ');
}

function mapUserRow(row: DbUserRow): ServerUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
  };
}

export async function checkServerRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number = Date.now()
): Promise<void> {
  if (!isDatabaseConfigured()) {
    checkRateLimit(key, limit, windowMs, nowMs);
    return;
  }

  const expiresAt = new Date(nowMs + windowMs);
  const nowDate = new Date(nowMs);
  const result = await dbQuery<{ count: number }>(
    `INSERT INTO rate_limit_buckets (key, count, expires_at)
     VALUES ($1, 1, $2)
     ON CONFLICT (key) DO UPDATE
     SET count = CASE
           WHEN rate_limit_buckets.expires_at <= $3 THEN 1
           ELSE rate_limit_buckets.count + 1
         END,
         expires_at = CASE
           WHEN rate_limit_buckets.expires_at <= $3 THEN $2
           ELSE rate_limit_buckets.expires_at
         END
     RETURNING count`,
    [key, expiresAt, nowDate]
  );

  const count = result.rows[0]?.count ?? 1;
  if (count > limit) {
    throw new AppHttpError(
      429,
      'RATE_LIMITED',
      'Terlalu banyak permintaan. Tunggu beberapa saat sebelum mencoba lagi.'
    );
  }
}

export async function requireUser(
  request: Request,
  options?: {
    nowMs?: number;
    findUserById?: (id: string) => Promise<ServerUser | null>;
  }
): Promise<ServerUser> {
  const token = parseCookieHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  if (!token) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Autentikasi diperlukan.');
  }

  const payload = verifySessionToken(token, options?.nowMs);
  if (!payload) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Sesi tidak valid atau sudah berakhir.');
  }

  if (options?.findUserById) {
    const user = await options.findUserById(payload.sub);
    if (!user) {
      throw new AppHttpError(401, 'UNAUTHORIZED', 'Akun pengguna tidak ditemukan.');
    }
    return user;
  }

  const res = await dbQuery<DbUserRow>(
    `SELECT id, name, email, password_hash, role, created_at
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [payload.sub]
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Akun pengguna tidak ditemukan.');
  }
  return mapUserRow(row);
}

export async function requireRole(
  request: Request,
  requiredRole: ServerUserRole,
  options?: {
    nowMs?: number;
    findUserById?: (id: string) => Promise<ServerUser | null>;
  }
): Promise<ServerUser> {
  const user = await requireUser(request, options);
  if (user.role !== requiredRole) {
    throw new AppHttpError(
      403,
      'FORBIDDEN',
      'Aksi ini hanya dapat dilakukan oleh petugas SAR terverifikasi.'
    );
  }
  return user;
}

export async function registerUserInDb(input: {
  name: string;
  email: string;
  password: string;
  sarInviteCode?: string;
}): Promise<{ user: ServerUser; sessionCookie: string }> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Nama wajib diisi (1 sampai 80 karakter).');
  }

  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Format email tidak valid.');
  }

  if (input.password.length < 8) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Kata sandi minimal 8 karakter.');
  }

  const invite = input.sarInviteCode?.trim() ?? '';
  let role: ServerUserRole = 'PUBLIC';
  if (invite.length > 0) {
    const expectedInvite = getSarInviteCode();
    if (!expectedInvite || invite !== expectedInvite) {
      throw new AppHttpError(422, 'UNPROCESSABLE_ENTITY', 'Kode undangan SAR tidak valid.');
    }
    role = 'SAR';
  }

  const existing = await dbQuery<{ id: string }>(
    'SELECT id FROM users WHERE email = $1 LIMIT 1',
    [email]
  );
  if (existing.rows.length > 0) {
    throw new AppHttpError(409, 'CONFLICT', 'Email sudah terdaftar.');
  }

  const passwordHash = hashServerPassword(input.password);
  const inserted = await dbQuery<DbUserRow>(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, email, password_hash, role, created_at`,
    [name, email, passwordHash, role]
  );

  const user = mapUserRow(inserted.rows[0]);
  const token = createSessionToken(user.id, user.role);
  return { user, sessionCookie: buildSessionCookie(token) };
}

export async function loginUserInDb(input: {
  email: string;
  password: string;
}): Promise<{ user: ServerUser; sessionCookie: string }> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Format email tidak valid.');
  }

  const res = await dbQuery<DbUserRow>(
    `SELECT id, name, email, password_hash, role, created_at
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [email]
  );

  const row = res.rows[0];
  if (!row || !verifyServerPassword(input.password, row.password_hash)) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Email atau kata sandi salah.');
  }

  const user = mapUserRow(row);
  const token = createSessionToken(user.id, user.role);
  return { user, sessionCookie: buildSessionCookie(token) };
}
