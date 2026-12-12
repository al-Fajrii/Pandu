import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  Compass,
  Navigation,
  Radio,
  Radar,
  Search,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import { LeftControlPanel } from './components/LeftControlPanel';
import { OneTapReportModal } from './components/OneTapReportModal';
import { TacticalMap } from './components/TacticalMap';
import { getPendingSyncItems } from './db/offlineDb';
import {
  DEFAULT_VOLCANO_STATUS,
  fetchHazardZones,
  fetchRoadReports,
  fetchVolcanoStatus,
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
} from './types/tactical';
import { useFieldReports, ReportsPanel, CreateReportModal } from './features/field-reports';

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
  return `${datePart} • ${timePart} WIB`;
}

export function App() {
  // Status koneksi nyata & simulasi Offline Mode
  const [browserOnline, setBrowserOnline] = useState<boolean>(() => navigator.onLine);
  const [simulatedOffline, setSimulatedOffline] = useState<boolean>(false);
  const isOffline = !browserOnline || simulatedOffline;

  // Tanggal & Jam WIB real-time
  const [dateTimeWib, setDateTimeWib] = useState<string>(() => formatDateTimeWib(new Date()));

  // Data domain utama
  const [volcanoStatus, setVolcanoStatus] = useState<VolcanoStatus>(DEFAULT_VOLCANO_STATUS);
  const [hazardZones, setHazardZones] = useState<HazardZoneRecord[]>([]);
  const [roadReports, setRoadReports] = useState<RoadReport[]>([]);
  const [, setPendingSyncCount] = useState<number>(0);

  // Dynamic Safe-Routing state
  const [gpsOriginPoint, setGpsOriginPoint] = useState<TacticalPoint | null>(null);
  const [selectedOriginId, setSelectedOriginId] = useState<string>('origin-klakah');
  const [selectedDestinationId, setSelectedDestinationId] = useState<string>('shelter-tea-boyolali');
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
  const [showDesktopRightPanel, setShowDesktopRightPanel] = useState<boolean>(true);
  const [mobileSheet, setMobileSheet] = useState<'none' | 'controls' | 'reports'>('none');

  // Field Reports — Fajri (polling 15 detik, mock fallback, blockingReports untuk Irsyad)
  const { reports: fieldReports, loading: frLoading, error: frError, lastUpdated: frLastUpdated, isMock: frIsMock, refresh: frRefresh } = useFieldReports();
  // TODO Jam 28: ganti dengan auth Mervin — requireRole('SAR')
  const isSar = true;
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

  // Deteksi posisi GPS perangkat opsional
  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsOriginPoint({
          id: 'origin-gps-current',
          name: 'GPS Saat Ini (Lokasi Perangkat)',
          shortName: 'GPS Saat Ini',
          category: 'origin',
          coordinates: [
            Number(pos.coords.longitude.toFixed(5)),
            Number(pos.coords.latitude.toFixed(5)),
          ],
          sector: 'Sensor GPS Perangkat',
          description: 'Koordinat real-time perangkat petugas SAR.',
        });
      },
      () => {
        // Biarkan opsi default Merapi
      },
      { enableHighAccuracy: false, timeout: 5000 }
    );
  }, []);

  const originOptions = useMemo(() => {
    const baseOrigins = TACTICAL_POINTS.filter(
      (p) => p.category === 'origin' || p.category === 'sar_unit'
    );
    return gpsOriginPoint ? [gpsOriginPoint, ...baseOrigins] : baseOrigins;
  }, [gpsOriginPoint]);

  const destinationOptions = useMemo(
    () => TACTICAL_POINTS.filter((p) => p.category === 'shelter' || p.category === 'command_post'),
    []
  );

  const allTacticalPoints = useMemo(
    () => (gpsOriginPoint ? [gpsOriginPoint, ...TACTICAL_POINTS] : TACTICAL_POINTS),
    [gpsOriginPoint]
  );

  const refreshPendingCount = useCallback(async () => {
    const pending = await getPendingSyncItems();
    setPendingSyncCount(pending.length);
  }, []);

  useEffect(() => {
    let active = true;

    async function bootstrapData() {
      const [statusRes, zonesRes, reportsRes] = await Promise.all([
        fetchVolcanoStatus(isOffline),
        fetchHazardZones(isOffline),
        fetchRoadReports(isOffline),
      ]);

      if (!active) return;
      setVolcanoStatus(statusRes.status);
      setHazardZones(zonesRes.zones);
      setRoadReports(reportsRes.reports);
      await refreshPendingCount();
    }

    void bootstrapData();
    return () => {
      active = false;
    };
  }, [isOffline, refreshPendingCount]);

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
        const result = await calculateDynamicSafeRoute({
          origin,
          destination,
          hazardZones: zones,
          roadReports: reports,
          isOffline,
          vehicleProfile,
        });
        setActiveRoute(result);
      } catch {
        const cached = await loadLastCachedRoute(origin.id, destination.id, vehicleProfile);
        if (cached) setActiveRoute(cached);
      } finally {
        setIsCalculatingRoute(false);
      }
    },
    [
      originOptions,
      destinationOptions,
      selectedOriginId,
      selectedDestinationId,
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
        subtitle: `${r.unitName} • ${r.sector}`,
        coordinates: r.coordinates,
        badge: 'LAPORAN',
      }));

    return [...matchedPoints, ...matchedReports].slice(0, 6);
  }, [searchQuery, allTacticalPoints, roadReports]);

  const blockingReportsCount = useMemo(
    () => roadReports.filter((r) => r.isBlocking).length,
    [roadReports]
  );

  const defaultOneTapCoords = useMemo<[number, number]>(() => {
    const coords = activeRoute?.routeGeoJson.geometry.coordinates;
    if (coords && coords.length >= 2) {
      const midPt = coords[Math.floor(coords.length / 2)];
      return [Number(midPt[0].toFixed(5)), Number(midPt[1].toFixed(5))];
    }
    return mapCenter;
  }, [activeRoute, mapCenter]);

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#F0EFE0] text-[#162238] select-none">
      {/* FULL-WIDTH DOCKED TOP TACTICAL HEADER BAR (50% Ivory Base #F0EFE0) */}
      <header className="relative z-30 shrink-0 bg-[#F0EFE0]/95 border-b border-[#4688BD]/70 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        {/* Left: PANDU Emblem + Title + 3 Tactical Status Pills */}
        <div className="flex items-center gap-3 min-w-0">
          {/* Emblem PANDU */}
          <div
            aria-hidden="true"
            className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full bg-[#83D7EA]/50 border-2 border-[#304B8E] shadow-sm"
          >
            <svg viewBox="0 0 36 36" className="h-7 w-7 sm:h-8 sm:w-8">
              <circle cx="18" cy="18" r="15" fill="#F0EFE0" stroke="#4688BD" strokeWidth="1.6" />
              <path d="M18 7.5 L25.5 23.5 L10.5 23.5 Z" fill="#304B8E" />
              <path d="M18 13 L21.8 21.5 L14.2 21.5 Z" fill="#F0EFE0" />
              <circle cx="18" cy="19.2" r="2.1" fill="#4688BD" />
            </svg>
          </div>

          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-extrabold tracking-[0.08em] uppercase text-[#162238] truncate leading-tight">
              PANDU <span className="text-[#4688BD]">•</span>{' '}
              <span className="text-[#304B8E] font-bold">TACTICAL MAPPING &amp; EVACUATION</span>
            </h1>

            {/* 3 Status Pills Bar */}
            <div className="flex flex-wrap items-center gap-1.5 mt-1">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-red-600/12 border border-red-600/50 text-[10px] font-extrabold uppercase tracking-wider text-[#991B1B]">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-[#DC2626] animate-pulse motion-reduce:animate-none"
                />
                <span className="hidden sm:inline">LIVE API MAGMA INDONESIA -</span> LEVEL III (SIAGA)
              </span>

              <button
                type="button"
                onClick={() => {
                  setSimulatedOffline((prev) => {
                    const next = !prev;
                    showToast(
                      next
                        ? 'Simulasi Offline Mode AKTIF — Menggunakan IndexedDB & PWA Cache.'
                        : 'Kembali ke mode Online — Menyinkronkan data MAGMA API...'
                    );
                    return next;
                  });
                }}
                aria-pressed={simulatedOffline}
                title="Klik untuk simulasi Offline Mode (Blank Spot Sinyal)"
                className={`tactical-focus cursor-pointer inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-extrabold uppercase tracking-wider transition-colors duration-150 ${
                  isOffline
                    ? 'bg-[#304B8E] border-[#304B8E] text-white'
                    : 'bg-[#83D7EA]/45 border-[#4688BD] text-[#162238] hover:bg-[#83D7EA]/70'
                }`}
              >
                <Zap className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{isOffline ? 'OFFLINE MODE: ACTIVE' : 'PWA OFFLINE CACHE: ACTIVE'}</span>
              </button>

              <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#83D7EA]/30 border border-[#4688BD]/60 text-[10px] font-bold uppercase tracking-wider text-[#162238] tabular-telemetry">
                <Radar className="h-3 w-3 text-[#059669] shrink-0" aria-hidden="true" />
                GPS: CONNECTED • 12 ACTIVE FIELD UNITS
              </span>
            </div>
          </div>
        </div>

        {/* Right: Search Input + Date/Time WIB */}
        <div className="flex items-center gap-3 ml-auto">
          <div className="relative hidden md:block w-52 xl:w-64">
            <Search
              className="h-3.5 w-3.5 text-[#334A6E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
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
              placeholder="Search posko, laporan..."
              className="tactical-focus w-full min-h-[36px] rounded-lg bg-[#F8F7EE] border border-[#4688BD]/80 hover:border-[#304B8E] pl-8 pr-8 py-1.5 text-xs font-medium text-[#162238] placeholder:text-[#334A6E]/75"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchOpen(false);
                }}
                className="tactical-focus cursor-pointer absolute right-2 top-1/2 -translate-y-1/2 text-[#334A6E] hover:text-[#162238] p-0.5 rounded"
                aria-label="Hapus pencarian"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}

            {searchOpen && searchResults.length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-xl bg-[#F0EFE0] border border-[#4688BD] shadow-tactical overflow-hidden z-50">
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
                    className="tactical-focus cursor-pointer w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#83D7EA]/35 border-b border-[#4688BD]/40 last:border-b-0 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#162238] truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] font-medium text-[#334A6E] truncate">
                        {item.subtitle}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#304B8E] text-white shrink-0">
                      {item.badge}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Date & Time WIB */}
          <div className="hidden sm:block text-xs font-mono font-bold text-[#162238] whitespace-nowrap tabular-telemetry">
            {dateTimeWib}
          </div>

          {/* Restore Desktop Right Feed if closed */}
          {!showDesktopRightPanel && (
            <button
              type="button"
              onClick={() => setShowDesktopRightPanel(true)}
              className="hidden lg:inline-flex tactical-focus cursor-pointer items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#83D7EA]/45 border border-[#4688BD] text-xs font-bold text-[#162238] hover:border-[#304B8E] transition-colors"
            >
              <Radio className="h-3.5 w-3.5 text-[#304B8E]" aria-hidden="true" />
              <span>Feed SAR</span>
            </button>
          )}
        </div>
      </header>

      {/* MAIN TACTICAL MAP WORKSPACE + FLOATING LEFT/RIGHT PANELS */}
      <main className="relative flex-1 min-h-0 w-full overflow-hidden">
        {/* FULL-BLEED MAP CANVAS */}
        <div className="absolute inset-0 z-0">
          <TacticalMap
            hazardZones={hazardZones}
            roadReports={roadReports}
            tacticalPoints={allTacticalPoints}
            activeRoute={activeRoute}
            layers={layers}
            flyToTarget={flyToTarget}
            selectedReportId={selectedReportId}
            onSelectReport={handleSelectReport}
            onMapCenterChange={setMapCenter}
            leftSidebarOpen={true}
            rightSidebarOpen={showDesktopRightPanel}
          />
        </div>

        {/* ACTIVE SQUAD NAVIGATION HUD BANNER (Top-Center when MULAI NAVIGASI REGU is active) */}
        {isSquadNavigating && activeRoute && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto absolute top-3 left-1/2 -translate-x-1/2 z-30 max-w-[92vw] flex items-center gap-3 px-4 py-2 rounded-xl bg-emerald-950/95 border border-emerald-400/80 backdrop-blur-md shadow-tactical"
          >
            <Compass
              className="h-4 w-4 text-emerald-300 shrink-0 animate-pulse motion-reduce:animate-none"
              aria-hidden="true"
            />
            <div className="text-xs text-emerald-100 leading-tight">
              <span className="font-extrabold uppercase tracking-wider text-emerald-300">
                NAVIGASI REGU AKTIF
              </span>{' '}
              • {activeRoute.originName} → {activeRoute.destinationName}{' '}
              <span className="font-mono font-bold tabular-telemetry">
                ({activeRoute.distanceKm.toFixed(1)} KM • {activeRoute.durationMinutes} MNT)
              </span>
            </div>
            <button
              type="button"
              onClick={handleToggleSquadNavigation}
              className="tactical-focus cursor-pointer px-2.5 py-1 rounded-lg bg-[#0B0F19]/80 border border-emerald-400/50 text-[11px] font-bold text-emerald-200 hover:bg-[#0B0F19] transition-colors shrink-0"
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
            className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-40 max-w-[92vw] px-4 py-2.5 rounded-xl bg-[#F0EFE0]/95 border-2 border-[#304B8E] text-xs font-bold text-[#162238] shadow-tactical backdrop-blur-md ${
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
              isCalculatingRoute={isCalculatingRoute}
              activeRoute={activeRoute}
              blockingReportsCount={blockingReportsCount}
            />
          </div>

          {/* RIGHT PANEL: LAPORAN LAPANGAN — Fajri */}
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
                onClose={() => setShowDesktopRightPanel(false)}
              />
            </div>
          )}
        </div>

        {/* MOBILE SLIDE-UP DRAWER SHEET (< lg) */}
        {mobileSheet !== 'none' && (
          <div
            className="lg:hidden fixed inset-0 z-40 flex flex-col justify-end bg-[#0B0F19]/75 backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget) setMobileSheet('none');
            }}
          >
            <div className="w-full h-[78vh] max-h-[680px]">
              {mobileSheet === 'controls' ? (
                <LeftControlPanel
                  volcanoStatus={volcanoStatus}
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
                  isCalculatingRoute={isCalculatingRoute}
                  activeRoute={activeRoute}
                  blockingReportsCount={blockingReportsCount}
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
                  onClose={() => setMobileSheet('none')}
                />
              )}
            </div>
          </div>
        )}

        {/* MOBILE THUMB-ZONE BOTTOM NAVIGATION & ONE-TAP ACTION BAR (< lg, >= 48px targets, gap-2) */}
        <nav
          aria-label="Navigasi taktis mobile PANDU"
          className="lg:hidden pointer-events-auto absolute inset-x-0 bottom-0 z-30 bg-[#F0EFE0]/95 border-t border-[#4688BD] backdrop-blur-md px-3 pt-2.5 pb-safe"
        >
          <div className="grid grid-cols-[auto_auto_1fr] items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setMobileSheet((prev) => (prev === 'controls' ? 'none' : 'controls'))
              }
              aria-expanded={mobileSheet === 'controls'}
              className={`tactical-focus cursor-pointer min-h-[48px] px-3.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors duration-150 ${
                mobileSheet === 'controls'
                  ? 'bg-[#83D7EA]/55 border-[#304B8E] text-[#162238]'
                  : 'bg-[#83D7EA]/30 border-[#4688BD] text-[#162238]'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              <span>Kontrol</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileSheet((prev) => (prev === 'reports' ? 'none' : 'reports'))}
              aria-expanded={mobileSheet === 'reports'}
              className={`tactical-focus cursor-pointer min-h-[48px] px-3.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors duration-150 ${
                mobileSheet === 'reports'
                  ? 'bg-[#83D7EA]/55 border-[#304B8E] text-[#162238]'
                  : 'bg-[#83D7EA]/30 border-[#4688BD] text-[#162238]'
              }`}
            >
              <Radio className="h-4 w-4 text-[#304B8E]" aria-hidden="true" />
              <span>Laporan</span>
              <span className="px-1.5 py-0.5 rounded-full bg-[#F0EFE0] text-[10px] font-mono tabular-telemetry text-[#162238]">
                {fieldReports.filter((r) => !r.resolvedAt).length}
              </span>
            </button>

            {isSar && (
              <button
                type="button"
                onClick={() => { setMobileSheet('none'); setIsCreateReportOpen(true); }}
                className="tactical-focus cursor-pointer min-h-[48px] px-4 rounded-xl bg-[#304B8E] hover:bg-[#253B73] active:brightness-95 text-white font-extrabold text-xs uppercase tracking-wider shadow-navy-glow flex items-center justify-center gap-2 transition-colors duration-150"
              >
                <AlertOctagon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">BUAT LAPORAN</span>
              </button>
            )}
          </div>
        </nav>

        {/* Quick Mobile Squad Nav Floating Pill when navigating */}
        {isSquadNavigating && (
          <button
            type="button"
            onClick={handleToggleSquadNavigation}
            className="lg:hidden tactical-focus cursor-pointer absolute right-3 bottom-24 z-30 min-h-[44px] px-3.5 rounded-full bg-[#10B981] text-[#0B0F19] font-extrabold text-xs uppercase tracking-wider shadow-lg flex items-center gap-1.5"
          >
            <Navigation className="h-4 w-4" aria-hidden="true" />
            <span>Stop Nav</span>
          </button>
        )}
      </main>

      {/* ONE-TAP REPORT MODAL */}
      <OneTapReportModal
        isOpen={isReportModalOpen}
        onClose={() => setIsReportModalOpen(false)}
        defaultCoordinates={defaultOneTapCoords}
        isOffline={isOffline}
        onSubmitOneTap={handleSubmitOneTapReport}
      />

      {/* CREATE FIELD REPORT MODAL — Fajri, SAR only */}
      <CreateReportModal
        open={isCreateReportOpen}
        onClose={() => setIsCreateReportOpen(false)}
        onCreated={() => { void frRefresh(); showToast('Laporan lapangan berhasil dikirim.'); }}
        pickedLocation={pickedLocation}
      />
    </div>
  );
}

export default App;
