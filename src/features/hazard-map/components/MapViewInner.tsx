import React, { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { Crosshair, Minus, Plus, ShieldAlert, TriangleAlert } from 'lucide-react';
import { formatCacheStaleLabel } from '../server/zones-service.ts';
import { MAP_TOKENS, ZONE_PAINT_SPECS } from '../tokens.ts';
import type { MapMarker, MapRouteShape, MapViewProps, ZoneLevel, ZoneShape } from '../types.ts';

const DEFAULT_CENTER: [number, number] = [110.4461, -7.5407];
const DEFAULT_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

const EMPTY_FC: FeatureCollection<Geometry> = {
  type: 'FeatureCollection',
  features: [],
};

function buildSafePopupContent(title: string, lines: string[]): HTMLElement {
  const container = document.createElement('div');
  container.className = 'space-y-1 text-[14px] text-ink-primary';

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

function buildMarkerElement(marker: MapMarker): HTMLElement {
  const wrapper = document.createElement('button');
  wrapper.type = 'button';
  wrapper.className =
    'h-12 w-12 cursor-pointer focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2';
  wrapper.setAttribute('aria-label', marker.title);

  const inner = document.createElement('span');
  inner.className = 'relative flex h-12 w-12 items-center justify-center';

  const badge = document.createElement('span');
  if (marker.isBlocking || marker.kind === 'blocked_report') {
    badge.className =
      'inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-cmd-well border-[3px] border-hazard-red text-[14px] font-bold text-ink-primary whitespace-nowrap';
    badge.textContent = marker.statusLabel ?? 'Terblokir';
  } else {
    badge.className =
      'inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-cmd-ivory border-2 border-cmd-navy text-[14px] font-bold text-ink-primary whitespace-nowrap';
    badge.textContent = marker.statusLabel ?? marker.title;
  }

  inner.appendChild(badge);
  wrapper.appendChild(inner);
  return wrapper;
}

function ensureZoneAndRouteLayers(map: maplibregl.Map): void {
  const levels: ZoneLevel[] = ['AMAN', 'RAWAN', 'BAHAYA'];

  for (const level of levels) {
    const spec = ZONE_PAINT_SPECS[level];
    const sourceId = `pandu-zone-${level.toLowerCase()}-source`;
    const fillId = `pandu-zone-${level.toLowerCase()}-fill`;
    const lineId = `pandu-zone-${level.toLowerCase()}-line`;

    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, { type: 'geojson', data: EMPTY_FC });
    }
    if (!map.getLayer(fillId)) {
      map.addLayer({
        id: fillId,
        type: 'fill',
        source: sourceId,
        paint: {
          'fill-color': spec.fillColor,
          'fill-opacity': spec.fillOpacity,
        },
      });
    }
    if (!map.getLayer(lineId)) {
      map.addLayer({
        id: lineId,
        type: 'line',
        source: sourceId,
        paint: {
          'line-color': spec.lineColor,
          'line-width': spec.lineWidth,
          ...(spec.lineDasharray ? { 'line-dasharray': spec.lineDasharray } : {}),
        },
      });
    }
  }

  if (!map.getSource('pandu-lahar-source')) {
    map.addSource('pandu-lahar-source', { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer('pandu-lahar-fill')) {
    map.addLayer({
      id: 'pandu-lahar-fill',
      type: 'fill',
      source: 'pandu-lahar-source',
      paint: {
        'fill-color': MAP_TOKENS.hazardOrange,
        'fill-opacity': 0.22,
      },
    });
  }
  if (!map.getLayer('pandu-lahar-line')) {
    map.addLayer({
      id: 'pandu-lahar-line',
      type: 'line',
      source: 'pandu-lahar-source',
      paint: {
        'line-color': MAP_TOKENS.hazardOrange,
        'line-width': 3.5,
        'line-opacity': 0.95,
      },
    });
  }

  if (!map.getSource('pandu-routes-source')) {
    map.addSource('pandu-routes-source', { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer('pandu-routes-casing')) {
    map.addLayer({
      id: 'pandu-routes-casing',
      type: 'line',
      source: 'pandu-routes-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': MAP_TOKENS.cmdIvory,
        'line-width': 10,
      },
    });
  }
  if (!map.getLayer('pandu-routes-line')) {
    map.addLayer({
      id: 'pandu-routes-line',
      type: 'line',
      source: 'pandu-routes-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': [
          'match',
          ['get', 'safetyStatus'],
          'WASPADA',
          MAP_TOKENS.cmdNavy,
          MAP_TOKENS.safeEmerald,
        ],
        'line-width': 6,
      },
    });
  }
}

function toZoneFeatureCollection(zones: ZoneShape[], level: ZoneLevel): FeatureCollection {
  const features: Feature[] = zones
    .filter((zone) => zone.kind !== 'lahar' && zone.level === level)
    .map((zone) => ({
      type: 'Feature',
      properties: { id: zone.id, level: zone.level },
      geometry: zone.geometry,
    }));

  return {
    type: 'FeatureCollection',
    features,
  };
}

function toLaharFeatureCollection(zones: ZoneShape[]): FeatureCollection {
  const features: Feature[] = zones
    .filter((zone) => zone.kind === 'lahar')
    .map((zone) => ({
      type: 'Feature',
      properties: { id: zone.id, level: zone.level, label: zone.label },
      geometry: zone.geometry,
    }));

  return {
    type: 'FeatureCollection',
    features,
  };
}

function toRouteFeatureCollection(routes: MapRouteShape[]): FeatureCollection {
  const features: Feature[] = routes.map((route) => ({
    type: 'Feature',
    properties: {
      id: route.id,
      name: route.name,
      safetyStatus: route.safetyStatus,
    },
    geometry: route.geometry,
  }));

  return {
    type: 'FeatureCollection',
    features,
  };
}

export const MapViewInner: React.FC<MapViewProps> = ({
  zones,
  routes = [],
  markers = [],
  onPick,
  isSimulated: _isSimulated = false,
  isCached = false,
  sourceLabel = 'MAGMA Indonesia / PVMBG',
  updatedAt,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerInstancesRef = useRef<maplibregl.Marker[]>([]);
  const styleReadyRef = useRef<boolean>(false);
  const onPickRef = useRef<MapViewProps['onPick']>(onPick);
  onPickRef.current = onPick;

  const [pickActive, setPickActive] = useState<boolean>(false);
  const pickActiveRef = useRef<boolean>(pickActive);
  pickActiveRef.current = pickActive;

  const syncData = useCallback(
    (map: maplibregl.Map) => {
      ensureZoneAndRouteLayers(map);

      const levels: ZoneLevel[] = ['AMAN', 'RAWAN', 'BAHAYA'];
      for (const level of levels) {
        const sourceId = `pandu-zone-${level.toLowerCase()}-source`;
        const source = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
        source?.setData(toZoneFeatureCollection(zones, level));
      }

      const laharSource = map.getSource('pandu-lahar-source') as
        | maplibregl.GeoJSONSource
        | undefined;
      laharSource?.setData(toLaharFeatureCollection(zones));

      const routeSource = map.getSource('pandu-routes-source') as maplibregl.GeoJSONSource | undefined;
      routeSource?.setData(toRouteFeatureCollection(routes));
    },
    [zones, routes]
  );

  const latestSyncRef = useRef(syncData);
  latestSyncRef.current = syncData;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DEFAULT_STYLE_URL,
      center: DEFAULT_CENTER,
      zoom: 11.5,
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: 'OpenFreeMap - OpenStreetMap - MAGMA ESDM',
      }),
      'top-right'
    );

    map.on('style.load', () => {
      styleReadyRef.current = true;
      latestSyncRef.current(map);
    });

    map.on('click', (event) => {
      if (onPickRef.current && pickActiveRef.current) {
        onPickRef.current({
          lat: Number(event.lngLat.lat.toFixed(6)),
          lng: Number(event.lngLat.lng.toFixed(6)),
        });
        setPickActive(false);
      }
    });

    mapRef.current = map;

    return () => {
      markerInstancesRef.current.forEach((m) => m.remove());
      markerInstancesRef.current = [];
      map.remove();
      mapRef.current = null;
      styleReadyRef.current = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    syncData(map);
  }, [syncData]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markerInstancesRef.current.forEach((m) => m.remove());
    markerInstancesRef.current = [];

    for (const marker of markers) {
      const el = buildMarkerElement(marker);
      const lines: string[] = [];
      if (marker.subtitle) lines.push(marker.subtitle);
      lines.push(
        `Koordinat: ${marker.location.lat.toFixed(5)}, ${marker.location.lng.toFixed(5)}`
      );

      const popup = new maplibregl.Popup({ offset: 16 }).setDOMContent(
        buildSafePopupContent(marker.title, lines)
      );

      const instance = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([marker.location.lng, marker.location.lat])
        .setPopup(popup)
        .addTo(map);

      markerInstancesRef.current.push(instance);
    }
  }, [markers]);

  const handleZoomIn = () => mapRef.current?.zoomIn({ duration: 150 });
  const handleZoomOut = () => mapRef.current?.zoomOut({ duration: 150 });

  return (
    <div className={`relative h-full w-full bg-cmd-ivory text-ink-primary ${className}`}>
      <div ref={containerRef} className="h-full w-full" />

      <div className="pointer-events-auto hidden md:flex absolute top-3 left-3 z-10 flex-wrap items-center gap-2 max-w-[calc(100%-24px)]">
        <div className="px-3 py-2 rounded-lg bg-cmd-ivory border border-cmd-steel text-[14px] font-bold text-ink-primary">
          Sumber: {sourceLabel}
          {updatedAt ? ` (${updatedAt})` : ''}
        </div>
        {isCached && updatedAt && (
          <div className="px-3 py-2 rounded-lg bg-cmd-well border border-cmd-steel text-[14px] font-bold text-ink-primary">
            {formatCacheStaleLabel(updatedAt)}
          </div>
        )}
      </div>

      <div className="pointer-events-auto hidden md:flex absolute bottom-3 left-3 z-10 flex-col gap-2">
        <div className="flex flex-col rounded-[4px] bg-cmd-ivory border-2 border-cmd-steel overflow-hidden">
          <button
            type="button"
            onClick={handleZoomIn}
            aria-label="Perbesar peta"
            className="min-h-[48px] min-w-[48px] flex items-center justify-center border-b-2 border-cmd-steel text-ink-primary hover:bg-cmd-well focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2 transition-[opacity,transform] duration-150"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            aria-label="Perkecil peta"
            className="min-h-[48px] min-w-[48px] flex items-center justify-center text-ink-primary hover:bg-cmd-well focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2 transition-[opacity,transform] duration-150"
          >
            <Minus className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {onPick && (
          <button
            type="button"
            onClick={() => setPickActive((prev) => !prev)}
            aria-pressed={pickActive}
            className={`min-h-[48px] px-3 py-2 rounded-[4px] border-2 flex items-center gap-2 text-[16px] font-bold focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-cmd-navy focus-visible:outline-offset-2 transition-[opacity,transform] duration-150 ${
              pickActive
                ? 'bg-cmd-navy border-cmd-navy text-cmd-ivory'
                : 'bg-cmd-ivory border-cmd-steel text-ink-primary hover:bg-cmd-well'
            }`}
          >
            <Crosshair className="h-4 w-4" aria-hidden="true" />
            <span>{pickActive ? 'Klik titik di peta' : 'Pilih titik manual'}</span>
          </button>
        )}
      </div>

      <aside
        aria-label="Legenda peta zona bahaya"
        className="pointer-events-auto absolute top-3 left-3 right-3 md:top-auto md:left-auto md:bottom-3 md:right-3 z-10 md:max-w-[260px] rounded-lg bg-cmd-ivory border border-cmd-steel px-3 py-2 md:p-3 space-y-1.5 md:space-y-2 text-[14px] text-ink-primary transition-all duration-200 ease-out"
      >
        <div className="hidden md:flex items-center gap-1.5 font-bold">
          <ShieldAlert className="h-4 w-4 text-ink-primary shrink-0" aria-hidden="true" />
          <span>Legenda Zona</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 md:flex-col md:items-start md:gap-y-2">
          <div className="flex items-center gap-1.5">
            <span className="h-3 w-4 rounded-[4px] bg-hazard-red/55 border-[3px] border-hazard-red shrink-0" />
            <span className="font-bold md:font-normal">BAHAYA</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-3 w-4 rounded-[4px] bg-hazard-yellow/40 border-2 border-dashed border-hazard-yellow shrink-0" />
            <span className="font-bold md:font-normal">RAWAN</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-3 w-4 rounded-[4px] bg-safe-emerald/25 border-2 border-dotted border-safe-emerald shrink-0" />
            <span className="font-bold md:font-normal">AMAN</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-3 w-4 rounded-[4px] bg-[#EA580C]/25 border-2 border-[#EA580C] shrink-0" />
            <span className="font-bold md:font-normal">ALUR LAHAR (perkiraan)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <TriangleAlert className="h-4 w-4 text-ink-primary shrink-0" aria-hidden="true" />
            <span className="font-bold md:font-normal">Terblokir</span>
          </div>
        </div>
        <div className="hidden md:block pt-1 border-t border-cmd-steel text-[14px] text-ink-muted">
          Area tanpa zona bukan Zona Aman.
        </div>
        <div className="hidden md:block text-[14px] text-ink-muted">
          Alur lahar = perkiraan dari sungai OSM yang memotong KRB III, bukan peta resmi
          PVMBG.
        </div>
        <div className="hidden md:block text-[14px] text-ink-muted">
          Pandu bukan kanal peringatan resmi. Ikuti arahan BPBD, PVMBG, dan petugas setempat.
        </div>
      </aside>
    </div>
  );
};
