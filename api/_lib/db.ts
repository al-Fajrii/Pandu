import { Pool, type QueryResult, type QueryResultRow } from 'pg';
import { AppHttpError } from '../../src/shared/lib/http.ts';

let pool: Pool | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function shouldUseSsl(connectionString: string): boolean {
  return (
    !connectionString.includes('localhost') &&
    !connectionString.includes('127.0.0.1')
  );
}

export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new AppHttpError(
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

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  const activePool = getPool();
  try {
    return await activePool.query<T>(text, params);
  } catch (err) {
    if (err instanceof AppHttpError) throw err;
    throw new AppHttpError(
      502,
      'UPSTREAM_ERROR',
      'Gagal mengakses layanan basis data Pandu.'
    );
  }
}

export async function checkDbHealth(): Promise<'connected' | 'unconfigured' | 'error'> {
  if (!isDatabaseConfigured()) return 'unconfigured';
  try {
    await dbQuery('SELECT 1');
    return 'connected';
  } catch {
    return 'error';
  }
}
