import { validateMagmaLoginResponse } from '../../src/features/hazard-map/server';

export interface MagmaServerEnv {
  MAGMA_BASE_URL?: string;
  MAGMA_APP_ID?: string;
  MAGMA_APP_SECRET?: string;
  MAGMA_TOKEN?: string;
}

export interface MagmaTokenCacheEntry {
  value: string;
  expiresAtMs: number;
}

export function readMagmaProcessEnv(): MagmaServerEnv {
  const proc = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process;
  return {
    MAGMA_BASE_URL: proc?.env?.MAGMA_BASE_URL,
    MAGMA_APP_ID: proc?.env?.MAGMA_APP_ID,
    MAGMA_APP_SECRET: proc?.env?.MAGMA_APP_SECRET,
    MAGMA_TOKEN: proc?.env?.MAGMA_TOKEN,
  };
}

export function normalizeMagmaBaseUrl(raw?: string): string {
  return (raw?.trim() || 'https://vsi.esdm.go.id/data').replace(/\/+$/, '');
}

export function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

export async function loginMagmaStakeholder(
  baseUrl: string,
  appId: string,
  appSecret: string,
  fetcher: typeof fetch
): Promise<MagmaTokenCacheEntry | null> {
  const query = new URLSearchParams({
    app_id: appId,
    secret_key: appSecret,
  });
  const loginUrl = `${baseUrl}/api/login/stakeholder?${query.toString()}`;
  const response = await fetcher(loginUrl, {
    method: 'POST',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) return null;
  const raw: unknown = await response.json();
  const parsed = validateMagmaLoginResponse(raw);
  if (!parsed) return null;

  const parsedExpiry = Date.parse(parsed.expired_at.replace(' ', 'T') + 'Z');
  const expiresAtMs = Number.isFinite(parsedExpiry)
    ? parsedExpiry
    : Date.now() + Math.max(1, parsed.days_remaining) * 24 * 60 * 60 * 1000;

  return { token: parsed.token, expiresAtMs };
}

export async function fetchMagmaWithBearerRetry(input: {
  url: string;
  env: MagmaServerEnv;
  fetcher: typeof fetch;
  now: () => Date;
  tokenCache: { current: MagmaTokenCacheEntry | null };
}): Promise<{ status: number; response: Response | null }> {
  const baseUrl = normalizeMagmaBaseUrl(input.env.MAGMA_BASE_URL);
  const appId = input.env.MAGMA_APP_ID?.trim() ?? '';
  const appSecret = input.env.MAGMA_APP_SECRET?.trim() ?? '';
  const staticToken = input.env.MAGMA_TOKEN?.trim() ?? '';
  const currentMs = input.now().getTime();

  let token =
    input.tokenCache.current && input.tokenCache.current.expiresAtMs > currentMs + 60_000
      ? input.tokenCache.current.value
      : staticToken;

  if (!token && appId && appSecret) {
    const loginRes = await loginMagmaStakeholder(baseUrl, appId, appSecret, input.fetcher);
    if (loginRes) {
      input.tokenCache.current = loginRes;
      token = loginRes.token;
    }
  }

  if (!token) {
    return { status: 503, response: null };
  }

  const sendRequest = (bearerToken: string) =>
    input.fetcher(input.url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
    });

  let upstream = await sendRequest(token);
  if (upstream.status === 401 && appId && appSecret) {
    const refreshed = await loginMagmaStakeholder(baseUrl, appId, appSecret, input.fetcher);
    if (refreshed) {
      input.tokenCache.current = refreshed;
      upstream = await sendRequest(refreshed.token);
    }
  }

  return { status: upstream.status, response: upstream };
}
