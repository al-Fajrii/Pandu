import {
  getPendingSyncItems,
  markReportAsSynced,
  removeSyncItem,
} from '../../db/offlineDb.ts';
import { getClientEnv } from './env.ts';
import { formatStaleCacheNotice, isNavigatorOnline } from './pwa-status.ts';

export interface SyncResult {
  syncedCount: number;
  remainingCount: number;
  mode: 'online-api' | 'offline-queued';
}

/**
 * Flush queued offline mutations from Dexie IndexedDB to the PostgreSQL API
 * whenever network connectivity and VITE_API_BASE_URL are available.
 */
export async function syncPendingQueue(): Promise<SyncResult> {
  const pending = await getPendingSyncItems();
  const { apiBaseUrl } = getClientEnv();

  if (!isNavigatorOnline() || !apiBaseUrl) {
    return {
      syncedCount: 0,
      remainingCount: pending.length,
      mode: 'offline-queued',
    };
  }

  let syncedCount = 0;
  for (const item of pending) {
    if (item.id === undefined) continue;
    try {
      const response = await fetch(`${apiBaseUrl}/api/field-reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(item.payload),
      });

      if (!response.ok) {
        continue;
      }

      await markReportAsSynced(item.payload.id);
      await removeSyncItem(item.id);
      syncedCount += 1;
    } catch {
      // Keep item in Dexie syncQueue for retry when connection stabilizes.
    }
  }

  const remaining = await getPendingSyncItems();
  return {
    syncedCount,
    remainingCount: remaining.length,
    mode: 'online-api',
  };
}

/**
 * Read from API when online, or return Dexie fallback with TDD Section 6 stale notice.
 */
export async function readWithOfflineFallback<T>(options: {
  fetchLive: () => Promise<T>;
  readCache: () => Promise<T>;
  saveCache: (data: T) => Promise<void>;
  lastUpdatedIso?: string;
}): Promise<{ data: T; isStale: boolean; notice: string | null }> {
  if (isNavigatorOnline()) {
    try {
      const live = await options.fetchLive();
      await options.saveCache(live);
      return { data: live, isStale: false, notice: null };
    } catch {
      // Fall through to Dexie offline cache.
    }
  }

  const cached = await options.readCache();
  return {
    data: cached,
    isStale: true,
    notice: options.lastUpdatedIso
      ? formatStaleCacheNotice(options.lastUpdatedIso)
      : 'Mode offline: menampilkan data tersimpan di perangkat',
  };
}
