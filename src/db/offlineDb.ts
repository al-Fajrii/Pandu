import Dexie, { type Table } from 'dexie';
import type { AuthSessionRecord, AuthUserRecord } from '../features/auth/types';
import type { LaharCorridorCacheRecord } from '../shared/contracts/geo';
import type {
  EvacuationRouteResult,
  HazardZoneRecord,
  RoadReport,
  SyncQueueItem,
} from '../types/tactical';

class MagmaSarOfflineDB extends Dexie {
  hazardZones!: Table<HazardZoneRecord, string>;
  roadReports!: Table<RoadReport, string>;
  cachedRoutes!: Table<EvacuationRouteResult, string>;
  syncQueue!: Table<SyncQueueItem, number>;
  authUsers!: Table<AuthUserRecord, string>;
  authSessions!: Table<AuthSessionRecord, string>;
  laharCorridors!: Table<LaharCorridorCacheRecord, string>;

  constructor() {
    super('MagmaSarTacticalDB');

    this.version(1).stores({
      hazardZones: 'id, type, severity, updatedAt',
      roadReports: 'id, type, timestamp, synced, isBlocking',
      cachedRoutes: 'id, originId, destinationId, calculatedAt',
      syncQueue: '++id, action, createdAt',
    });

    this.version(2).stores({
      hazardZones: 'id, type, severity, updatedAt',
      roadReports: 'id, type, timestamp, synced, isBlocking',
      cachedRoutes: 'id, originId, destinationId, calculatedAt',
      syncQueue: '++id, action, createdAt',
      authUsers: 'id, &email, role, createdAt',
      authSessions: 'id, userId, expiresAt',
    });

    this.version(3).stores({
      hazardZones: 'id, type, severity, updatedAt',
      roadReports: 'id, type, timestamp, synced, isBlocking',
      cachedRoutes: 'id, originId, destinationId, calculatedAt',
      syncQueue: '++id, action, createdAt',
      authUsers: 'id, &email, role, createdAt',
      authSessions: 'id, userId, expiresAt',
      laharCorridors: 'code, updatedAt',
    });
  }
}

export const offlineDb = new MagmaSarOfflineDB();

export async function saveHazardZonesCache(zones: HazardZoneRecord[]): Promise<void> {
  await offlineDb.transaction('rw', offlineDb.hazardZones, async () => {
    await offlineDb.hazardZones.clear();
    await offlineDb.hazardZones.bulkPut(zones);
  });
}

export async function getHazardZonesCache(): Promise<HazardZoneRecord[]> {
  return offlineDb.hazardZones.toArray();
}

export async function saveRoadReportsCache(reports: RoadReport[]): Promise<void> {
  await offlineDb.roadReports.bulkPut(reports);
}

export async function upsertRoadReport(report: RoadReport): Promise<void> {
  await offlineDb.roadReports.put(report);
}

export async function getRoadReportsCache(): Promise<RoadReport[]> {
  const reports = await offlineDb.roadReports.toArray();
  return reports.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}

export async function saveCachedRoute(route: EvacuationRouteResult): Promise<void> {
  await offlineDb.cachedRoutes.put(route);
}

export async function getCachedRoute(
  originId: string,
  destinationId: string,
  vehicleProfile = 'tactical_4x4'
): Promise<EvacuationRouteResult | undefined> {
  const id = `${originId}__${destinationId}__${vehicleProfile}`;
  return offlineDb.cachedRoutes.get(id);
}

export async function enqueueReportSync(report: RoadReport): Promise<number> {
  return offlineDb.syncQueue.add({
    action: 'CREATE_REPORT',
    payload: report,
    createdAt: new Date().toISOString(),
    retries: 0,
  });
}

export async function getPendingSyncItems(): Promise<SyncQueueItem[]> {
  return offlineDb.syncQueue.orderBy('createdAt').toArray();
}

export async function removeSyncItem(id: number): Promise<void> {
  await offlineDb.syncQueue.delete(id);
}

export async function markReportAsSynced(reportId: string): Promise<void> {
  await offlineDb.roadReports.update(reportId, { synced: true });
}

export async function saveLaharCorridorsCache(
  record: LaharCorridorCacheRecord
): Promise<void> {
  await offlineDb.laharCorridors.put(record);
}

export async function getLaharCorridorsCache(
  code: string
): Promise<LaharCorridorCacheRecord | undefined> {
  return offlineDb.laharCorridors.get(code.toUpperCase());
}
