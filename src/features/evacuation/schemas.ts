import { SafeRoutingError, isValidLatLng } from '../safe-routing/server.ts';
import type {
  CreateEvacuationPointInput,
  ListEvacuationPointsInput,
} from './types.ts';

function assertNoUnknownKeys(
  obj: Record<string, unknown>,
  allowedKeys: readonly string[],
  contextLabel: string
): void {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new SafeRoutingError(
        400,
        'BAD_REQUEST',
        `Field tidak dikenal pada ${contextLabel}: ${key}`
      );
    }
  }
}

/** Validate optional lat/lng filter for listing evacuation points. */
export function parseListEvacuationPointsInput(
  raw: unknown
): ListEvacuationPointsInput {
  if (raw === undefined || raw === null) {
    return {};
  }
  if (typeof raw !== 'object') {
    throw new SafeRoutingError(400, 'BAD_REQUEST', 'Parameter titik evakuasi tidak valid.');
  }
  const obj = raw as Record<string, unknown>;
  assertNoUnknownKeys(obj, ['lat', 'lng'], 'daftar titik evakuasi');

  const hasLat = obj.lat !== undefined;
  const hasLng = obj.lng !== undefined;

  if (hasLat !== hasLng) {
    throw new SafeRoutingError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Parameter lat dan lng harus diisi berpasangan.'
    );
  }

  if (!hasLat && !hasLng) {
    return {};
  }

  if (!isValidLatLng({ lat: obj.lat, lng: obj.lng })) {
    throw new SafeRoutingError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Koordinat lat/lng berada di luar rentang WGS84.'
    );
  }

  return {
    lat: obj.lat as number,
    lng: obj.lng as number,
  };
}

/** Strict parser for SAR creating an evacuation point. */
export function parseCreateEvacuationPointInput(
  raw: unknown
): CreateEvacuationPointInput {
  if (!raw || typeof raw !== 'object') {
    throw new SafeRoutingError(400, 'BAD_REQUEST', 'Payload titik evakuasi tidak valid.');
  }
  const obj = raw as Record<string, unknown>;
  assertNoUnknownKeys(
    obj,
    ['name', 'address', 'lat', 'lng', 'capacity'],
    'pembuatan titik evakuasi'
  );

  if (typeof obj.name !== 'string' || obj.name.trim().length < 2 || obj.name.trim().length > 120) {
    throw new SafeRoutingError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Nama titik evakuasi wajib diisi antara 2 sampai 120 karakter.'
    );
  }

  if (
    typeof obj.address !== 'string' ||
    obj.address.trim().length < 3 ||
    obj.address.trim().length > 240
  ) {
    throw new SafeRoutingError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Alamat titik evakuasi wajib diisi antara 3 sampai 240 karakter.'
    );
  }

  if (!isValidLatLng({ lat: obj.lat, lng: obj.lng })) {
    throw new SafeRoutingError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Koordinat titik evakuasi harus berada dalam rentang WGS84 yang valid.'
    );
  }

  let capacity: number | undefined;
  if (obj.capacity !== undefined && obj.capacity !== null) {
    if (
      typeof obj.capacity !== 'number' ||
      !Number.isInteger(obj.capacity) ||
      obj.capacity <= 0
    ) {
      throw new SafeRoutingError(
        422,
        'UNPROCESSABLE_ENTITY',
        'Kapasitas harus berupa bilangan bulat positif.'
      );
    }
    capacity = obj.capacity;
  }

  return {
    name: obj.name.trim(),
    address: obj.address.trim(),
    lat: obj.lat as number,
    lng: obj.lng as number,
    capacity,
  };
}
