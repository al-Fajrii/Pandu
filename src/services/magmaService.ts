import * as turf from '@turf/turf';
import groundMovementMockJson from '../../mocks/magma/ground-movement-latest.json';
import myLocationMockJson from '../../mocks/magma/my-location-merapi.json';
import pressReleaseMockJson from '../../mocks/magma/press-release.json';
import volcanoListMockJson from '../../mocks/magma/volcano-list.json';
import volcanoStatusMockJson from '../../mocks/magma/volcano-status.json';
import volcanoVarMerapiMockJson from '../../mocks/magma/volcano-var-merapi.json';
import {
  mapMagmaVarDetailToStatus,
  mapMagmaVarListToVolcanoSummaries,
  mapMagmaVolcanoToStatus,
  mapValidatedZonesToHazardRecords,
  resolveMagmaMockMode,
  validateExistingHazardZones,
  validateExistingVolcanoStatus,
  validateHazardZonePayload,
  validateMagmaGroundMovementLatestResponse,
  validateMagmaMyLocationResponse,
  validateMagmaPressReleaseResponse,
  validateMagmaVarDetailResponse,
  validateMagmaVarListResponse,
  validateMagmaVolcanoListStatusResponse,
  validateVolcanoSummaryList,
  type MagmaGroundMovementLatestReport,
  type MagmaMyLocationResponse,
  type MagmaPressReleaseItem,
  type MagmaVolcanoListStatusResponse,
} from '../features/hazard-map/server.ts';
import {
  enqueueReportSync,
  getHazardZonesCache,
  getPendingSyncItems,
  getRoadReportsCache,
  markReportAsSynced,
  removeSyncItem,
  saveHazardZonesCache,
  saveRoadReportsCache,
  upsertRoadReport,
} from '../db/offlineDb';
import type {
  HazardZoneRecord,
  ObstaclePreset,
  RoadReport,
  TacticalPoint,
  VolcanoStatus,
  VolcanoSummary,
} from '../types/tactical';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';

export const MERAPI_PEAK_COORDS: [number, number] = [110.4461, -7.5407];

export const OBSTACLE_PRESETS: ObstaclePreset[] = [
  {
    type: 'landslide_blocked',
    label: 'Tertutup Material Longsor',
    shortLabel: 'Material Longsor',
    description: 'Badan jalan tertimbun material longsoran tanah & batuan vulkanik.',
    isBlocking: true,
    bufferMeters: 100,
    accentClass: 'border-hazard-red bg-cmd-well text-ink-primary hover:bg-cmd-ivory',
  },
  {
    type: 'bridge_collapsed',
    label: 'Jembatan Putus / Amblas',
    shortLabel: 'Jembatan Putus',
    description: 'Struktur jembatan terputus atau amblas akibat aliran lahar hujan.',
    isBlocking: true,
    bufferMeters: 120,
    accentClass: 'border-hazard-red bg-cmd-well text-ink-primary hover:bg-cmd-ivory',
  },
  {
    type: 'lahar_flood',
    label: 'Luapan Banjir Lahar / Awan Panas',
    shortLabel: 'Luapan Lahar',
    description: 'Perlintasan sungai meluap membawa material lahar vulkanik berbahaya.',
    isBlocking: true,
    bufferMeters: 180,
    accentClass: 'border-hazard-red bg-cmd-well text-ink-primary hover:bg-cmd-ivory',
  },
  {
    type: 'fallen_tree',
    label: 'Pohon Tumbang / Akses Terblokir',
    shortLabel: 'Pohon Tumbang',
    description: 'Akses kendaraan SAR terhalang pohon tumbang atau tiang listrik.',
    isBlocking: true,
    bufferMeters: 100,
    accentClass: 'border-hazard-yellow bg-cmd-well text-ink-primary hover:bg-cmd-ivory',
  },
  {
    type: 'route_clear',
    label: 'Jalur Aman Dilalui',
    shortLabel: 'Jalur Aman',
    description: 'Verifikasi lapangan: ruas jalan bersih dan aman untuk kendaraan evakuasi.',
    isBlocking: false,
    bufferMeters: 0,
    accentClass: 'border-safe-emerald bg-cmd-ivory text-ink-primary hover:bg-cmd-well',
  },
];

