import { useCallback, useEffect, useState } from 'react';
import {
  mapHazardZonesToZoneShapes,
  mapRoadReportsToRoutingReports,
} from '../../../data/verifiedEvacuationData';
import type { FieldReport } from '../../field-reports';
import { getBlockingReports } from '../../field-reports/server';
import { fetchHazardZones, fetchRoadReports } from '../../../services/magmaService';
import { searchSafeRoutes } from '../server/route-service';
import type {
  BlockingReport,
  LatLng,
  SafeRouteResultItem,
  SearchRoutesData,
  TravelMode,
  ZoneShape,
} from '../types';

export type SafeRouteSearchState = {
  loading: boolean;
  error: string | null;
  result: SearchRoutesData | null;
  searchedAtMs: number | null;
  isOfflineBlocked: boolean;
};

export type UseSafeRoutesOptions = {
  isOffline: boolean;
  externalZones?: ZoneShape[];
  externalFieldReports?: FieldReport[];
  externalIsSimulation?: boolean;
};

function extractActiveLimitedReports(
  reports: readonly FieldReport[],
  now: Date
): BlockingReport[] {
  return reports
    .filter(
      (r) =>
        r.status === 'LIMITED' &&
        !r.resolvedAt &&
        new Date(r.validUntil).getTime() > now.getTime()
    )
    .map((r) => ({
      id: r.id,
      location: { lat: r.lat, lng: r.lng },
      radiusM: r.radiusM,
    }));
}

export function useSafeRoutes(input: boolean | UseSafeRoutesOptions) {
  const options: UseSafeRoutesOptions =
    typeof input === 'boolean' ? { isOffline: input } : input;
  const {
    isOffline,
    externalZones,
    externalFieldReports,
    externalIsSimulation,
  } = options;

  const [state, setState] = useState<SafeRouteSearchState>({
    loading: false,
    error: null,
    result: null,
    searchedAtMs: null,
    isOfflineBlocked: isOffline,
  });

  useEffect(() => {
    if (isOffline) {
      setState((prev) => ({
        ...prev,
        loading: false,
        isOfflineBlocked: true,
        result: null,
      }));
    } else {
      setState((prev) => ({
        ...prev,
        isOfflineBlocked: false,
      }));
    }
  }, [isOffline]);

  const search = useCallback(
    async (params: {
      origin: LatLng;
      mode: TravelMode;
      evacuationPointId?: string;
    }): Promise<SearchRoutesData | null> => {
      if (isOffline) {
        setState({
          loading: false,
          error:
            'Pencarian rute dinonaktifkan saat offline. Jangan gunakan hasil rute lama sebagai rute aman.',
          result: null,
          searchedAtMs: null,
          isOfflineBlocked: true,
        });
        return null;
      }

      setState((prev) => ({
        ...prev,
        loading: true,
        error: null,
        isOfflineBlocked: false,
      }));

      try {
        const response = await searchSafeRoutes(params, {
          getActiveZones: async () => {
            if (externalZones) {
              return {
                zones: externalZones,
                updatedAt: new Date().toISOString(),
                isSimulationData: externalIsSimulation ?? true,
              };
            }
            const res = await fetchHazardZones(false);
            return {
              zones: mapHazardZonesToZoneShapes(res.zones),
              updatedAt: res.zones[0]?.updatedAt ?? null,
              isSimulationData: res.source === 'mock',
            };
          },
          getActiveReports: async (now) => {
            if (externalFieldReports) {
              return {
                blocked: getBlockingReports(externalFieldReports, now),
                limited: extractActiveLimitedReports(externalFieldReports, now),
                updatedAt: externalFieldReports[0]?.createdAt ?? null,
                isSimulationData: externalIsSimulation ?? true,
              };
            }

            const tacticalRes = await fetchRoadReports(false);
            const legacyMapped = mapRoadReportsToRoutingReports(tacticalRes.reports);

            return {
              blocked: legacyMapped.blocked,
              limited: legacyMapped.limited,
              updatedAt: tacticalRes.reports[0]?.timestamp ?? null,
              isSimulationData: tacticalRes.source === 'mock',
            };
          },
        });

        setState({
          loading: false,
          error: null,
          result: response.data,
          searchedAtMs: Date.now(),
          isOfflineBlocked: false,
        });
        return response.data;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Gagal mencari rute evakuasi. Silakan coba lagi.';
        setState({
          loading: false,
          error: message,
          result: null,
          searchedAtMs: null,
          isOfflineBlocked: false,
        });
        return null;
      }
    },
    [isOffline, externalZones, externalFieldReports, externalIsSimulation]
  );

  const routes: SafeRouteResultItem[] = state.result?.routes ?? [];

  return {
    ...state,
    routes,
    search,
  };
}
