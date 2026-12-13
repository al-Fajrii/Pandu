import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Flame,
  Layers,
  Lock,
  Mountain,
  RefreshCw,
  Route,
  ShieldCheck,
  Truck,
  Users,
  Wind,
  X,
} from 'lucide-react';
import type {
  EvacuationRouteResult,
  LayerVisibility,
  SarVehicleProfile,
  TacticalPoint,
  VolcanoAlertLevel,
  VolcanoStatus,
  VolcanoSummary,
} from '../types/tactical';
import type { UserRole } from '../features/auth/types';

export interface TrackedUserItem {
  id: string;
  userId?: string;
  name: string;
  role: string;
  lat: number;
  lng: number;
  inDangerZone: boolean;
  volcanoName: string | null;
  updatedAt: string;
}

interface LeftControlPanelProps {
  volcanoStatus: VolcanoStatus;
  volcanoList?: VolcanoSummary[];
  selectedVolcanoCode?: string;
  onSelectVolcanoCode?: (code: string) => void;
  layers: LayerVisibility;
  onToggleLayer: (layerKey: keyof LayerVisibility) => void;
  originOptions: TacticalPoint[];
  destinationOptions: TacticalPoint[];
  selectedOriginId: string;
  selectedDestinationId: string;
  vehicleProfile: SarVehicleProfile;
  onOriginChange: (id: string) => void;
  onDestinationChange: (id: string) => void;
  onVehicleProfileChange: (profile: SarVehicleProfile) => void;
  onRecalculateRoute: () => void;
  onUseCurrentLocation?: () => void;
  isCalculatingRoute: boolean;
  activeRoute: EvacuationRouteResult | null;
  blockingReportsCount: number;
  userRole?: UserRole | null;
  isLoggedIn?: boolean;
  onOpenAuth?: () => void;
  trackedUsers?: TrackedUserItem[];
  onFocusUser?: (coords: [number, number]) => void;
  onCloseMobile?: () => void;
}

const VEHICLE_PROFILES: Array<{
  id: SarVehicleProfile;
  shortLabel: string;
  desc: string;
}> = [
  {
    id: 'evac_truck',
    shortLabel: 'Truk / Ambulans',
    desc: 'Hanya jalan utama beraspal (hindari jalan sempit & off-road)',
  },
  {
    id: 'tactical_4x4',
    shortLabel: 'Taktis 4x4',
    desc: 'Unit SAR 4WD, membuka akses jalan desa dan jalur kebun darurat',
  },
  {
    id: 'recon_trail',
    shortLabel: 'Trail / Recon',
    desc: 'Motor trail & tim jalan kaki SAR untuk titik terisolasi',
  },
];

const ALERT_LEVEL_LABELS: Record<VolcanoAlertLevel, string> = {
  'Level I NORMAL': 'NORMAL (LEVEL I)',
  'Level II WASPADA': 'WASPADA (LEVEL II)',
  'Level III SIAGA': 'SIAGA (LEVEL III)',
  'Level IV AWAS': 'AWAS (LEVEL IV)',
};

function formatEngineSource(source: EvacuationRouteResult['source']): string {
  switch (source) {
    case 'valhalla-osm':
      return 'FOSSGIS OSM + Multi-Hazard A*';
    case 'osm-graph-astar':
      return 'Graf Jalan OSM Lokal (A* Offline)';
    case 'openrouteservice':
      return 'OpenRouteService + Avoid Polygons';
    case 'laravel-api':
      return 'MAGMA-SAR Routing API';
    case 'turf-offline-engine':
      return 'Turf.js Geometric Fallback';
  }
}

