import type { HaEntity } from './home-assistant.js';

export interface HaFloorRegistryEntry {
  floor_id: string;
  name: string;
  level?: number | null;
}

export interface HaAreaRegistryEntry {
  area_id: string;
  name: string;
  floor_id?: string | null;
}

export interface HaDeviceRegistryEntry {
  id: string;
  name?: string | null;
  name_by_user?: string | null;
  area_id?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  disabled_by?: string | null;
}

export interface HaEntityRegistryEntry {
  entity_id: string;
  name?: string | null;
  original_name?: string | null;
  device_id?: string | null;
  area_id?: string | null;
  entity_category?: string | null;
  disabled_by?: string | null;
  hidden_by?: string | null;
}

export interface HaRegistries {
  floors: HaFloorRegistryEntry[];
  areas: HaAreaRegistryEntry[];
  devices: HaDeviceRegistryEntry[];
  entities: HaEntityRegistryEntry[];
}

export interface HaStateChangedEvent {
  entity_id: string;
  old_state: HaEntity | null;
  new_state: HaEntity | null;
}

export interface HaWsHandlers {
  onConnected?: () => void;
  onDisconnected?: (reason: string) => void;
  onStateChanged?: (event: HaStateChangedEvent) => void;
  onRegistryUpdated?: (kind: 'area' | 'device' | 'entity') => void;
}

const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

export function haWebSocketUrl(base: string): string {
  const trimmed = base.trim().replace(/\/$/, '');
  const wsBase = trimmed.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return `${wsBase}/api/websocket`;
}

