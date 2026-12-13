import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  MapPin,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { fromGeoJsonPosition } from '../../safe-routing';
import {
  MAX_SEARCH_FRESHNESS_MS,
  buildMapsUrl,
  isSearchResultFresh,
} from '../maps-link';
import type { SafeRouteResultItem } from '../types';

export type GoogleMapsModalProps = {
  isOpen: boolean;
  route: SafeRouteResultItem | null;
  searchedAtMs: number | null;
  isOffline: boolean;
  isSimulationData?: boolean;
  onClose: () => void;
  onRefreshSearch: () => void;
};

function formatDistanceLabel(distanceM: number): string {
  if (distanceM >= 1000) {
    return `${(distanceM / 1000).toFixed(1)} km`;
  }
  return `${distanceM} m`;
}

function formatVerifiedTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });
}

export function GoogleMapsModal({
  isOpen,
  route,
  searchedAtMs,
  isOffline,
  isSimulationData = false,
  onClose,
  onRefreshSearch,
}: GoogleMapsModalProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!isOpen) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, searchedAtMs]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const fresh = useMemo(
    () => isSearchResultFresh(searchedAtMs, nowMs),
    [searchedAtMs, nowMs]
  );

  const remainingSeconds = useMemo(() => {
    if (searchedAtMs === null) return 0;
    const remainingMs = Math.max(0, MAX_SEARCH_FRESHNESS_MS - (nowMs - searchedAtMs));
    return Math.ceil(remainingMs / 1000);
  }, [searchedAtMs, nowMs]);

  const mapsUrl = useMemo(() => {
    if (!route || !fresh || isOffline) return null;
    try {
      const startCoords = route.path.coordinates[0];
      if (!startCoords || startCoords.length < 2) return null;
      return buildMapsUrl({
        routeStart: fromGeoJsonPosition([startCoords[0], startCoords[1]]),
        viaPoints: route.viaPoints,
        destination: {
          lat: route.destination.lat,
          lng: route.destination.lng,
        },
        mode: route.mode,
      });
    } catch {
      return null;
    }
  }, [route, fresh, isOffline]);

  if (!isOpen || !route) return null;

  const canOpenMaps = !isOffline && fresh && mapsUrl !== null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="maps-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink-primary/60 p-0 lg:items-center lg:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-lg rounded-t-xl border-2 border-cmd-steel bg-cmd-ivory p-4 text-ink-primary lg:rounded-xl lg:p-6">
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-cmd-steel pb-3">
          <div>
            <h2 id="maps-modal-title" className="text-[20px] font-bold text-ink-primary">
              Buka Navigasi Google Maps
            </h2>
            <p className="mt-1 text-[14px] text-ink-muted">
              Tujuan: {route.destination.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal Google Maps"
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-md border border-cmd-steel bg-cmd-well text-ink-primary transition-opacity duration-150 hover:opacity-90 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-3">
          {isSimulationData ? (
            <div className="inline-block rounded-md border border-cmd-steel bg-cmd-cyan px-2.5 py-1 text-[14px] text-ink-primary">
              Data simulasi
            </div>
          ) : null}

          {route.isAutomatic ? (
            <div className="inline-block rounded-md border border-hazard-yellow bg-cmd-well px-2.5 py-1 text-[14px] text-ink-primary">
              Rute otomatis - belum terverifikasi petugas
            </div>
          ) : null}

          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border-2 border-hazard-red bg-cmd-well p-3 text-[16px] text-ink-primary"
          >
            <ShieldAlert
              className="mt-0.5 h-5 w-5 shrink-0 text-hazard-red"
              aria-hidden="true"
            />
            <p>
              Google Maps menghitung jalannya sendiri dan tidak mengetahui zona bahaya
              Pandu. Periksa rute sebelum berangkat.
            </p>
          </div>

          <div className="rounded-md border border-cmd-steel bg-cmd-well p-3 text-[14px] text-ink-primary">
            <p className="font-bold text-[16px]">{route.name}</p>
            <div className="mt-2 grid grid-cols-2 gap-2 text-[14px] text-ink-muted">
              <div>
                <span>Jarak total: </span>
                <span className="font-mono text-ink-primary">
                  {formatDistanceLabel(route.totalDistanceM)}
                </span>
              </div>
              <div>
                <span>Titik via: </span>
                <span className="font-mono text-ink-primary">
                  {route.viaPoints.length + 1} waypoint
                </span>
              </div>
            </div>
            <p className="mt-2 text-[14px] text-ink-muted">
              Sumber:{' '}
              {route.isAutomatic
                ? 'KRB BIG + status MAGMA; OpenStreetMap/OSRM (otomatis, belum terverifikasi)'
                : 'KRB BIG + status MAGMA + rute terverifikasi petugas SAR'}{' '}
              ({route.isAutomatic ? 'dihitung' : 'diperbarui'}{' '}
              {formatVerifiedTime(route.verifiedAt)} WIB)
            </p>
          </div>

          {route.warnings.length > 0 ? (
            <div className="flex items-start gap-2 rounded-md border-2 border-hazard-yellow bg-cmd-well p-3 text-[14px] text-ink-primary">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-hazard-yellow"
                aria-hidden="true"
              />
              <div>
                <p className="font-bold text-[16px]">Peringatan rute</p>
                <p className="mt-1">
                  {route.warnings.includes('RAWAN')
                    ? 'Rute melintasi zona RAWAN. '
                    : ''}
                  {route.warnings.includes('LIMITED')
                    ? 'Terdapat laporan jalur TERBATAS pada koridor ini.'
                    : ''}
                </p>
              </div>
            </div>
          ) : null}

          {isOffline ? (
            <div
              role="status"
              className="rounded-md border border-dashed border-cmd-steel bg-cmd-well p-3 text-[14px] text-ink-primary"
            >
              Pencarian rute dan tautan Google Maps dinonaktifkan saat offline.
              Jangan gunakan hasil rute lama sebagai rute aman.
            </div>
          ) : fresh ? (
            <p className="text-[14px] text-ink-muted">
              Tautan berlaku selama{' '}
              <span className="font-mono text-ink-primary">{remainingSeconds}</span>{' '}
              detik sebelum perlu pencarian ulang.
            </p>
          ) : (
            <div
              role="status"
              className="rounded-md border border-dashed border-hazard-red bg-cmd-well p-3 text-[14px] text-ink-primary"
            >
              Hasil pencarian sudah lebih dari 60 detik. Cari ulang rute agar kondisi
              zona dan laporan tetap mutakhir.
            </div>
          )}

          <p className="text-[14px] text-ink-muted">
            Pandu bukan kanal peringatan resmi. Ikuti arahan BPBD, PVMBG, dan
            petugas setempat.
          </p>
        </div>

        <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
          {canOpenMaps ? (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-md bg-cmd-navy px-4 text-[16px] font-bold text-cmd-ivory transition-opacity duration-150 hover:opacity-90 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
            >
              <ExternalLink className="h-5 w-5" aria-hidden="true" />
              <span>Buka Google Maps</span>
            </a>
          ) : (
            <button
              type="button"
              onClick={onRefreshSearch}
              disabled={isOffline}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-md border border-dashed border-cmd-steel bg-cmd-well px-4 text-[16px] font-bold text-ink-primary transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
            >
              <RefreshCw className="h-5 w-5" aria-hidden="true" />
              <span>{isOffline ? 'Tersedia Saat Online' : 'Cari Ulang Rute'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md border border-cmd-steel bg-cmd-well px-4 text-[16px] font-bold text-ink-primary transition-opacity duration-150 hover:opacity-90 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
          >
            <MapPin className="h-5 w-5" aria-hidden="true" />
            <span>Tutup</span>
          </button>
        </div>
      </div>
    </div>
  );
}