export const LeftControlPanel: React.FC<LeftControlPanelProps> = ({
  volcanoStatus,
  volcanoList = [],
  selectedVolcanoCode = 'MER',
  onSelectVolcanoCode,
  layers,
  onToggleLayer,
  originOptions,
  destinationOptions,
  selectedOriginId,
  selectedDestinationId,
  vehicleProfile,
  onOriginChange,
  onDestinationChange,
  onVehicleProfileChange,
  onRecalculateRoute,
  onUseCurrentLocation,
  isCalculatingRoute,
  activeRoute,
  blockingReportsCount,
  userRole = null,
  isLoggedIn = false,
  onOpenAuth,
  trackedUsers = [],
  onFocusUser,
  onCloseMobile,
}) => {
  const [activityExpanded, setActivityExpanded] = useState<boolean>(false);
  const canSeeToggles = userRole === 'SAR' || userRole === 'ADMIN';

  const layerControls: Array<{
    key: keyof LayerVisibility;
    label: string;
    meta: string;
    dotClass: string;
    switchActiveClass: string;
  }> = [
    {
      key: 'volcanicHazard',
      label: 'Zona Bahaya Vulkanik',
      meta: `KRB III ${volcanoStatus.krbRadiusKm} KM`,
      dotClass: 'bg-[#EF4444]',
      switchActiveClass: 'bg-[#EF4444]',
    },
    {
      key: 'laharAndAsh',
      label: 'Alur Lahar & Sebaran Abu',
      meta: `Hulu Sungai & Angin ${volcanoStatus.windDirection}`,
      dotClass: 'bg-[#F97316]',
      switchActiveClass: 'bg-[#F97316]',
    },
    {
      key: 'landslideZone',
      label: 'Rawan Gerakan Tanah',
      meta: 'Area Rawan Longsor',
      dotClass: 'bg-[#EAB308]',
      switchActiveClass: 'bg-[#EAB308]',
    },
    {
      key: 'evacuationRoute',
      label: 'Jalur Evakuasi Utama',
      meta: 'Rute Menuju Zona Aman',
      dotClass: 'bg-[#10B981]',
      switchActiveClass: 'bg-[#10B981]',
    },
    {
      key: 'fieldReports',
      label: 'Laporan Tim Lapangan',
      meta: `${blockingReportsCount} titik hambatan aktif`,
      dotClass: 'bg-[#304B8E]',
      switchActiveClass: 'bg-[#304B8E]',
    },
    {
      key: 'osmRoadGraph',
      label: 'Jaringan Jalan OSM',
      meta: `Koridor Sekitar ${volcanoStatus.name}`,
      dotClass: 'bg-[#06B6D4]',
      switchActiveClass: 'bg-[#06B6D4]',
    },
  ];

  const totalLayers = layerControls.length;
  const activeLayersCount = layerControls.filter((c) => layers[c.key]).length;
  const selectedProfileMeta =
    VEHICLE_PROFILES.find((p) => p.id === vehicleProfile) ?? VEHICLE_PROFILES[1];

  return (
    <aside
      aria-label="Sistem Kontrol Taktis PANDU"
      className="pointer-events-auto flex flex-col w-full lg:w-[304px] h-full rounded-t-2xl lg:rounded-xl bg-[#F0EFE0]/95 border border-[#4688BD]/70 backdrop-blur-md shadow-tactical overflow-hidden"
    >
      {/* Unified Panel Header */}
      <div className="px-4 py-3 border-b border-[#4688BD]/45 bg-[#83D7EA]/35 flex items-center justify-between gap-2 shrink-0">
        <h2 className="text-xs font-extrabold uppercase tracking-[0.09em] text-[#162238]">
          SISTEM KONTROL TAKTIS
        </h2>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Tutup panel kontrol"
            className="lg:hidden tactical-focus flex h-10 w-10 items-center justify-center rounded-lg bg-[#F0EFE0] border border-[#4688BD] text-[#162238] hover:border-[#304B8E] active:brightness-95 transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Scrollable Inner Widgets */}
      <div className="flex-1 overflow-y-auto tactical-scroll p-3 space-y-3 pb-safe lg:pb-3">
        {/* 1. ACTIVITY WIDGET */}
        <section className="rounded-xl bg-[#83D7EA]/30 border border-[#4688BD]/50 p-3 space-y-2.5">
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-[#304B8E]" aria-hidden="true" />
            <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#162238]">
              INFO GUNUNG API MAGMA
            </h3>
          </div>

          {volcanoList.length > 0 && onSelectVolcanoCode && (
            <div>
              <label
                htmlFor="left-panel-volcano-select"
                className="block text-[11px] font-bold text-[#334A6E] mb-1"
              >
                Pilih Gunung Api
              </label>
              <select
                id="left-panel-volcano-select"
                value={selectedVolcanoCode}
                onChange={(e) => onSelectVolcanoCode(e.target.value)}
                className="tactical-focus cursor-pointer w-full min-h-[40px] rounded-lg bg-[#F8F7EE] border border-[#4688BD]/75 hover:border-[#304B8E] px-2.5 py-1.5 text-xs font-bold text-[#162238]"
              >
                {volcanoList.map((v) => (
                  <option key={v.code} value={v.code}>
                    {v.name} ({v.alertLevel.replace('Level ', '')})
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={() => setActivityExpanded((v) => !v)}
            aria-expanded={activityExpanded}
            className="tactical-focus cursor-pointer w-full min-h-[56px] text-left rounded-lg bg-[#F0EFE0] border border-[#4688BD]/70 hover:border-[#304B8E] px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors duration-150 active:brightness-95"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#304B8E] text-white shadow-sm">
                <Flame className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#334A6E] truncate">
                  {volcanoStatus.name}
                </div>
                <div className="text-xs font-extrabold text-[#B91C1C] tracking-wide truncate">
                  {ALERT_LEVEL_LABELS[volcanoStatus.alertLevel]}
                </div>
                <div className="text-[10px] font-semibold text-[#334A6E] truncate">
                  {volcanoStatus.province}
                </div>
              </div>
            </div>
            {activityExpanded ? (
              <ChevronDown className="h-4 w-4 text-[#304B8E] shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[#304B8E] shrink-0" aria-hidden="true" />
            )}
          </button>

          {activityExpanded && (
            <div className="mt-2.5 space-y-2">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-[#F0EFE0] border border-[#4688BD]/50 p-2">
                  <div className="text-[10px] font-medium text-[#334A6E]">Gempa 24j</div>
                  <div className="text-xs font-mono font-bold text-[#162238] tabular-telemetry">
                    {volcanoStatus.seismicEvents24h}
                  </div>
                </div>
                <div className="rounded-lg bg-[#F0EFE0] border border-[#4688BD]/50 p-2">
                  <div className="flex items-center gap-1 text-[10px] font-medium text-[#334A6E]">
                    <Mountain className="h-3 w-3 text-[#304B8E]" aria-hidden="true" />
                    <span>Abu</span>
                  </div>
                  <div className="text-xs font-mono font-bold text-[#162238] tabular-telemetry">
                    {volcanoStatus.ashColumnHeightM}m
                  </div>
                </div>
                <div className="rounded-lg bg-[#F0EFE0] border border-[#4688BD]/50 p-2">
                  <div className="flex items-center gap-1 text-[10px] font-medium text-[#334A6E]">
                    <Wind className="h-3 w-3 text-[#4688BD]" aria-hidden="true" />
                    <span>Angin</span>
                  </div>
                  <div className="text-[11px] font-bold text-[#162238] truncate">
                    {volcanoStatus.windDirection}
                  </div>
                </div>
              </div>
              <p className="text-[11px] leading-relaxed text-[#162238] bg-[#F0EFE0] border border-[#4688BD]/50 rounded-lg p-2.5">
                {volcanoStatus.recommendation}
              </p>
            </div>
          )}
        </section>

        {/* 2. RADAR LAYER TOGGLE (SAR & ADMIN saja) */}
        {canSeeToggles && (
        <section className="rounded-xl bg-[#83D7EA]/30 border border-[#4688BD]/50 p-3">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2">
              <Layers className="h-3.5 w-3.5 text-[#304B8E]" aria-hidden="true" />
              <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#162238]">
                RADAR LAYER TOGGLE
              </h3>
            </div>
            <span className="text-[10px] font-mono font-bold text-[#304B8E] tabular-telemetry">
              {activeLayersCount}/{totalLayers} ON
            </span>
          </div>

          <div className="space-y-1.5">
            {layerControls.map((item) => {
              const active = layers[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  role="switch"
                  aria-checked={active}
                  onClick={() => onToggleLayer(item.key)}
                  className={`tactical-focus cursor-pointer w-full min-h-[42px] px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2.5 text-left transition-colors duration-150 ${
                    active
                      ? 'bg-[#F0EFE0] border-[#4688BD]/80'
                      : 'bg-[#F0EFE0]/60 border-[#4688BD]/35 hover:border-[#4688BD]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      aria-hidden="true"
                      className={`h-2.5 w-2.5 rounded-full shrink-0 transition-opacity ${
                        item.dotClass
                      } ${active ? 'opacity-100' : 'opacity-35'}`}
                    />
                    <div className="min-w-0">
                      <div
                        className={`text-xs leading-tight truncate transition-colors ${
                          active ? 'text-[#162238] font-bold' : 'text-[#334A6E]'
                        }`}
                      >
                        {item.label}
                      </div>
                      <div className="text-[10px] font-mono font-medium text-[#334A6E] truncate">
                        {item.meta}
                      </div>
                    </div>
                  </div>

                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 ${
                      active
                        ? `${item.switchActiveClass} border-transparent`
                        : 'bg-[#83D7EA]/45 border-[#4688BD]/70'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform duration-150 ${
                        active ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
        )}

        {/* 3. SAFE-ROUTING & LOKASI SAAT INI */}
        <section className="rounded-xl bg-[#83D7EA]/30 border border-[#4688BD]/50 p-3 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <Route className="h-3.5 w-3.5 text-[#059669] mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#162238] leading-tight">
                  {canSeeToggles ? 'RUTE EVAKUASI TIM SAR' : 'RUTE EVAKUASI PUBLIK'}
                </h3>
                <div className="text-[10px] font-mono font-semibold uppercase tracking-wider text-[#334A6E]">
                  {volcanoStatus.name}
                </div>
              </div>
            </div>
            {isLoggedIn && (
              <button
                type="button"
                onClick={onRecalculateRoute}
                disabled={isCalculatingRoute}
                aria-label="Hitung ulang rute aman"
                title="Hitung Ulang Rute Aman"
                className="tactical-focus cursor-pointer flex h-9 w-9 lg:h-8 lg:w-8 items-center justify-center rounded-lg bg-[#F0EFE0] border border-[#4688BD] hover:border-[#304B8E] text-[#304B8E] transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    isCalculatingRoute ? 'animate-spin motion-reduce:animate-none' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>

          {!isLoggedIn ? (
            <div className="rounded-lg bg-[#F0EFE0] border border-[#4688BD]/60 p-3 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-[#162238]">
                <Lock className="h-4 w-4 text-[#304B8E] shrink-0 mt-0.5" aria-hidden="true" />
                <p className="leading-snug">
                  Masuk terlebih dahulu untuk mengakses rute dari lokasi Anda ke zona aman dan membagi lokasi GPS saat evakuasi.
                </p>
              </div>
              {onOpenAuth && (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="tactical-focus cursor-pointer w-full min-h-[40px] rounded-lg bg-[#304B8E] text-white text-xs font-bold hover:opacity-90 transition-opacity"
                >
                  Masuk Akun Pandu
                </button>
              )}
            </div>
          ) : (
            <>
              {onUseCurrentLocation && (
                <button
                  type="button"
                  onClick={onUseCurrentLocation}
                  className="tactical-focus cursor-pointer w-full min-h-[40px] rounded-lg bg-[#304B8E] text-white px-3 py-2 text-xs font-bold flex items-center justify-center gap-2 hover:opacity-90 transition-opacity active:scale-95"
                >
                  <Crosshair className="h-4 w-4" aria-hidden="true" />
                  <span>Gunakan Lokasi Saat Ini</span>
                </button>
              )}

              {canSeeToggles && (
                <>
                  {/* Profil Kendaraan / Unit SAR */}
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold text-[#334A6E]">
                      <Truck className="h-3 w-3 text-[#304B8E]" aria-hidden="true" />
                      <span>Profil Unit SAR</span>
                    </div>
                    <div
                      role="group"
                      aria-label="Pilih profil kendaraan regu SAR"
                      className="relative grid grid-cols-3 rounded-lg bg-cmd-ivory border border-cmd-steel p-1"
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          transform: `translateX(${Math.max(
                            0,
                            VEHICLE_PROFILES.findIndex((p) => p.id === vehicleProfile)
                          ) * 100}%)`,
                        }}
                        className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(33.3333%-2.66px)] rounded-md bg-cmd-navy transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                      />
                      {VEHICLE_PROFILES.map((prof) => {
                        const selected = vehicleProfile === prof.id;
                        return (
                          <button
                            key={prof.id}
                            type="button"
                            onClick={() => onVehicleProfileChange(prof.id)}
                            aria-pressed={selected}
                            className={`relative z-10 tactical-focus cursor-pointer py-1.5 px-1 rounded-md text-[10px] font-bold leading-tight text-center transition-colors duration-200 active:scale-95 ${
                              selected
                                ? 'text-cmd-ivory font-extrabold'
                                : 'text-ink-muted hover:text-ink-primary'
                            }`}
                          >
                            {prof.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-[#334A6E] leading-snug">
                      {selectedProfileMeta.desc}
                    </p>
                  </div>

                  {/* Horizontal Asal -> Tujuan Selectors */}
                  <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2 pb-2.5 border-b border-[#4688BD]/40">
                    <div className="min-w-0">
                      <label
                        htmlFor="route-origin-select"
                        className="block text-[10px] font-bold text-[#334A6E] mb-1"
                      >
                        Titik Asal
                      </label>
                      <select
                        id="route-origin-select"
                        value={selectedOriginId}
                        onChange={(e) => onOriginChange(e.target.value)}
                        className="tactical-focus cursor-pointer w-full min-h-[38px] lg:min-h-[34px] rounded-lg bg-[#F8F7EE] border border-[#4688BD]/75 hover:border-[#304B8E] px-2 py-1 text-xs lg:text-[11px] font-bold text-[#162238] truncate"
                      >
                        {originOptions.map((pt) => (
                          <option key={pt.id} value={pt.id}>
                            {pt.shortName}
                          </option>
                        ))}
                      </select>
                    </div>

                    <ArrowRight className="h-4 w-4 text-[#304B8E] mb-2 shrink-0" aria-hidden="true" />

                    <div className="min-w-0">
                      <label
                        htmlFor="route-destination-select"
                        className="block text-[10px] font-bold text-[#334A6E] mb-1"
                      >
                        Posko Aman
                      </label>
                      <select
                        id="route-destination-select"
                        value={selectedDestinationId}
                        onChange={(e) => onDestinationChange(e.target.value)}
                        className="tactical-focus cursor-pointer w-full min-h-[38px] lg:min-h-[34px] rounded-lg bg-[#F8F7EE] border border-[#4688BD]/75 hover:border-[#304B8E] px-2 py-1 text-xs lg:text-[11px] font-bold text-[#162238] truncate"
                      >
                        {destinationOptions.map((pt) => (
                          <option key={pt.id} value={pt.id}>
                            {pt.shortName}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {/* Status, Avoided Hazards & Tactical Warnings */}
          {isLoggedIn && activeRoute && (
            <div className="space-y-2">
              <div className="rounded-lg bg-[#F0EFE0] border border-[#4688BD]/60 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-extrabold">
                    {activeRoute.safetyStatus === 'AMAN' ? (
                      <ShieldCheck className="h-3.5 w-3.5 text-[#047857]" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-[#B45309]" aria-hidden="true" />
                    )}
                    <span
                      className={
                        activeRoute.safetyStatus === 'AMAN'
                          ? 'text-[#047857]'
                          : 'text-[#B45309]'
                      }
                    >
                      {activeRoute.safetyStatus === 'AMAN' ? 'Rute Aman' : 'Perlu Perhatian'}
                    </span>
                  </span>
                  <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#83D7EA]/45 text-[#162238]">
                    {formatEngineSource(activeRoute.source)}
                  </span>
                </div>

                {/* Daftar Bahaya yang Berhasil Dihindari */}
                {activeRoute.avoidedHazardsSummary.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {activeRoute.avoidedHazardsSummary.map((item) => (
                      <span
                        key={item}
                        className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-[#065F46] border border-emerald-600/30"
                      >
                        Bebas {item}
                      </span>
                    ))}
                  </div>
                )}

                {/* Peringatan Taktis bila melewati zona penalti menengah atau offroad */}
                {activeRoute.warnings.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[#4688BD]/35">
                    {activeRoute.warnings.map((warn, idx) => (
                      <div
                        key={idx}
                        className="text-[10px] font-semibold text-[#92400E] bg-amber-500/15 border border-amber-500/40 rounded px-2 py-1 leading-snug"
                      >
                        {warn}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono text-[#334A6E] bg-[#F0EFE0] border border-[#4688BD]/60 rounded-lg px-3 py-2 tabular-telemetry">
                <span>
                  JARAK{' '}
                  <strong className="text-[#162238]">{activeRoute.distanceKm.toFixed(1)} KM</strong>
                </span>
                <span className="text-[#4688BD]" aria-hidden="true">
                  |
                </span>
                <span>
                  ETA{' '}
                  <strong className="text-[#047857]">{activeRoute.durationMinutes} MNT</strong>
                </span>
              </div>
            </div>
          )}
        </section>

        {/* 4. PANTAUAN LOKASI PENGGUNA (ADMIN & SAR) */}
        {canSeeToggles && (
          <section className="rounded-xl bg-[#83D7EA]/30 border border-[#4688BD]/50 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-3.5 w-3.5 text-[#304B8E]" aria-hidden="true" />
                <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#162238]">
                  {userRole === 'ADMIN' ? 'PANTAUAN PENGGUNA' : 'PANTAUAN WARGA (PUBLIK)'}
                </h3>
              </div>
              <span className="text-[10px] font-mono font-bold text-[#304B8E]">
                {trackedUsers.length} aktif
              </span>
            </div>

            {trackedUsers.length === 0 ? (
              <p className="text-[11px] text-[#334A6E] bg-[#F0EFE0] border border-[#4688BD]/50 rounded-lg p-2.5">
                {userRole === 'ADMIN'
                  ? 'Belum ada pengguna Publik atau SAR yang membagikan lokasi GPS.'
                  : 'Belum ada pengguna Publik yang membagikan lokasi GPS.'}
              </p>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto tactical-scroll pr-0.5">
                {trackedUsers.map((u) => (
                  <div
                    key={u.id || u.userId}
                    className={`rounded-lg border p-2 flex items-center justify-between gap-2 ${
                      u.inDangerZone
                        ? 'bg-red-50 border-[#EF4444]'
                        : 'bg-[#F0EFE0] border-[#4688BD]/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-[#162238] truncate">
                          {u.name}
                        </span>
                        <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#304B8E] text-white">
                          {u.role}
                        </span>
                        {u.inDangerZone && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#EF4444] text-white">
                            ZONA BAHAYA
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-[#334A6E] truncate">
                        {u.lat.toFixed(4)}, {u.lng.toFixed(4)}
                        {u.volcanoName ? ` (${u.volcanoName})` : ''}
                      </div>
                    </div>
                    {onFocusUser && (
                      <button
                        type="button"
                        onClick={() => onFocusUser([u.lng, u.lat])}
                        className="tactical-focus cursor-pointer shrink-0 rounded-md bg-[#304B8E] text-white px-2 py-1 text-[10px] font-bold hover:opacity-90"
                      >
                        Fokus
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </aside>
  );
};
