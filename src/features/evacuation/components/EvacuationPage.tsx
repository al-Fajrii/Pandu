import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Car,
  ChevronDown,
  ChevronUp,
  Compass,
  Footprints,
  MapPin,
  Navigation,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {
  MANUAL_ORIGIN_PRESETS,
  mapHazardZonesToZoneShapes,
} from '../../../data/verifiedEvacuationData';
import {
  fetchHazardZones,
  fetchVolcanoStatus,
} from '../../../services/magmaService';
import {
  fetchLaharCorridorsForVolcano,
  LAHAR_CORRIDOR_DISCLAIMER,
  LAHAR_CORRIDOR_SOURCE,
  type LaharCorridorResult,
} from '../../../services/laharCorridorService';
import type { VolcanoStatus, VolcanoSummary } from '../../../types/tactical';
import { useAuth } from '../../auth';
import { useFieldReports, type FieldReport } from '../../field-reports';
import { getBlockingReports } from '../../field-reports/server';
import {
  MapView,
  type MapMarker,
  type MapRouteShape,
} from '../../hazard-map';
import {
  findNearestVolcano,
  getKrbZonesForVolcano,
  searchAutomaticRoutes,
  useSafeRoutes,
  type AutomaticRouteSearchData,
  type BlockingReport,
  type LatLng,
  type SafeRouteResultItem,
  type TravelMode,
  type ZoneShape,
} from '../../safe-routing';
import { useEvacuationPoints } from '../hooks/useEvacuationPoints';
import { GoogleMapsModal } from './GoogleMapsModal';

export type EvacuationPageProps = {
  isOffline?: boolean;
  initialOrigin?: LatLng | null;
  externalZones?: ZoneShape[];
  externalFieldReports?: FieldReport[];
  volcanoes?: VolcanoSummary[];
  onSelectOriginOnMap?: () => void;
};

type SheetTab = 'closed' | 'routes' | 'points';

function formatDistanceLabel(distanceM: number): string {
  if (distanceM >= 1000) {
    return `${(distanceM / 1000).toFixed(1)} km`;
  }
  return `${distanceM} m`;
}

function formatDateTimeWib(iso: string | null): string {
  if (!iso) return 'Tidak tersedia';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });
}

