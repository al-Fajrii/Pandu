import { neon } from '@neondatabase/serverless';

type NeonSqlClient = ReturnType<typeof neon>;

let client: NeonSqlClient | null = null;

/** Return the configured Neon connection string, if any. */
export function getDatabaseUrl(): string | null {
  const url = process.env.DATABASE_URL?.trim();
  return url ? url : null;
}

/** True when DATABASE_URL is configured for the current deployment. */
export function hasDatabase(): boolean {
  return getDatabaseUrl() !== null;
}

function getClient(): NeonSqlClient {
  const url = getDatabaseUrl();
  if (!url) {
    throw new Error('DATABASE_URL belum dikonfigurasi.');
  }
  if (!client) {
    client = neon(url);
  }
  return client;
}

/**
 * Execute a parameterized SQL query over Neon's HTTP driver.
 * Always use $1, $2, ... placeholders; never interpolate user input.
 */
export async function dbQuery<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<T[]> {
  const sql = getClient();
  const rows = await sql.query(text, params);
  return rows as T[];
}
