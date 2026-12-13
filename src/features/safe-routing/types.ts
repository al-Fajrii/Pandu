import type { LineString } from 'geojson';
import type { LatLng } from '../../shared/contracts/geo.ts';
import { AppHttpError, type ApiErrorCode } from '../../shared/lib/http.ts';

export type {
  BlockingReport,
  LatLng,
  ZoneLevel,
  ZoneShape,
} from '../../shared/contracts/geo.ts';

/** Supported travel modes aligned with Google Maps deep-links. */
export type TravelMode = 'driving' | 'walking';

/** Non-fatal route warnings when crossing medium-risk areas. */
export type RouteWarning = 'RAWAN' | 'LIMITED';

/** Reasons why a route candidate is rejected by evaluateRoute. */
export type RouteRejectReason = 'DANGER_ZONE' | 'BLOCKED' | 'TOO_FAR';

/** Result of evaluating a single curated route against active hazards. */
export type RouteVerdict =
  | { usable: true; warnings: RouteWarning[] }
  | { usable: false; reason: RouteRejectReason };

/** Curated evacuation shelter or command post record. */
export type EvacuationPointRecord = {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  capacity: number | null;
  isActive: boolean;
  updatedAt: string;
};

/** Curated and SAR-verified safe evacuation route record. */
export type VerifiedSafeRouteRecord = {
  id: string;
  evacuationPointId: string;
  name: string;
  mode: TravelMode;
  path: LineString;
  viaPoints: LatLng[];
  distanceM: number;
  verifiedBy: string;
  verifiedAt: string;
  isActive: boolean;
};

/** Destination metadata returned inside route search responses. */
export type RouteDestinationSummary = {
  id: string;
  name: string;
  lat: number;
  lng: number;
};

/** Public route item returned by searchSafeRoutes. */
export type SafeRouteResultItem = {
  id: string;
  name: string;
  distanceM: number;
  totalDistanceM: number;
  warnings: RouteWarning[];
  verifiedAt: string;
  destination: RouteDestinationSummary;
  path: LineString;
  viaPoints: LatLng[];
  mode: TravelMode;
  isAutomatic?: boolean;
};

/** Input payload for POST /api/routes/search equivalent. */
export type SearchRoutesInput = {
  origin: LatLng;
  mode: TravelMode;
  evacuationPointId?: string;
};

/** Response data payload for route search. */
export type SearchRoutesData = {
  originInDanger: boolean;
  routes: SafeRouteResultItem[];
  isSimulationData: boolean;
  zonesUpdatedAt: string | null;
  reportsUpdatedAt: string | null;
};

export type AutomaticRouteSearchData = SearchRoutesData & {
  isAutomatic: true;
};

/** Input payload for SAR creating a curated verified route. */
export type CreateSafeRouteInput = {
  evacuationPointId: string;
  name: string;
  mode: TravelMode;
  path: LineString;
  viaPoints: LatLng[];
};

/** Authenticated actor contract compatible with auth feature. */
export type RouteActor = {
  id: string;
  role: 'PUBLIC' | 'SAR';
};

export type SafeRoutingErrorCode = ApiErrorCode;

/** Structured error alias sharing AppHttpError across Pandu features. */
export const SafeRoutingError = AppHttpError;
export type SafeRoutingError = AppHttpError;
