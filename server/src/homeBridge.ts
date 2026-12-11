import type { Device, HomeEntityPreference, PrismaClient } from '@prisma/client';
import {
  classifyDomain,
  domainOf,
  extractCompactAttributes,
  formatEntityReading,
  isControllableDomain,
  isEntityOffline,
  isEntityOn,
  isEntityUnknown,
  isSupportedHaEntity,
  parseEntityCapabilities,
  resolveSafetyLevel,
  type EntityCapabilities,
  type HomeEntityView,
  type PreferenceSafety,
  type PreferenceVisibility,
} from '../../shared/home.js';
import {
  DEFAULT_HA_BASE,
  type HaEntity,
  type MappedAreaRow,
  type MappedHaEntityRow,
} from './adapters/home-assistant.js';
import { HaWsClient, type HaRegistries } from './adapters/ha-ws.js';
import { readJson } from './ids.js';

export type SseEventName = 'connection' | 'entity_updated' | 'home_resynced';
export type SseListener = (event: SseEventName, payload: unknown) => void;

export function toHomeEntityView(
  device: Device,
  pref?: HomeEntityPreference | null,
): HomeEntityView {
  const domain = device.domain || domainOf(device.id);
  const attrs = readJson<Record<string, unknown>>(device.attributesJson, {});
  const caps = readJson<EntityCapabilities>(device.capabilitiesJson, parseEntityCapabilities(domain, attrs));
  const state = device.state || (device.offline ? 'unavailable' : device.on ? 'on' : 'off');
  const { category } = classifyDomain(domain, device.deviceClass);
  const reading = formatEntityReading(domain, state, attrs);
  const visibility = (pref?.visibility as PreferenceVisibility) || 'auto';
  const safetyLevel = (pref?.safetyLevel as PreferenceSafety) || 'auto';
  const defaultAction = domain === 'lock' ? 'unlock' : domain === 'scene' || domain === 'script' ? 'turn_on' : 'turn_on';
  const effectiveSafety = resolveSafetyLevel({
    domain,
    action: defaultAction,
    prefSafety: safetyLevel,
  }).level;

  return {
    id: device.id,
    name: pref?.customName?.trim() || device.name,
    originalName: device.name,
    room: pref?.customRoom?.trim() || device.room,
    areaId: device.areaId,
    floorName: device.floorName,
    kind: device.kind,
    category,
    domain,
    state,
    displayState: reading.displayState,
    on: device.on,
    unknown: isEntityUnknown(state) && !device.offline,
    offline: device.offline,
    paramLabel: device.paramLabel ?? undefined,
    paramValue: device.paramValue ?? undefined,
    haDeviceId: device.haDeviceId,
    haDeviceName: device.haDeviceName,
    manufacturer: device.manufacturer,
    model: device.model,
    deviceClass: device.deviceClass,
    unit: device.unit,
    entityCategory: device.entityCategory,
    haDisabled: device.haDisabled,
    haHidden: device.haHidden,
    isPrimary: device.isPrimary,
    pinned: Boolean(pref?.pinned),
    visibility,
    safetyLevel,
    effectiveSafety,
    voiceAliases: readJson<string[]>(pref?.voiceAliases ?? '[]', []),
    attributes: attrs,
    capabilities: caps,
    lastChanged: device.lastChanged,
    lastConfirmedAt: device.lastConfirmedAt,
    source: device.source,
  };
}

export async function persistHomeSync(
  db: PrismaClient,
  entities: MappedHaEntityRow[],
  areas: MappedAreaRow[],
) {
  const incomingIds = new Set(entities.map((e) => e.id));
  const existing = await db.device.findMany({ where: { source: 'ha' }, select: { id: true } });
  const staleIds = existing.map((d) => d.id).filter((id) => !incomingIds.has(id));

  await db.$transaction(async (tx) => {
    if (staleIds.length > 0) {
      await tx.device.deleteMany({ where: { id: { in: staleIds }, source: 'ha' } });
    }
    for (const row of entities) {
      await tx.device.upsert({
        where: { id: row.id },
        create: row,
        update: row,
      });
    }
    if (areas.length > 0) {
      const areaIds = areas.map((a) => a.id);
      await tx.homeArea.deleteMany({ where: { id: { notIn: areaIds } } });
      for (const area of areas) {
        await tx.homeArea.upsert({
          where: { id: area.id },
          create: area,
          update: area,
        });
      }
    }
  });
}

export class HomeBridge {
  private db: PrismaClient;
  private ws: HaWsClient | null = null;
  private listeners = new Set<SseListener>();
  private readbackWaiters = new Map<string, Set<(entity: HaEntity) => void>>();
  private resyncTimer: ReturnType<typeof setTimeout> | null = null;
  private realtimeEnabled: boolean;
  private onFullSyncRequested?: () => Promise<void>;

  constructor(db: PrismaClient, options: { realtime?: boolean; onFullSync?: () => Promise<void> } = {}) {
    this.db = db;
    this.realtimeEnabled = options.realtime === true;
    this.onFullSyncRequested = options.onFullSync;
  }

  get wsConnected(): boolean {
    return this.ws?.connected === true;
  }

  get wsClient(): HaWsClient | null {
    return this.ws;
  }

  setSyncHandler(handler: () => Promise<void>) {
    this.onFullSyncRequested = handler;
  }