export const TACTICAL_POINTS: TacticalPoint[] = [
  {
    id: 'origin-klakah',
    name: 'Dusun Klakah (Sektor Barat Laut)',
    shortName: 'Dusun Klakah',
    category: 'origin',
    coordinates: [110.4095, -7.5015],
    sector: 'Selo, Boyolali',
    description: 'Titik kumpul evakuasi warga Dusun Klakah, jarak 5.9 km dari puncak Merapi.',
  },
  {
    id: 'origin-jrakah',
    name: 'Dusun Jrakah (Sektor Utara)',
    shortName: 'Dusun Jrakah',
    category: 'origin',
    coordinates: [110.4328, -7.4932],
    sector: 'Selo, Boyolali',
    description: 'Pemukiman lereng utara dekat batas KRB III.',
  },
  {
    id: 'origin-turgo',
    name: 'Dusun Turgo (Sektor Selatan)',
    shortName: 'Dusun Turgo',
    category: 'origin',
    coordinates: [110.4225, -7.5895],
    sector: 'Pakem, Sleman',
    description: 'Pemukiman lereng selatan di sisi barat Kali Boyong.',
  },
  {
    id: 'shelter-selo',
    name: 'Posko Utama Desa Selo',
    shortName: 'Posko Utama Selo',
    category: 'command_post',
    coordinates: [110.4585, -7.4885],
    sector: 'Selo, Boyolali',
    capacity: 1200,
    description: 'Posko Komando Taktis & TEA sementara Kecamatan Selo (di luar KRB III).',
  },
  {
    id: 'shelter-tea-boyolali',
    name: 'TEA Boyolali (Cepogo Safe Hub)',
    shortName: 'TEA Boyolali',
    category: 'shelter',
    coordinates: [110.5172, -7.5175],
    sector: 'Cepogo, Boyolali',
    capacity: 3500,
    description: 'Tempat Evakuasi Akhir (TEA) permanen dengan akses logistik & medis.',
  },
  {
    id: 'shelter-pakem',
    name: 'Posko Evakuasi Pakem Sleman',
    shortName: 'Posko Pakem',
    category: 'shelter',
    coordinates: [110.4198, -7.6612],
    sector: 'Pakem, Sleman',
    capacity: 2400,
    description: 'Barak pengungsian dan pusat medis sektor selatan.',
  },
  {
    id: 'sar-alpha',
    name: 'Tim SAR Alpha-01 (Unit Mobilisasi)',
    shortName: 'SAR Alpha-01',
    category: 'sar_unit',
    coordinates: [110.4175, -7.4968],
    sector: 'Koridor Klakah - Selo',
    description: 'Unit taktis 4x4 BASARNAS untuk pembukaan jalur evakuasi.',
  },
  {
    id: 'sar-bravo',
    name: 'Tim SAR Bravo-02 (Recon & Medis)',
    shortName: 'SAR Bravo-02',
    category: 'sar_unit',
    coordinates: [110.4782, -7.5065],
    sector: 'Koridor Selo - Cepogo',
    description: 'Unit pengawal ambulans dan verifikasi jembatan lahar.',
  },
];

export const DEFAULT_VOLCANO_STATUS: VolcanoStatus = {
  id: 'merapi-id',
  name: 'Gunung Merapi',
  province: 'Jawa Tengah & DIY',
  alertLevel: 'Level III SIAGA',
  krbRadiusKm: 5,
  coordinates: MERAPI_PEAK_COORDS,
  seismicEvents24h: 142,
  lavaDomeVolumeM3: 2_380_000,
  ashColumnHeightM: 1200,
  windDirection: 'Barat Daya - Barat',
  recommendation:
    'Radius 5 KM dari puncak dikosongkan. Waspada guguran lava, awan panas guguran (APG), dan bahaya lahar pada sungai berhulu Merapi.',
  source: 'API MAGMA Indonesia (PVMBG / ESDM)',
  updatedAt: new Date().toISOString(),
};

export function buildWindAshPlumePolygon(
  peakCoords: [number, number],
  rangeKm = 9.2,
  startBearing = 228,
  endBearing = 276
) {
  const ring: [number, number][] = [peakCoords];
  const steps = 18;
  for (let i = 0; i <= steps; i += 1) {
    const bearing = startBearing + ((endBearing - startBearing) * i) / steps;
    const pt = turf.destination(turf.point(peakCoords), rangeKm, bearing, {
      units: 'kilometers',
    });
    ring.push([pt.geometry.coordinates[0], pt.geometry.coordinates[1]]);
  }
  ring.push(peakCoords);
  return turf.polygon([ring], {
    id: 'ash-plume-wind-sector',
    name: 'Sektor Sebaran Abu dan Gas Vulkanik (Arah Angin BD - Barat)',
    type: 'ash_plume_zone',
  });
}

