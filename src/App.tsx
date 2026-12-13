import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Compass,
  Map as MapIcon,
  Navigation,
  Radio,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react';
import * as turf from '@turf/turf';
import { LeftControlPanel, type TrackedUserItem } from './components/LeftControlPanel';
import { OneTapReportModal } from './components/OneTapReportModal';
import { TacticalMap } from './components/TacticalMap';
import { Modal } from './components/ui';
import { AuthPanel, useAuth } from './features/auth';
import { getPendingSyncItems } from './db/offlineDb';
import {
  DEFAULT_VOLCANO_STATUS,
  fetchRoadReports,
  fetchVolcanoStatus,
  fetchVolcanoSummaryList,
  flushOfflineSyncQueue,
  submitRoadReport,
  TACTICAL_POINTS,
} from './services/magmaService';
import { calculateDynamicSafeRoute, loadLastCachedRoute } from './services/routingService';
import type {
  EvacuationRouteResult,
  HazardZoneRecord,
  LayerVisibility,
  ObstaclePreset,
  RoadReport,
  SarVehicleProfile,
  TacticalPoint,
  VolcanoStatus,
  VolcanoSummary,
} from './types/tactical';
import { useFieldReports, ReportsPanel, CreateReportModal } from './features/field-reports';
import { EvacuationPage } from './features/evacuation';
import {
  ALL_INDONESIA_VOLCANOES,
  buildPoskosForVolcano,
  buildRouteToSafePosko,
  buildZonesForVolcano,
  getVolcanoByCode,
  toVolcanoStatus,
} from './services/volcanoAtlas';

function formatDateTimeWib(date: Date): string {
  const datePart = date.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
  const timePart = date.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });
  return `${datePart}, ${timePart} WIB`;
}

