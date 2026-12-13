import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { ServerHttpError, dbQuery, isDatabaseConfigured } from './db.mjs';

const SESSION_COOKIE_NAME = 'pandu_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24;
const DEV_FALLBACK_SECRET = 'pandu-dev-auth-secret-change-in-prod';
const memoryBuckets = new Map();

function getAuthSecret() {
  const configured = process.env.AUTH_SECRET?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new ServerHttpError(
      502,
      'UPSTREAM_ERROR',
      'Konfigurasi keamanan sesi server belum lengkap.'
    );
  }
  return DEV_FALLBACK_SECRET;
}

function getSarInviteCode() {
  return process.env.SAR_INVITE_CODE?.trim() || undefined;
}

function getAdminInviteCode() {
  return process.env.ADMIN_INVITE_CODE?.trim() || 'PANDU-ADMIN-2026';
}

export function hashServerPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyServerPassword(password, storedHash) {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

function signData(encodedPayload, secret) {
  return createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

export function createSessionToken(userId, role, nowMs = Date.now()) {
  const payload = {
    sub: userId,
    role,
    exp: Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signData(encoded, getAuthSecret());
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token, nowMs = Date.now()) {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  let expectedSig;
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
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed.sub || !parsed.role || typeof parsed.exp !== 'number') return null;
    if (parsed.exp <= Math.floor(nowMs / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader, name) {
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

export function buildSessionCookie(token) {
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

export function buildClearSessionCookie() {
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

function mapUserRow(row) {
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

export async function checkServerRateLimit(key, limit, windowMs, nowMs = Date.now()) {
  if (!isDatabaseConfigured()) {
    const existing = memoryBuckets.get(key);
    if (!existing || existing.expiresAt <= nowMs) {
      memoryBuckets.set(key, { count: 1, expiresAt: nowMs + windowMs });
      return;
    }
    if (existing.count >= limit) {
      throw new ServerHttpError(
        429,
        'RATE_LIMITED',
        'Terlalu banyak permintaan. Tunggu beberapa saat sebelum mencoba lagi.'
      );
    }
    existing.count += 1;
    return;
  }

  const expiresAt = new Date(nowMs + windowMs);
  const nowDate = new Date(nowMs);
  const result = await dbQuery(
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
    throw new ServerHttpError(
      429,
      'RATE_LIMITED',
      'Terlalu banyak permintaan. Tunggu beberapa saat sebelum mencoba lagi.'
    );
  }
}

export async function requireUser(request, options) {
  const token = parseCookieHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  if (!token) {
    throw new ServerHttpError(401, 'UNAUTHORIZED', 'Autentikasi diperlukan.');
  }

  const payload = verifySessionToken(token, options?.nowMs);
  if (!payload) {
    throw new ServerHttpError(401, 'UNAUTHORIZED', 'Sesi tidak valid atau sudah berakhir.');
  }

  if (options?.findUserById) {
    const user = await options.findUserById(payload.sub);
    if (!user) {
      throw new ServerHttpError(401, 'UNAUTHORIZED', 'Akun pengguna tidak ditemukan.');
    }
    return user;
  }

  const res = await dbQuery(
    `SELECT id, name, email, password_hash, role, created_at
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [payload.sub]
  );

  const row = res.rows[0];
  if (!row) {
    throw new ServerHttpError(401, 'UNAUTHORIZED', 'Akun pengguna tidak ditemukan.');
  }
  return mapUserRow(row);
}

export async function requireRole(request, requiredRole, options) {
  const user = await requireUser(request, options);
  const allowed = Array.isArray(requiredRole) ? requiredRole : [requiredRole];
  if (!allowed.includes(user.role)) {
    throw new ServerHttpError(
      403,
      'FORBIDDEN',
      'Akses ditolak untuk peran akun ini.'
    );
  }
  return user;
}

const memoryLocations = new Map();

export async function upsertUserLocation(user, input) {
  const lat = Number(input.lat);
  const lng = Number(input.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Koordinat lokasi tidak valid.');
  }
  const inDangerZone = Boolean(input.inDangerZone);
  const volcanoName = typeof input.volcanoName === 'string' ? input.volcanoName.slice(0, 80) : null;
  const updatedAt = new Date().toISOString();

  if (!isDatabaseConfigured()) {
    const entry = {
      userId: user.id,
      name: user.name,
      role: user.role,
      lat,
      lng,
      inDangerZone,
      volcanoName,
      updatedAt,
    };
    memoryLocations.set(user.id, entry);
    return entry;
  }

  await dbQuery(
    `INSERT INTO user_locations (user_id, lat, lng, in_danger_zone, volcano_name, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (user_id) DO UPDATE
     SET lat = EXCLUDED.lat,
         lng = EXCLUDED.lng,
         in_danger_zone = EXCLUDED.in_danger_zone,
         volcano_name = EXCLUDED.volcano_name,
         updated_at = now()`,
    [user.id, lat, lng, inDangerZone, volcanoName]
  );

  return {
    userId: user.id,
    name: user.name,
    role: user.role,
    lat,
    lng,
    inDangerZone,
    volcanoName,
    updatedAt,
  };
}

export async function clearUserLocation(userId) {
  if (!userId) return;
  if (!isDatabaseConfigured()) {
    memoryLocations.delete(userId);
    return;
  }
  try {
    await dbQuery('DELETE FROM user_locations WHERE user_id = $1', [userId]);
  } catch {
    // Abaikan error pembersihan lokasi saat logout
  }
}

export async function listUserLocations() {
  const cutoffMs = Date.now() - 3 * 60_000;
  if (!isDatabaseConfigured()) {
    return Array.from(memoryLocations.values()).filter(
      (entry) => Date.parse(entry.updatedAt) >= cutoffMs
    );
  }

  const res = await dbQuery(
    `SELECT ul.user_id, u.name, u.role, ul.lat, ul.lng, ul.in_danger_zone, ul.volcano_name, ul.updated_at
     FROM user_locations ul
     JOIN users u ON u.id = ul.user_id
     WHERE ul.updated_at > now() - interval '3 minutes'
     ORDER BY ul.in_danger_zone DESC, ul.updated_at DESC
     LIMIT 100`
  );

  return res.rows.map((row) => ({
    userId: row.user_id,
    name: row.name,
    role: row.role,
    lat: Number(row.lat),
    lng: Number(row.lng),
    inDangerZone: Boolean(row.in_danger_zone),
    volcanoName: row.volcano_name ?? null,
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  }));
}

export async function registerUserInDb(input) {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Nama wajib diisi (1 sampai 80 karakter).');
  }

  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Format email tidak valid.');
  }

  if (input.password.length < 8) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Kata sandi minimal 8 karakter.');
  }

  const invite = input.sarInviteCode?.trim() ?? '';
  let role = 'PUBLIC';
  if (invite.length > 0) {
    const expectedAdmin = getAdminInviteCode();
    const expectedSar = getSarInviteCode();
    if (expectedAdmin && invite === expectedAdmin) {
      role = 'ADMIN';
    } else if (expectedSar && invite === expectedSar) {
      role = 'SAR';
    } else {
      throw new ServerHttpError(422, 'UNPROCESSABLE_ENTITY', 'Kode undangan tidak valid.');
    }
  }

  const existing = await dbQuery(
    'SELECT id FROM users WHERE email = $1 LIMIT 1',
    [email]
  );
  if (existing.rows.length > 0) {
    throw new ServerHttpError(409, 'CONFLICT', 'Email sudah terdaftar.');
  }

  const passwordHash = hashServerPassword(input.password);
  const inserted = await dbQuery(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, email, password_hash, role, created_at`,
    [name, email, passwordHash, role]
  );

  const user = mapUserRow(inserted.rows[0]);
  const token = createSessionToken(user.id, user.role);
  return { user, sessionCookie: buildSessionCookie(token) };
}

export async function loginUserInDb(input) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Format email tidak valid.');
  }

  const res = await dbQuery(
    `SELECT id, name, email, password_hash, role, created_at
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [email]
  );

  const row = res.rows[0];
  if (!row || !verifyServerPassword(input.password, row.password_hash)) {
    throw new ServerHttpError(401, 'UNAUTHORIZED', 'Email atau kata sandi salah.');
  }

  const user = mapUserRow(row);
  const token = createSessionToken(user.id, user.role);
  return { user, sessionCookie: buildSessionCookie(token) };
}

export function jsonResponse(body, status, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export function okPayload(data) {
  return { data, serverTime: new Date().toISOString() };
}

export function assertSameOrigin(request) {
  const originHeader = request.headers.get('origin');
  if (!originHeader) return;
  let expectedOrigin;
  try {
    expectedOrigin = new URL(request.url).origin;
  } catch {
    throw new ServerHttpError(403, 'FORBIDDEN', 'Origin permintaan tidak valid.');
  }
  if (originHeader !== expectedOrigin) {
    throw new ServerHttpError(403, 'FORBIDDEN', 'Origin permintaan tidak diizinkan.');
  }
}

export function readClientIpKey(request) {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip')?.trim() || 'anonymous';
}

export async function parseJsonBody(request) {
  try {
    return await request.json();
  } catch {
    throw new ServerHttpError(400, 'BAD_REQUEST', 'Body JSON tidak valid.');
  }
}

export function handleServerApiError(err) {
  if (err instanceof ServerHttpError) {
    return jsonResponse({ error: { code: err.code, message: err.message } }, err.status);
  }
  return jsonResponse(
    { error: { code: 'UPSTREAM_ERROR', message: 'Terjadi kesalahan pada layanan Pandu.' } },
    502
  );
}