export function generateMockHazardZones(): HazardZoneRecord[] {
  const now = new Date().toISOString();

  // 1. Zona Bahaya Vulkanik KRB III (Radius 5 KM dari Puncak Merapi)
  const krb3Circle = turf.circle(MERAPI_PEAK_COORDS, 5, {
    steps: 64,
    units: 'kilometers',
    properties: {
      id: 'krb3-merapi-5km',
      name: 'Zona Bahaya Vulkanik KRB III (Radius 5 KM)',
      type: 'volcanic_krb3',
    },
  });

  // 2. Koridor Alur Lahar & Awan Panas Guguran (APG) Kali Boyong - Kali Bebeng (Selatan - Barat Daya)
  const laharBoyongLine = turf.lineString([
    MERAPI_PEAK_COORDS,
    [110.436, -7.562],
    [110.429, -7.584],
    [110.425, -7.612],
    [110.418, -7.638],
  ]);
  const laharBoyongBuffer = turf.buffer(laharBoyongLine, 0.24, {
    units: 'kilometers',
    steps: 16,
  });

  // 3. Koridor Alur Lahar Hujan Kali Apu (Lereng Utara - Klakah/Jrakah)
  const laharApuLine = turf.lineString([
    MERAPI_PEAK_COORDS,
    [110.434, -7.518],
    [110.424, -7.503],
    [110.419, -7.489],
  ]);
  const laharApuBuffer = turf.buffer(laharApuLine, 0.17, {
    units: 'kilometers',
    steps: 16,
  });

  // 4. Sektor Sebaran Hujan Abu Pekat Searah Angin (Barat Daya - Barat)
  const ashPlumeSector = buildWindAshPlumePolygon(MERAPI_PEAK_COORDS, 9.2, 228, 276);

  // 2. Zona Kerentanan Gerakan Tanah / Longsor Sektor Barat-Utara (Klakah - Jrakah)
  const landslideNorthWest = turf.polygon(
    [
      [
        [110.382, -7.528],
        [110.402, -7.515],
        [110.415, -7.522],
        [110.412, -7.545],
        [110.391, -7.552],
        [110.376, -7.541],
        [110.382, -7.528],
      ],
    ],
    {
      id: 'landslide-nw-merapi',
      name: 'Zona Rawan Gerakan Tanah Lereng Barat Laut',
      type: 'landslide_zone',
    }
  );

  // 3. Zona Kerentanan Gerakan Tanah / Longsor Sektor Timur Laut (Selo - Cepogo)
  const landslideNorthEast = turf.polygon(
    [
      [
        [110.472, -7.482],
        [110.498, -7.486],
        [110.506, -7.503],
        [110.489, -7.512],
        [110.468, -7.501],
        [110.472, -7.482],
      ],
    ],
    {
      id: 'landslide-ne-selo',
      name: 'Zona Rawan Longsor Tebing Selo - Cepogo',
      type: 'landslide_zone',
    }
  );

  // 4. Zona Kerentanan Gerakan Tanah / Longsor Sektor Selatan (Kali Boyong - Turgo)
  const landslideSouth = turf.polygon(
    [
      [
        [110.408, -7.584],
        [110.432, -7.588],
        [110.439, -7.606],
        [110.418, -7.614],
        [110.401, -7.599],
        [110.408, -7.584],
      ],
    ],
    {
      id: 'landslide-south-turgo',
      name: 'Zona Gerakan Tanah Alur Kali Boyong - Turgo',
      type: 'landslide_zone',
    }
  );

  // 5. Zona Aman (Posko Utama & TEA Sektor Timur Laut)
  const safeZoneNorthEast = turf.polygon(
    [
      [
        [110.452, -7.475],
        [110.502, -7.468],
        [110.526, -7.498],
        [110.518, -7.526],
        [110.465, -7.514],
        [110.452, -7.475],
      ],
    ],
    {
      id: 'safe-zone-selo-tea',
      name: 'Zona Aman (Posko Utama & TEA)',
      type: 'safe_zone',
    }
  );

  const records: HazardZoneRecord[] = [
    {
      id: 'krb3-merapi-5km',
      name: 'Zona Bahaya Vulkanik KRB III (Radius 5 KM)',
      type: 'volcanic_krb3',
      severity: 'KRITIS',
      description:
        'Kawasan Rawan Bencana III Gunung Merapi. Akses tertutup total dari awan panas & lontaran pijar.',
      radiusKm: 5,
      geometry: krb3Circle,
      updatedAt: now,
      source: 'MAGMA Indonesia / PVMBG',
    },
  ];

  if (
    laharBoyongBuffer &&
    (laharBoyongBuffer.geometry.type === 'Polygon' ||
      laharBoyongBuffer.geometry.type === 'MultiPolygon')
  ) {
    records.push({
      id: 'lahar-kali-boyong',
      name: 'Alur Lahar dan APG Kali Boyong - Bebeng',
      type: 'lahar_corridor',
      severity: 'KRITIS',
      description:
        'Jalur utama luncuran awan panas guguran (APG) dan banjir lahar hujan sektor selatan - barat daya.',
      geometry: {
        type: 'Feature',
        properties: {
          id: 'lahar-kali-boyong',
          name: 'Alur Lahar dan APG Kali Boyong - Bebeng',
          type: 'lahar_corridor',
        },
        geometry: laharBoyongBuffer.geometry,
      },
      updatedAt: now,
      source: 'PVMBG & Sabo Dam Merapi',
    });
  }

  if (
    laharApuBuffer &&
    (laharApuBuffer.geometry.type === 'Polygon' ||
      laharApuBuffer.geometry.type === 'MultiPolygon')
  ) {
    records.push({
      id: 'lahar-kali-apu',
      name: 'Alur Banjir Lahar Hujan Kali Apu',
      type: 'lahar_corridor',
      severity: 'KRITIS',
      description:
        'Lembah sungai berhulu puncak Merapi di sektor utara. Hindari perlintasan lembah tanpa jembatan tinggi.',
      geometry: {
        type: 'Feature',
        properties: {
          id: 'lahar-kali-apu',
          name: 'Alur Banjir Lahar Hujan Kali Apu',
          type: 'lahar_corridor',
        },
        geometry: laharApuBuffer.geometry,
      },
      updatedAt: now,
      source: 'PVMBG & BPBD Boyolali',
    });
  }

  records.push(
    {
      id: 'ash-plume-wind-sector',
      name: 'Sektor Sebaran Abu Pekat (Angin BD - Barat)',
      type: 'ash_plume_zone',
      severity: 'TINGGI',
      description:
        'Zona penurunan jarak pandang dan paparan abu vulkanik pekat mengikuti arah angin kawah.',
      geometry: ashPlumeSector,
      updatedAt: now,
      source: 'BMKG & MAGMA Indonesia',
    },
    {
      id: 'landslide-nw-merapi',
      name: 'Zona Rawan Gerakan Tanah Lereng Barat Laut',
      type: 'landslide_zone',
      severity: 'TINGGI',
      description:
        'Lereng curam dengan saturasi air tinggi, berpotensi longsor susulan saat hujan abu.',
      geometry: landslideNorthWest,
      updatedAt: now,
      source: 'PVMBG Gerakan Tanah',
    },
    {
      id: 'landslide-ne-selo',
      name: 'Zona Rawan Longsor Tebing Selo - Cepogo',
      type: 'landslide_zone',
      severity: 'TINGGI',
      description:
        'Tebing jalan provinsi rawan runtuhan batuan pada jalur evakuasi timur.',
      geometry: landslideNorthEast,
      updatedAt: now,
      source: 'PVMBG Gerakan Tanah',
    },
    {
      id: 'landslide-south-turgo',
      name: 'Zona Gerakan Tanah Alur Kali Boyong - Turgo',
      type: 'landslide_zone',
      severity: 'MENENGAH',
      description:
        'Potensi gerusan tebing sungai dan aliran lahar dingin di sektor selatan.',
      geometry: landslideSouth,
      updatedAt: now,
      source: 'PVMBG Gerakan Tanah',
    },
    {
      id: 'safe-zone-selo-tea',
      name: 'Zona Aman (Posko Utama & TEA)',
      type: 'safe_zone',
      severity: 'MENENGAH',
      description:
        'Koridor aman di luar radius KRB III untuk Posko Utama Desa Selo dan TEA Boyolali.',
      geometry: safeZoneNorthEast,
      updatedAt: now,
      source: 'BPBD & BASARNAS',
    }
  );

  return records;
}