export class HaWsClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (val: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffIndex = 0;
  private stopped = false;
  private authed = false;
  private base: string;
  private token: string;
  private handlers: HaWsHandlers;

  constructor(base: string, token: string, handlers: HaWsHandlers = {}) {
    this.base = base;
    this.token = token;
    this.handlers = handlers;
  }

  get connected(): boolean {
    return this.authed && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cleanupSocket('stopped');
  }

  async request<T = unknown>(type: string, extra: Record<string, unknown> = {}, timeoutMs = 5_000): Promise<T> {
    if (!this.connected || !this.ws) {
      throw new Error('ha_ws_disconnected');
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('ha_ws_timeout'));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, {
        resolve: resolve as (val: unknown) => void,
        reject,
        timer,
      });
      try {
        this.ws!.send(JSON.stringify({ id, type, ...extra }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error('ha_ws_send_failed'));
      }
    });
  }

  async fetchFullSnapshot(): Promise<{ states: HaEntity[]; registries: HaRegistries }> {
    const [floors, areas, devices, entities, states] = await Promise.all([
      this.request<HaFloorRegistryEntry[]>('config/floor_registry/list').catch(() => []),
      this.request<HaAreaRegistryEntry[]>('config/area_registry/list').catch(() => []),
      this.request<HaDeviceRegistryEntry[]>('config/device_registry/list').catch(() => []),
      this.request<HaEntityRegistryEntry[]>('config/entity_registry/list').catch(() => []),
      this.request<HaEntity[]>('get_states'),
    ]);
    return {
      states: Array.isArray(states) ? states : [],
      registries: {
        floors: Array.isArray(floors) ? floors : [],
        areas: Array.isArray(areas) ? areas : [],
        devices: Array.isArray(devices) ? devices : [],
        entities: Array.isArray(entities) ? entities : [],
      },
    };
  }

  async callService(domain: string, service: string, entityId: string, serviceData?: Record<string, unknown>) {
    await this.request('call_service', {
      domain,
      service,
      target: { entity_id: entityId },
      ...(serviceData && Object.keys(serviceData).length ? { service_data: serviceData } : {}),
    });
  }

  private connect() {
    if (this.stopped) return;
    this.cleanupSocket('reconnecting');
    let socket: WebSocket;
    try {
      socket = new WebSocket(haWebSocketUrl(this.base));
    } catch (error) {
      this.scheduleReconnect(error instanceof Error ? error.message : 'ws_init_failed');
      return;
    }
    this.ws = socket;

    socket.addEventListener('message', (event) => {
      if (this.ws !== socket) return;
      this.handleMessage(typeof event.data === 'string' ? event.data : String(event.data));
    });

    socket.addEventListener('close', () => {
      if (this.ws !== socket) return;
      const wasAuthed = this.authed;
      this.cleanupSocket('closed');
      if (wasAuthed) this.handlers.onDisconnected?.('连接已断开');
      this.scheduleReconnect('closed');
    });

    socket.addEventListener('error', () => {
      if (this.ws !== socket) return;
      // close event follows error and triggers reconnect
    });
  }

  private handleMessage(raw: string) {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = msg.type;
    if (type === 'auth_required') {
      try {
        this.ws?.send(JSON.stringify({ type: 'auth', access_token: this.token }));
      } catch {
        this.cleanupSocket('auth_send_failed');
      }
      return;
    }
    if (type === 'auth_invalid') {
      this.stopped = true;
      const reason = typeof msg.message === 'string' ? msg.message : 'Home Assistant 令牌无效';
      this.cleanupSocket(reason);
      this.handlers.onDisconnected?.(reason);
      return;
    }
    if (type === 'auth_ok') {
      this.authed = true;
      this.backoffIndex = 0;
      this.startHeartbeat();
      void this.subscribeAllEvents().then(() => {
        if (this.connected) this.handlers.onConnected?.();
      }).catch(() => {
        if (this.connected) this.handlers.onConnected?.();
      });
      return;
    }
    if (type === 'pong') {
      if (this.pongTimer) {
        clearTimeout(this.pongTimer);
        this.pongTimer = null;
      }
      return;
    }
    if (type === 'result' && typeof msg.id === 'number') {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.success) {
        entry.resolve(msg.result);
      } else {
        const err = msg.error as { message?: string } | undefined;
        entry.reject(new Error(err?.message || 'ha_ws_error'));
      }
      return;
    }
    if (type === 'event' && msg.event && typeof msg.event === 'object') {
      const ev = msg.event as { event_type?: string; data?: Record<string, unknown> };
      if (ev.event_type === 'state_changed' && ev.data) {
        const entityId = typeof ev.data.entity_id === 'string' ? ev.data.entity_id : '';
        if (entityId) {
          this.handlers.onStateChanged?.({
            entity_id: entityId,
            old_state: (ev.data.old_state as HaEntity | null) ?? null,
            new_state: (ev.data.new_state as HaEntity | null) ?? null,
          });
        }
      } else if (ev.event_type === 'area_registry_updated') {
        this.handlers.onRegistryUpdated?.('area');
      } else if (ev.event_type === 'device_registry_updated') {
        this.handlers.onRegistryUpdated?.('device');
      } else if (ev.event_type === 'entity_registry_updated') {
        this.handlers.onRegistryUpdated?.('entity');
      }
    }
  }

  private async subscribeAllEvents() {
    await Promise.all([
      this.request('subscribe_events', { event_type: 'state_changed' }),
      this.request('subscribe_events', { event_type: 'area_registry_updated' }).catch(() => undefined),
      this.request('subscribe_events', { event_type: 'device_registry_updated' }).catch(() => undefined),
      this.request('subscribe_events', { event_type: 'entity_registry_updated' }).catch(() => undefined),
    ]);
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (!this.connected || !this.ws) return;
      const id = this.nextId++;
      try {
        this.ws.send(JSON.stringify({ id, type: 'ping' }));
      } catch {
        this.cleanupSocket('ping_failed');
        this.scheduleReconnect('ping_failed');
        return;
      }
      if (this.pongTimer) clearTimeout(this.pongTimer);
      this.pongTimer = setTimeout(() => {
        this.cleanupSocket('pong_timeout');
        this.handlers.onDisconnected?.('心跳超时，正在重连');
        this.scheduleReconnect('pong_timeout');
      }, 10_000);
      this.pongTimer.unref?.();
    }, 30_000);
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private cleanupSocket(reason: string) {
    this.authed = false;
    this.stopHeartbeat();
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
    const sock = this.ws;
    this.ws = null;
    if (sock) {
      try {
        sock.close();
      } catch {
        // ignore close error
      }
    }
  }

  private scheduleReconnect(_reason: string) {
    if (this.stopped || this.reconnectTimer) return;
    const delay = BACKOFF_MS[Math.min(this.backoffIndex, BACKOFF_MS.length - 1)];
    this.backoffIndex = Math.min(this.backoffIndex + 1, BACKOFF_MS.length - 1);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
    this.reconnectTimer.unref?.();
  }
}

export async function probeWsSnapshot(
  base: string,
  token: string,
  timeoutMs = 2_000,
): Promise<{ states: HaEntity[]; registries: HaRegistries } | null> {
  if (typeof WebSocket === 'undefined') return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: { states: HaEntity[]; registries: HaRegistries } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.stop();
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    timer.unref?.();
    const client = new HaWsClient(base, token, {
      onConnected: () => {
        void client.fetchFullSnapshot().then(
          (snap) => finish(snap),
          () => finish(null),
        );
      },
      onDisconnected: () => finish(null),
    });
    client.start();
  });
}
