import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FeatureCollection, Geometry } from 'geojson';
import { Info, Minus, Mountain, Plus, ShieldAlert, TriangleAlert, X } from 'lucide-react';
import { getMerapiOsmRoadGeoJson } from '../data/merapiOsmRoadGraph';
import { buildVolcanoKrbGeoJson, getKrbVolcano, KRB_SOURCE } from '../data/krbZones';
import { MAP_TOKENS, ZONE_PAINT_SPECS } from '../features/hazard-map/tokens.ts';
import { loadSimulatedMagmaBulletins } from '../services/magmaService';
import {
  buildRadarRingsForCenter,
  type VolcanoCatalogItem,
} from '../services/volcanoAtlas';
import type {
  EvacuationRouteResult,
  HazardZoneRecord,
  LayerVisibility,
  RoadReport,
  TacticalPoint,
  VolcanoSummary,
} from '../types/tactical';

export interface TrackedUserEntry {
  userId: string;
  name: string;
  role: 'PUBLIC' | 'SAR' | 'ADMIN';
  lat: number;
  lng: number;
  inDangerZone: boolean;
  volcanoName?: string | null;
  updatedAt: string;
}

interface TacticalMapProps {
  hazardZones: HazardZoneRecord[];
  roadReports: RoadReport[];
  tacticalPoints: TacticalPoint[];
  activeRoute: EvacuationRouteResult | null;
  volcanoes: VolcanoSummary[];
  volcanoesAreSimulated: boolean;
  selectedVolcanoCode?: string;
  selectedVolcano?: VolcanoCatalogItem;
  trackedUsers?: TrackedUserEntry[];
  userLocation?: [number, number] | null;
  layers: LayerVisibility;
  flyToTarget: { coordinates: [number, number]; zoom?: number; nonce: number } | null;
  selectedReportId: string | null;
  onSelectReport: (report: RoadReport) => void;
  onSelectVolcano?: (volcano: VolcanoSummary) => void;
  onMapCenterChange?: (coords: [number, number]) => void;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
}

const OPENFREEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

const EMPTY_FC: FeatureCollection<Geometry> = {
  type: 'FeatureCollection',
  features: [],
};

function formatTimeWib(iso: string): string {
  try {
    return (
      new Date(iso).toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jakarta',
      }) + ' WIB'
    );
  } catch {
    return '--:-- WIB';
  }
}

function createPopupDom(title: string, lines: string[]): HTMLElement {
  const container = document.createElement('div');
  container.className = 'space-y-1 max-w-[240px] text-ink-primary';

  const heading = document.createElement('div');
  heading.className = 'text-[16px] font-bold text-ink-primary';
  heading.textContent = title;
  container.appendChild(heading);

  for (const line of lines) {
    const row = document.createElement('div');
    row.className = 'text-[14px] text-ink-muted';
    row.textContent = line;
    container.appendChild(row);
  }

  return container;
}

function shortVolcanoName(name: string): string {
  return name.replace(/^Gunung\s+/i, '').toUpperCase();
}

