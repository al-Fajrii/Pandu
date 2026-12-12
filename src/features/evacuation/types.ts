import type {
  EvacuationPointRecord,
  LatLng,
  TravelMode,
} from '../safe-routing/server.ts';

export type {
  EvacuationPointRecord,
  LatLng,
  RouteActor,
  SafeRouteResultItem,
  TravelMode,
} from '../safe-routing/server.ts';

/** Evacuation point item with optional computed distance from requested coordinates. */
export type EvacuationPointListItem = EvacuationPointRecord & {
  distanceM?: number;
};

/** Input payload for listing evacuation points. */
export type ListEvacuationPointsInput = {
  lat?: number;
  lng?: number;
};

/** Input payload for SAR creating a new evacuation point. */
export type CreateEvacuationPointInput = {
  name: string;
  address: string;
  lat: number;
  lng: number;
  capacity?: number;
};

/** Input payload for generating a Google Maps deep-link. */
export type MapsLinkInput = {
  routeStart: LatLng;
  viaPoints: LatLng[];
  destination: LatLng;
  mode: TravelMode;
};