  subscribe(listener: SseListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  broadcast(event: SseEventName, payload: unknown) {
    for (const listener of this.listeners) {
      try {
        listener(event, payload);
      } catch {
        // isolate slow or broken SSE listener
      }
    }
  }

  waitForReadback(entityId: string, timeoutMs = 1_200): Promise<HaEntity | null> {
    if (!this.wsConnected) return Promise.resolve(null);
    return new Promise((resolve) => {
      let settled = false;
      const done = (entity: HaEntity | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const set = this.readbackWaiters.get(entityId);
        if (set) {
          set.delete(handler);
          if (set.size === 0) this.readbackWaiters.delete(entityId);
        }
        resolve(entity);
      };
      const handler = (entity: HaEntity) => done(entity);
      const timer = setTimeout(() => done(null), timeoutMs);
      timer.unref?.();
      let set = this.readbackWaiters.get(entityId);
      if (!set) {
        set = new Set();
        this.readbackWaiters.set(entityId, set);
      }
      set.add(handler);
    });
  }

  async start() {
    if (!this.realtimeEnabled) return;
    this.stop();
    const profile = await this.db.profile.findUnique({ where: { id: 'local' } });
    if (!profile?.haToken) return;
    const base = profile.haBase || DEFAULT_HA_BASE;
    this.ws = new HaWsClient(base, profile.haToken, {
      onConnected: () => {
        void this.handleConnected();
      },
      onDisconnected: (reason) => {
        void this.handleDisconnected(reason);
      },
      onStateChanged: (event) => {
        if (event.new_state) {
          const waiters = this.readbackWaiters.get(event.entity_id);
          if (waiters) {
            for (const fn of [...waiters]) fn(event.new_state);
          }
          void this.handleStateChanged(event.new_state);
        }
      },
      onRegistryUpdated: () => {
        this.scheduleResync();
      },
    });
    this.ws.start();
  }

  async restart() {
    this.stop();
    await this.start();
  }

  stop() {
    if (this.resyncTimer) {
      clearTimeout(this.resyncTimer);
      this.resyncTimer = null;
    }
    if (this.ws) {
      this.ws.stop();
      this.ws = null;
    }
  }

  async fetchViaLiveWs(): Promise<{ states: HaEntity[]; registries: HaRegistries } | null> {
    if (!this.ws?.connected) return null;
    try {
      return await this.ws.fetchFullSnapshot();
    } catch {
      return null;
    }
  }

  async handleStateChanged(entity: HaEntity) {
    if (!isSupportedHaEntity(entity.entity_id)) return;
    const domain = domainOf(entity.entity_id);
    const existing = await this.db.device.findUnique({ where: { id: entity.entity_id } });
    if (!existing) {
      this.scheduleResync();
      return;
    }
    const attrs = entity.attributes ?? {};
    const deviceClass = typeof attrs.device_class === 'string' ? attrs.device_class.trim() : existing.deviceClass;
    const unit = typeof attrs.unit_of_measurement === 'string' ? attrs.unit_of_measurement.trim() : existing.unit;
    const offline = isEntityOffline(entity.state);
    const on = isEntityOn(domain, entity.state);
    const reading = formatEntityReading(domain, entity.state, attrs);
    const compactAttrs = extractCompactAttributes(domain, attrs);
    const capabilities = parseEntityCapabilities(domain, attrs);
    const nowIso = new Date().toISOString();

    const updated = await this.db.device.update({
      where: { id: entity.entity_id },
      data: {
        state: entity.state,
        on,
        offline,
        paramLabel: reading.paramLabel,
        paramValue: reading.paramValue,
        deviceClass,
        unit,
        attributesJson: JSON.stringify(compactAttrs),
        capabilitiesJson: JSON.stringify(capabilities),
        lastChanged: entity.last_changed || entity.last_updated || existing.lastChanged,
        lastConfirmedAt: nowIso,
      },
    });
    const pref = await this.db.homeEntityPreference.findUnique({ where: { entityId: updated.id } });
    const view = toHomeEntityView(updated, pref);
    this.broadcast('entity_updated', { entity: view, syncedAt: nowIso });
  }

  private async handleConnected() {
    const syncedAt = new Date().toISOString();
    await this.db.sessionState.update({
      where: { id: 'local' },
      data: { haConnected: true, haRealtimeConnected: true, haLastError: '' },
    }).catch(() => undefined);
    this.broadcast('connection', { connected: true, realtimeConnected: true, syncedAt, lastError: '' });
    if (this.onFullSyncRequested) {
      await this.onFullSyncRequested().catch(() => undefined);
    }
  }

  private async handleDisconnected(reason: string) {
    await this.db.sessionState.update({
      where: { id: 'local' },
      data: { haRealtimeConnected: false, haLastError: reason },
    }).catch(() => undefined);
    this.broadcast('connection', { connected: false, realtimeConnected: false, lastError: reason });
  }

  private scheduleResync() {
    if (this.resyncTimer || !this.onFullSyncRequested) return;
    this.resyncTimer = setTimeout(() => {
      this.resyncTimer = null;
      void this.onFullSyncRequested?.().catch(() => undefined);
    }, 500);
    this.resyncTimer.unref?.();
  }
}

export function isVisiblePrimaryDevice(entity: HomeEntityView): boolean {
  if (entity.visibility === 'hide') return false;
  if (entity.visibility === 'show') return isControllableDomain(entity.domain);
  return isControllableDomain(entity.domain) && entity.isPrimary && !entity.haDisabled && !entity.haHidden;
}