export function EvacuationPage({
  isOffline = false,
  initialOrigin = null,
  externalZones,
  externalFieldReports,
  volcanoes = [],
  onSelectOriginOnMap,
}: EvacuationPageProps) {
  const { user } = useAuth();
  const isSar = user?.role === 'SAR';

  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    MANUAL_ORIGIN_PRESETS[0].id
  );
  const [origin, setOrigin] = useState<LatLng>(
    initialOrigin ?? MANUAL_ORIGIN_PRESETS[0].location
  );
  const [originSourceLabel, setOriginSourceLabel] = useState<string>(
    initialOrigin ? 'Titik pilihan pada peta' : MANUAL_ORIGIN_PRESETS[0].name
  );
  const [isPickingOnMap, setIsPickingOnMap] = useState<boolean>(false);
  const [locationBusy, setLocationBusy] = useState<boolean>(false);
  const [locationDeniedMessage, setLocationDeniedMessage] = useState<string | null>(
    null
  );

  const [mode, setMode] = useState<TravelMode>('driving');
  const [selectedPointId, setSelectedPointId] = useState<string>('');
  const [selectedVolcanoCode, setSelectedVolcanoCode] = useState<string>('auto');
  const [modalRoute, setModalRoute] = useState<SafeRouteResultItem | null>(null);
  const [autoResult, setAutoResult] = useState<AutomaticRouteSearchData | null>(null);
  const [autoLoading, setAutoLoading] = useState<boolean>(false);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [autoSearchedAtMs, setAutoSearchedAtMs] = useState<number | null>(null);
  const [magmaStatus, setMagmaStatus] = useState<VolcanoStatus | null>(null);
  const [magmaStatusFromLive, setMagmaStatusFromLive] = useState<boolean>(false);
  const [magmaStatusLoading, setMagmaStatusLoading] = useState<boolean>(false);
  const [magmaStatusError, setMagmaStatusError] = useState<string | null>(null);
  const [laharResult, setLaharResult] = useState<LaharCorridorResult | null>(null);

  const [mobileSheet, setMobileSheet] = useState<SheetTab>('routes');
  const [desktopTab, setDesktopTab] = useState<'routes' | 'points'>('routes');

  // SAR form states for adding a new evacuation point
  const [sarFormOpen, setSarFormOpen] = useState<boolean>(false);
  const [newPointName, setNewPointName] = useState<string>('');
  const [newPointAddress, setNewPointAddress] = useState<string>('');
  const [newPointLat, setNewPointLat] = useState<string>('-7.5150');
  const [newPointLng, setNewPointLng] = useState<string>('110.5100');
  const [newPointCapacity, setNewPointCapacity] = useState<string>('500');
  const [sarFormError, setSarFormError] = useState<string | null>(null);
  const [sarFormSuccess, setSarFormSuccess] = useState<string | null>(null);
  const [sarSubmitting, setSarSubmitting] = useState<boolean>(false);

  const [loadedZones, setLoadedZones] = useState<ZoneShape[]>(
    externalZones ?? []
  );
  const [zonesIsMock, setZonesIsMock] = useState<boolean>(true);
  const [zonesUpdatedAt, setZonesUpdatedAt] = useState<string | undefined>(
    undefined
  );

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!initialOrigin) return;
    setOrigin(initialOrigin);
    setOriginSourceLabel('Titik pilihan pada peta');
    setLocationDeniedMessage(null);
  }, [initialOrigin]);

  useEffect(() => {
    if (externalZones) {
      setLoadedZones(externalZones);
      return;
    }

    let active = true;
    async function loadZones() {
      const res = await fetchHazardZones(isOffline);
      if (!active) return;
      setLoadedZones(mapHazardZonesToZoneShapes(res.zones));
      setZonesIsMock(res.source === 'mock');
      setZonesUpdatedAt(res.zones[0]?.updatedAt);
    }

    void loadZones();
    return () => {
      active = false;
    };
  }, [externalZones, isOffline]);

  const fieldReportsHook = useFieldReports();
  const activeFieldReports = externalFieldReports ?? fieldReportsHook.reports;
  const fieldReportsMock = externalFieldReports ? false : fieldReportsHook.isMock;

  const pointsState = useEvacuationPoints({ isOffline, origin });

  const nearestVolcano = useMemo(
    () => findNearestVolcano(origin, volcanoes),
    [origin, volcanoes]
  );
  const activeVolcano = useMemo(() => {
    if (selectedVolcanoCode === 'auto') return nearestVolcano;
    return volcanoes.find((volcano) => volcano.code === selectedVolcanoCode) ?? nearestVolcano;
  }, [nearestVolcano, selectedVolcanoCode, volcanoes]);
  const activeVolcanoCode = activeVolcano?.code ?? 'MER';
  const krbZones = useMemo(
    () => getKrbZonesForVolcano(activeVolcanoCode),
    [activeVolcanoCode]
  );
  const hasOfficialKrb = krbZones.some((zone) => zone.level === 'BAHAYA');
  const laharZones = laharResult?.zones ?? [];

  const routeZones = useMemo(() => {
    if (activeVolcanoCode !== 'MER') return [...krbZones, ...laharZones];
    const extras = hasOfficialKrb
      ? loadedZones.filter(
          (zone) =>
            !(zone.level === 'BAHAYA' && zone.id.toLowerCase().includes('krb'))
        )
      : loadedZones;
    return [...krbZones, ...extras, ...laharZones];
  }, [activeVolcanoCode, hasOfficialKrb, krbZones, laharZones, loadedZones]);

  const displayZones = routeZones;
  const visiblePoints = useMemo(
    () => (activeVolcanoCode === 'MER' ? pointsState.points : []),
    [activeVolcanoCode, pointsState.points]
  );

  const routingState = useSafeRoutes({
    isOffline,
    externalZones: routeZones.length > 0 ? routeZones : undefined,
    externalFieldReports: activeFieldReports,
    externalIsSimulation: zonesIsMock || fieldReportsMock,
  });

  const curatedResult = activeVolcanoCode === 'MER' ? routingState.result : null;
  const routeResult =
    curatedResult && curatedResult.routes.length > 0
      ? curatedResult
      : autoResult ?? curatedResult;
  const isAutomaticResult = Boolean(autoResult && routeResult === autoResult);
  const visibleRoutes = routeResult?.routes ?? [];
  const routeLoading = autoLoading || (activeVolcanoCode === 'MER' && routingState.loading);
  const routeError =
    autoResult ? null : autoError ?? (activeVolcanoCode === 'MER' ? routingState.error : null);

  useEffect(() => {
    setAutoResult(null);
    setAutoError(null);
    setAutoSearchedAtMs(null);
  }, [origin.lat, origin.lng, mode, selectedVolcanoCode]);

  useEffect(() => {
    let isCurrent = true;
    setMagmaStatus(null);
    setMagmaStatusFromLive(false);
    setMagmaStatusLoading(true);
    setMagmaStatusError(null);

    void fetchVolcanoStatus(isOffline, activeVolcanoCode)
      .then(({ status, fromLiveApi }) => {
        if (!isCurrent) return;
        setMagmaStatus(status);
        setMagmaStatusFromLive(fromLiveApi);
      })
      .catch(() => {
        if (!isCurrent) return;
        setMagmaStatus(null);
        setMagmaStatusFromLive(false);
        setMagmaStatusError(
          'Status MAGMA tidak tersedia. Rute tetap memakai KRB resmi BIG.'
        );
      })
      .finally(() => {
        if (isCurrent) setMagmaStatusLoading(false);
      });

    return () => {
      isCurrent = false;
    };
  }, [activeVolcanoCode, isOffline]);

  useEffect(() => {
    let isCurrent = true;
    setLaharResult(null);

    if (!activeVolcano) {
      setLaharResult({
        zones: [],
        source: 'unavailable',
        updatedAt: null,
        waterwayCount: 0,
        isApproximate: true,
        error: 'Gunung acuan belum tersedia. Alur lahar tidak dapat dimuat.',
      });
      return () => {
        isCurrent = false;
      };
    }

    if (activeVolcanoCode === 'MER') {
      setLaharResult({
        zones: [],
        source: 'manual',
        updatedAt: null,
        waterwayCount: 0,
        isApproximate: false,
      });
      return () => {
        isCurrent = false;
      };
    }

    void fetchLaharCorridorsForVolcano({
      volcano: activeVolcano,
      krbZones,
      isOffline,
    })
      .then((result) => {
        if (isCurrent) setLaharResult(result);
      })
      .catch(() => {
        if (!isCurrent) return;
        setLaharResult({
          zones: [],
          source: 'unavailable',
          updatedAt: null,
          waterwayCount: 0,
          isApproximate: true,
          error:
            'Gagal memuat alur lahar OSM. Gunakan peta KRB resmi PVMBG dan ikuti arahan petugas.',
        });
      });

    return () => {
      isCurrent = false;
    };
  }, [activeVolcano, activeVolcanoCode, isOffline, krbZones]);

  const magmaStatusLabel =
    magmaStatus?.alertLevel ?? activeVolcano?.alertLevel ?? 'Belum tersedia';
  const magmaStatusUpdatedAt = magmaStatus?.updatedAt ?? activeVolcano?.updatedAt;
  const magmaStatusSimulated = Boolean(magmaStatus && !magmaStatusFromLive);
  const routeSourceLabel = `KRB BIG + MAGMA (${magmaStatusLabel})${
    activeVolcanoCode !== 'MER' && laharZones.length > 0
      ? ' + alur lahar OSM (perkiraan)'
      : ''
  }`;

  const handleRequestGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocationDeniedMessage(
        'Perangkat tidak mendukung GPS. Pilih titik asal manual atau ketuk peta.'
      );
      return;
    }

    setLocationBusy(true);
    setLocationDeniedMessage(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!mountedRef.current) return;
        setOrigin({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setOriginSourceLabel('GPS Perangkat');
        setIsPickingOnMap(false);
        setLocationBusy(false);
      },
      () => {
        if (!mountedRef.current) return;
        setLocationBusy(false);
        setLocationDeniedMessage(
          'Izin lokasi ditolak atau sinyal GPS lemah. Pilih titik manual atau pilih di peta.'
        );
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  }, []);

  const handleSelectManualPreset = useCallback((presetId: string) => {
    setSelectedPresetId(presetId);
    const preset = MANUAL_ORIGIN_PRESETS.find((item) => item.id === presetId);
    if (preset) {
      setOrigin(preset.location);
      setOriginSourceLabel(preset.name);
      setIsPickingOnMap(false);
      setLocationDeniedMessage(null);
    }
  }, []);

  const handleMapPick = useCallback(
    (coords: LatLng) => {
      if (!isPickingOnMap) return;
      setOrigin({
        lat: Number(coords.lat.toFixed(6)),
        lng: Number(coords.lng.toFixed(6)),
      });
      setOriginSourceLabel('Titik pilihan pada peta');
      setIsPickingOnMap(false);
      setLocationDeniedMessage(null);
    },
    [isPickingOnMap]
  );

  const handleSearchRoutes = useCallback(async () => {
    if (!activeVolcano) {
      setAutoError(
        'Daftar gunung belum tersedia. Pilih titik asal atau muat ulang data MAGMA.'
      );
      return;
    }

    setAutoError(null);

    if (activeVolcanoCode === 'MER') {
      const curated = await routingState.search({
        origin,
        mode,
        evacuationPointId: selectedPointId || undefined,
      });
      if (curated && curated.routes.length > 0) {
        setAutoResult(null);
        setAutoSearchedAtMs(null);
        return;
      }
    }

    setAutoLoading(true);
    try {
      const now = new Date();
      const limited: BlockingReport[] = activeFieldReports
        .filter(
          (report) =>
            report.status === 'LIMITED' &&
            !report.resolvedAt &&
            new Date(report.validUntil).getTime() > now.getTime()
        )
        .map((report) => ({
          id: report.id,
          location: { lat: report.lat, lng: report.lng },
          radiusM: report.radiusM,
        }));

      const data = await searchAutomaticRoutes({
        origin,
        volcano: activeVolcano,
        mode,
        zones: routeZones,
        blocked: getBlockingReports(activeFieldReports, now),
        limited,
        now,
      });
      setAutoResult(data);
      setAutoSearchedAtMs(Date.now());
    } catch (err) {
      setAutoResult(null);
      setAutoSearchedAtMs(null);
      setAutoError(
        err instanceof Error
          ? err.message
          : 'Gagal menghitung rute otomatis. Coba lagi atau hubungi petugas.'
      );
    } finally {
      setAutoLoading(false);
    }
  }, [
    activeFieldReports,
    activeVolcano,
    activeVolcanoCode,
    mode,
    origin,
    routeZones,
    routingState,
    selectedPointId,
  ]);

  const handleCreatePointSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setSarFormError(null);
      setSarFormSuccess(null);

      if (isOffline) {
        setSarFormError('Penambahan titik evakuasi dinonaktifkan saat offline.');
        return;
      }

      setSarSubmitting(true);
      try {
        const capNum = newPointCapacity.trim()
          ? Number(newPointCapacity.trim())
          : undefined;
        await pointsState.addPoint({
          name: newPointName,
          address: newPointAddress,
          lat: Number(newPointLat),
          lng: Number(newPointLng),
          capacity: capNum,
        });
        setNewPointName('');
        setNewPointAddress('');
        setSarFormSuccess('Titik evakuasi berhasil ditambahkan.');
      } catch (err) {
        setSarFormError(
          err instanceof Error
            ? err.message
            : 'Gagal menambahkan titik evakuasi.'
        );
      } finally {
        setSarSubmitting(false);
      }
    },
    [
      isOffline,
      newPointName,
      newPointAddress,
      newPointLat,
      newPointLng,
      newPointCapacity,
      pointsState,
    ]
  );

  const isSimulationData = useMemo(() => {
    if (activeVolcanoCode !== 'MER') return false;
    return Boolean(
      pointsState.isSimulationData ||
        routingState.result?.isSimulationData ||
        zonesIsMock ||
        fieldReportsMock
    );
  }, [
    activeVolcanoCode,
    pointsState.isSimulationData,
    routingState.result?.isSimulationData,
    zonesIsMock,
    fieldReportsMock,
  ]);

  const mapRoutes: MapRouteShape[] = useMemo(
    () =>
      visibleRoutes.map((route) => ({
        id: route.id,
        name: route.name,
        safetyStatus:
          route.isAutomatic || route.warnings.length > 0 ? 'WASPADA' : 'AMAN',
        geometry: route.path,
      })),
    [visibleRoutes]
  );

  const mapMarkers: MapMarker[] = useMemo(() => {
    const markers: MapMarker[] = [
      {
        id: 'evac-origin-marker',
        title: 'Titik Asal Anda',
        subtitle: originSourceLabel,
        kind: 'origin',
        location: origin,
        statusLabel: 'Asal',
      },
    ];

    for (const pt of visiblePoints) {
      markers.push({
        id: pt.id,
        title: pt.name,
        subtitle: pt.address,
        kind: 'destination',
        location: { lat: pt.lat, lng: pt.lng },
        statusLabel: pt.name,
      });
    }

    const nowMs = Date.now();
    for (const report of activeFieldReports) {
      if (
        report.status !== 'BLOCKED' ||
        report.resolvedAt ||
        new Date(report.validUntil).getTime() <= nowMs
      ) {
        continue;
      }
      markers.push({
        id: report.id,
        title: 'Terblokir',
        subtitle: report.note,
        kind: 'blocked_report',
        location: { lat: report.lat, lng: report.lng },
        isBlocking: true,
        statusLabel: 'Terblokir',
      });
    }

    return markers;
  }, [origin, originSourceLabel, visiblePoints, activeFieldReports]);

  const controlsAndRoutesContent = (
    <div className="space-y-4">
      <div className="space-y-2">
        <label
          htmlFor="volcano-select"
          className="block text-[14px] text-ink-muted"
        >
          Gunung acuan
        </label>
        <select
          id="volcano-select"
          value={selectedVolcanoCode}
          onChange={(event) => {
            setSelectedVolcanoCode(event.target.value);
            setSelectedPointId('');
          }}
          className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-ivory px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
        >
          <option value="auto">
            Otomatis - {nearestVolcano?.name ?? 'pilih gunung'}
          </option>
          {volcanoes.map((volcano) => (
            <option key={volcano.code} value={volcano.code}>
              {volcano.name} ({volcano.code})
            </option>
          ))}
        </select>
        <p className="text-[14px] text-ink-muted">
          {activeVolcano ? (
            <>
              Gunung acuan: <span className="text-ink-primary">{activeVolcano.name}</span>
              {' '}- KRB resmi {hasOfficialKrb ? 'tersedia' : 'belum tersedia'}.
            </>
          ) : (
            'Daftar gunung belum tersedia.'
          )}
        </p>
        <div className="rounded-md border border-cmd-steel bg-cmd-ivory p-2.5 text-[14px] text-ink-primary">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">Status MAGMA</span>
            <span className="font-mono text-ink-primary">
              {magmaStatusLoading ? 'Memuat...' : magmaStatusLabel}
            </span>
          </div>
          <p className="mt-1 text-[13px] text-ink-muted">
            {magmaStatus?.source ?? 'MAGMA Indonesia (PVMBG/ESDM)'}
            {magmaStatusUpdatedAt
              ? ` - ${formatDateTimeWib(magmaStatusUpdatedAt)} WIB`
              : ''}
            {magmaStatusSimulated ? ' - data simulasi' : ''}
          </p>
          {magmaStatus?.recommendation ? (
            <p className="mt-1 text-[13px] text-ink-primary">
              Rekomendasi resmi: {magmaStatus.recommendation}
            </p>
          ) : null}
          {magmaStatusError ? (
            <p className="mt-1 text-[13px] text-hazard-red">{magmaStatusError}</p>
          ) : null}
        </div>
        {activeVolcanoCode !== 'MER' ? (
          <div className="space-y-2">
            <p className="rounded-md border border-hazard-yellow bg-cmd-ivory p-2 text-[14px] text-ink-primary">
              Rute gunung ini dihitung otomatis dari OpenStreetMap/OSRM dan belum
              diverifikasi petugas. Gunakan hanya sebagai panduan awal.
            </p>
            <div className="rounded-md border border-cmd-steel bg-cmd-ivory p-2.5 text-[14px] text-ink-primary">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold">Alur Lahar (OSM)</span>
                <span className="font-mono text-[13px] text-ink-muted">
                  {laharResult === null
                    ? 'Memuat...'
                    : laharZones.length > 0
                      ? `${laharResult.waterwayCount} alur sungai`
                      : 'Tidak tersedia'}
                </span>
              </div>
              <p className="mt-1 text-[13px] text-ink-muted">
                Sumber: {LAHAR_CORRIDOR_SOURCE}
                {laharResult?.updatedAt
                  ? ` - ${formatDateTimeWib(laharResult.updatedAt)} WIB`
                  : ''}
                {laharResult?.source === 'cache' ? ' - cache offline' : ''}
              </p>
              {laharResult?.error ? (
                <p className="mt-1 text-[13px] text-hazard-red">{laharResult.error}</p>
              ) : (
                <p className="mt-1 text-[13px] text-ink-muted">
                  {LAHAR_CORRIDOR_DISCLAIMER}
                </p>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {isOffline ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-md border border-dashed border-cmd-steel bg-cmd-ivory p-3 text-[14px] text-ink-primary"
        >
          <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-cmd-navy" aria-hidden="true" />
          <p>
            Pencarian rute dinonaktifkan saat offline. Jangan gunakan hasil rute
            lama sebagai rute aman.
          </p>
        </div>
      ) : null}

      <div className="space-y-2">
        <h2 className="text-[20px] font-bold text-ink-primary">Titik Asal</h2>
        <p className="text-[14px] text-ink-muted">
          Lokasi aktif: <span className="text-ink-primary">{originSourceLabel}</span>{' '}
          <span className="font-mono">
            ({origin.lat.toFixed(5)}, {origin.lng.toFixed(5)})
          </span>
        </p>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={handleRequestGps}
            disabled={locationBusy}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md border border-cmd-steel bg-cmd-ivory px-4 text-[16px] font-bold text-ink-primary transition-opacity duration-150 hover:opacity-90 disabled:opacity-60 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
          >
            <Compass className="h-5 w-5 text-cmd-navy" aria-hidden="true" />
            <span>
              {locationBusy ? 'Mengambil lokasi GPS...' : 'Gunakan Lokasi Saat Ini'}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={isPickingOnMap}
            onClick={() => {
              if (onSelectOriginOnMap) {
                onSelectOriginOnMap();
              } else {
                setIsPickingOnMap((prev) => !prev);
                setMobileSheet('closed');
              }
            }}
            className={`inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md border px-4 text-[16px] font-bold transition-opacity duration-150 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy ${
              isPickingOnMap
                ? 'border-cmd-navy bg-cmd-cyan text-ink-primary'
                : 'border-cmd-steel bg-cmd-ivory text-ink-primary hover:opacity-90'
            }`}
          >
            <MapPin className="h-5 w-5 text-cmd-navy" aria-hidden="true" />
            <span>
              {isPickingOnMap ? 'Ketuk Lokasi pada Peta...' : 'Pilih Titik di Peta'}
            </span>
          </button>
        </div>

        {locationDeniedMessage ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-hazard-yellow bg-cmd-ivory p-3 text-[14px] text-ink-primary"
          >
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-hazard-yellow"
              aria-hidden="true"
            />
            <p>{locationDeniedMessage}</p>
          </div>
        ) : null}

        {activeVolcanoCode === 'MER' ? (
          <div>
            <label
              htmlFor="manual-origin-select"
              className="mb-1 block text-[14px] text-ink-muted"
            >
              Atau pilih titik asal manual
            </label>
            <select
              id="manual-origin-select"
              value={selectedPresetId}
              onChange={(event) => handleSelectManualPreset(event.target.value)}
              className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-ivory px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
            >
              {MANUAL_ORIGIN_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="text-[14px] text-ink-muted">
            Untuk gunung selain Merapi, gunakan GPS perangkat atau pilih titik
            asal langsung pada peta.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <span className="block text-[14px] text-ink-muted">Moda Perjalanan</span>
        <div
          className="grid grid-cols-2 gap-2"
          role="group"
          aria-label="Pilih moda perjalanan"
        >
          <button
            type="button"
            aria-pressed={mode === 'driving'}
            onClick={() => setMode('driving')}
            className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md border px-3 text-[16px] font-bold transition-opacity duration-150 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy ${
              mode === 'driving'
                ? 'border-cmd-navy bg-cmd-navy text-cmd-ivory'
                : 'border-cmd-steel bg-cmd-ivory text-ink-primary hover:opacity-90'
            }`}
          >
            <Car className="h-5 w-5" aria-hidden="true" />
            <span>Kendaraan</span>
          </button>
          <button
            type="button"
            aria-pressed={mode === 'walking'}
            onClick={() => setMode('walking')}
            className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md border px-3 text-[16px] font-bold transition-opacity duration-150 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy ${
              mode === 'walking'
                ? 'border-cmd-navy bg-cmd-navy text-cmd-ivory'
                : 'border-cmd-steel bg-cmd-ivory text-ink-primary hover:opacity-90'
            }`}
          >
            <Footprints className="h-5 w-5" aria-hidden="true" />
            <span>Jalan Kaki</span>
          </button>
        </div>
      </div>

      {activeVolcanoCode === 'MER' ? (
        <div>
          <label
            htmlFor="destination-point-select"
            className="mb-1 block text-[14px] text-ink-muted"
          >
            Tujuan Evakuasi (opsional)
          </label>
          <select
            id="destination-point-select"
            value={selectedPointId}
            onChange={(event) => setSelectedPointId(event.target.value)}
            className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-ivory px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
          >
            <option value="">Semua Posko / TEA Terdekat</option>
            {visiblePoints.map((point) => (
              <option key={point.id} value={point.id}>
                {point.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="text-[14px] text-ink-muted">
          Tujuan: titik otomatis di luar KRB III, mengarah menjauhi puncak.
        </p>
      )}

      <button
        type="button"
        disabled={isOffline || routeLoading}
        onClick={() => void handleSearchRoutes()}
        className={`inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md px-4 text-[16px] font-bold transition-opacity duration-150 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy ${
          isOffline
            ? 'cursor-not-allowed border border-dashed border-cmd-steel bg-cmd-ivory text-ink-muted opacity-70'
            : 'bg-cmd-navy text-cmd-ivory hover:opacity-90 disabled:opacity-60'
        }`}
      >
        <Navigation className="h-5 w-5" aria-hidden="true" />
        <span>
          {routeLoading ? 'Mengevaluasi Rute...' : 'Cari Rute Evakuasi'}
        </span>
      </button>

      {/* Hasil pencarian rute aman */}
      <section
        aria-label="Hasil pencarian rute aman"
        className="space-y-3 border-t border-cmd-steel pt-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[20px] font-bold text-ink-primary">
            {isAutomaticResult ? 'Rute Otomatis' : 'Rute Terverifikasi'}
          </h2>
          {routeResult ? (
            <span className="text-[14px] text-ink-muted">
              {isAutomaticResult
                ? `Sumber: ${routeSourceLabel}, dihitung `
                : `Sumber: ${routeSourceLabel}, diperbarui `}
              {formatDateTimeWib(
                routeResult.zonesUpdatedAt ?? routeResult.reportsUpdatedAt
              )}
            </span>
          ) : null}
        </div>

        {isAutomaticResult ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-md border border-hazard-yellow bg-cmd-ivory p-3 text-[14px] text-ink-primary"
          >
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-hazard-yellow"
              aria-hidden="true"
            />
            <p>
              Rute otomatis dari OpenStreetMap/OSRM, belum diverifikasi petugas.
              Gunakan sebagai panduan awal dan tetap ikuti arahan BPBD/PVMBG.
            </p>
          </div>
        ) : null}

        {routeResult?.originInDanger ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border-2 border-hazard-red bg-cmd-ivory p-3 text-[16px] font-bold text-hazard-red"
          >
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <span>Anda berada di Zona Bahaya</span>
          </div>
        ) : null}

        {routeLoading ? (
          <p className="py-3 text-[16px] text-ink-muted">
            Memeriksa zona bahaya dan laporan lapangan...
          </p>
        ) : routeError ? (
          <div
            role="alert"
            className="space-y-3 rounded-md border border-hazard-red bg-cmd-ivory p-3 text-ink-primary"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-hazard-red"
                aria-hidden="true"
              />
              <p className="text-[16px]">{routeError}</p>
            </div>
            {!isOffline ? (
              <button
                type="button"
                onClick={() => void handleSearchRoutes()}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-md border border-cmd-steel bg-cmd-well px-4 text-[16px] font-bold text-ink-primary transition-opacity duration-150 hover:opacity-90 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Coba lagi</span>
              </button>
            ) : null}
          </div>
        ) : !routeResult ? (
          <p className="py-2 text-[14px] text-ink-muted">
            Pilih titik asal dan moda perjalanan, lalu tekan Cari Rute Evakuasi.
          </p>
        ) : visibleRoutes.length === 0 ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-md border-2 border-hazard-red bg-cmd-ivory p-3 text-[16px] text-ink-primary"
          >
            <ShieldAlert
              className="mt-0.5 h-5 w-5 shrink-0 text-hazard-red"
              aria-hidden="true"
            />
            <p>
              {isAutomaticResult
                ? 'Tidak ada rute otomatis yang aman dari KRB III. Hubungi petugas atau 112.'
                : 'Tidak ada rute terverifikasi. Hubungi petugas atau 112.'}
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {visibleRoutes.map((route) => {
              const hasWarning = route.warnings.length > 0;
              const isAuto = Boolean(route.isAutomatic);
              return (
                <li
                  key={route.id}
                  className={`rounded-lg border-2 bg-cmd-ivory p-3 ${
                    hasWarning || isAuto
                      ? 'border-hazard-yellow'
                      : 'border-safe-emerald'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-[16px] font-bold text-ink-primary">
                        {route.name}
                      </h3>
                      <p className="mt-1 text-[14px] text-ink-muted">
                        Tujuan: {route.destination.name}
                      </p>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[14px] text-ink-primary ${
                        hasWarning || isAuto
                          ? 'border-hazard-yellow bg-cmd-well'
                          : 'border-safe-emerald bg-cmd-well'
                      }`}
                    >
                      {hasWarning || isAuto ? (
                        <AlertTriangle
                          className={`h-4 w-4 ${
                            hasWarning ? 'text-hazard-yellow' : 'text-cmd-navy'
                          }`}
                          aria-hidden="true"
                        />
                      ) : (
                        <ShieldCheck
                          className="h-4 w-4 text-safe-emerald"
                          aria-hidden="true"
                        />
                      )}
                      <span>
                        {hasWarning ? 'RAWAN / TERBATAS' : isAuto ? 'OTOMATIS' : 'AMAN'}
                      </span>
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[14px] text-ink-muted">
                    <span>
                      Jarak:{' '}
                      <span className="font-mono text-ink-primary">
                        {formatDistanceLabel(route.totalDistanceM)}
                      </span>
                    </span>
                    <span>
                      {isAuto ? 'Dihitung' : 'Verifikasi'}:{' '}
                      {formatDateTimeWib(route.verifiedAt)} WIB
                    </span>
                  </div>

                  {hasWarning ? (
                    <p className="mt-2 text-[14px] text-ink-primary">
                      Peringatan: {route.warnings.join(', ')}
                    </p>
                  ) : null}

                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => setModalRoute(route)}
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md bg-cmd-navy px-4 text-[16px] font-bold text-cmd-ivory transition-opacity duration-150 hover:opacity-90 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
                    >
                      <Navigation className="h-5 w-5" aria-hidden="true" />
                      <span>Navigasi via Google Maps</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );

  const evacuationPointsContent = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[20px] font-bold text-ink-primary">
          Titik Evakuasi Aktif
        </h2>
        {pointsState.staleNotice ? (
          <span className="text-[14px] text-ink-muted">
            {pointsState.staleNotice}
          </span>
        ) : pointsState.updatedAt ? (
          <span className="text-[14px] text-ink-muted">
            Sumber: Kurasi SAR ({formatDateTimeWib(pointsState.updatedAt)} WIB)
          </span>
        ) : null}
      </div>

      {isSar ? (
        <div className="rounded-lg border border-cmd-steel bg-cmd-ivory p-3">
          <button
            type="button"
            aria-expanded={sarFormOpen}
            onClick={() => setSarFormOpen((prev) => !prev)}
            className="inline-flex min-h-[48px] w-full items-center justify-between gap-2 rounded-md px-2 text-[16px] font-bold text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
          >
            <span className="inline-flex items-center gap-2">
              <Plus className="h-5 w-5 text-cmd-navy" aria-hidden="true" />
              <span>Tambah Titik Evakuasi (SAR)</span>
            </span>
            {sarFormOpen ? (
              <ChevronUp className="h-5 w-5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-5 w-5" aria-hidden="true" />
            )}
          </button>

          {sarFormOpen ? (
            <form
              onSubmit={(event) => void handleCreatePointSubmit(event)}
              className="mt-3 space-y-3 border-t border-cmd-steel pt-3"
            >
              {sarFormError ? (
                <div
                  role="alert"
                  className="rounded-md border border-hazard-red bg-cmd-well p-2.5 text-[14px] text-hazard-red"
                >
                  {sarFormError}
                </div>
              ) : null}
              {sarFormSuccess ? (
                <div
                  role="status"
                  className="rounded-md border border-safe-emerald bg-cmd-well p-2.5 text-[14px] text-ink-primary"
                >
                  {sarFormSuccess}
                </div>
              ) : null}

              <div>
                <label htmlFor="sar-point-name" className="mb-1 block text-[14px] text-ink-muted">
                  Nama Posko / TEA
                </label>
                <input
                  id="sar-point-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={newPointName}
                  onChange={(e) => setNewPointName(e.target.value)}
                  placeholder="Posko Darurat Sektor Timur"
                  className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-well px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
                />
              </div>

              <div>
                <label htmlFor="sar-point-address" className="mb-1 block text-[14px] text-ink-muted">
                  Alamat
                </label>
                <input
                  id="sar-point-address"
                  type="text"
                  required
                  minLength={3}
                  maxLength={240}
                  value={newPointAddress}
                  onChange={(e) => setNewPointAddress(e.target.value)}
                  placeholder="Kecamatan Cepogo, Boyolali"
                  className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-well px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="sar-point-lat" className="mb-1 block text-[14px] text-ink-muted">
                    Latitude
                  </label>
                  <input
                    id="sar-point-lat"
                    type="number"
                    step="any"
                    required
                    value={newPointLat}
                    onChange={(e) => setNewPointLat(e.target.value)}
                    className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-well px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
                  />
                </div>
                <div>
                  <label htmlFor="sar-point-lng" className="mb-1 block text-[14px] text-ink-muted">
                    Longitude
                  </label>
                  <input
                    id="sar-point-lng"
                    type="number"
                    step="any"
                    required
                    value={newPointLng}
                    onChange={(e) => setNewPointLng(e.target.value)}
                    className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-well px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="sar-point-capacity" className="mb-1 block text-[14px] text-ink-muted">
                  Kapasitas (jiwa, opsional)
                </label>
                <input
                  id="sar-point-capacity"
                  type="number"
                  min={1}
                  value={newPointCapacity}
                  onChange={(e) => setNewPointCapacity(e.target.value)}
                  className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-well px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
                />
              </div>

              <button
                type="submit"
                disabled={sarSubmitting || isOffline}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md bg-cmd-navy px-4 text-[16px] font-bold text-cmd-ivory transition-opacity duration-150 hover:opacity-90 disabled:opacity-60 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
              >
                <span>
                  {sarSubmitting ? 'Menyimpan...' : 'Simpan Titik Evakuasi'}
                </span>
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      {activeVolcanoCode !== 'MER' ? (
        <div
          role="status"
          className="rounded-md border border-hazard-yellow bg-cmd-ivory p-3 text-[14px] text-ink-primary"
        >
          <p>
            Titik evakuasi terverifikasi petugas baru tersedia untuk Merapi.
            Untuk {activeVolcano?.name ?? 'gunung ini'}, gunakan rute otomatis
            ke luar KRB III dan ikuti arahan BPBD/PVMBG setempat.
          </p>
        </div>
      ) : pointsState.loading ? (
        <p className="py-4 text-[16px] text-ink-muted">
          Memuat daftar titik evakuasi...
        </p>
      ) : pointsState.error ? (
        <div
          role="alert"
          className="space-y-3 rounded-md border border-hazard-red bg-cmd-ivory p-4"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-hazard-red"
              aria-hidden="true"
            />
            <p className="text-[16px] text-ink-primary">{pointsState.error}</p>
          </div>
          <button
            type="button"
            onClick={() => void pointsState.retry()}
            className="inline-flex min-h-[48px] items-center gap-2 rounded-md border border-cmd-steel bg-cmd-well px-4 text-[16px] font-bold text-ink-primary transition-opacity duration-150 hover:opacity-90 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Coba lagi</span>
          </button>
        </div>
      ) : visiblePoints.length === 0 ? (
        <p className="py-2 text-[16px] text-ink-muted">
          Belum ada titik evakuasi aktif yang tersedia.
        </p>
      ) : (
        <ul className="space-y-3">
          {visiblePoints.map((point) => (
            <li
              key={point.id}
              className="rounded-lg border border-cmd-steel bg-cmd-ivory p-3"
            >
              <h3 className="text-[16px] font-bold text-ink-primary">
                {point.name}
              </h3>
              <p className="mt-1 text-[14px] text-ink-muted">{point.address}</p>
              <div className="mt-2 flex flex-wrap gap-3 text-[14px] text-ink-muted">
                {point.distanceM !== undefined ? (
                  <span>
                    Jarak:{' '}
                    <span className="font-mono text-ink-primary">
                      {formatDistanceLabel(point.distanceM)}
                    </span>
                  </span>
                ) : null}
                {point.capacity !== null ? (
                  <span>
                    Kapasitas:{' '}
                    <span className="font-mono text-ink-primary">
                      {point.capacity} jiwa
                    </span>
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-cmd-ivory text-ink-primary lg:flex-row">
      {/* Panel Kiri Desktop (400px pada lg+) */}
      <aside
        aria-label="Panel evakuasi aman"
        className="hidden h-full w-[400px] shrink-0 flex-col border-r border-cmd-steel bg-cmd-well lg:flex"
      >
        <header className="border-b border-cmd-steel p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-[24px] font-bold text-ink-primary">
              Evakuasi Aman
            </h1>
          </div>
          <p className="mt-2 text-[14px] text-ink-muted">
            Pandu bukan kanal peringatan resmi. Ikuti arahan BPBD, PVMBG, dan
            petugas setempat.
          </p>

          <div
            role="tablist"
            aria-label="Bagian evakuasi"
            className="relative mt-3 grid grid-cols-2 rounded-xl border border-cmd-steel bg-cmd-well p-1"
          >
            <span
              aria-hidden="true"
              style={{
                transform: `translateX(${desktopTab === 'points' ? '100%' : '0%'})`,
              }}
              className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-cmd-navy transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            />
            <button
              type="button"
              role="tab"
              aria-selected={desktopTab === 'routes'}
              onClick={() => setDesktopTab('routes')}
              className={`relative z-10 min-h-[48px] rounded-lg px-3 text-[16px] font-bold transition-colors duration-200 active:scale-95 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy ${
                desktopTab === 'routes'
                  ? 'text-cmd-ivory'
                  : 'text-ink-primary hover:text-cmd-navy'
              }`}
            >
              Rute Aman
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={desktopTab === 'points'}
              onClick={() => setDesktopTab('points')}
              className={`relative z-10 min-h-[48px] rounded-lg px-3 text-[16px] font-bold transition-colors duration-200 active:scale-95 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy ${
                desktopTab === 'points'
                  ? 'text-cmd-ivory'
                  : 'text-ink-primary hover:text-cmd-navy'
              }`}
            >
              Titik Evakuasi ({visiblePoints.length})
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto tactical-scroll p-4">
          {desktopTab === 'routes'
            ? controlsAndRoutesContent
            : evacuationPointsContent}
        </div>
      </aside>

      {/* Peta Penuh (Desktop & Mobile Background) */}
      <div className="relative flex-1 min-h-0 w-full">
        <MapView
          zones={displayZones}
          routes={mapRoutes}
          markers={mapMarkers}
          onPick={isPickingOnMap ? handleMapPick : undefined}
          isSimulated={isSimulationData}
          sourceLabel={
            isAutomaticResult
              ? 'KRB BIG + OSRM (otomatis, belum terverifikasi)'
              : isSimulationData
                ? 'Data simulasi'
                : activeVolcanoCode === 'MER'
                  ? 'MAGMA Indonesia dan Petugas SAR'
                  : 'KRB BIG dan data MAGMA Indonesia'
          }
          updatedAt={
            isAutomaticResult
              ? routeResult?.zonesUpdatedAt ?? zonesUpdatedAt
              : zonesUpdatedAt
          }
          className="h-full w-full"
        />

        {isPickingOnMap ? (
          <div
            role="status"
            className="absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-md border-2 border-cmd-navy bg-cmd-ivory px-3 py-2 text-[14px] text-ink-primary"
          >
            Ketuk lokasi pada peta untuk menetapkan titik asal
          </div>
        ) : null}

        {/* Mobile Floating Popup (< lg, 375 px) dengan 2 tab di dalamnya */}
        <div className="lg:hidden pointer-events-none absolute inset-x-3 bottom-[76px] z-20 flex flex-col items-end gap-2">
          {mobileSheet !== 'closed' ? (
            <section
              aria-label="Detail evakuasi mobile"
              className="pointer-events-auto w-full max-h-[62vh] flex flex-col rounded-2xl border border-cmd-steel bg-cmd-well overflow-hidden animate-sheet-slide"
            >
              <div className="p-3 border-b border-cmd-steel bg-cmd-ivory space-y-2.5 shrink-0">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h1 className="text-[18px] font-bold text-ink-primary leading-tight">
                      Evakuasi Aman
                    </h1>
                    <p className="mt-1 text-[13px] text-ink-muted leading-snug">
                      Pandu bukan kanal peringatan resmi. Ikuti arahan BPBD, PVMBG, dan
                      petugas setempat.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileSheet('closed')}
                    aria-label="Tutup panel evakuasi"
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-cmd-steel bg-cmd-well text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy transition-all duration-200 ease-out"
                  >
                    <ChevronDown className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>

                {/* 2 Tab di dalam popup dengan liquid indicator */}
                <div
                  role="tablist"
                  aria-label="Tab evakuasi mobile"
                  className="relative grid grid-cols-2 rounded-xl border border-cmd-steel bg-cmd-well p-1"
                >
                  <span
                    aria-hidden="true"
                    style={{
                      transform: `translateX(${mobileSheet === 'points' ? '100%' : '0%'})`,
                    }}
                    className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-cmd-navy transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                  />
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mobileSheet === 'routes'}
                    onClick={() => setMobileSheet('routes')}
                    className={`relative z-10 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-3 text-[14px] font-bold transition-colors duration-200 active:scale-95 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy ${
                      mobileSheet === 'routes'
                        ? 'text-cmd-ivory'
                        : 'text-ink-primary hover:text-cmd-navy'
                    }`}
                  >
                    <Navigation className="h-4 w-4" aria-hidden="true" />
                    <span>Rute Aman</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mobileSheet === 'points'}
                    onClick={() => setMobileSheet('points')}
                    className={`relative z-10 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-3 text-[14px] font-bold transition-colors duration-200 active:scale-95 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy ${
                      mobileSheet === 'points'
                        ? 'text-cmd-ivory'
                        : 'text-ink-primary hover:text-cmd-navy'
                    }`}
                  >
                    <MapPin className="h-4 w-4" aria-hidden="true" />
                    <span>Titik ({visiblePoints.length})</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto tactical-scroll p-3">
                {mobileSheet === 'routes'
                  ? controlsAndRoutesContent
                  : evacuationPointsContent}
              </div>
            </section>
          ) : (
            <button
              type="button"
              onClick={() => setMobileSheet('routes')}
              className="pointer-events-auto inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-cmd-navy bg-cmd-navy px-4 text-[14px] font-bold text-cmd-ivory transition-all duration-200 ease-out focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
            >
              <Navigation className="h-4 w-4" aria-hidden="true" />
              <span>Panel Evakuasi</span>
            </button>
          )}
        </div>
      </div>

      <GoogleMapsModal
        isOpen={modalRoute !== null}
        route={modalRoute}
        searchedAtMs={
          modalRoute?.isAutomatic ? autoSearchedAtMs : routingState.searchedAtMs
        }
        isOffline={isOffline}
        isSimulationData={isSimulationData}
        onClose={() => setModalRoute(null)}
        onRefreshSearch={() => {
          setModalRoute(null);
          void handleSearchRoutes();
        }}
      />
    </div>
  );
}
