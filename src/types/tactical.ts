import type { Feature, FeatureCollection, LineString, MultiPolygon, Polygon } from 'geojson';

export type VolcanoAlertLevel =
  | 'Level I NORMAL'
  | 'Level II WASPADA'
  | 'Level III SIAGA'
  | 'Level IV AWAS';

export interface VolcanoStatus {
  id: string;
  name: string;
  province: string;
  alertLevel: VolcanoAlertLevel;
  krbRadiusKm: number;
  coordinates: [number, number]; // [lng, lat]
  seismicEvents24h: number;
  lavaDomeVolumeM3: number;
  ashColumnHeightM: number;
  windDirection: string;
  recommendation: string;
  source: string;
  updatedAt: string;
}

/** Ringkasan satu gunung api dari daftar resmi MAGMA (GET /api/v2/volcano/var). */
export interface VolcanoSummary {
  code: string;
  name: string;
  province: string;
  alertLevel: VolcanoAlertLevel;
  statusCode: 1 | 2 | 3 | 4;
  coordinates: [number, number]; // [lng, lat]
  elevationM: number;
  updatedAt: string;
}

export type HazardZoneType =
  | 'volcanic_krb3'
  | 'lahar_corridor'
  | 'ash_plume_zone'
  | 'landslide_zone'
  | 'safe_zone';

export type SarVehicleProfile = 'evac_truck' | 'tactical_4x4' | 'recon_trail';

export interface HazardZoneRecord {
  id: string;
  name: string;
  type: HazardZoneType;
  severity: 'KRITIS' | 'TINGGI' | 'MENENGAH';
  description: string;
  radiusKm?: number;
  geometry: Feature<Polygon | MultiPolygon>;
  updatedAt: string;
  source: string;
}

export type RoadObstacleType =
  | 'landslide_blocked'
  | 'bridge_collapsed'
  | 'lahar_flood'
  | 'fallen_tree'
  | 'route_clear';

export interface RoadReport {
  id: string;
  type: RoadObstacleType;
  label: string;
  unitName: string;
  sector: string;
  description: string;
  coordinates: [number, number]; // [lng, lat]
  timestamp: string;
  synced: boolean;
  isBlocking: boolean;
  bufferMeters: number;
}

export interface TacticalPoint {
  id: string;
  name: string;
  shortName: string;
  category: 'origin' | 'shelter' | 'command_post' | 'sar_unit';
  coordinates: [number, number]; // [lng, lat]
  sector: string;
  capacity?: number;
  description: string;
}

export interface EvacuationRouteResult {
  id: string;
  originId: string;
  destinationId: string;
  originName: string;
  destinationName: string;
  vehicleProfile: SarVehicleProfile;
  distanceKm: number;
  durationMinutes: number;
  safetyStatus: 'AMAN' | 'WASPADA';
  safetyMessage: string;
  avoidedObstaclesCount: number;
  avoidedHazardsSummary: string[];
  warnings: string[];
  source:
    | 'osm-graph-astar'
    | 'valhalla-osm'
    | 'openrouteservice'
    | 'laravel-api'
    | 'turf-offline-engine';
  routeGeoJson: Feature<LineString>;
  avoidPolygonsGeoJson: FeatureCollection<Polygon | MultiPolygon>;
  calculatedAt: string;
}

export interface LayerVisibility {
  volcanicHazard: boolean;
  laharAndAsh: boolean;
  landslideZone: boolean;
  evacuationRoute: boolean;
  fieldReports: boolean;
  osmRoadGraph: boolean;
}

export interface SyncQueueItem {
  id?: number;
  action: 'CREATE_REPORT';
  payload: RoadReport;
  createdAt: string;
  retries: number;
}

export interface ObstaclePreset {
  type: RoadObstacleType;
  label: string;
  shortLabel: string;
  description: string;
  isBlocking: boolean;
  bufferMeters: number;
  accentClass: string;
}
