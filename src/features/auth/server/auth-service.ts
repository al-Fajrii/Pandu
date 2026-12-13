import { offlineDb } from '../../../db/offlineDb.ts';
import { getClientEnv } from '../../../shared/lib/env.ts';
import { AppHttpError, type ApiErrorCode } from '../../../shared/lib/http.ts';
import { isNavigatorOnline } from '../../../shared/lib/pwa-status.ts';
import { checkRateLimit } from '../../../shared/lib/rate-limit.ts';
import type {
  AuthSessionRecord,
  AuthUser,
  AuthUserRecord,
  LoginInput,
  RegisterInput,
  UserRole,
} from '../types';

const ACTIVE_SESSION_STORAGE_KEY = 'pandu_active_session_id';
const CACHED_USER_STORAGE_KEY = 'pandu_cached_user';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24;
const REGISTER_LOGIN_LIMIT = 5;
const RATE_WINDOW_MS = 60_000;

async function tryServerAuth<T>(
  path: string,
  init: RequestInit
): Promise<{ handled: true; data: T } | { handled: false }> {
  if (typeof window === 'undefined' || !isNavigatorOnline()) {
    return { handled: false };
  }

  const { apiBaseUrl } = getClientEnv();
  try {
    const res = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });

    if (res.status === 404 || res.status === 502 || res.status === 503) {
      return { handled: false };
    }

    const payload = (await res.json()) as
      | { data: T }
      | { error?: { code?: ApiErrorCode; message?: string } };

    if (!res.ok) {
      const errObj = 'error' in payload ? payload.error : undefined;
      throw new AppHttpError(
        res.status,
        errObj?.code ?? 'BAD_REQUEST',
        errObj?.message ?? 'Permintaan autentikasi gagal.'
      );
    }

    if ('data' in payload) {
      return { handled: true, data: payload.data };
    }
    return { handled: false };
  } catch (err) {
    if (err instanceof AppHttpError) throw err;
    return { handled: false };
  }
}

function saveCachedServerUser(user: AuthUser | null): void {
  if (typeof window === 'undefined') return;
  if (!user) {
    window.localStorage.removeItem(CACHED_USER_STORAGE_KEY);
  } else {
    window.localStorage.setItem(CACHED_USER_STORAGE_KEY, JSON.stringify(user));
  }
}

function readCachedServerUser(): AuthUser | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(CACHED_USER_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

export interface AuthStore {
  findUserByEmail(email: string): Promise<AuthUserRecord | undefined>;
  findUserById(id: string): Promise<AuthUserRecord | undefined>;
  saveUser(user: AuthUserRecord): Promise<void>;
  saveSession(session: AuthSessionRecord): Promise<void>;
  findSessionById(id: string): Promise<AuthSessionRecord | undefined>;
  deleteSession(id: string): Promise<void>;
  getActiveSessionId(): string | null;
  setActiveSessionId(id: string | null): void;
}

const dexieAuthStore: AuthStore = {
  async findUserByEmail(email) {
    return offlineDb.authUsers.where('email').equals(email).first();
  },
  async findUserById(id) {
    return offlineDb.authUsers.get(id);
  },
  async saveUser(user) {
    await offlineDb.authUsers.put(user);
  },
  async saveSession(session) {
    await offlineDb.authSessions.put(session);
  },
  async findSessionById(id) {
    return offlineDb.authSessions.get(id);
  },
  async deleteSession(id) {
    await offlineDb.authSessions.delete(id);
  },
  getActiveSessionId() {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
  },
  setActiveSessionId(id) {
    if (typeof window === 'undefined') return;
    if (id === null) {
      window.localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, id);
    }
  },
};

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return toHex(digest);
}