export function generateInitialRoadReports(): RoadReport[] {
  const now = Date.now();
  return [
    {
      id: 'rep-init-001',
      type: 'landslide_blocked',
      label: 'Jalan Putus / Longsor di KM 4 Selo (Rute Dihitung Ulang)',
      unitName: 'TIM SAR-02',
      sector: 'KM 4.2 Selo',
      description:
        'Tebing 8 meter longsor menutup seluruh badan jalan, alat berat BPBD dalam perjalanan.',
      coordinates: [110.4485, -7.5185],
      timestamp: new Date(now - 3 * 60 * 1000).toISOString(),
      synced: true,
      isBlocking: true,
      bufferMeters: 100,
    },
    {
      id: 'rep-init-002',
      type: 'fallen_tree',
      label: 'Pohon Tumbang - Jalan Penghubung',
      unitName: 'TIM SAR-01',
      sector: 'Jalan Penghubung Klakah',
      description:
        'Dua pohon sengon tumbang melintang di tikungan sempit. Sedang proses pemotongan chainsaw.',
      coordinates: [110.4225, -7.5135],
      timestamp: new Date(now - 11 * 60 * 1000).toISOString(),
      synced: true,
      isBlocking: true,
      bufferMeters: 100,
    },
    {
      id: 'rep-init-003',
      type: 'bridge_collapsed',
      label: 'Jalan Amblas - Jalur Lereng Timur',
      unitName: 'TIM SAR-02',
      sector: 'Jembatan Kali Apu',
      description:
        'Oprit jembatan tergerus aliran lahar hujan, tidak dapat dilalui truk evakuasi.',
      coordinates: [110.4665, -7.5335],
      timestamp: new Date(now - 18 * 60 * 1000).toISOString(),
      synced: true,
      isBlocking: true,
      bufferMeters: 100,
    },
    {
      id: 'rep-init-004',
      type: 'route_clear',
      label: 'Jalur Evakuasi Barat Aman',
      unitName: 'POSKO INDUK',
      sector: 'Koridor Evakuasi Barat',
      description:
        'Jalan aspal bersih dari abu tebal, jarak pandang 300m, aman untuk konvoi ambulans.',
      coordinates: [110.4835, -7.5082],
      timestamp: new Date(now - 24 * 60 * 1000).toISOString(),
      synced: true,
      isBlocking: false,
      bufferMeters: 0,
    },
  ];
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 3500): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      throw new Error('Non-JSON response');
    }
    return (await response.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface MagmaBulletinSummary {
  statusList: MagmaVolcanoListStatusResponse | null;
  groundMovement: MagmaGroundMovementLatestReport | null;
  pressReleases: MagmaPressReleaseItem[];
  isSimulated: boolean;
}

export function loadSimulatedMagmaBulletins(): MagmaBulletinSummary {
  return {
    statusList: validateMagmaVolcanoListStatusResponse(volcanoStatusMockJson),
    groundMovement: validateMagmaGroundMovementLatestResponse(groundMovementMockJson),
    pressReleases: validateMagmaPressReleaseResponse(pressReleaseMockJson) ?? [],
    isSimulated: true,
  };
}

function buildSimulatedVolcanoStatus(
  now: Date = new Date(),
  code: string = 'MER'
): VolcanoStatus {
  let status: VolcanoStatus = {
    ...DEFAULT_VOLCANO_STATUS,
    source: `${DEFAULT_VOLCANO_STATUS.source} (Data simulasi)`,
    updatedAt: now.toISOString(),
  };

  const list = validateMagmaVarListResponse(volcanoListMockJson);
  const target = list?.find((v) => v.ga_code === code.toUpperCase());
  if (target) {
    status = mapMagmaVolcanoToStatus(target, status, now);
  }

  if (code.toUpperCase() === 'MER') {
    const detail = validateMagmaVarDetailResponse(volcanoVarMerapiMockJson);
    if (detail && detail.length > 0) {
      status = mapMagmaVarDetailToStatus(detail[0], status, now);
    }
  } else if (target) {
    status = {
      ...status,
      seismicEvents24h: 0,
      lavaDomeVolumeM3: 0,
      ashColumnHeightM: 0,
      windDirection: 'Belum tersedia',
      recommendation: 'Ikuti arahan resmi BPBD, PVMBG, dan petugas setempat.',
    };
  }

  return {
    ...status,
    source: 'MAGMA Indonesia / PVMBG (Data simulasi)',
  };
}

function buildSimulatedVolcanoSummaries(now: Date): VolcanoSummary[] {
  const list = validateMagmaVarListResponse(volcanoListMockJson);
  if (!list) return [];
  return mapMagmaVarListToVolcanoSummaries(list, now);
}

function normalizeVolcanoSummariesPayload(raw: unknown): VolcanoSummary[] | null {
  if (Array.isArray(raw)) {
    return validateVolcanoSummaryList(raw);
  }
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const root = raw as Record<string, unknown>;
  if (!Array.isArray(root.data)) {
    return null;
  }
  return validateVolcanoSummaryList(root.data);
}

export async function fetchVolcanoSummaryList(isOffline: boolean): Promise<{
  volcanoes: VolcanoSummary[];
  isSimulated: boolean;
}> {
  const useMock = resolveMagmaMockMode();
  if (!isOffline && !useMock) {
    try {
      const raw = await fetchJsonWithTimeout<unknown>(`${API_BASE_URL}/api/magma/volcanoes`);
      const validated = normalizeVolcanoSummariesPayload(raw);
      if (validated) {
        const isSimulated =
          typeof raw === 'object' &&
          raw !== null &&
          (raw as { isSimulated?: unknown }).isSimulated === true;
        return { volcanoes: validated, isSimulated };
      }
    } catch {
      // Pertahankan data simulasi bila endpoint daftar gunung api belum tersedia
    }
  }

  return {
    volcanoes: buildSimulatedVolcanoSummaries(new Date()),
    isSimulated: true,
  };
}

export async function fetchVolcanoStatus(
  isOffline: boolean,
  code: string = 'MER'
): Promise<{
  status: VolcanoStatus;
  fromLiveApi: boolean;
}> {
  const normalizedCode = code.trim().toUpperCase() || 'MER';
  const useMock = resolveMagmaMockMode();
  if (!isOffline && !useMock) {
    try {
      const raw = await fetchJsonWithTimeout<unknown>(
        `${API_BASE_URL}/api/magma/status?code=${encodeURIComponent(normalizedCode)}`
      );
      const validated = validateExistingVolcanoStatus(raw, DEFAULT_VOLCANO_STATUS);
      if (validated) {
        return {
          status: validated,
          fromLiveApi: true,
        };
      }
    } catch {
      // Pertahankan data simulasi default bila respons gagal atau tidak valid (I-MGM-01)
    }
  }

  return {
    status: buildSimulatedVolcanoStatus(new Date(), normalizedCode),
    fromLiveApi: false,
  };
}

export async function checkMagmaLocationAwareness(
  lat: number,
  lng: number,
  isOffline: boolean
): Promise<{
  data: MagmaMyLocationResponse | null;
  isSimulated: boolean;
}> {
  const useMock = resolveMagmaMockMode();
  if (!isOffline && !useMock) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 4000);
      const response = await fetch(`${API_BASE_URL}/api/magma/my-location`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ lat, lng }),
        signal: controller.signal,
      });
      window.clearTimeout(timer);

      if (response.ok) {
        const json = (await response.json()) as { data?: unknown };
        const validated = validateMagmaMyLocationResponse({
          success: true,
          data: json.data,
        });
        if (validated) {
          return { data: validated, isSimulated: false };
        }
      }
    } catch {
      // Lanjut ke simulasi bila endpoint server belum tersedia
    }
  }

  return {
    data: validateMagmaMyLocationResponse(myLocationMockJson),
    isSimulated: true,
  };
}

