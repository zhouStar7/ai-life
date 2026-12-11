import {
  classifyDomain,
  domainOf,
  extractCompactAttributes,
  formatEntityReading,
  isControllableDomain,
  isEntityOffline,
  isEntityOn,
  isSupportedHaEntity,
  parseEntityCapabilities,
} from '../../../shared/home.js';
import type { HaRegistries } from './ha-ws.js';

export const DEFAULT_HA_BASE = 'http://192.168.0.111:8123';

const SCENE_NAMES = ['回家', '离家', '睡眠', '影院'];
const ROOMS = ['客厅', '卧室', '厨房', '阳台', '玄关'];

const KINDS = {
  light: '灯',
  climate: '空调',
  media_player: '电视',
  cover: '窗帘',
} as const;

export type HaEntity = {
  entity_id: string;
  state: string;
  attributes?: Record<string, unknown>;
  last_changed?: string;
  last_updated?: string;
};

export type MappedDevice = {
  id: string;
  name: string;
  room: string;
  kind: string;
  on: boolean;
  paramLabel: string | null;
  paramValue: string | null;
  offline: boolean;
  source: 'ha';
};

export type MappedHaEntityRow = MappedDevice & {
  domain: string;
  state: string;
  areaId: string;
  floorName: string;
  haDeviceId: string;
  haDeviceName: string;
  manufacturer: string;
  model: string;
  deviceClass: string;
  unit: string;
  entityCategory: string;
  haDisabled: boolean;
  haHidden: boolean;
  isPrimary: boolean;
  attributesJson: string;
  capabilitiesJson: string;
  lastChanged: string;
  lastConfirmedAt: string;
};

export type MappedAreaRow = {
  id: string;
  name: string;
  floorId: string;
  floorName: string;
  sortOrder: number;
};

export function mapDevices(states: HaEntity[], areas?: Record<string, string> | null): MappedDevice[] {
  return states.flatMap((entity) => {
    const domain = entity.entity_id.split('.')[0] as keyof typeof KINDS;
    const kind = KINDS[domain];
    if (!kind || !entity.entity_id.includes('.')) return [];
    const name = text(entity.attributes?.friendly_name) || entity.entity_id;
    const room = roomFor(name, entity.entity_id, areas);
    const offline = entity.state === 'unavailable';
    const param = parameter(domain, entity);
    return [{
      id: entity.entity_id,
      name,
      room,
      kind,
      on: !offline && isOn(domain, entity.state),
      paramLabel: param.label,
      paramValue: param.value,
      offline,
      source: 'ha',
    }];
  });
}

export function mapScenes(states: HaEntity[]) {
  const scenes: Record<string, string> = {};
  for (const entity of states) {
    if (!entity.entity_id.startsWith('scene.')) continue;
    const name = text(entity.attributes?.friendly_name);
    if (SCENE_NAMES.includes(name)) scenes[name] = entity.entity_id;
  }
  return scenes;
}

export function listSceneCatalog(states: HaEntity[]) {
  return states.flatMap((entity) => {
    if (!entity.entity_id.startsWith('scene.')) return [];
    return [{ id: entity.entity_id, name: text(entity.attributes?.friendly_name) || entity.entity_id }];
  });
}

export function listScriptCatalog(states: HaEntity[]) {
  return states.flatMap((entity) => {
    if (!entity.entity_id.startsWith('script.')) return [];
    return [{ id: entity.entity_id, name: text(entity.attributes?.friendly_name) || entity.entity_id }];
  });
}