export async function hashPassword(password: string): Promise<string> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const saltHex = toHex(saltBytes.buffer);
  const hashHex = await sha256Hex(`${saltHex}:${password}`);
  return `${saltHex}:${hashHex}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [saltHex, expectedHash] = parts;
  if (!saltHex || !expectedHash) return false;
  const actualHash = await sha256Hex(`${saltHex}:${password}`);
  return actualHash === expectedHash;
}

function toPublicUser(record: AuthUserRecord): AuthUser {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    role: record.role,
    createdAt: record.createdAt,
  };
}

function validateEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailPattern.test(normalized)) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Format email tidak valid.');
  }
  return normalized;
}

export async function registerUser(
  input: RegisterInput,
  options?: {
    now?: Date;
    store?: AuthStore;
    expectedInviteCode?: string;
    rateLimitKey?: string;
  }
): Promise<AuthUser> {
  const now = options?.now ?? new Date();
  const store = options?.store ?? dexieAuthStore;
  const expectedInviteCode = options?.expectedInviteCode ?? getClientEnv().sarInviteCode;
  const expectedAdminCode = getClientEnv().adminInviteCode;

  if (!options?.store) {
    const serverRes = await tryServerAuth<AuthUser>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (serverRes.handled) {
      saveCachedServerUser(serverRes.data);
      return serverRes.data;
    }
  }

  checkRateLimit(
    options?.rateLimitKey ?? 'auth:register',
    REGISTER_LOGIN_LIMIT,
    RATE_WINDOW_MS,
    now.getTime()
  );

  const name = input.name.trim();
  if (name.length < 1 || name.length > 80) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Nama wajib diisi (1 sampai 80 karakter).');
  }

  const email = validateEmail(input.email);

  if (input.password.length < 8) {
    throw new AppHttpError(400, 'BAD_REQUEST', 'Kata sandi minimal 8 karakter.');
  }

  const existing = await store.findUserByEmail(email);
  if (existing) {
    throw new AppHttpError(409, 'CONFLICT', 'Email sudah terdaftar.');
  }

  const trimmedInvite = input.sarInviteCode?.trim() ?? '';
  let role: UserRole = 'PUBLIC';
  if (trimmedInvite.length > 0) {
    if (trimmedInvite === expectedAdminCode) {
      role = 'ADMIN';
    } else if (trimmedInvite === expectedInviteCode) {
      role = 'SAR';
    } else {
      throw new AppHttpError(422, 'UNPROCESSABLE_ENTITY', 'Kode undangan tidak valid.');
    }
  }

  const passwordHash = await hashPassword(input.password);
  const userRecord: AuthUserRecord = {
    id: generateId(),
    name,
    email,
    passwordHash,
    role,
    createdAt: now.toISOString(),
  };

  await store.saveUser(userRecord);

  const sessionRecord: AuthSessionRecord = {
    id: generateId(),
    userId: userRecord.id,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
  };
  await store.saveSession(sessionRecord);
  store.setActiveSessionId(sessionRecord.id);

  return toPublicUser(userRecord);
}

export async function loginUser(
  input: LoginInput,
  options?: {
    now?: Date;
    store?: AuthStore;
    rateLimitKey?: string;
  }
): Promise<AuthUser> {
  const now = options?.now ?? new Date();
  const store = options?.store ?? dexieAuthStore;

  if (!options?.store) {
    const serverRes = await tryServerAuth<AuthUser>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (serverRes.handled) {
      saveCachedServerUser(serverRes.data);
      return serverRes.data;
    }
  }

  checkRateLimit(
    options?.rateLimitKey ?? 'auth:login',
    REGISTER_LOGIN_LIMIT,
    RATE_WINDOW_MS,
    now.getTime()
  );

  const email = validateEmail(input.email);
  const userRecord = await store.findUserByEmail(email);
  if (!userRecord) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Email atau kata sandi salah.');
  }

  const valid = await verifyPassword(input.password, userRecord.passwordHash);
  if (!valid) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Email atau kata sandi salah.');
  }

  const sessionRecord: AuthSessionRecord = {
    id: generateId(),
    userId: userRecord.id,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
  };
  await store.saveSession(sessionRecord);
  store.setActiveSessionId(sessionRecord.id);

  return toPublicUser(userRecord);
}

export async function logoutUser(store: AuthStore = dexieAuthStore): Promise<void> {
  if (store === dexieAuthStore) {
    const cachedUser = readCachedServerUser();
    try {
      await tryServerAuth<{ loggedOut: boolean }>('/api/auth/logout', {
        method: 'POST',
      });
    } catch {
      // Abaikan error jaringan saat keluar di mode offline
    }
    if (typeof window !== 'undefined' && cachedUser?.id) {
      try {
        const raw = window.localStorage.getItem('pandu_local_user_locations_v1');
        if (raw) {
          const list = JSON.parse(raw) as Array<{ id?: string; userId?: string }>;
          if (Array.isArray(list)) {
            window.localStorage.setItem(
              'pandu_local_user_locations_v1',
              JSON.stringify(
                list.filter((item) => item.id !== cachedUser.id && item.userId !== cachedUser.id)
              )
            );
          }
        }
      } catch {
        // Abaikan galat penyimpanan lokal
      }
    }
    saveCachedServerUser(null);
  }
  const activeId = store.getActiveSessionId();
  if (activeId) {
    const activeSession = await store.findSessionById(activeId);
    if (typeof window !== 'undefined' && activeSession?.userId) {
      try {
        const raw = window.localStorage.getItem('pandu_local_user_locations_v1');
        if (raw) {
          const list = JSON.parse(raw) as Array<{ id?: string; userId?: string }>;
          if (Array.isArray(list)) {
            window.localStorage.setItem(
              'pandu_local_user_locations_v1',
              JSON.stringify(
                list.filter(
                  (item) =>
                    item.id !== activeSession.userId && item.userId !== activeSession.userId
                )
              )
            );
          }
        }
      } catch {
        // Abaikan galat penyimpanan lokal
      }
    }
    await store.deleteSession(activeId);
    store.setActiveSessionId(null);
  }
}

export async function getCurrentUser(options?: {
  now?: Date;
  store?: AuthStore;
}): Promise<AuthUser | null> {
  const now = options?.now ?? new Date();
  const store = options?.store ?? dexieAuthStore;

  if (!options?.store && typeof window !== 'undefined') {
    if (isNavigatorOnline()) {
      try {
        const serverRes = await tryServerAuth<AuthUser>('/api/me', {
          method: 'GET',
        });
        if (serverRes.handled) {
          saveCachedServerUser(serverRes.data);
          return serverRes.data;
        }
      } catch (err) {
        if (err instanceof AppHttpError && err.status === 401) {
          saveCachedServerUser(null);
        }
      }
    } else {
      const cached = readCachedServerUser();
      if (cached) return cached;
    }
  }

  const activeId = store.getActiveSessionId();
  if (!activeId) return null;

  const session = await store.findSessionById(activeId);
  if (!session) {
    store.setActiveSessionId(null);
    return null;
  }

  if (new Date(session.expiresAt).getTime() <= now.getTime()) {
    await store.deleteSession(session.id);
    store.setActiveSessionId(null);
    return null;
  }

  const user = await store.findUserById(session.userId);
  if (!user) {
    await store.deleteSession(session.id);
    store.setActiveSessionId(null);
    return null;
  }

  return toPublicUser(user);
}

export async function requireUser(options?: {
  now?: Date;
  store?: AuthStore;
}): Promise<AuthUser> {
  const user = await getCurrentUser(options);
  if (!user) {
    throw new AppHttpError(401, 'UNAUTHORIZED', 'Silakan masuk terlebih dahulu.');
  }
  return user;
}

export async function requireRole(
  requiredRole: UserRole,
  options?: {
    now?: Date;
    store?: AuthStore;
  }
): Promise<AuthUser> {
  const user = await requireUser(options);
  if (user.role !== requiredRole) {
    throw new AppHttpError(
      403,
      'FORBIDDEN',
      'Aksi ini hanya dapat dilakukan oleh petugas SAR terverifikasi.'
    );
  }
  return user;
}