function buildVolcanoPopupLines(volcano: VolcanoSummary): string[] {
  const [lng, lat] = volcano.coordinates;
  const krb = getKrbVolcano(volcano.code);
  let krbLine = 'Zona KRB: skematik (belum ada poligon resmi)';
  if (krb) {
    const counts: Record<1 | 2 | 3, number> = { 1: 0, 2: 0, 3: 0 };
    for (const zone of krb.zones) {
      counts[zone.level] += 1;
    }
    krbLine =
      `Zona KRB resmi: AMAN/KRB I ${counts[1]}, WASPADA/KRB II ${counts[2]}, ` +
      `BAHAYA/KRB III ${counts[3]}${krb.year ? ` (${krb.year})` : ''}`;
  }
  return [
    `Status: ${volcano.alertLevel}`,
    `Provinsi: ${volcano.province}`,
    `Elevasi: ${volcano.elevationM.toLocaleString('id-ID')} m`,
    `Koordinat: ${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    `Pembaruan: ${formatTimeWib(volcano.updatedAt)}`,
    krbLine,
  ];
}

function createWarningTriangleElement(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3');
  const line1 = document.createElementNS(ns, 'path');
  line1.setAttribute('d', 'M12 9v4');
  const line2 = document.createElementNS(ns, 'path');
  line2.setAttribute('d', 'M12 17h.01');

  svg.appendChild(path);
  svg.appendChild(line1);
  svg.appendChild(line2);
  return svg;
}

function ensureTacticalLayers(map: maplibregl.Map): void {
  if (!map.getSource('osm-road-graph-source')) {
    map.addSource('osm-road-graph-source', {
      type: 'geojson',
      data: getMerapiOsmRoadGeoJson(),
    });
  }
  if (!map.getLayer('osm-road-graph-casing')) {
    map.addLayer({
      id: 'osm-road-graph-casing',
      type: 'line',
      source: 'osm-road-graph-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.inkPrimary,
        'line-width': 3.2,
        'line-opacity': 0.35,
      },
    });
  }
  if (!map.getLayer('osm-road-graph-line')) {
    map.addLayer({
      id: 'osm-road-graph-line',
      type: 'line',
      source: 'osm-road-graph-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': [
          'match',
          ['get', 'highway'],
          'track',
          MAP_TOKENS.hazardYellow,
          'primary',
          MAP_TOKENS.cmdSteel,
          MAP_TOKENS.inkMuted,
        ],
        'line-width': ['match', ['get', 'highway'], 'primary', 2.4, 1.8],
        'line-dasharray': [2, 1.5],
        'line-opacity': 0.72,
      },
    });
  }

  // 1. Zona Aman (titik 2 6, 2 px, isian 25%)
  if (!map.getSource('safe-zone-source')) {
    map.addSource('safe-zone-source', { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer('safe-zone-fill')) {
    map.addLayer({
      id: 'safe-zone-fill',
      type: 'fill',
      source: 'safe-zone-source',
      paint: {
        'fill-color': ZONE_PAINT_SPECS.AMAN.fillColor,
        'fill-opacity': ZONE_PAINT_SPECS.AMAN.fillOpacity,
      },
    });
  }
  if (!map.getLayer('safe-zone-outline')) {
    map.addLayer({
      id: 'safe-zone-outline',
      type: 'line',
      source: 'safe-zone-source',
      paint: {
        'line-color': ZONE_PAINT_SPECS.AMAN.lineColor,
        'line-width': ZONE_PAINT_SPECS.AMAN.lineWidth,
        'line-dasharray': ZONE_PAINT_SPECS.AMAN.lineDasharray ?? [2, 6],
      },
    });
  }

  // 2. Sektor Sebaran Abu (Rawan: putus 8 6, 3 px, isian 40%)
  if (!map.getSource('ash-plume-source')) {
    map.addSource('ash-plume-source', { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer('ash-plume-fill')) {
    map.addLayer({
      id: 'ash-plume-fill',
      type: 'fill',
      source: 'ash-plume-source',
      paint: {
        'fill-color': ZONE_PAINT_SPECS.RAWAN.fillColor,
        'fill-opacity': ZONE_PAINT_SPECS.RAWAN.fillOpacity,
      },
    });
  }
  if (!map.getLayer('ash-plume-outline')) {
    map.addLayer({
      id: 'ash-plume-outline',
      type: 'line',
      source: 'ash-plume-source',
      paint: {
        'line-color': ZONE_PAINT_SPECS.RAWAN.lineColor,
        'line-width': ZONE_PAINT_SPECS.RAWAN.lineWidth,
        'line-dasharray': ZONE_PAINT_SPECS.RAWAN.lineDasharray ?? [8, 6],
      },
    });
  }

  // 3. Zona Rawan Gerakan Tanah / Longsor (putus 8 6, 3 px, isian 40%)
  if (!map.getSource('landslide-zone-source')) {
    map.addSource('landslide-zone-source', { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer('landslide-zone-fill')) {
    map.addLayer({
      id: 'landslide-zone-fill',
      type: 'fill',
      source: 'landslide-zone-source',
      paint: {
        'fill-color': ZONE_PAINT_SPECS.RAWAN.fillColor,
        'fill-opacity': ZONE_PAINT_SPECS.RAWAN.fillOpacity,
      },
    });
  }
  if (!map.getLayer('landslide-zone-outline')) {
    map.addLayer({
      id: 'landslide-zone-outline',
      type: 'line',
      source: 'landslide-zone-source',
      paint: {
        'line-color': ZONE_PAINT_SPECS.RAWAN.lineColor,
        'line-width': ZONE_PAINT_SPECS.RAWAN.lineWidth,
        'line-dasharray': ZONE_PAINT_SPECS.RAWAN.lineDasharray ?? [8, 6],
      },
    });
  }

  // 4. Koridor Alur Banjir Lahar & APG (Bahaya: solid 4 px, isian 55%)
  if (!map.getSource('lahar-corridor-source')) {
    map.addSource('lahar-corridor-source', { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer('lahar-corridor-fill')) {
    map.addLayer({
      id: 'lahar-corridor-fill',
      type: 'fill',
      source: 'lahar-corridor-source',
      paint: {
        'fill-color': ZONE_PAINT_SPECS.BAHAYA.fillColor,
        'fill-opacity': ZONE_PAINT_SPECS.BAHAYA.fillOpacity,
      },
    });
  }
  if (!map.getLayer('lahar-corridor-outline')) {
    map.addLayer({
      id: 'lahar-corridor-outline',
      type: 'line',
      source: 'lahar-corridor-source',
      paint: {
        'line-color': ZONE_PAINT_SPECS.BAHAYA.lineColor,
        'line-width': ZONE_PAINT_SPECS.BAHAYA.lineWidth,
      },
    });
  }

  // 5. Zona KRB III resmi (Badan Geologi/BIG) + fallback radar skematik
  if (!map.getSource('volcanic-krb3-source')) {
    map.addSource('volcanic-krb3-source', { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer('volcanic-krb3-fill')) {
    map.addLayer({
      id: 'volcanic-krb3-fill',
      type: 'fill',
      source: 'volcanic-krb3-source',
      paint: {
        'fill-color': ZONE_PAINT_SPECS.BAHAYA.fillColor,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0.08, 10, 0.16, 13, 0.24],
      },
    });
  }
  if (!map.getLayer('volcanic-krb3-outline')) {
    map.addLayer({
      id: 'volcanic-krb3-outline',
      type: 'line',
      source: 'volcanic-krb3-source',
      paint: {
        'line-color': ZONE_PAINT_SPECS.BAHAYA.lineColor,
        'line-width': ZONE_PAINT_SPECS.BAHAYA.lineWidth,
      },
    });
  }

  if (!map.getSource('volcanic-radar-rings-source')) {
    map.addSource('volcanic-radar-rings-source', {
      type: 'geojson',
      data: buildVolcanoKrbGeoJson([]),
    });
  }
  if (!map.getLayer('volcanic-krb-outline')) {
    map.addLayer({
      id: 'volcanic-krb-outline',
      type: 'line',
      source: 'volcanic-radar-rings-source',
      minzoom: 8,
      filter: ['all', ['==', ['get', 'isSchematic'], false], ['!=', ['get', 'krbLevel'], 3]],
      paint: {
        'line-color': [
          'match',
          ['get', 'krbLevel'],
          1,
          MAP_TOKENS.safeEmerald,
          2,
          MAP_TOKENS.hazardYellow,
          MAP_TOKENS.cmdSteel,
        ],
        'line-width': ['match', ['get', 'krbLevel'], 1, 1, 2, 1.6, 1.1],
        'line-opacity': ['match', ['get', 'krbLevel'], 1, 0.55, 0.7],
        'line-dasharray': [6, 4],
      },
    });
  }
  if (!map.getLayer('volcanic-krb1-fill')) {
    map.addLayer(
      {
        id: 'volcanic-krb1-fill',
        type: 'fill',
        source: 'volcanic-radar-rings-source',
        minzoom: 8,
        filter: ['all', ['==', ['get', 'isSchematic'], false], ['==', ['get', 'krbLevel'], 1]],
        paint: {
          'fill-color': ZONE_PAINT_SPECS.AMAN.fillColor,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.03, 11, 0.07, 14, 0.12],
        },
      },
      map.getLayer('volcanic-krb3-fill') ? 'volcanic-krb3-fill' : undefined
    );
  }
  if (!map.getLayer('volcanic-krb2-fill')) {
    map.addLayer(
      {
        id: 'volcanic-krb2-fill',
        type: 'fill',
        source: 'volcanic-radar-rings-source',
        minzoom: 8,
        filter: ['all', ['==', ['get', 'isSchematic'], false], ['==', ['get', 'krbLevel'], 2]],
        paint: {
          'fill-color': ZONE_PAINT_SPECS.RAWAN.fillColor,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.05, 11, 0.1, 14, 0.18],
        },
      },
      map.getLayer('volcanic-krb3-fill') ? 'volcanic-krb3-fill' : undefined
    );
  }

  if (!map.getLayer('volcanic-radar-rings-line')) {
    map.addLayer({
      id: 'volcanic-radar-rings-line',
      type: 'line',
      source: 'volcanic-radar-rings-source',
      filter: ['==', ['get', 'isSchematic'], true],
      paint: {
        'line-color': [
          'match',
          ['get', 'statusCode'],
          4,
          MAP_TOKENS.hazardRed,
          3,
          MAP_TOKENS.hazardRed,
          2,
          MAP_TOKENS.hazardYellow,
          MAP_TOKENS.cmdSteel,
        ],
        'line-width': ['case', ['==', ['get', 'isKrb3Boundary'], true], 2.5, 1.5],
        'line-dasharray': [3, 3],
        'line-opacity': ['match', ['get', 'statusCode'], 1, 0.35, 0.7],
      },
    });
  }

  // 6. Buffer penghalang jalan aktif
  if (!map.getSource('obstacle-buffer-source')) {
    map.addSource('obstacle-buffer-source', { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer('obstacle-buffer-fill')) {
    map.addLayer({
      id: 'obstacle-buffer-fill',
      type: 'fill',
      source: 'obstacle-buffer-source',
      paint: {
        'fill-color': MAP_TOKENS.hazardRed,
        'fill-opacity': 0.35,
      },
    });
  }
  if (!map.getLayer('obstacle-buffer-outline')) {
    map.addLayer({
      id: 'obstacle-buffer-outline',
      type: 'line',
      source: 'obstacle-buffer-source',
      paint: {
        'line-color': MAP_TOKENS.hazardRed,
        'line-width': 3,
      },
    });
  }

  // 7. Jalur Evakuasi Utama (tepi cmd-ivory 10 px, garis rute 6 px tanpa glow)
  if (!map.getSource('evacuation-route-source')) {
    map.addSource('evacuation-route-source', { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer('evacuation-route-casing')) {
    map.addLayer({
      id: 'evacuation-route-casing',
      type: 'line',
      source: 'evacuation-route-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.cmdIvory,
        'line-width': 10,
      },
    });
  }
  if (!map.getLayer('evacuation-route-line')) {
    map.addLayer({
      id: 'evacuation-route-line',
      type: 'line',
      source: 'evacuation-route-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.safeEmerald,
        'line-width': 6,
      },
    });
  }
}

export const TacticalMap: React.FC<TacticalMapProps> = ({
  hazardZones,
  roadReports,
  tacticalPoints,
  activeRoute,
  volcanoes,
  volcanoesAreSimulated,
  selectedVolcanoCode,
  selectedVolcano,
  trackedUsers,
  userLocation,
  layers,
  flyToTarget,
  selectedReportId,
  onSelectReport,
  onSelectVolcano,
  onMapCenterChange,
  leftSidebarOpen,
  rightSidebarOpen,
}) => {
  const [showZoneLabels, setShowZoneLabels] = useState<boolean>(true);
  const [showMagmaInfo, setShowMagmaInfo] = useState<boolean>(false);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef<boolean>(false);
  const reportMarkersRef = useRef<maplibregl.Marker[]>([]);
  const pointMarkersRef = useRef<maplibregl.Marker[]>([]);
  const zoneLabelMarkersRef = useRef<maplibregl.Marker[]>([]);
  const routeBadgeMarkerRef = useRef<maplibregl.Marker | null>(null);
  const volcanoMarkersRef = useRef<maplibregl.Marker[]>([]);
  const trackedUserMarkersRef = useRef<maplibregl.Marker[]>([]);

  const osmRoadGeoJson = useMemo(() => getMerapiOsmRoadGeoJson(), []);
  const radarRingsGeoJson = useMemo(() => {
    const activeVolcanoSummary = selectedVolcanoCode
      ? volcanoes.filter((v) => v.code === selectedVolcanoCode)
      : volcanoes;
    const baseKrb = buildVolcanoKrbGeoJson(activeVolcanoSummary);
    if (!selectedVolcano) return baseKrb;
    const dynamicRings = buildRadarRingsForCenter(
      selectedVolcano.coordinates,
      selectedVolcano.krbRadiusKm
    );
    return {
      type: 'FeatureCollection' as const,
      features: [...baseKrb.features, ...dynamicRings.features],
    };
  }, [volcanoes, selectedVolcanoCode, selectedVolcano]);
  const krbCoverage = useMemo(() => {
    const withKrb = volcanoes.filter((volcano) => Boolean(getKrbVolcano(volcano.code))).length;
    return { withKrb, total: volcanoes.length };
  }, [volcanoes]);
  const krbLevelCoverage = useMemo(() => {
    const counts: Record<1 | 2 | 3, number> = { 1: 0, 2: 0, 3: 0 };
    for (const volcano of volcanoes) {
      const krb = getKrbVolcano(volcano.code);
      if (!krb) continue;
      for (const zone of krb.zones) {
        counts[zone.level] += 1;
      }
    }
    return counts;
  }, [volcanoes]);
  const magmaBulletins = useMemo(() => loadSimulatedMagmaBulletins(), []);

  const latestUpdateLabel = useMemo(() => {
    const latestZone = hazardZones[0]?.updatedAt;
    return latestZone ? formatTimeWib(latestZone) : 'Belum ada pembaruan';
  }, [hazardZones]);

  const sortedVolcanoes = useMemo(
    () =>
      [...volcanoes].sort(
        (a, b) => b.statusCode - a.statusCode || a.name.localeCompare(b.name, 'id')
      ),
    [volcanoes]
  );

  const syncGeoJsonData = useCallback(
    (map: maplibregl.Map) => {
      ensureTacticalLayers(map);

      const volcanicFeatures = radarRingsGeoJson.features.filter(
        (feature) =>
          feature.properties?.isSchematic === false && feature.properties?.krbLevel === 3
      );

      const laharFeatures = hazardZones
        .filter((z) => z.type === 'lahar_corridor')
        .map((z) => z.geometry);

      const ashPlumeFeatures = hazardZones
        .filter((z) => z.type === 'ash_plume_zone')
        .map((z) => z.geometry);

      const landslideFeatures = hazardZones
        .filter((z) => z.type === 'landslide_zone')
        .map((z) => z.geometry);

      const safeZoneFeatures = hazardZones
        .filter((z) => z.type === 'safe_zone')
        .map((z) => z.geometry);

      (map.getSource('osm-road-graph-source') as maplibregl.GeoJSONSource | undefined)?.setData(
        osmRoadGeoJson
      );

      (
        map.getSource('volcanic-radar-rings-source') as maplibregl.GeoJSONSource | undefined
      )?.setData(radarRingsGeoJson);

      (map.getSource('volcanic-krb3-source') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: volcanicFeatures,
      });

      (map.getSource('lahar-corridor-source') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: laharFeatures,
      });

      (map.getSource('ash-plume-source') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: ashPlumeFeatures,
      });

      (map.getSource('landslide-zone-source') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: landslideFeatures,
      });

      (map.getSource('safe-zone-source') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: safeZoneFeatures,
      });

      const obstacleBufferFeatures = (activeRoute?.avoidPolygonsGeoJson.features ?? []).filter(
        (f) =>
          f.properties?.reason !== 'volcanic_krb3' &&
          f.properties?.reason !== 'lahar_corridor'
      );
      (map.getSource('obstacle-buffer-source') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: obstacleBufferFeatures,
      });

      (map.getSource('evacuation-route-source') as maplibregl.GeoJSONSource | undefined)?.setData(
        activeRoute
          ? {
              type: 'FeatureCollection',
              features: [activeRoute.routeGeoJson],
            }
          : EMPTY_FC
      );

      if (map.getLayer('evacuation-route-line')) {
        const isSafe = !activeRoute || activeRoute.safetyStatus === 'AMAN';
        map.setPaintProperty(
          'evacuation-route-line',
          'line-color',
          isSafe ? MAP_TOKENS.safeEmerald : MAP_TOKENS.cmdNavy
        );
      }

      const setVis = (layerId: string, visible: boolean) => {
        if (map.getLayer(layerId)) {
          map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
        }
      };

      setVis('volcanic-krb1-fill', layers.volcanicHazard);
      setVis('volcanic-krb2-fill', layers.volcanicHazard);
      setVis('volcanic-krb3-fill', layers.volcanicHazard);
      setVis('volcanic-krb3-outline', layers.volcanicHazard);
      setVis('volcanic-krb-outline', layers.volcanicHazard);
      setVis('volcanic-radar-rings-line', layers.volcanicHazard);
      setVis('lahar-corridor-fill', layers.laharAndAsh);
      setVis('lahar-corridor-outline', layers.laharAndAsh);
      setVis('ash-plume-fill', layers.laharAndAsh);
      setVis('ash-plume-outline', layers.laharAndAsh);
      setVis('landslide-zone-fill', layers.landslideZone);
      setVis('landslide-zone-outline', layers.landslideZone);
      setVis('evacuation-route-casing', layers.evacuationRoute);
      setVis('evacuation-route-line', layers.evacuationRoute);
      setVis('obstacle-buffer-fill', layers.fieldReports);
      setVis('obstacle-buffer-outline', layers.fieldReports);
      setVis('osm-road-graph-casing', layers.osmRoadGraph);
      setVis('osm-road-graph-line', layers.osmRoadGraph);
    },
    [hazardZones, activeRoute, layers, osmRoadGeoJson, radarRingsGeoJson]
  );

  const latestSyncRef = useRef(syncGeoJsonData);
  latestSyncRef.current = syncGeoJsonData;

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: OPENFREEMAP_STYLE,
      center: [110.45, -7.545],
      zoom: 11.1,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution:
          'OpenFreeMap - OpenStreetMap - MAGMA ESDM - KRB Badan Geologi (BIG Satupeta)',
      }),
      'top-right'
    );

    map.on('moveend', () => {
      if (onMapCenterChange) {
        const c = map.getCenter();
        onMapCenterChange([Number(c.lng.toFixed(5)), Number(c.lat.toFixed(5))]);
      }
    });

    map.on('zoom', () => {
      setShowZoneLabels(map.getZoom() >= 10.6);
    });

    map.on('style.load', () => {
      styleReadyRef.current = true;
      try {
        latestSyncRef.current(map);
      } catch {
        // Akan disinkronkan ulang saat event load atau idle
      }
    });

    map.on('load', () => {
      styleReadyRef.current = true;
      try {
        latestSyncRef.current(map);
      } catch {
        // Sudah ditangani oleh style.load
      }
    });

    mapRef.current = map;

    return () => {
      volcanoMarkersRef.current.forEach((m) => m.remove());
      volcanoMarkersRef.current = [];
      routeBadgeMarkerRef.current?.remove();
      zoneLabelMarkersRef.current.forEach((m) => m.remove());
      reportMarkersRef.current.forEach((m) => m.remove());
      pointMarkersRef.current.forEach((m) => m.remove());
      trackedUserMarkersRef.current.forEach((m) => m.remove());
      map.remove();
      mapRef.current = null;
      styleReadyRef.current = false;
    };
  }, [onMapCenterChange]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    volcanoMarkersRef.current.forEach((m) => m.remove());
    volcanoMarkersRef.current = [];

    for (const volcano of volcanoes) {
      const isElevated = volcano.statusCode >= 3;
      const dotClass =
        volcano.statusCode >= 3
          ? 'bg-hazard-red'
          : volcano.statusCode === 2
            ? 'bg-hazard-yellow'
            : 'bg-cmd-steel';

      const volcanoEl = document.createElement('button');
      volcanoEl.type = 'button';
      volcanoEl.className =
        'group h-7 w-7 cursor-pointer focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2';
      volcanoEl.setAttribute(
        'aria-label',
        `${volcano.name} - ${volcano.alertLevel} (${volcano.province})`
      );

      const volcanoInner = document.createElement('span');
      volcanoInner.className = 'relative flex h-7 w-7 items-center justify-center';

      const volcanoDot = document.createElement('span');
      volcanoDot.className = `h-2.5 w-2.5 rounded-full ${dotClass} border-2 border-cmd-ivory shadow-sm`;
      volcanoInner.appendChild(volcanoDot);

      const volcanoTag = document.createElement('span');
      volcanoTag.className = `absolute left-4 z-20 px-2 py-0.5 rounded-[4px] bg-cmd-ivory border-2 ${
        isElevated ? 'border-hazard-red' : 'border-cmd-steel'
      } text-[14px] font-bold text-ink-primary whitespace-nowrap ${
        isElevated
          ? 'inline-block'
          : 'hidden group-hover:inline-block group-focus-visible:inline-block'
      }`;
      volcanoTag.textContent = shortVolcanoName(volcano.name);
      volcanoInner.appendChild(volcanoTag);
      volcanoEl.appendChild(volcanoInner);

      const volcanoPopup = new maplibregl.Popup({ offset: 20 }).setDOMContent(
        createPopupDom(volcano.name, buildVolcanoPopupLines(volcano))
      );

      const marker = new maplibregl.Marker({ element: volcanoEl, anchor: 'center' })
        .setLngLat(volcano.coordinates)
        .setPopup(volcanoPopup)
        .addTo(map);
      volcanoMarkersRef.current.push(marker);
    }
  }, [volcanoes]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || typeof window === 'undefined') return;
    if (window.innerWidth >= 1024) {
      map.setPadding({
        top: 64,
        bottom: 130,
        left: leftSidebarOpen ? 310 : 16,
        right: rightSidebarOpen ? 330 : 16,
      });
    } else {
      map.setPadding({ top: 16, bottom: 130, left: 16, right: 16 });
    }
  }, [leftSidebarOpen, rightSidebarOpen]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    try {
      syncGeoJsonData(map);
    } catch {
      const retryOnIdle = () => {
        try {
          latestSyncRef.current(map);
        } catch {
          // Abaikan jika map sudah di-unmount
        }
      };
      map.once('idle', retryOnIdle);
      return () => {
        map.off('idle', retryOnIdle);
      };
    }
  }, [syncGeoJsonData]);

  // Marker pengguna terlacak (khusus Admin) & lokasi GPS pengguna aktif
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    trackedUserMarkersRef.current.forEach((m) => m.remove());
    trackedUserMarkersRef.current = [];

    if (userLocation) {
      const selfEl = document.createElement('div');
      selfEl.className = 'h-5 w-5 rounded-full bg-cmd-navy border-2 border-cmd-ivory';
      const selfPopup = new maplibregl.Popup({ offset: 14 }).setDOMContent(
        createPopupDom('Lokasi Anda Saat Ini', [
          `Koordinat ${userLocation[1].toFixed(5)}, ${userLocation[0].toFixed(5)}`,
        ])
      );
      trackedUserMarkersRef.current.push(
        new maplibregl.Marker({ element: selfEl, anchor: 'center' })
          .setLngLat(userLocation)
          .setPopup(selfPopup)
          .addTo(map)
      );
    }

    if (trackedUsers && trackedUsers.length > 0) {
      const coordCounts = new Map<string, number>();

      for (const u of trackedUsers) {
        const coordKey = `${u.lat.toFixed(3)},${u.lng.toFixed(3)}`;
        const stackIndex = coordCounts.get(coordKey) ?? 0;
        coordCounts.set(coordKey, stackIndex + 1);

        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'h-7 px-2 rounded-full border-2 text-[12px] font-bold cursor-pointer whitespace-nowrap shadow-sm ' +
          (u.inDangerZone
            ? 'bg-hazard-red border-cmd-ivory text-cmd-ivory'
            : u.role === 'SAR'
              ? 'bg-safe-emerald border-cmd-ivory text-ink-primary'
              : 'bg-cmd-navy border-cmd-ivory text-cmd-ivory');
        el.textContent = u.inDangerZone ? `${u.name} (BAHAYA)` : `${u.name} (${u.role})`;

        const popup = new maplibregl.Popup({ offset: 14 }).setDOMContent(
          createPopupDom(`${u.name} (${u.role})`, [
            u.inDangerZone ? 'Status berada di zona bahaya' : 'Status di luar zona bahaya',
            u.volcanoName ? `Sekitar ${u.volcanoName}` : 'Lokasi aktif',
            `Koordinat ${u.lat.toFixed(5)}, ${u.lng.toFixed(5)}`,
          ])
        );

        trackedUserMarkersRef.current.push(
          new maplibregl.Marker({
            element: el,
            anchor: 'center',
            offset: [0, stackIndex * -32],
          })
            .setLngLat([u.lng, u.lat])
            .setPopup(popup)
            .addTo(map)
        );
      }
    }
  }, [trackedUsers, userLocation]);

  // Label zona disembunyikan saat zoom jauh dan memakai root tetap agar anchor tidak bergeser
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    zoneLabelMarkersRef.current.forEach((m) => m.remove());
    zoneLabelMarkersRef.current = [];

    if (!showZoneLabels) return;

    const badges: Array<{
      visible: boolean;
      coords: [number, number];
      title: string;
      borderClass: string;
    }> = [
      {
        visible: layers.volcanicHazard,
        coords: [110.422, -7.564],
        title: 'BAHAYA KRB III',
        borderClass: 'border-hazard-red',
      },
      {
        visible: layers.laharAndAsh,
        coords: [110.418, -7.628],
        title: 'BAHAYA LAHAR',
        borderClass: 'border-hazard-red',
      },
      {
        visible: layers.laharAndAsh,
        coords: [110.365, -7.562],
        title: 'RAWAN ABU',
        borderClass: 'border-hazard-yellow',
      },
      {
        visible: layers.landslideZone,
        coords: [110.495, -7.492],
        title: 'RAWAN LONGSOR',
        borderClass: 'border-hazard-yellow',
      },
      {
        visible: true,
        coords: [110.506, -7.516],
        title: 'AMAN',
        borderClass: 'border-safe-emerald',
      },
    ];

    for (const badge of badges) {
      if (!badge.visible) continue;
      const el = document.createElement('div');
      el.className = 'pointer-events-none select-none h-0 w-0';
      const inner = document.createElement('div');
      inner.className = 'relative flex items-center justify-center';
      const box = document.createElement('div');
      box.className = `px-1.5 py-0.5 rounded-[4px] bg-cmd-ivory/90 border-2 ${badge.borderClass} text-[14px] font-bold text-ink-primary whitespace-nowrap`;
      box.textContent = badge.title;
      inner.appendChild(box);
      el.appendChild(inner);

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat(badge.coords)
        .addTo(map);
      zoneLabelMarkersRef.current.push(marker);
    }
  }, [layers.volcanicHazard, layers.laharAndAsh, layers.landslideZone, showZoneLabels]);

  // Label rute aktif tidak dirender melayang di tengah peta agar tidak menutupi marker sekitar Merapi
  useEffect(() => {
    routeBadgeMarkerRef.current?.remove();
    routeBadgeMarkerRef.current = null;
  }, [activeRoute, layers.evacuationRoute]);

  // Marker titik taktis ringkas (teks tampil saat hover/fokus dan di popup klik)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    pointMarkersRef.current.forEach((m) => m.remove());
    pointMarkersRef.current = [];

    for (const pt of tacticalPoints) {
      const el = document.createElement('button');
      el.type = 'button';
      // Jangan pasang class relative pada root marker agar position:absolute MapLibre tidak tertimpa
      el.className =
        'group h-12 w-12 cursor-pointer focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2';
      el.setAttribute('aria-label', pt.name);

      const inner = document.createElement('span');
      inner.className = 'relative flex h-12 w-12 items-center justify-center';

      const dot = document.createElement('span');
      dot.className =
        pt.category === 'shelter' || pt.category === 'command_post'
          ? 'h-4 w-4 rounded-[4px] bg-safe-emerald border-2 border-cmd-ivory'
          : 'h-3.5 w-3.5 rounded-full bg-cmd-navy border-2 border-cmd-ivory';
      inner.appendChild(dot);

      const pill = document.createElement('span');
      pill.className =
        'hidden group-hover:inline-block group-focus-visible:inline-block absolute left-11 z-20 px-2 py-0.5 rounded-[4px] bg-cmd-ivory border-2 border-cmd-navy text-[14px] font-bold text-ink-primary whitespace-nowrap';
      pill.textContent =
        pt.category === 'command_post' ? 'POSKO UTAMA SELO' : pt.shortName.toUpperCase();
      inner.appendChild(pill);
      el.appendChild(inner);

      const lines = [pt.description];
      if (pt.capacity) {
        lines.push(`Kapasitas: ${pt.capacity.toLocaleString('id-ID')} jiwa`);
      }
      lines.push(`Koordinat: ${pt.coordinates[1].toFixed(4)}, ${pt.coordinates[0].toFixed(4)}`);

      const popup = new maplibregl.Popup({ offset: 16 }).setDOMContent(
        createPopupDom(pt.name, lines)
      );

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat(pt.coordinates)
        .setPopup(popup)
        .addTo(map);

      pointMarkersRef.current.push(marker);
    }
  }, [tacticalPoints]);

  // Marker laporan lapangan: root tetap h-12 w-12 agar anchor tidak bergeser saat zoom
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    reportMarkersRef.current.forEach((m) => m.remove());
    reportMarkersRef.current = [];

    if (!layers.fieldReports) return;

    for (const rep of roadReports) {
      const isSelected = rep.id === selectedReportId;
      const el = document.createElement('button');
      el.type = 'button';
      el.className =
        'group h-12 w-12 cursor-pointer focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2';
      el.setAttribute('aria-label', `${rep.label} - ${rep.unitName}`);

      const inner = document.createElement('span');
      inner.className = 'relative flex h-12 w-12 items-center justify-center';

      const badge = document.createElement('span');
      if (rep.isBlocking) {
        badge.className = `inline-flex items-center justify-center p-1.5 rounded-[4px] bg-cmd-well border-[3px] border-hazard-red text-[14px] font-bold text-ink-primary ${
          isSelected ? 'outline outline-[3px] outline-cmd-navy' : ''
        }`;
        badge.appendChild(createWarningTriangleElement());

        const textSpan = document.createElement('span');
        textSpan.className = `${
          isSelected
            ? 'inline-block'
            : 'hidden group-hover:inline-block group-focus-visible:inline-block'
        } absolute left-11 z-20 px-2 py-0.5 rounded-[4px] bg-cmd-well border-2 border-hazard-red text-[14px] font-bold text-ink-primary whitespace-nowrap`;
        textSpan.textContent = `Terblokir: ${rep.sector}`;
        inner.appendChild(badge);
        inner.appendChild(textSpan);
      } else {
        badge.className = `h-3.5 w-3.5 rounded-full bg-safe-emerald border-2 border-cmd-ivory ${
          isSelected ? 'outline outline-[3px] outline-cmd-navy' : ''
        }`;
        inner.appendChild(badge);

        const coordSpan = document.createElement('span');
        coordSpan.className = `${
          isSelected
            ? 'inline-block'
            : 'hidden group-hover:inline-block group-focus-visible:inline-block'
        } absolute left-11 z-20 px-2 py-0.5 rounded-[4px] bg-cmd-ivory border-2 border-safe-emerald text-[14px] font-mono font-bold text-ink-primary whitespace-nowrap`;
        coordSpan.textContent = `${rep.coordinates[1].toFixed(4)}, ${rep.coordinates[0].toFixed(4)}`;
        inner.appendChild(coordSpan);
      }
      el.appendChild(inner);

      el.addEventListener('click', () => {
        onSelectReport(rep);
      });

      const popup = new maplibregl.Popup({ offset: 18 }).setDOMContent(
        createPopupDom(rep.label, [
          `${rep.unitName} - ${rep.sector}`,
          rep.description,
          `Status: ${rep.synced ? 'Tersinkron' : 'Antrean offline'}`,
          `Diperbarui: ${formatTimeWib(rep.timestamp)}`,
          `Koordinat: ${rep.coordinates[1].toFixed(4)}, ${rep.coordinates[0].toFixed(4)}`,
        ])
      );

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat(rep.coordinates)
        .setPopup(popup)
        .addTo(map);

      if (isSelected) {
        marker.togglePopup();
      }

      reportMarkersRef.current.push(marker);
    }
  }, [roadReports, layers.fieldReports, selectedReportId, onSelectReport]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToTarget) return;

    map.flyTo({
      center: flyToTarget.coordinates,
      zoom: flyToTarget.zoom ?? 14.2,
      speed: 1.35,
      curve: 1.2,
      essential: true,
    });
  }, [flyToTarget]);

  const handleZoomIn = () => mapRef.current?.zoomIn({ duration: 150 });
  const handleZoomOut = () => mapRef.current?.zoomOut({ duration: 150 });

  const handleFitAllVolcanoes = () => {
    const map = mapRef.current;
    if (!map || volcanoes.length === 0) return;
    const bounds = volcanoes.reduce((acc, volcano) => {
      acc.extend(volcano.coordinates);
      return acc;
    }, new maplibregl.LngLatBounds(volcanoes[0].coordinates, volcanoes[0].coordinates));
    map.fitBounds(bounds, {
      padding: { top: 96, bottom: 140, left: 24, right: 24 },
      maxZoom: 7,
      duration: 900,
    });
  };

  const magmaInfoPanelBody = (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-cmd-steel pb-2">
        <span className="text-[16px] font-bold text-ink-primary">
          Data Resmi MAGMA v2 {magmaBulletins.isSimulated ? '(Data simulasi)' : ''}
        </span>
        <button
          type="button"
          onClick={() => setShowMagmaInfo(false)}
          aria-label="Tutup info MAGMA"
          className="min-h-[48px] min-w-[48px] flex items-center justify-center rounded-[4px] border-2 border-cmd-steel bg-cmd-well text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {magmaBulletins.statusList && (
        <div className="space-y-1">
          <div className="font-bold">Status Gunung Api Nasional</div>
          <div className="grid grid-cols-2 gap-1.5">
            {magmaBulletins.statusList.latest.map((bucket) => (
              <div
                key={bucket.level}
                className="rounded-[4px] bg-cmd-well border border-cmd-steel p-2"
              >
                <div className="font-bold">{bucket.status}</div>
                <div className="text-ink-muted">{bucket.jumlah} gunung</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {sortedVolcanoes.length > 0 && (
        <div className="space-y-1 border-t border-cmd-steel pt-2">
          <div className="font-bold">
            Daftar Gunung Api ({sortedVolcanoes.length})
            {volcanoesAreSimulated ? ' - Data simulasi' : ''}
          </div>
          <ul className="space-y-1">
            {sortedVolcanoes.map((volcano) => (
              <li
                key={volcano.code}
                className="flex items-start justify-between gap-2 rounded-[4px] bg-cmd-well border border-cmd-steel px-2 py-1"
              >
                <button
                  type="button"
                  onClick={() => onSelectVolcano?.(volcano)}
                  aria-label={`Tampilkan status ${volcano.name}`}
                  className="min-w-0 flex-1 rounded-[4px] text-left hover:underline focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy"
                >
                  <span className="block truncate font-bold">{volcano.name}</span>
                  <span className="block truncate text-ink-muted">
                    {volcano.province} -{' '}
                    {getKrbVolcano(volcano.code) ? 'KRB resmi' : 'skematik'}
                  </span>
                </button>
                <span
                  className={`shrink-0 rounded-[4px] px-1.5 py-0.5 text-[12px] font-bold ${
                    volcano.statusCode >= 3
                      ? 'bg-hazard-red text-cmd-ivory'
                      : volcano.statusCode === 2
                        ? 'bg-hazard-yellow text-ink-primary'
                        : 'bg-cmd-steel text-cmd-ivory'
                  }`}
                >
                  {volcano.alertLevel.replace('Level ', '')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {volcanoes.length > 0 && (
        <div className="space-y-1 border-t border-cmd-steel pt-2">
          <div className="font-bold">Zona KRB Resmi (AMAN/WASPADA/BAHAYA)</div>
          <div className="text-ink-muted">
            {krbCoverage.withKrb}/{krbCoverage.total} gunung memakai poligon KRB Badan Geologi
            (BIG). Gunung tanpa poligon resmi ditampilkan sebagai cincin skematik.
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-[4px] border border-safe-emerald bg-safe-emerald/20 px-1.5 py-0.5 font-bold">
              AMAN (KRB I): {krbLevelCoverage[1]} zona
            </span>
            <span className="rounded-[4px] border border-hazard-yellow bg-hazard-yellow/20 px-1.5 py-0.5 font-bold">
              WASPADA (KRB II): {krbLevelCoverage[2]} zona
            </span>
            <span className="rounded-[4px] border border-hazard-red bg-hazard-red/20 px-1.5 py-0.5 font-bold">
              BAHAYA (KRB III): {krbLevelCoverage[3]} zona
            </span>
          </div>
          <div className="text-ink-muted">
            AMAN di sini = KRB I (risiko terendah), bukan area bebas bahaya.
          </div>
          <div className="text-ink-muted">
            Sumber: {KRB_SOURCE.name}, diambil {KRB_SOURCE.retrievedAt}.
          </div>
        </div>
      )}

      {magmaBulletins.groundMovement && (
        <div className="space-y-1 border-t border-cmd-steel pt-2">
          <div className="font-bold">Gerakan Tanah Terbaru</div>
          <div className="text-ink-primary">{magmaBulletins.groundMovement.judul}</div>
          <div className="text-ink-muted">
            {magmaBulletins.groundMovement.pelapor} - {magmaBulletins.groundMovement.updated_at}
          </div>
        </div>
      )}

      {magmaBulletins.pressReleases.length > 0 && (
        <div className="space-y-1 border-t border-cmd-steel pt-2">
          <div className="font-bold">Laporan Khusus Terbaru</div>
          <div className="text-ink-primary">{magmaBulletins.pressReleases[0].title}</div>
          <div className="text-ink-muted">
            {magmaBulletins.pressReleases[0].volcano.name}
            {magmaBulletins.pressReleases[0].letter_number
              ? ` (${magmaBulletins.pressReleases[0].letter_number})`
              : ''}
          </div>
        </div>
      )}
    </>
  );

  return (
    <div className="relative h-full w-full bg-cmd-ivory text-ink-primary">
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Sumber data MAGMA Indonesia */}
      <div
        className={`pointer-events-auto hidden md:flex flex-wrap items-center gap-2 absolute top-3 z-10 transition-all duration-200 ease-out ${
          leftSidebarOpen ? 'lg:left-[318px] left-4' : 'left-4'
        }`}
      >
        <div className="min-h-[40px] flex items-center px-3 py-1.5 rounded-lg bg-cmd-ivory border border-cmd-steel text-[14px] font-bold text-ink-primary">
          MAGMA Indonesia / PVMBG - {latestUpdateLabel}
          {volcanoes.length > 0
            ? ` - ${volcanoes.length} gunung api${volcanoesAreSimulated ? ' (Data simulasi)' : ''}`
            : ''}
        </div>
        <button
          type="button"
          onClick={() => setShowMagmaInfo((prev) => !prev)}
          aria-expanded={showMagmaInfo}
          className={`min-h-[48px] px-3 py-1 rounded-[4px] border-2 flex items-center gap-1.5 text-[14px] font-bold cursor-pointer focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2 transition-[opacity,transform] duration-150 ${
            showMagmaInfo
              ? 'bg-cmd-navy border-cmd-navy text-cmd-ivory'
              : 'bg-cmd-ivory border-cmd-steel text-ink-primary hover:bg-cmd-well'
          }`}
        >
          <Info className="h-4 w-4" aria-hidden="true" />
          <span>Info MAGMA</span>
        </button>

        <button
          type="button"
          onClick={handleFitAllVolcanoes}
          disabled={volcanoes.length === 0}
          className="min-h-[48px] px-3 py-1 rounded-[4px] border-2 border-cmd-steel bg-cmd-ivory text-ink-primary flex items-center gap-1.5 text-[14px] font-bold cursor-pointer hover:bg-cmd-well disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2 transition-[opacity,transform] duration-150"
        >
          <Mountain className="h-4 w-4" aria-hidden="true" />
          <span>Semua Gunung Api</span>
        </button>
      </div>

      {/* Stack atas Mobile (< md): Kotak Legenda + Tombol Info MAGMA & Semua Gunung Api + Panel Info */}
      <div className="pointer-events-none md:hidden absolute top-3 inset-x-3 bottom-[88px] z-20 flex flex-col gap-2">
        <aside
          aria-label="Legenda peta mobile"
          className="pointer-events-auto shrink-0 rounded-lg bg-cmd-ivory border border-cmd-steel px-3 py-2 space-y-1.5 text-[14px] text-ink-primary"
        >
          <div className="flex items-center gap-1.5 font-bold">
            <ShieldAlert className="h-4 w-4 text-ink-primary shrink-0" aria-hidden="true" />
            <span>Legenda Peta</span>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="h-3.5 w-4 rounded-[4px] bg-hazard-red/55 border-[3px] border-hazard-red shrink-0" />
              <span className="font-bold truncate">BAHAYA (KRB III)</span>
            </div>
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="h-3.5 w-4 rounded-[4px] bg-hazard-yellow/40 border-2 border-dashed border-hazard-yellow shrink-0" />
              <span className="font-bold truncate">WASPADA (KRB II)</span>
            </div>
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="h-3.5 w-4 rounded-[4px] bg-safe-emerald/25 border-2 border-dotted border-safe-emerald shrink-0" />
              <span className="font-bold truncate">AMAN (KRB I)</span>
            </div>
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="h-1.5 w-4 rounded-[4px] bg-safe-emerald shrink-0" />
              <span className="font-bold truncate">Rute SAR</span>
            </div>
          </div>
        </aside>

        <div className="pointer-events-auto shrink-0 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setShowMagmaInfo((prev) => !prev)}
            aria-expanded={showMagmaInfo}
            className={`min-h-[48px] px-3 py-1.5 rounded-lg border flex items-center justify-center gap-1.5 text-[14px] font-bold cursor-pointer focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2 transition-[opacity,transform] duration-150 ${
              showMagmaInfo
                ? 'bg-cmd-navy border-cmd-navy text-cmd-ivory'
                : 'bg-cmd-ivory border-cmd-steel text-ink-primary hover:bg-cmd-well'
            }`}
          >
            <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Info MAGMA</span>
          </button>

          <button
            type="button"
            onClick={handleFitAllVolcanoes}
            disabled={volcanoes.length === 0}
            className="min-h-[48px] px-3 py-1.5 rounded-lg border border-cmd-steel bg-cmd-ivory text-ink-primary flex items-center justify-center gap-1.5 text-[14px] font-bold cursor-pointer hover:bg-cmd-well disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2 transition-[opacity,transform] duration-150"
          >
            <Mountain className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Semua Gunung Api</span>
          </button>
        </div>

        {showMagmaInfo && (
          <section
            aria-label="Ringkasan data MAGMA Indonesia"
            className="pointer-events-auto flex-1 min-h-0 overflow-y-auto rounded-lg bg-cmd-ivory border-2 border-cmd-steel p-3 space-y-3 text-[14px] text-ink-primary"
          >
            {magmaInfoPanelBody}
          </section>
        )}
      </div>

      {/* Ringkasan Buletin Resmi MAGMA (Desktop md+) */}
      {showMagmaInfo && (
        <section
          aria-label="Ringkasan data MAGMA Indonesia"
          className={`pointer-events-auto hidden md:block absolute top-20 z-20 max-w-[360px] max-h-[60vh] overflow-y-auto rounded-[4px] bg-cmd-ivory border-2 border-cmd-steel p-3 space-y-3 text-[14px] text-ink-primary ${
            leftSidebarOpen ? 'lg:left-[318px] left-4' : 'left-4'
          }`}
        >
          {magmaInfoPanelBody}
        </section>
      )}

      {/* Kontrol Zoom 48 px */}
      <div
        className={`pointer-events-auto hidden md:flex flex-col gap-2 absolute bottom-4 z-10 transition-[opacity,transform] duration-150 ${
          leftSidebarOpen ? 'lg:left-[318px] left-4' : 'left-4'
        }`}
      >
        <div className="flex flex-col rounded-[4px] bg-cmd-ivory border-2 border-cmd-steel overflow-hidden">
          <button
            type="button"
            onClick={handleZoomIn}
            aria-label="Perbesar peta"
            title="Perbesar Peta"
            className="min-h-[48px] min-w-[48px] flex items-center justify-center text-ink-primary hover:bg-cmd-well border-b-2 border-cmd-steel focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2 transition-[opacity,transform] duration-150"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            aria-label="Perkecil peta"
            title="Perkecil Peta"
            className="min-h-[48px] min-w-[48px] flex items-center justify-center text-ink-primary hover:bg-cmd-well focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2 transition-[opacity,transform] duration-150"
          >
            <Minus className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="px-2 py-1.5 rounded-[4px] bg-cmd-ivory border-2 border-cmd-steel text-[14px] font-mono font-bold text-ink-primary w-28">
          <div className="border-b-2 border-l-2 border-r-2 border-ink-primary h-1.5 mb-1" />
          <div className="flex justify-between text-[14px] text-ink-muted">
            <span>0</span>
            <span>5 km</span>
          </div>
        </div>
      </div>

      <aside
        aria-label="Legenda peta"
        className={`pointer-events-auto hidden md:block absolute bottom-4 z-10 max-w-[330px] transition-all duration-200 ease-out ${
          rightSidebarOpen ? 'lg:right-[336px] right-3' : 'right-3'
        }`}
      >
        <div className="rounded-lg bg-cmd-ivory border border-cmd-steel px-3 py-2 space-y-1.5 text-[14px] text-ink-primary">
          <div className="flex items-center justify-between gap-2 font-bold">
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-ink-primary shrink-0" aria-hidden="true" />
              <span>Legenda Peta</span>
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            <div className="flex items-center gap-1.5">
              <span className="h-3.5 w-4 rounded-[4px] bg-hazard-red/55 border-[3px] border-hazard-red shrink-0" />
              <span className="font-bold">BAHAYA</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-3.5 w-4 rounded-[4px] bg-hazard-yellow/40 border-2 border-dashed border-hazard-yellow shrink-0" />
              <span className="font-bold">RAWAN</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-3.5 w-4 rounded-[4px] bg-safe-emerald/25 border-2 border-dotted border-safe-emerald shrink-0" />
              <span className="font-bold">AMAN</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-4 rounded-[4px] bg-safe-emerald shrink-0" />
              <span className="font-bold">Rute SAR</span>
            </div>
            <div className="flex items-center gap-1.5 col-span-2">
              <TriangleAlert className="h-4 w-4 text-ink-primary shrink-0" aria-hidden="true" />
              <span className="font-bold">Terblokir (klik pin untuk detail)</span>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
};
