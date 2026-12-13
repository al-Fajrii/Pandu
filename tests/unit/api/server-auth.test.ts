import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessionToken, requireRole } from '../../../api/_lib/auth.ts';

const URL_UNDER_TEST = 'https://pandu.local/api/hazard-zones';

function requestWith(headers: Record<string, string>): Request {
  return new Request(URL_UNDER_TEST, { headers });
}

function restoreEnv(snapshot: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

test('requireRole rejects missing credentials with 401', async () => {
  await assert.rejects(requireRole(requestWith({}), 'SAR'), (err: unknown) => {
    assert.equal((err as { status?: number }).status, 401);
    return true;
  });
});

test('requireRole honors demo tokens only when PANDU_DEMO_AUTH=1', async () => {
  const snapshot = {
    PANDU_DEMO_AUTH: process.env.PANDU_DEMO_AUTH,
    PANDU_SAR_API_TOKEN: process.env.PANDU_SAR_API_TOKEN,
    AUTH_SECRET: process.env.AUTH_SECRET,
  };
  try {
    delete process.env.PANDU_SAR_API_TOKEN;
    delete process.env.AUTH_SECRET;

    process.env.PANDU_DEMO_AUTH = '1';
    const sar = await requireRole(
      requestWith({ authorization: 'Bearer demo-sar' }),
      'SAR'
    );
    assert.equal(sar.role, 'SAR');

    const publicUser = await requireRole(
      requestWith({ cookie: 'pandu_session=demo-public' }),
      'PUBLIC'
    );
    assert.equal(publicUser.role, 'PUBLIC');

    await assert.rejects(
      requireRole(requestWith({ authorization: 'Bearer demo-public' }), 'SAR'),
      (err: unknown) => (err as { status?: number }).status === 403
    );

    delete process.env.PANDU_DEMO_AUTH;
    await assert.rejects(
      requireRole(requestWith({ authorization: 'Bearer demo-sar' }), 'SAR'),
      (err: unknown) => (err as { status?: number }).status === 503
    );
  } finally {
    restoreEnv(snapshot);
  }
});

test('requireRole accepts a static SAR service token', async () => {
  const snapshot = { PANDU_SAR_API_TOKEN: process.env.PANDU_SAR_API_TOKEN };
  try {
    process.env.PANDU_SAR_API_TOKEN = 'service-token-rahasia';
    const user = await requireRole(
      requestWith({ authorization: 'Bearer service-token-rahasia' }),
      'SAR'
    );
    assert.deepEqual(user, { id: 'service-sar', role: 'SAR' });
  } finally {
    restoreEnv(snapshot);
  }
});

test('requireRole verifies signed session tokens and enforces roles', async () => {
  const snapshot = {
    PANDU_DEMO_AUTH: process.env.PANDU_DEMO_AUTH,
    PANDU_SAR_API_TOKEN: process.env.PANDU_SAR_API_TOKEN,
    AUTH_SECRET: process.env.AUTH_SECRET,
  };
  try {
    delete process.env.PANDU_DEMO_AUTH;
    delete process.env.PANDU_SAR_API_TOKEN;
    process.env.AUTH_SECRET = 'rahasia-uji-yang-cukup-panjang-32karakter';

    const expiresAt = Math.floor(Date.now() / 1000) + 60;
    const token = await createSessionToken(
      { id: '00000000-0000-4000-8000-000000000001', role: 'SAR' },
      process.env.AUTH_SECRET,
      expiresAt
    );

    const sar = await requireRole(
      requestWith({ cookie: `pandu_session=${token}` }),
      'SAR'
    );
    assert.equal(sar.id, '00000000-0000-4000-8000-000000000001');
    assert.equal(sar.role, 'SAR');

    await assert.rejects(
      requireRole(requestWith({ cookie: `pandu_session=${token}` }), 'PUBLIC'),
      (err: unknown) => (err as { status?: number }).status === 403
    );

    const expiredToken = await createSessionToken(
      { id: '00000000-0000-4000-8000-000000000001', role: 'SAR' },
      process.env.AUTH_SECRET,
      Math.floor(Date.now() / 1000) - 60
    );
    await assert.rejects(
      requireRole(requestWith({ cookie: `pandu_session=${expiredToken}` }), 'SAR'),
      (err: unknown) => (err as { status?: number }).status === 401
    );

    const tamperedToken = `${token.slice(0, -2)}xx`;
    await assert.rejects(
      requireRole(requestWith({ cookie: `pandu_session=${tamperedToken}` }), 'SAR'),
      (err: unknown) => (err as { status?: number }).status === 401
    );
  } finally {
    restoreEnv(snapshot);
  }
});
