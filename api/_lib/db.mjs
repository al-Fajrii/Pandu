import { Pool } from 'pg';

let pool = null;

export class ServerHttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'ServerHttpError';
    this.status = status;
    this.code = code;
  }
}

export function isDatabaseConfigured() {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function shouldUseSsl(connectionString) {
  return (
    !connectionString.includes('localhost') &&
    !connectionString.includes('127.0.0.1')
  );
}

export function getPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new ServerHttpError(
      502,
      'UPSTREAM_ERROR',
      'Konfigurasi basis data server belum tersedia.'
    );
  }

  if (!pool) {
    pool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      ssl: shouldUseSsl(connectionString)
        ? { rejectUnauthorized: false }
        : undefined,
    });
  }

  return pool;
}

export async function dbQuery(text, params = []) {
  const activePool = getPool();
  try {
    return await activePool.query(text, params);
  } catch (err) {
    if (err instanceof ServerHttpError) throw err;
    throw new ServerHttpError(
      502,
      'UPSTREAM_ERROR',
      'Gagal mengakses layanan basis data Pandu.'
    );
  }
}

export async function checkDbHealth() {
  if (!isDatabaseConfigured()) return 'unconfigured';
  try {
    await dbQuery('SELECT 1');
    return 'connected';
  } catch {
    return 'error';
  }
}
