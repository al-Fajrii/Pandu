import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFieldReports } from '../api';
import type { FieldReport } from '../types';
import type { BlockingReport } from '../../../shared/contracts/geo';

const POLL_INTERVAL_MS = 15_000;

export interface UseFieldReportsResult {
  reports: FieldReport[];
  loading: boolean;
  error: string | null;
  lastUpdated: Date | null;
  isMock: boolean;
  refresh: () => Promise<void>;
  /** Untuk Irsyad — laporan BLOCKED aktif sebagai BlockingReport */
  blockingReports: BlockingReport[];
}

export function useFieldReports(): UseFieldReportsResult {
  const [reports, setReports] = useState<FieldReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [isMock, setIsMock] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const { reports: data, isMock: fromMock } = await fetchFieldReports();
      setReports(data);
      setIsMock(fromMock);
      setLastUpdated(new Date());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat laporan');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    intervalRef.current = setInterval(() => { void refresh(); }, POLL_INTERVAL_MS);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [refresh]);

  const nowMs = Date.now();
  const blockingReports: BlockingReport[] = reports
    .filter(
      (r) =>
        r.status === 'BLOCKED' &&
        !r.resolvedAt &&
        new Date(r.validUntil).getTime() > nowMs
    )
    .map((r) => ({ id: r.id, location: { lat: r.lat, lng: r.lng }, radiusM: r.radiusM }));

  return { reports, loading, error, lastUpdated, isMock, refresh, blockingReports };
}