export function mapAllEntities(
  states: HaEntity[],
  options: {
    areas?: Record<string, string> | null;
    registries?: HaRegistries | null;
    confirmedAt?: string;
  } = {},
): { entities: MappedHaEntityRow[]; areas: MappedAreaRow[] } {
  const confirmedAt = options.confirmedAt ?? new Date().toISOString();
  const registries = options.registries ?? null;
  const floorById = new Map((registries?.floors ?? []).map((f) => [f.floor_id, f]));
  const areaById = new Map((registries?.areas ?? []).map((a) => [a.area_id, a]));
  const deviceById = new Map((registries?.devices ?? []).map((d) => [d.id, d]));
  const entityRegById = new Map((registries?.entities ?? []).map((e) => [e.entity_id, e]));

  const mappedAreas: MappedAreaRow[] = (registries?.areas ?? []).map((a, idx) => ({
    id: a.area_id,
    name: a.name,
    floorId: a.floor_id ?? '',
    floorName: a.floor_id ? floorById.get(a.floor_id)?.name ?? '' : '',
    sortOrder: idx,
  }));

  // Track which haDeviceId has at least one controllable non-diagnostic entity
  const deviceHasControllable = new Set<string>();
  for (const entity of states) {
    if (!isSupportedHaEntity(entity.entity_id)) continue;
    const domain = domainOf(entity.entity_id);
    const reg = entityRegById.get(entity.entity_id);
    const haDeviceId = reg?.device_id ?? '';
    const category = reg?.entity_category ?? '';
    if (haDeviceId && isControllableDomain(domain) && !category && !reg?.disabled_by) {
      deviceHasControllable.add(haDeviceId);
    }
  }

  const rows: MappedHaEntityRow[] = [];
  for (const entity of states) {
    if (!isSupportedHaEntity(entity.entity_id)) continue;
    const domain = domainOf(entity.entity_id);
    const attrs = entity.attributes ?? {};
    const reg = entityRegById.get(entity.entity_id);
    const devReg = reg?.device_id ? deviceById.get(reg.device_id) : undefined;
    const areaId = reg?.area_id || devReg?.area_id || '';
    const areaEntry = areaId ? areaById.get(areaId) : undefined;
    const floorName = areaEntry?.floor_id ? floorById.get(areaEntry.floor_id)?.name ?? '' : '';

    const name = text(reg?.name) || text(attrs.friendly_name) || text(reg?.original_name) || entity.entity_id;
    const room = areaEntry?.name || roomFor(name, entity.entity_id, options.areas);
    const deviceClass = text(attrs.device_class);
    const unit = text(attrs.unit_of_measurement);
    const { kind } = classifyDomain(domain, deviceClass);
    const offline = isEntityOffline(entity.state);
    const on = isEntityOn(domain, entity.state);
    const reading = formatEntityReading(domain, entity.state, attrs);
    const compactAttrs = extractCompactAttributes(domain, attrs);
    const capabilities = parseEntityCapabilities(domain, attrs);
    const entityCategory = reg?.entity_category ?? '';
    const haDisabled = Boolean(reg?.disabled_by || devReg?.disabled_by);
    const haHidden = Boolean(reg?.hidden_by);
    const haDeviceId = reg?.device_id ?? '';

    let isPrimary = true;
    if (entityCategory === 'config' || entityCategory === 'diagnostic') {
      isPrimary = false;
    } else if (haDeviceId && !isControllableDomain(domain) && deviceHasControllable.has(haDeviceId)) {
      // Sensors attached to a controllable physical device stay attached in detail drawer,
      // while still accessible in Sensor tab & room environment aggregation.
      isPrimary = false;
    }

    rows.push({
      id: entity.entity_id,
      name,
      room,
      kind,
      on,
      paramLabel: reading.paramLabel,
      paramValue: reading.paramValue,
      offline,
      source: 'ha',
      domain,
      state: entity.state,
      areaId,
      floorName,
      haDeviceId,
      haDeviceName: text(devReg?.name_by_user) || text(devReg?.name),
      manufacturer: text(devReg?.manufacturer),
      model: text(devReg?.model),
      deviceClass,
      unit,
      entityCategory,
      haDisabled,
      haHidden,
      isPrimary,
      attributesJson: JSON.stringify(compactAttrs),
      capabilitiesJson: JSON.stringify(capabilities),
      lastChanged: text(entity.last_changed) || text(entity.last_updated),
      lastConfirmedAt: confirmedAt,
    });
  }

  return { entities: rows, areas: mappedAreas };
}

export type DerivedAlert = {
  id: string;
  level: string;
  title: string;
  detail: string;
  handled: boolean;
};

