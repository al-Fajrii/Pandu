import type { ZoneLevel } from './types.ts';

/**
 * Token warna MapLibre GL yang disinkronkan dengan docs/TDD-pandu.md bagian 7.2
 * dan tailwind.config.js agar tidak ada warna acak di luar desain.
 */
export const MAP_TOKENS = {
  cmdIvory: '#F0EFE0',
  cmdWell: '#F8F7EE',
  cmdCyan: '#83D7EA',
  cmdSteel: '#4688BD',
  cmdNavy: '#304B8E',
  inkPrimary: '#162238',
  inkMuted: '#334A6E',
  hazardRed: '#EF4444',
  hazardOrange: '#EA580C',
  hazardYellow: '#EAB308',
  safeEmerald: '#10B981',
} as const;

export interface ZonePaintSpec {
  fillColor: string;
  fillOpacity: number;
  lineColor: string;
  lineWidth: number;
  lineDasharray?: [number, number];
  label: string;
}

/**
 * Aturan pembedaan zona (isian, jenis garis, dan teks) sesuai TDD bagian 7.3.
 */
export const ZONE_PAINT_SPECS: Record<ZoneLevel, ZonePaintSpec> = {
  BAHAYA: {
    fillColor: MAP_TOKENS.hazardRed,
    fillOpacity: 0.55,
    lineColor: MAP_TOKENS.hazardRed,
    lineWidth: 4,
    label: 'BAHAYA',
  },
  RAWAN: {
    fillColor: MAP_TOKENS.hazardYellow,
    fillOpacity: 0.4,
    lineColor: MAP_TOKENS.hazardYellow,
    lineWidth: 3,
    lineDasharray: [8, 6],
    label: 'RAWAN',
  },
  AMAN: {
    fillColor: MAP_TOKENS.safeEmerald,
    fillOpacity: 0.25,
    lineColor: MAP_TOKENS.safeEmerald,
    lineWidth: 2,
    lineDasharray: [2, 6],
    label: 'AMAN',
  },
};