export function App() {
  // Status koneksi nyata
  const [browserOnline, setBrowserOnline] = useState<boolean>(() => navigator.onLine);
  const isOffline = !browserOnline;

  // Tanggal & Jam WIB real-time
  const [dateTimeWib, setDateTimeWib] = useState<string>(() => formatDateTimeWib(new Date()));

  // Data domain utama
  const [selectedVolcanoCode, setSelectedVolcanoCode] = useState<string>('MER');
  const [volcanoStatus, setVolcanoStatus] = useState<VolcanoStatus>(DEFAULT_VOLCANO_STATUS);
  const [volcanoList, setVolcanoList] = useState<VolcanoSummary[]>([]);
  const [volcanoListSimulated, setVolcanoListSimulated] = useState<boolean>(true);
  const [hazardZones, setHazardZones] = useState<HazardZoneRecord[]>(() =>
    buildZonesForVolcano(getVolcanoByCode('MER'))
  );
  const [roadReports, setRoadReports] = useState<RoadReport[]>([]);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [trackedUsers, setTrackedUsers] = useState<TrackedUserItem[]>([]);

  // Dynamic Safe-Routing state
  const [gpsOriginPoint, setGpsOriginPoint] = useState<TacticalPoint | null>(null);
  const [selectedOriginId, setSelectedOriginId] = useState<string>('origin-gps-current');
  const [selectedDestinationId, setSelectedDestinationId] = useState<string>(
    () => buildPoskosForVolcano(getVolcanoByCode('MER'))[0]?.id ?? 'posko-MER-1'
  );
  const [vehicleProfile, setVehicleProfile] = useState<SarVehicleProfile>('tactical_4x4');
  const [activeRoute, setActiveRoute] = useState<EvacuationRouteResult | null>(null);
  const [isCalculatingRoute, setIsCalculatingRoute] = useState<boolean>(false);
  const [isSquadNavigating, setIsSquadNavigating] = useState<boolean>(false);

  // Layer visibility state
  const [layers, setLayers] = useState<LayerVisibility>({
    volcanicHazard: true,
    laharAndAsh: true,
    landslideZone: true,
    evacuationRoute: true,
    fieldReports: true,
    osmRoadGraph: true,
  });

  // Interaksi peta, pencarian, modal, dan toast taktis
  const [flyToTarget, setFlyToTarget] = useState<{
    coordinates: [number, number];
    zoom?: number;
    nonce: number;
  } | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [mapCenter, setMapCenter] = useState<[number, number]>([110.435, -7.498]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Desktop panel state & Mobile bottom-sheet state (agar peta mobile bebas halangan saat awal)
  const [activeView, setActiveView] = useState<'peta' | 'evakuasi'>('peta');
  const [showDesktopRightPanel, setShowDesktopRightPanel] = useState<boolean>(true);
  const [mobileSheet, setMobileSheet] = useState<'none' | 'controls' | 'reports'>('none');

  // Field Reports - Fajri (polling 15 detik, mock fallback, blockingReports untuk Irsyad)
  const { reports: fieldReports, loading: frLoading, error: frError, lastUpdated: frLastUpdated, isMock: frIsMock, refresh: frRefresh } = useFieldReports();
  // Auth - Mervin: role PUBLIC, SAR, ADMIN dari sesi aktif
  const { user } = useAuth();
  const isLoggedIn = Boolean(user);
  const userRole = user?.role ?? null;
  const isSar = userRole === 'SAR' || userRole === 'ADMIN';
  const isAdmin = userRole === 'ADMIN';
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isCreateReportOpen, setIsCreateReportOpen] = useState(false);
  const [pickedLocation] = useState<{ lat: number; lng: number } | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 4500);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  // Jam WIB real-time
  useEffect(() => {
    const interval = window.setInterval(() => {
      setDateTimeWib(formatDateTimeWib(new Date()));
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  // Listener status koneksi browser (`navigator.onLine`)
  useEffect(() => {
    const handleOnline = () => setBrowserOnline(true);
    const handleOffline = () => setBrowserOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const selectedVolcano = useMemo(
    () => getVolcanoByCode(selectedVolcanoCode),
    [selectedVolcanoCode]
  );

  const effectiveVolcanoList = useMemo<VolcanoSummary[]>(() => {
    if (volcanoList.length > 0) return volcanoList;
    return ALL_INDONESIA_VOLCANOES.map((v) => ({
      code: v.code,
      name: v.name,
      province: v.province,
      alertLevel: v.alertLevel,
      statusCode: (v.statusNumber >= 4 ? 4 : v.statusNumber === 3 ? 3 : v.statusNumber === 2 ? 2 : 1) as 1 | 2 | 3 | 4,
      elevationM: v.elevationM,
      coordinates: v.coordinates,
      updatedAt: new Date().toISOString(),
    }));
  }, [volcanoList]);

  // Deteksi posisi GPS perangkat opsional
  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lng = Number(pos.coords.longitude.toFixed(5));
        const lat = Number(pos.coords.latitude.toFixed(5));
        setUserLocation({ lat, lng });
        setGpsOriginPoint({
          id: 'origin-gps-current',
          name: 'Lokasi Saat Ini (GPS)',
          shortName: 'Lokasi Saat Ini',
          category: 'origin',
          coordinates: [lng, lat],
          sector: 'Sensor GPS Perangkat',
          description: 'Koordinat lokasi perangkat pengguna.',
        });
      },
      () => {
        // Biarkan koordinat sekitar gunung aktif jika GPS ditolak
      },
      { enableHighAccuracy: false, timeout: 5000 }
    );
  }, []);

  const handleUseCurrentLocation = useCallback(() => {
    if (!('geolocation' in navigator)) {
      showToast('Browser tidak mendukung geolokasi.');
      return;
    }
    showToast('Mengambil lokasi GPS saat ini...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lng = Number(pos.coords.longitude.toFixed(5));
        const lat = Number(pos.coords.latitude.toFixed(5));
        setUserLocation({ lat, lng });
        setGpsOriginPoint({
          id: 'origin-gps-current',
          name: 'Lokasi Saat Ini (GPS)',
          shortName: 'Lokasi Saat Ini',
          category: 'origin',
          coordinates: [lng, lat],
          sector: 'Sensor GPS Perangkat',
          description: 'Koordinat lokasi perangkat pengguna.',
        });
        setSelectedOriginId('origin-gps-current');
        setMobileSheet('none');
        setFlyToTarget({
          coordinates: [lng, lat],
          zoom: 13.5,
          nonce: Date.now(),
        });
        showToast('Lokasi saat ini aktif sebagai titik asal.');
      },
      () => {
        showToast('Izin lokasi ditolak atau sinyal GPS lemah.');
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  }, [showToast]);

  const volcanoPoskos = useMemo(
    () => buildPoskosForVolcano(selectedVolcano),
    [selectedVolcano]
  );

  const originOptions = useMemo(() => {
    const fallbackOrigin: TacticalPoint = {
      id: `origin-flank-${selectedVolcano.code}`,
      name: `Lereng ${selectedVolcano.name}`,
      shortName: `Lereng ${selectedVolcano.name}`,
      category: 'origin',
      coordinates: [
        Number((selectedVolcano.coordinates[0] - 0.028).toFixed(5)),
        Number((selectedVolcano.coordinates[1] - 0.022).toFixed(5)),
      ],
      sector: selectedVolcano.province,
      description: `Titik pantau lereng ${selectedVolcano.name}.`,
    };
    const sarPoints = TACTICAL_POINTS.filter((p) =>
      selectedVolcano.code === 'MER' ? p.category === 'sar_unit' : false
    );
    return gpsOriginPoint
      ? [gpsOriginPoint, fallbackOrigin, ...sarPoints]
      : [fallbackOrigin, ...sarPoints];
  }, [gpsOriginPoint, selectedVolcano]);

  const destinationOptions = useMemo(() => volcanoPoskos, [volcanoPoskos]);

  const allTacticalPoints = useMemo(
    () => (gpsOriginPoint ? [gpsOriginPoint, ...volcanoPoskos] : volcanoPoskos),
    [gpsOriginPoint, volcanoPoskos]
  );

  const refreshPendingCount = useCallback(async () => {
    await getPendingSyncItems();
  }, []);

  useEffect(() => {
    let active = true;

    async function bootstrapData() {
      const [statusRes, reportsRes, volcanoesRes] = await Promise.all([
        fetchVolcanoStatus(isOffline, selectedVolcanoCode),
        fetchRoadReports(isOffline),
        fetchVolcanoSummaryList(isOffline),
      ]);

      if (!active) return;
      setVolcanoStatus(statusRes.status);
      setHazardZones(buildZonesForVolcano(getVolcanoByCode(selectedVolcanoCode)));
      setRoadReports(reportsRes.reports);
      setVolcanoList(volcanoesRes.volcanoes);
      setVolcanoListSimulated(volcanoesRes.isSimulated);
      await refreshPendingCount();
    }

    void bootstrapData();
    return () => {
      active = false;
    };
  }, [isOffline, refreshPendingCount, selectedVolcanoCode]);

  // Kirim lokasi GPS pengguna yang login ke server (untuk pantauan Admin saat evakuasi)
  useEffect(() => {
    if (!isLoggedIn || !userLocation || isOffline) return;

    const pt = turf.point([userLocation.lng, userLocation.lat]);
    const inDangerZone = hazardZones.some((zone) => {
      if (zone.type !== 'volcanic_krb3' && zone.type !== 'lahar_corridor') {
        return false;
      }
      try {
        return turf.booleanPointInPolygon(pt, zone.geometry as any);
      } catch {
        return false;
      }
    });

    void fetch('/api/locations', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: userLocation.lat,
        lng: userLocation.lng,
        inDangerZone,
        volcanoName: volcanoStatus.name,
      }),
    }).catch(() => {});
  }, [hazardZones, isLoggedIn, isOffline, userLocation, volcanoStatus.name]);

  // Pantauan lokasi pengguna Publik & Tim SAR (khusus ADMIN, polling 15 detik)
  useEffect(() => {
    if (!isAdmin || isOffline) {
      setTrackedUsers([]);
      return;
    }
    let active = true;
    async function pollLocations() {
      try {
        const res = await fetch('/api/locations', { credentials: 'include' });
        if (!res.ok) return;
        const json = (await res.json()) as { data?: TrackedUserItem[] };
        if (active && Array.isArray(json.data)) {
          setTrackedUsers(json.data);
        }
      } catch {
        // Abaikan error sementara saat polling
      }
    }
    void pollLocations();
    const timer = window.setInterval(() => void pollLocations(), 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isAdmin, isOffline]);

  // Sinkronisasi otomatis antrean IndexedDB saat kembali online
  useEffect(() => {
    if (isOffline) return;

    let cancelled = false;
    async function syncOfflineQueue() {
      const syncedCount = await flushOfflineSyncQueue(false);
      if (cancelled) return;
      if (syncedCount > 0) {
        const refreshed = await fetchRoadReports(false);
        if (!cancelled) {
          setRoadReports(refreshed.reports);
          await refreshPendingCount();
          showToast(
            `Sinkronisasi otomatis selesai: ${syncedCount} laporan offline berhasil dikirim.`
          );
        }
      } else {
        await refreshPendingCount();
      }
    }

    void syncOfflineQueue();
    return () => {
      cancelled = true;
    };
  }, [isOffline, refreshPendingCount, showToast]);

  // Kalkulasi Dynamic Safe-Routing
  const runSafeRouteCalculation = useCallback(
    async (zones: HazardZoneRecord[], reports: RoadReport[]) => {
      const origin = originOptions.find((o) => o.id === selectedOriginId) ?? originOptions[0];
      const destination =
        destinationOptions.find((d) => d.id === selectedDestinationId) ?? destinationOptions[0];

      if (!origin || !destination || zones.length === 0) return;

      setIsCalculatingRoute(true);
      try {
        if (selectedVolcano.code === 'MER') {
          const result = await calculateDynamicSafeRoute({
            origin,
            destination,
            hazardZones: zones,
            roadReports: reports,
            isOffline,
            vehicleProfile,
          });
          setActiveRoute(result);
        } else {
          const result = buildRouteToSafePosko({
            volcano: selectedVolcano,
            originCoords: origin.coordinates,
            originName: origin.shortName,
            destination,
            vehicleProfile,
          });
          setActiveRoute(result);
        }
      } catch {
        const cached = await loadLastCachedRoute(origin.id, destination.id, vehicleProfile);
        if (cached) {
          setActiveRoute(cached);
        } else {
          setActiveRoute(
            buildRouteToSafePosko({
              volcano: selectedVolcano,
              originCoords: origin.coordinates,
              originName: origin.shortName,
              destination,
              vehicleProfile,
            })
          );
        }
      } finally {
        setIsCalculatingRoute(false);
      }
    },
    [
      originOptions,
      destinationOptions,
      selectedOriginId,
      selectedDestinationId,
      selectedVolcano,
      isOffline,
      vehicleProfile,
    ]
  );

  useEffect(() => {
    if (hazardZones.length === 0) return;
    void runSafeRouteCalculation(hazardZones, roadReports);
  }, [hazardZones, roadReports, runSafeRouteCalculation]);

  const handleToggleLayer = useCallback((key: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleSelectReport = useCallback((report: RoadReport) => {
    setSelectedReportId(report.id);
    setMobileSheet('none');
    setFlyToTarget({
      coordinates: report.coordinates,
      zoom: 14.3,
      nonce: Date.now(),
    });
  }, []);

  const handleSelectVolcanoCode = useCallback(
    async (code: string) => {
      const normalized = code.toUpperCase();
      const catalogItem = getVolcanoByCode(normalized);
      setSelectedVolcanoCode(normalized);
      setMobileSheet('none');
      setVolcanoStatus(toVolcanoStatus(catalogItem));

      const nextPoskos = buildPoskosForVolcano(catalogItem);
      if (nextPoskos[0]) {
        setSelectedDestinationId(nextPoskos[0].id);
      }

      const nextZones = buildZonesForVolcano(catalogItem);
      setHazardZones(nextZones);

      setFlyToTarget({
        coordinates: catalogItem.coordinates,
        zoom: 11.1,
        nonce: Date.now(),
      });

      showToast(`Memuat ${catalogItem.name} dan zona aman...`);
      try {
        const result = await fetchVolcanoStatus(isOffline, normalized);
        setVolcanoStatus(result.status);
        showToast(
          result.fromLiveApi
            ? `${catalogItem.name} diperbarui dari MAGMA.`
            : `${catalogItem.name} aktif dengan zona aman dan rute.`
        );
      } catch {
        showToast(`Menampilkan data ${catalogItem.name}.`);
      }
    },
    [isOffline, showToast]
  );

  const handleSelectVolcano = useCallback(
    async (volcano: VolcanoSummary) => {
      await handleSelectVolcanoCode(volcano.code);
    },
    [handleSelectVolcanoCode]
  );

  const handleToggleSquadNavigation = useCallback(() => {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(15);
    }
    setIsSquadNavigating((prev) => {
      const next = !prev;
      if (next && activeRoute) {
        setMobileSheet('none');
        const coords = activeRoute.routeGeoJson.geometry.coordinates;
        if (coords.length > 0) {
          const mid = coords[Math.floor(coords.length / 2)];
          setFlyToTarget({
            coordinates: [mid[0], mid[1]],
            zoom: 13.1,
            nonce: Date.now(),
          });
        }
        showToast(
          `Navigasi Regu SAR dimulai: ${activeRoute.originName} → ${activeRoute.destinationName} (${activeRoute.distanceKm.toFixed(1)} KM).`
        );
      } else if (!next) {
        showToast('Mode Navigasi Regu dihentikan.');
      }
      return next;
    });
  }, [activeRoute, showToast]);

  const handleSubmitOneTapReport = useCallback(
    async ({
      preset,
      coordinates,
      unitName,
    }: {
      preset: ObstaclePreset;
      coordinates: [number, number];
      unitName: string;
    }) => {
      const newReport: RoadReport = {
        id: `rep-${Date.now()}`,
        type: preset.type,
        label: preset.isBlocking
          ? `${preset.label} (Rute Dihitung Ulang)`
          : preset.label,
        unitName: unitName.toUpperCase(),
        sector: 'TITIK BARU',
        description: preset.description,
        coordinates,
        timestamp: new Date().toISOString(),
        synced: !isOffline,
        isBlocking: preset.isBlocking,
        bufferMeters: preset.bufferMeters,
      };

      const { savedReport, queuedOffline } = await submitRoadReport(newReport, isOffline);

      setRoadReports((prev) => {
        const updated = [savedReport, ...prev];
        void runSafeRouteCalculation(hazardZones, updated);
        return updated;
      });

      await refreshPendingCount();
      setSelectedReportId(savedReport.id);
      setMobileSheet('none');
      setFlyToTarget({
        coordinates: savedReport.coordinates,
        zoom: 14.1,
        nonce: Date.now(),
      });

      if (queuedOffline) {
        showToast(
          'Disimpan di IndexedDB (Offline Queue). Rute evakuasi otomatis dialihkan memutari hambatan.'
        );
      } else {
        showToast(
          preset.isBlocking
            ? `Hambatan "${preset.shortLabel}" ditambahkan (+buffer 100m). Rute evakuasi diperbarui!`
            : `Status "${preset.shortLabel}" tercatat di peta taktis.`
        );
      }
    },
    [isOffline, hazardZones, refreshPendingCount, runSafeRouteCalculation, showToast]
  );

  // Pencarian titik posko / laporan
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];

    const matchedPoints = allTacticalPoints
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sector.toLowerCase().includes(q) ||
          p.shortName.toLowerCase().includes(q)
      )
      .map((p) => ({
        id: p.id,
        title: p.name,
        subtitle: p.sector,
        coordinates: p.coordinates,
        badge: p.category === 'sar_unit' ? 'SAR' : 'POSKO',
      }));

    const matchedReports = roadReports
      .filter(
        (r) =>
          r.label.toLowerCase().includes(q) ||
          r.sector.toLowerCase().includes(q) ||
          r.unitName.toLowerCase().includes(q)
      )
      .map((r) => ({
        id: r.id,
        title: r.label,
        subtitle: `${r.unitName} - ${r.sector}`,
        coordinates: r.coordinates,
        badge: 'LAPORAN',
      }));

    return [...matchedPoints, ...matchedReports].slice(0, 6);
  }, [searchQuery, allTacticalPoints, roadReports]);

  const blockingReportsCount = useMemo(
    () => roadReports.filter((r) => r.isBlocking).length,
    [roadReports]
  );

  const mapRoadReports = useMemo<RoadReport[]>(() => {
    const nowMs = Date.now();
    const mappedFieldReports: RoadReport[] = fieldReports
      .filter((r) => !r.resolvedAt && new Date(r.validUntil).getTime() > nowMs)
      .map((r) => ({
        id: r.id,
        type:
          r.status === 'BLOCKED'
            ? 'landslide_blocked'
            : r.status === 'LIMITED'
              ? 'fallen_tree'
              : 'route_clear',
        label:
          r.status === 'BLOCKED'
            ? 'Jalur Terblokir (SAR)'
            : r.status === 'LIMITED'
              ? 'Jalur Terbatas (SAR)'
              : 'Jalur Lancar (SAR)',
        unitName: 'TIM SAR',
        sector: `${r.lat.toFixed(4)}, ${r.lng.toFixed(4)}`,
        description: r.note,
        coordinates: [r.lng, r.lat],
        timestamp: r.createdAt,
        synced: !isOffline,
        isBlocking: r.status === 'BLOCKED',
        bufferMeters: r.radiusM,
      }));
    return [...mappedFieldReports, ...roadReports];
  }, [fieldReports, roadReports, isOffline]);

  const defaultOneTapCoords = useMemo<[number, number]>(() => {
    const coords = activeRoute?.routeGeoJson.geometry.coordinates;
    if (coords && coords.length >= 2) {
      const midPt = coords[Math.floor(coords.length / 2)];
      return [Number(midPt[0].toFixed(5)), Number(midPt[1].toFixed(5))];
    }
    return mapCenter;
  }, [activeRoute, mapCenter]);

  const activeMobileDockIndex =
    activeView === 'evakuasi'
      ? 1
      : mobileSheet === 'controls'
        ? 2
        : mobileSheet === 'reports'
          ? 3
          : 0;

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#F0EFE0] text-[#162238] select-none">
      {/* FULL-WIDTH DOCKED TOP TACTICAL HEADER BAR (mobile-first) */}
      <header className="relative z-30 shrink-0 bg-cmd-ivory border-b border-cmd-steel px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        {/* Left: PANDU Emblem + Title */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <img
            src="/pandu-logo.png"
            alt="Logo PANDU"
            className="h-10 w-10 sm:h-11 sm:w-11 shrink-0 rounded-full object-cover border border-cmd-steel bg-cmd-ivory"
          />

          <div className="min-w-0">
            <h1 className="text-[16px] font-bold tracking-[0.06em] uppercase text-ink-primary truncate leading-tight">
              PANDU <span className="hidden sm:inline text-cmd-navy">TACTICAL MAPPING</span>
            </h1>
            <p className="hidden sm:block text-[14px] text-ink-muted truncate leading-tight">
              Sistem Evakuasi &amp; Pemetaan Kebencanaan
            </p>
          </div>
        </div>

        {/* Right: Search Input + Date/Time WIB + Desktop Nav + Auth */}
        <div className="flex items-center gap-2 sm:gap-2.5 ml-auto">
          <div className="relative hidden md:block w-56 xl:w-64">
            <Search
              className="h-4 w-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Cari posko, dusun, atau laporan"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Cari posko atau laporan..."
              className="tactical-focus w-full min-h-[44px] rounded-lg bg-cmd-well border border-cmd-steel hover:border-cmd-navy pl-9 pr-8 py-1.5 text-[14px] text-ink-primary placeholder:text-ink-muted transition-colors duration-200 ease-out"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchOpen(false);
                }}
                className="tactical-focus cursor-pointer absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary p-1 rounded transition-colors duration-200"
                aria-label="Hapus pencarian"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            {searchOpen && searchResults.length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-lg bg-cmd-ivory border border-cmd-steel overflow-hidden z-50">
                {searchResults.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setFlyToTarget({
                        coordinates: item.coordinates,
                        zoom: 14.4,
                        nonce: Date.now(),
                      });
                      setSearchOpen(false);
                      setSearchQuery(item.title);
                    }}
                    className="tactical-focus cursor-pointer w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-cmd-well border-b border-cmd-steel last:border-b-0 transition-colors duration-200"
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] font-bold text-ink-primary truncate">
                        {item.title}
                      </div>
                      <div className="text-[14px] text-ink-muted truncate">
                        {item.subtitle}
                      </div>
                    </div>
                    <span className="text-[12px] font-mono font-bold px-2 py-0.5 rounded bg-cmd-navy text-cmd-ivory shrink-0">
                      {item.badge}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Date & Time WIB */}
          <div className="hidden sm:flex min-h-[44px] items-center px-2.5 rounded-lg bg-cmd-well border border-cmd-steel text-[14px] font-mono font-bold text-ink-primary whitespace-nowrap tabular-telemetry">
            {dateTimeWib}
          </div>

          {/* Navigasi Peta / Evakuasi Desktop dengan sliding liquid indicator */}
          <div
            role="tablist"
            aria-label="Tampilan utama Pandu"
            className="relative hidden lg:grid grid-cols-2 items-center rounded-xl border border-cmd-steel bg-cmd-well p-1"
          >
            <span
              aria-hidden="true"
              style={{
                transform: `translateX(${activeView === 'evakuasi' ? '100%' : '0%'})`,
              }}
              className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-cmd-navy transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            />
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'peta'}
              onClick={() => setActiveView('peta')}
              className={`relative z-10 tactical-focus cursor-pointer min-h-[36px] px-4 rounded-lg text-[14px] font-bold transition-colors duration-200 active:scale-95 ${
                activeView === 'peta'
                  ? 'text-cmd-ivory'
                  : 'text-ink-primary hover:text-cmd-navy'
              }`}
            >
              Peta
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'evakuasi'}
              onClick={() => setActiveView('evakuasi')}
              className={`relative z-10 tactical-focus cursor-pointer min-h-[36px] px-4 rounded-lg text-[14px] font-bold transition-colors duration-200 active:scale-95 ${
                activeView === 'evakuasi'
                  ? 'text-cmd-ivory'
                  : 'text-ink-primary hover:text-cmd-navy'
              }`}
            >
              Evakuasi
            </button>
          </div>

          {/* Auth Button - Mervin */}
          <button
            type="button"
            onClick={() => setIsAuthModalOpen(true)}
            className="tactical-focus cursor-pointer inline-flex items-center gap-2 min-h-[44px] px-3.5 py-1.5 rounded-lg bg-cmd-ivory border border-cmd-steel text-[14px] font-bold text-ink-primary hover:border-cmd-navy hover:bg-cmd-well transition-all duration-200 ease-out"
          >
            {user?.role === 'SAR' || user?.role === 'ADMIN' ? (
              <ShieldCheck className="h-4 w-4 text-safe-emerald shrink-0" aria-hidden="true" />
            ) : (
              <User className="h-4 w-4 text-cmd-navy shrink-0" aria-hidden="true" />
            )}
            <span className="max-w-[96px] sm:max-w-[140px] truncate">
              {user ? `${user.name} (${user.role})` : 'Masuk'}
            </span>
          </button>

          {/* Restore Desktop Right Feed if closed */}
          {!showDesktopRightPanel && (
            <button
              type="button"
              onClick={() => setShowDesktopRightPanel(true)}
              className="hidden lg:inline-flex tactical-focus cursor-pointer items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-lg bg-cmd-well border border-cmd-steel text-[14px] font-bold text-ink-primary hover:border-cmd-navy transition-all duration-200 ease-out"
            >
              <Radio className="h-4 w-4 text-cmd-navy" aria-hidden="true" />
              <span>Feed SAR</span>
            </button>
          )}
        </div>
      </header>

      {/* MAIN TACTICAL MAP WORKSPACE OR EVACUATION VIEW */}
      {activeView === 'evakuasi' ? (
        <main className="relative flex-1 min-h-0 w-full overflow-hidden">
          <EvacuationPage
            isOffline={isOffline}
            externalFieldReports={fieldReports}
            volcanoes={effectiveVolcanoList}
            selectedVolcanoCode={selectedVolcanoCode}
            onSelectVolcanoCode={(code) => void handleSelectVolcanoCode(code)}
            onOpenAuth={() => setIsAuthModalOpen(true)}
          />
        </main>
      ) : (
      <main className="relative flex-1 min-h-0 w-full overflow-hidden">
        {/* FULL-BLEED MAP CANVAS */}
        <div className="absolute inset-0 z-0">
          <TacticalMap
            hazardZones={hazardZones}
            roadReports={mapRoadReports}
            tacticalPoints={allTacticalPoints}
            activeRoute={isLoggedIn ? activeRoute : null}
            volcanoes={effectiveVolcanoList}
            volcanoesAreSimulated={volcanoListSimulated}
            selectedVolcanoCode={selectedVolcanoCode}
            selectedVolcano={selectedVolcano}
            trackedUsers={
              isAdmin
                ? trackedUsers.map((u) => ({
                    userId: u.id,
                    name: u.name,
                    role: (u.role === 'ADMIN' || u.role === 'SAR' ? u.role : 'PUBLIC'),
                    lat: u.lat,
                    lng: u.lng,
                    inDangerZone: u.inDangerZone,
                    volcanoName: u.volcanoName,
                    updatedAt: u.updatedAt,
                  }))
                : []
            }
            userLocation={userLocation ? [userLocation.lng, userLocation.lat] : null}
            layers={layers}
            flyToTarget={flyToTarget}
            selectedReportId={selectedReportId}
            onSelectReport={handleSelectReport}
            onSelectVolcano={handleSelectVolcano}
            onMapCenterChange={setMapCenter}
            leftSidebarOpen={true}
            rightSidebarOpen={showDesktopRightPanel}
          />
        </div>

        {/* ACTIVE SQUAD NAVIGATION HUD BANNER */}
        {isSquadNavigating && activeRoute && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto absolute top-3 left-1/2 -translate-x-1/2 z-30 max-w-[92vw] flex items-center gap-3 px-4 py-2 rounded-lg bg-cmd-ivory border-2 border-safe-emerald"
          >
            <Compass
              className="h-4 w-4 text-safe-emerald shrink-0"
              aria-hidden="true"
            />
            <div className="text-[14px] text-ink-primary leading-tight">
              <span className="font-bold uppercase tracking-wider text-safe-emerald">
                Navigasi Regu Aktif
              </span>{' '}
              {activeRoute.originName} ke {activeRoute.destinationName}{' '}
              <span className="font-mono font-bold tabular-telemetry text-ink-muted">
                ({activeRoute.distanceKm.toFixed(1)} km, {activeRoute.durationMinutes} mnt)
              </span>
            </div>
            <button
              type="button"
              onClick={handleToggleSquadNavigation}
              className="tactical-focus cursor-pointer min-h-[36px] px-3 py-1 rounded-md bg-cmd-navy text-[14px] font-bold text-cmd-ivory hover:opacity-90 transition-opacity duration-200 shrink-0"
            >
              Selesai
            </button>
          </div>
        )}

        {/* TACTICAL TOAST NOTIFICATION */}
        {toastMessage && (
          <div
            role="status"
            aria-live="polite"
            className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-40 max-w-[92vw] px-4 py-2.5 rounded-lg bg-cmd-ivory border-2 border-cmd-navy text-[14px] font-bold text-ink-primary transition-all duration-200 ease-out ${
              isSquadNavigating ? 'top-16' : 'top-3'
            }`}
          >
            {toastMessage}
          </div>
        )}

        {/* DESKTOP FLOATING SIDEBARS (lg+ >= 1024px) */}
        <div className="pointer-events-none hidden lg:flex absolute inset-3 z-20 items-stretch justify-between gap-3">
          {/* LEFT PANEL: SISTEM KONTROL TAKTIS */}
          <div className="flex h-full min-h-0">
            <LeftControlPanel
              volcanoStatus={volcanoStatus}
              volcanoList={effectiveVolcanoList}
              selectedVolcanoCode={selectedVolcanoCode}
              onSelectVolcanoCode={(code) => void handleSelectVolcanoCode(code)}
              layers={layers}
              onToggleLayer={handleToggleLayer}
              originOptions={originOptions}
              destinationOptions={destinationOptions}
              selectedOriginId={selectedOriginId}
              selectedDestinationId={selectedDestinationId}
              vehicleProfile={vehicleProfile}
              onOriginChange={setSelectedOriginId}
              onDestinationChange={setSelectedDestinationId}
              onVehicleProfileChange={setVehicleProfile}
              onRecalculateRoute={() => void runSafeRouteCalculation(hazardZones, roadReports)}
              onUseCurrentLocation={handleUseCurrentLocation}
              isCalculatingRoute={isCalculatingRoute}
              activeRoute={activeRoute}
              blockingReportsCount={blockingReportsCount}
              userRole={userRole}
              isLoggedIn={isLoggedIn}
              onOpenAuth={() => setIsAuthModalOpen(true)}
              trackedUsers={trackedUsers}
              onFocusUser={(coords) =>
                setFlyToTarget({ coordinates: coords, zoom: 14.5, nonce: Date.now() })
              }
            />
          </div>

          {/* RIGHT PANEL: LAPORAN LAPANGAN - Fajri */}
          {showDesktopRightPanel && (
            <div className="flex h-full min-h-0 ml-auto">
              <ReportsPanel
                reports={fieldReports}
                loading={frLoading}
                error={frError}
                lastUpdated={frLastUpdated}
                isMock={frIsMock}
                isSar={isSar}
                onRefresh={frRefresh}
                onCreateClick={() => setIsCreateReportOpen(true)}
                onSelectReport={(report) => {
                  setSelectedReportId(report.id);
                  setFlyToTarget({
                    coordinates: [report.lng, report.lat],
                    zoom: 14.3,
                    nonce: Date.now(),
                  });
                }}
                onClose={() => setShowDesktopRightPanel(false)}
              />
            </div>
          )}
        </div>

        {/* MOBILE SLIDE-UP DRAWER SHEET (< lg, di bawah header dan di atas floating dock) */}
        {mobileSheet !== 'none' && (
          <div
            className="lg:hidden absolute inset-0 z-20 flex flex-col justify-end bg-ink-primary/45 px-3 pt-2 pb-[84px] transition-opacity duration-200 ease-out"
            onClick={(e) => {
              if (e.target === e.currentTarget) setMobileSheet('none');
            }}
          >
            <div className="w-full max-h-full h-[68vh] rounded-2xl overflow-hidden animate-sheet-slide">
              {mobileSheet === 'controls' ? (
                <LeftControlPanel
                  volcanoStatus={volcanoStatus}
                  volcanoList={effectiveVolcanoList}
                  selectedVolcanoCode={selectedVolcanoCode}
                  onSelectVolcanoCode={(code) => void handleSelectVolcanoCode(code)}
                  layers={layers}
                  onToggleLayer={handleToggleLayer}
                  originOptions={originOptions}
                  destinationOptions={destinationOptions}
                  selectedOriginId={selectedOriginId}
                  selectedDestinationId={selectedDestinationId}
                  vehicleProfile={vehicleProfile}
                  onOriginChange={setSelectedOriginId}
                  onDestinationChange={setSelectedDestinationId}
                  onVehicleProfileChange={setVehicleProfile}
                  onRecalculateRoute={() => void runSafeRouteCalculation(hazardZones, roadReports)}
                  onUseCurrentLocation={handleUseCurrentLocation}
                  isCalculatingRoute={isCalculatingRoute}
                  activeRoute={activeRoute}
                  blockingReportsCount={blockingReportsCount}
                  userRole={userRole}
                  isLoggedIn={isLoggedIn}
                  onOpenAuth={() => { setMobileSheet('none'); setIsAuthModalOpen(true); }}
                  trackedUsers={trackedUsers}
                  onFocusUser={(coords) => {
                    setMobileSheet('none');
                    setFlyToTarget({ coordinates: coords, zoom: 14.5, nonce: Date.now() });
                  }}
                  onCloseMobile={() => setMobileSheet('none')}
                />
              ) : (
                <ReportsPanel
                  reports={fieldReports}
                  loading={frLoading}
                  error={frError}
                  lastUpdated={frLastUpdated}
                  isMock={frIsMock}
                  isSar={isSar}
                  onRefresh={frRefresh}
                  onCreateClick={() => { setMobileSheet('none'); setIsCreateReportOpen(true); }}
                  onSelectReport={(report) => {
                    setMobileSheet('none');
                    setSelectedReportId(report.id);
                    setFlyToTarget({
                      coordinates: [report.lng, report.lat],
                      zoom: 14.3,
                      nonce: Date.now(),
                    });
                  }}
                  onClose={() => setMobileSheet('none')}
                />
              )}
            </div>
          </div>
        )}

        {/* Quick Mobile Squad Nav Floating Pill when navigating */}
        {isSquadNavigating && (
          <button
            type="button"
            onClick={handleToggleSquadNavigation}
            className="lg:hidden tactical-focus cursor-pointer absolute right-3 bottom-24 z-30 min-h-[48px] px-4 rounded-full bg-safe-emerald text-ink-primary font-bold text-[14px] uppercase tracking-wider flex items-center gap-1.5 transition-all duration-200 ease-out active:scale-95"
          >
            <Navigation className="h-4 w-4" aria-hidden="true" />
            <span>Stop Nav</span>
          </button>
        )}
      </main>
      )}

      {/* UNIFIED MOBILE FLOATING LIQUID DOCK (< lg, selalu tampil 4 ikon di Peta & Evakuasi) */}
      <nav
        aria-label="Navigasi taktis mobile PANDU"
        className="lg:hidden pointer-events-none fixed inset-x-3 bottom-3 z-30 flex flex-col gap-2"
      >
        <div className="pointer-events-auto relative grid grid-cols-4 items-center rounded-2xl border border-cmd-steel bg-cmd-ivory/95 p-1.5 backdrop-blur-sm">
          <span
            aria-hidden="true"
            style={{
              transform: `translateX(${activeMobileDockIndex * 100}%)`,
            }}
            className="pointer-events-none absolute top-1.5 bottom-1.5 left-1.5 w-[calc(25%-3px)] rounded-xl bg-cmd-navy transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          />

          <button
            type="button"
            onClick={() => {
              setActiveView('peta');
              setMobileSheet('none');
            }}
            aria-label="Peta"
            title="Peta"
            aria-pressed={activeMobileDockIndex === 0}
            className={`relative z-10 tactical-focus cursor-pointer min-h-[48px] rounded-xl flex items-center justify-center transition-all duration-200 active:scale-95 ${
              activeMobileDockIndex === 0
                ? 'text-cmd-ivory scale-105'
                : 'text-ink-primary hover:text-cmd-navy'
            }`}
          >
            <MapIcon className="h-5 w-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileSheet('none');
              setActiveView('evakuasi');
            }}
            aria-label="Evakuasi"
            title="Evakuasi"
            aria-pressed={activeMobileDockIndex === 1}
            className={`relative z-10 tactical-focus cursor-pointer min-h-[48px] rounded-xl flex items-center justify-center transition-all duration-200 active:scale-95 ${
              activeMobileDockIndex === 1
                ? 'text-cmd-ivory scale-105'
                : 'text-ink-primary hover:text-cmd-navy'
            }`}
          >
            <Navigation className="h-5 w-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeView !== 'peta') {
                setActiveView('peta');
                setMobileSheet('controls');
              } else {
                setMobileSheet((prev) => (prev === 'controls' ? 'none' : 'controls'));
              }
            }}
            aria-label="Kontrol Peta"
            title="Kontrol Peta"
            aria-expanded={activeMobileDockIndex === 2}
            className={`relative z-10 tactical-focus cursor-pointer min-h-[48px] rounded-xl flex items-center justify-center transition-all duration-200 active:scale-95 ${
              activeMobileDockIndex === 2
                ? 'text-cmd-ivory scale-105'
                : 'text-ink-primary hover:text-cmd-navy'
            }`}
          >
            <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeView !== 'peta') {
                setActiveView('peta');
                setMobileSheet('reports');
              } else {
                setMobileSheet((prev) => (prev === 'reports' ? 'none' : 'reports'));
              }
            }}
            aria-label="Laporan Lapangan"
            title="Laporan Lapangan"
            aria-expanded={activeMobileDockIndex === 3}
            className={`relative z-10 tactical-focus cursor-pointer min-h-[48px] rounded-xl flex items-center justify-center transition-all duration-200 active:scale-95 ${
              activeMobileDockIndex === 3
                ? 'text-cmd-ivory scale-105'
                : 'text-ink-primary hover:text-cmd-navy'
            }`}
          >
            <Radio className="h-5 w-5" aria-hidden="true" />
            <span
              className={`absolute top-1.5 right-2 min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-mono font-bold leading-[18px] text-center tabular-telemetry transition-colors duration-200 ${
                activeMobileDockIndex === 3
                  ? 'bg-cmd-ivory text-cmd-navy'
                  : 'bg-cmd-navy text-cmd-ivory'
              }`}
            >
              {fieldReports.filter((r) => !r.resolvedAt).length}
            </span>
          </button>
        </div>
      </nav>

      {/* ONE-TAP REPORT MODAL */}
      <OneTapReportModal
        isOpen={isReportModalOpen}
        onClose={() => setIsReportModalOpen(false)}
        defaultCoordinates={defaultOneTapCoords}
        isOffline={isOffline}
        onSubmitOneTap={handleSubmitOneTapReport}
      />

      {/* CREATE FIELD REPORT MODAL - Fajri, SAR only */}
      <CreateReportModal
        open={isCreateReportOpen}
        onClose={() => setIsCreateReportOpen(false)}
        onCreated={(created) => {
          void frRefresh();
          if (created) {
            setSelectedReportId(created.id);
            setFlyToTarget({
              coordinates: [created.lng, created.lat],
              zoom: 14.3,
              nonce: Date.now(),
            });
          }
          showToast('Laporan lapangan berhasil dikirim dan ditampilkan di peta.');
        }}
        pickedLocation={pickedLocation}
      />

      {/* AUTH MODAL - Mervin */}
      <Modal
        open={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        title="Akun Pandu"
      >
        <AuthPanel />
      </Modal>
    </div>
  );
}

export default App;