export function deriveAlerts(states: HaEntity[], devices: MappedDevice[]): DerivedAlert[] {
  const alerts: DerivedAlert[] = [];
  for (const device of devices) {
    if (!device.offline) continue;
    alerts.push({
      id: `ha-offline-${device.id}`,
      level: '高',
      title: `${device.name}离线`,
      detail: '已保留最后状态，恢复在线后再控制。',
      handled: false,
    });
  }
  for (const entity of states) {
    const name = text(entity.attributes?.friendly_name) || entity.entity_id;
    const battery = batteryPercent(entity);
    if (battery !== null && battery <= 20) {
      alerts.push({
        id: `ha-battery-${entity.entity_id}`,
        level: battery <= 10 ? '高' : '低',
        title: `${name}电量 ${battery}%`,
        detail: '电量偏低，记得充电或更换电池。',
        handled: false,
      });
    }
    const consumable = consumablePercent(entity);
    if (consumable !== null && consumable <= 20) {
      alerts.push({
        id: `ha-consumable-${entity.entity_id}`,
        level: consumable <= 10 ? '高' : '中',
        title: `${name}剩余 ${consumable}%`,
        detail: '耗材快用完了，可以安排更换。',
        handled: false,
      });
    }
  }
  return alerts;
}

export function deriveEnhancedAlerts(states: HaEntity[], entities: MappedHaEntityRow[]): DerivedAlert[] {
  const alerts: DerivedAlert[] = [];
  const seen = new Set<string>();
  const push = (alert: DerivedAlert) => {
    if (seen.has(alert.id)) return;
    seen.add(alert.id);
    alerts.push(alert);
  };

  for (const entity of entities) {
    if (entity.haDisabled || entity.haHidden) continue;
    if (entity.offline && isControllableDomain(entity.domain) && entity.isPrimary) {
      push({
        id: `ha-offline-${entity.id}`,
        level: '高',
        title: `${entity.name}离线`,
        detail: '已保留最后状态，恢复在线后再控制。',
        handled: false,
      });
    }
    if (entity.domain === 'lock' && !entity.offline) {
      if (entity.state === 'jammed') {
        push({
          id: `ha-security-${entity.id}`,
          level: '高',
          title: `${entity.name}卡死异常`,
          detail: '门锁回报卡死状态，请立即检查门体与锁舌。',
          handled: false,
        });
      } else if (entity.state === 'unlocked') {
        push({
          id: `ha-lock-open-${entity.id}`,
          level: '中',
          title: `${entity.name}处于未上锁状态`,
          detail: '如需锁门可在家居页点击上锁。',
          handled: false,
        });
      }
    }
    if (entity.domain === 'binary_sensor' && entity.state === 'on') {
      const dangerLabels: Record<string, string> = {
        moisture: '漏水告警',
        smoke: '烟雾告警',
        gas: '燃气告警',
        carbon_monoxide: '一氧化碳告警',
        tamper: '防拆告警',
      };
      const label = dangerLabels[entity.deviceClass];
      if (label) {
        push({
          id: `ha-security-${entity.id}`,
          level: '高',
          title: `${entity.name}${label}`,
          detail: `检测到${entity.room || '室内'}安全传感器触发，请尽快核实。`,
          handled: false,
        });
      }
    }
  }

  for (const entity of states) {
    const name = text(entity.attributes?.friendly_name) || entity.entity_id;
    const battery = batteryPercent(entity);
    if (battery !== null && battery <= 20) {
      push({
        id: `ha-battery-${entity.entity_id}`,
        level: battery <= 10 ? '高' : '低',
        title: `${name}电量 ${battery}%`,
        detail: '电量偏低，记得充电或更换电池。',
        handled: false,
      });
    }
    const consumable = consumablePercent(entity);
    if (consumable !== null && consumable <= 20) {
      push({
        id: `ha-consumable-${entity.entity_id}`,
        level: consumable <= 10 ? '高' : '中',
        title: `${name}剩余 ${consumable}%`,
        detail: '耗材快用完了，可以安排更换或记一笔耗材花销。',
        handled: false,
      });
    }
  }
  return alerts;
}

const AREA_TEMPLATE = `{% for s in states %}
{{ s.entity_id }}||{{ area_name(s.entity_id) or '' }}
{% endfor %}`;

