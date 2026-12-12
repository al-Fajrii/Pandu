import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSessionCookie,
  createSessionToken,
  hashServerPassword,
  requireRole,
  requireUser,
  verifyServerPassword,
  verifySessionToken,
  type ServerUser,
} from '../../../api/_lib/auth.ts';
import { AppHttpError } from '../../../src/shared/lib/http.ts';

test('Server password hashing and scrypt verification work securely', () => {
  const hash = hashServerPassword('rahasia-sar-123');
  assert.ok(hash.startsWith('scrypt:'));
  assert.equal(verifyServerPassword('rahasia-sar-123', hash), true);
  assert.equal(verifyServerPassword('salah-password', hash), false);
});

test('Server session token signs, verifies, and rejects tampering or expiry', () => {
  const now = 1_700_000_000_000;
  const token = createSessionToken('user-sar-1', 'SAR', now);
  const verified = verifySessionToken(token, now + 10_000);
  assert.equal(verified?.sub, 'user-sar-1');
  assert.equal(verified?.role, 'SAR');

  // Expired after 24h
  assert.equal(verifySessionToken(token, now + 1000 * 60 * 60 * 25), null);

  // Tampered token
  const [payload, sig] = token.split('.');
  assert.equal(verifySessionToken(`${payload}.tampered${sig}`, now), null);

  const cookie = buildSessionCookie(token);
  assert.ok(cookie.includes('HttpOnly'));
  assert.ok(cookie.includes('SameSite=Lax'));
});

test('Server requireUser & requireRole("SAR") enforce 401 and 403', async () => {
  const now = Date.now();
  const publicUser: ServerUser = {
    id: 'u-pub-1',
    name: 'Warga',
    email: 'warga@example.com',
    role: 'PUBLIC',
    createdAt: new Date(now).toISOString(),
  };
  const sarUser: ServerUser = {
    id: 'u-sar-1',
    name: 'Petugas SAR',
    email: 'sar@example.com',
    role: 'SAR',
    createdAt: new Date(now).toISOString(),
  };

  const findUserById = async (id: string) => {
    if (id === publicUser.id) return publicUser;
    if (id === sarUser.id) return sarUser;
    return null;
  };

  // Guest without cookie -> 401
  const guestReq = new Request('https://pandu.example/api/me');
  await assert.rejects(
    () => requireUser(guestReq, { nowMs: now, findUserById }),
    (err: unknown) => err instanceof AppHttpError && err.status === 401
  );

  // PUBLIC user -> requireUser passes, requireRole('SAR') throws 403
  const publicToken = createSessionToken(publicUser.id, 'PUBLIC', now);
  const publicReq = new Request('https://pandu.example/api/field-reports', {
    headers: { cookie: `pandu_session=${encodeURIComponent(publicToken)}` },
  });
  const mePublic = await requireUser(publicReq, { nowMs: now, findUserById });
  assert.equal(mePublic.role, 'PUBLIC');

  await assert.rejects(
    () => requireRole(publicReq, 'SAR', { nowMs: now, findUserById }),
    (err: unknown) => err instanceof AppHttpError && err.status === 403 && err.code === 'FORBIDDEN'
  );

  // SAR user -> requireRole('SAR') passes
  const sarToken = createSessionToken(sarUser.id, 'SAR', now);
  const sarReq = new Request('https://pandu.example/api/field-reports', {
    headers: { cookie: `pandu_session=${encodeURIComponent(sarToken)}` },
  });
  const meSar = await requireRole(sarReq, 'SAR', { nowMs: now, findUserById });
  assert.equal(meSar.role, 'SAR');
});