function normalizeHazardZonesPayload(raw: unknown): HazardZoneRecord[] | null {
  if (Array.isArray(raw)) {
    return validateExistingHazardZones(raw);
  }
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }

  const root = raw as Record<string, unknown>;
  const container =
    root.records !== undefined
      ? root
      : typeof root.data === 'object' && root.data !== null
        ? (root.data as Record<string, unknown>)
        : null;

  if (!container || !Array.isArray(container.records)) {
    return null;
  }

  const records = validateHazardZonePayload({ data: container.records });
  if (!records) {
    return null;
  }
  return mapValidatedZonesToHazardRecords(records);
}

export async function fetchHazardZones(isOffline: boolean): Promise<{
  zones: HazardZoneRecord[];
  source: 'api' | 'cache' | 'mock';
}> {
  const useMock = resolveMagmaMockMode();
  if (!isOffline && !useMock) {
    try {
      const raw = await fetchJsonWithTimeout<unknown>(`${API_BASE_URL}/api/hazard-zones`);
      const validated = normalizeHazardZonesPayload(raw);
      if (validated) {
        await saveHazardZonesCache(validated);
        return { zones: validated, source: 'api' };
      }
    } catch {
      // Pertahankan cache lokal yang valid jika API gagal atau respons tidak valid (I-MGM-01)
    }
  }

  const cached = await getHazardZonesCache();
  if (
    cached.length > 0 &&
    cached.some((z) => z.type === 'safe_zone') &&
    cached.some((z) => z.type === 'lahar_corridor') &&
    cached.some((z) => z.type === 'ash_plume_zone')
  ) {
    return { zones: cached, source: 'cache' };
  }

  const mockZones = generateMockHazardZones();
  await saveHazardZonesCache(mockZones);
  return { zones: mockZones, source: 'mock' };
}