export async function fetchAreas(base: string, token: string) {
  try {
    const response = await fetch(`${root(base)}/api/template`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'text/plain',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ template: AREA_TEMPLATE }),
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (!text.includes('||')) return null;
    const areas: Record<string, string> = {};
    for (const line of text.split('\n')) {
      const splitAt = line.indexOf('||');
      if (splitAt < 0) continue;
      const id = line.slice(0, splitAt).trim();
      if (!id.includes('.')) continue;
      areas[id] = line.slice(splitAt + 2).trim();
    }
    return areas;
  } catch {
    return null;
  }
}

export function serviceFor(domain: string, turnOn: boolean) {
  if (domain === 'cover') return turnOn ? 'open_cover' : 'close_cover';
  return turnOn ? 'turn_on' : 'turn_off';
}

export function homeError(error: unknown) {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return '请求超时，请同步设备核对状态';
    if (/^HTTP \d{3}$/.test(error.message)) return error.message + (['HTTP 401', 'HTTP 403'].includes(error.message) ? '，请核对令牌权限' : '，请检查设备服务');
  }
  return '无法连接 Home Assistant，请核对地址与网络';
}

export async function fetchStates(base: string, token: string) {
  const response = await fetch(`${root(base)}/api/states`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json() as unknown;
  if (!Array.isArray(body)) throw new Error('home_unavailable');
  return body as HaEntity[];
}

export async function fetchEntityState(base: string, token: string, entityId: string): Promise<HaEntity | null> {
  try {
    const response = await fetch(`${root(base)}/api/states/${encodeURIComponent(entityId)}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return null;
    const body = await response.json() as unknown;
    if (!body || typeof body !== 'object' || !('entity_id' in body)) return null;
    return body as HaEntity;
  } catch {
    return null;
  }
}

export async function callService(
  base: string,
  token: string,
  domain: string,
  service: string,
  entityId: string,
  data?: Record<string, unknown>,
) {
  const response = await fetch(`${root(base)}/api/services/${domain}/${service}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ entity_id: entityId, ...data }),
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

function root(base: string) {
  return (base || DEFAULT_HA_BASE).replace(/\/$/, '');
}

function isOn(domain: string, state: string) {
  if (domain === 'cover') return state === 'open' || state === 'opening';
  if (domain === 'climate') return state !== 'off';
  if (domain === 'media_player') return state !== 'off' && state !== 'standby' && state !== 'idle';
  return state === 'on';
}

function parameter(domain: string, entity: HaEntity) {
  const attributes = entity.attributes ?? {};
  if (domain === 'light' && typeof attributes.brightness === 'number') {
    return { label: '亮度', value: `${Math.round((attributes.brightness / 255) * 100)}%` };
  }
  if (domain === 'climate' && typeof attributes.current_temperature === 'number') {
    return { label: '温度', value: `${attributes.current_temperature}°C` };
  }
  if (domain === 'cover' && typeof attributes.current_position === 'number') {
    return { label: '开合', value: `${attributes.current_position}%` };
  }
  if (domain === 'media_player') return { label: '状态', value: entity.state };
  return { label: null, value: null };
}

function roomFor(name: string, entityId: string, areas?: Record<string, string> | null) {
  if (areas) {
    const area = (areas[entityId] ?? '').trim();
    return area || '未分区';
  }
  return ROOMS.find((item) => name.includes(item)) ?? '未分区';
}

function batteryPercent(entity: HaEntity) {
  if (entity.state === 'unavailable' || entity.state === 'unknown') return null;
  const deviceClass = text(entity.attributes?.device_class);
  const level = entity.attributes?.battery_level;
  if (typeof level === 'number' && level >= 0 && level <= 100) return level;
  if (deviceClass !== 'battery') return null;
  return percent(entity);
}

function consumablePercent(entity: HaEntity) {
  if (entity.state === 'unavailable' || entity.state === 'unknown') return null;
  const deviceClass = text(entity.attributes?.device_class);
  const name = text(entity.attributes?.friendly_name);
  if (deviceClass !== 'filter' && !/滤芯|耗材/.test(name)) return null;
  return percent(entity);
}

function percent(entity: HaEntity) {
  const unit = text(entity.attributes?.unit_of_measurement);
  if (unit && unit !== '%') return null;
  const value = Number(entity.state);
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  return value;
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}
