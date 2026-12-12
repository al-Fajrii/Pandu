import { useCallback, useEffect, useState } from 'react';
import { CURATED_EVACUATION_POINTS } from '../../../data/verifiedEvacuationData';
import { formatStaleCacheNotice } from '../../../shared/lib/pwa-status';
import {
  createEvacuationPoint,
  createMemoryEvacuationPointStore,
  listEvacuationPoints,
} from '../server/evacuation-point-service';
import type {
  CreateEvacuationPointInput,
  EvacuationPointListItem,
  EvacuationPointRecord,
  LatLng,
} from '../types';

const CACHE_STORAGE_KEY = 'pandu_evacuation_points_cache_v1';
const CUSTOM_POINTS_KEY = 'pandu_custom_evacuation_points_v1';

type CachedPointsPayload = {
  points: EvacuationPointListItem[];
  updatedAt: string | null;
  cachedAt: string;
  isSimulationData: boolean;
};

export type EvacuationPointsState = {
  points: EvacuationPointListItem[];
  loading: boolean;
  error: string | null;
  isFromCache: boolean;
  staleNotice: string | null;
  isSimulationData: boolean;
  updatedAt: string | null;
  cachedAt: string | null;
};

function readCustomPoints(): EvacuationPointRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_POINTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as EvacuationPointRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCustomPoint(point: EvacuationPointRecord): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = readCustomPoints();
    window.localStorage.setItem(
      CUSTOM_POINTS_KEY,
      JSON.stringify([point, ...existing])
    );
  } catch {
    // Ignore storage quota errors safely
  }
}

function createBrowserPointStore() {
  const custom = readCustomPoints();
  return createMemoryEvacuationPointStore([
    ...custom,
    ...CURATED_EVACUATION_POINTS,
  ]);
}

function readLocalPointsCache(): CachedPointsPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPointsPayload;
    if (!Array.isArray(parsed.points)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalPointsCache(payload: CachedPointsPayload): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors safely
  }
}

export function useEvacuationPoints(params: {
  isOffline: boolean;
  origin?: LatLng | null;
}) {
  const { isOffline, origin } = params;
  const originLat = origin?.lat;
  const originLng = origin?.lng;

  const [state, setState] = useState<EvacuationPointsState>({
    points: [],
    loading: true,
    error: null,
    isFromCache: false,
    staleNotice: null,
    isSimulationData: true,
    updatedAt: null,
    cachedAt: null,
  });

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: null }));

    if (isOffline) {
      const cached = readLocalPointsCache();
      if (cached) {
        setState({
          points: cached.points,
          loading: false,
          error: null,
          isFromCache: true,
          staleNotice: formatStaleCacheNotice(cached.cachedAt),
          isSimulationData: cached.isSimulationData,
          updatedAt: cached.updatedAt,
          cachedAt: cached.cachedAt,
        });
        return;
      }

      setState({
        points: [],
        loading: false,
        error: 'Data titik evakuasi belum tersimpan di cache offline.',
        isFromCache: false,
        staleNotice: null,
        isSimulationData: false,
        updatedAt: null,
        cachedAt: null,
      });
      return;
    }

    try {
      const query =
        originLat !== undefined && originLng !== undefined
          ? { lat: originLat, lng: originLng }
          : undefined;
      const store = createBrowserPointStore();
      const response = await listEvacuationPoints(query, { store });
      const cachedAt = response.serverTime;

      writeLocalPointsCache({
        points: response.data.points,
        updatedAt: response.data.updatedAt,
        cachedAt,
        isSimulationData: response.data.isSimulationData,
      });

      setState({
        points: response.data.points,
        loading: false,
        error: null,
        isFromCache: false,
        staleNotice: null,
        isSimulationData: response.data.isSimulationData,
        updatedAt: response.data.updatedAt,
        cachedAt,
      });
    } catch (err) {
      const cached = readLocalPointsCache();
      if (cached) {
        setState({
          points: cached.points,
          loading: false,
          error: null,
          isFromCache: true,
          staleNotice: formatStaleCacheNotice(cached.cachedAt),
          isSimulationData: cached.isSimulationData,
          updatedAt: cached.updatedAt,
          cachedAt: cached.cachedAt,
        });
        return;
      }

      setState({
        points: [],
        loading: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memuat daftar titik evakuasi.',
        isFromCache: false,
        staleNotice: null,
        isSimulationData: false,
        updatedAt: null,
        cachedAt: null,
      });
    }
  }, [isOffline, originLat, originLng]);

  useEffect(() => {
    void load();
  }, [load]);

  const addPoint = useCallback(
    async (input: CreateEvacuationPointInput): Promise<EvacuationPointRecord> => {
      const store = createBrowserPointStore();
      const created = await createEvacuationPoint(input, { store });
      writeCustomPoint(created.data);
      await load();
      return created.data;
    },
    [load]
  );

  return {
    ...state,
    retry: load,
    addPoint,
  };
}