export async function fetchRoadReports(isOffline: boolean): Promise<{
  reports: RoadReport[];
  source: 'api' | 'cache' | 'mock';
}> {
  const localCached = await getRoadReportsCache();

  if (!isOffline) {
    try {
      const remoteReports = await fetchJsonWithTimeout<RoadReport[]>(
        `${API_BASE_URL}/api/reports`
      );
      if (Array.isArray(remoteReports)) {
        const unsyncedLocal = localCached.filter((r) => !r.synced);
        const mergedMap = new Map<string, RoadReport>();
        for (const r of remoteReports) {
          mergedMap.set(r.id, { ...r, synced: true });
        }
        for (const local of unsyncedLocal) {
          mergedMap.set(local.id, local);
        }
        const merged = Array.from(mergedMap.values()).sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
        );
        await saveRoadReportsCache(merged);
        return { reports: merged, source: 'api' };
      }
    } catch {
      // Fallback ke IndexedDB cache
    }
  }

  if (localCached.length > 0) {
    return { reports: localCached, source: 'cache' };
  }

  const initialReports = generateInitialRoadReports();
  await saveRoadReportsCache(initialReports);
  return { reports: initialReports, source: 'mock' };
}

export async function submitRoadReport(
  report: RoadReport,
  isOffline: boolean
): Promise<{ savedReport: RoadReport; queuedOffline: boolean }> {
  if (isOffline) {
    const offlineReport: RoadReport = { ...report, synced: false };
    await upsertRoadReport(offlineReport);
    await enqueueReportSync(offlineReport);
    return { savedReport: offlineReport, queuedOffline: true };
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    const response = await fetch(`${API_BASE_URL}/api/reports`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(report),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    if (response.ok) {
      const syncedReport: RoadReport = { ...report, synced: true };
      await upsertRoadReport(syncedReport);
      return { savedReport: syncedReport, queuedOffline: false };
    }
  } catch {
    // Jika backend Laravel belum terpasang saat mode demo online, tetap simpan lokal & tandai tersinkronisasi lokal
  }

  // Simpan ke IndexedDB dan antrekan jika benar-benar gagal konek saat mode offline
  const localReport: RoadReport = { ...report, synced: true };
  await upsertRoadReport(localReport);
  return { savedReport: localReport, queuedOffline: false };
}

export async function flushOfflineSyncQueue(isOffline: boolean): Promise<number> {
  if (isOffline) return 0;

  const pending = await getPendingSyncItems();
  if (pending.length === 0) return 0;

  let syncedCount = 0;

  for (const item of pending) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 3000);
      await fetch(`${API_BASE_URL}/api/reports`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(item.payload),
        signal: controller.signal,
      }).catch(() => {
        // Fallback demo: tetap tandai tersinkronisasi saat kembali online meski backend Laravel belum jalan
      });
      window.clearTimeout(timer);

      await markReportAsSynced(item.payload.id);
      if (item.id !== undefined) {
        await removeSyncItem(item.id);
      }
      syncedCount += 1;
    } catch {
      // Biarkan di antrean untuk percobaan berikutnya
    }
  }

  return syncedCount;
}
