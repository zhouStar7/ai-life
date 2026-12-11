export const CONTROLLABLE_DOMAINS = [
  'light',
  'climate',
  'cover',
  'switch',
  'input_boolean',
  'fan',
  'humidifier',
  'vacuum',
  'media_player',
  'lock',
  'water_heater',
  'valve',
  'select',
  'input_select',
  'number',
  'input_number',
  'button',
  'input_button',
  'remote',
] as const;

export const SENSOR_DOMAINS = ['sensor', 'binary_sensor'] as const;
export const AUTOMATION_DOMAINS = ['scene', 'script', 'automation'] as const;

export const SUPPORTED_HA_DOMAINS = [
  ...CONTROLLABLE_DOMAINS,
  ...SENSOR_DOMAINS,
  ...AUTOMATION_DOMAINS,
] as const;

export type ControllableDomain = (typeof CONTROLLABLE_DOMAINS)[number];
export type SensorDomain = (typeof SENSOR_DOMAINS)[number];
export type AutomationDomain = (typeof AUTOMATION_DOMAINS)[number];
export type SupportedHaDomain = (typeof SUPPORTED_HA_DOMAINS)[number];

const CONTROLLABLE_SET = new Set<string>(CONTROLLABLE_DOMAINS);
const SENSOR_SET = new Set<string>(SENSOR_DOMAINS);
const AUTOMATION_SET = new Set<string>(AUTOMATION_DOMAINS);
const SUPPORTED_SET = new Set<string>(SUPPORTED_HA_DOMAINS);

export type SafetyLevel = 'L1' | 'L2' | 'L3';
export type PreferenceSafety = 'auto' | 'instant' | 'confirm' | 'protected';
export type PreferenceVisibility = 'auto' | 'show' | 'hide';
export type CommandOutcome = 'accepted' | 'confirmed' | 'rejected' | 'uncertain';

export const HOME_CATEGORY_TABS = [
  '全部',
  '灯光',
  '气候',
  '窗帘',
  '插座开关',
  '空气清洁',
  '影音',
  '门锁安防',
  '传感器',
  '通用控制',
  '场景脚本',
  '自动化',
] as const;
export type HomeCategoryTab = (typeof HOME_CATEGORY_TABS)[number];

export interface EntityCapabilities {
  supportsOnOff?: boolean;
  // light
  brightness?: boolean;
  colorTemp?: boolean;
  minColorTempKelvin?: number;
  maxColorTempKelvin?: number;
  rgb?: boolean;
  effects?: string[];
  // climate
  hvacModes?: string[];
  minTemp?: number;
  maxTemp?: number;
  tempStep?: number;
  fanModes?: string[];
  swingModes?: string[];
  presetModes?: string[];
  // cover
  coverPosition?: boolean;
  coverStop?: boolean;
  coverTilt?: boolean;
  // fan
  percentage?: boolean;
  oscillate?: boolean;
  direction?: boolean;
  // humidifier
  minHumidity?: number;
  maxHumidity?: number;
  availableModes?: string[];
  // vacuum
  vacuumPause?: boolean;
  vacuumStop?: boolean;
  vacuumReturn?: boolean;
  vacuumLocate?: boolean;
  vacuumFanSpeeds?: string[];
  // media_player
  mediaPlayPause?: boolean;
  mediaNextPrev?: boolean;
  mediaVolume?: boolean;
  mediaMute?: boolean;
  mediaSources?: string[];
  // select / number / water_heater / valve
  options?: string[];
  minValue?: number;
  maxValue?: number;
  step?: number;
  operationModes?: string[];
  valvePosition?: boolean;
  valveStop?: boolean;
}

export interface HomeAreaView {
  id: string;
  name: string;
  floorId: string;
  floorName: string;
  sortOrder: number;
}

export interface HomeEntityPreferenceView {
  entityId: string;
  pinned: boolean;
  visibility: PreferenceVisibility;
  customName: string;
  voiceAliases: string[];
  customRoom: string;
  safetyLevel: PreferenceSafety;
  sortOrder: number;
}

export interface HomeEntityView {
  id: string;
  name: string;
  originalName: string;
  room: string;
  areaId: string;
  floorName: string;
  kind: string;
  category: HomeCategoryTab;
  domain: string;
  state: string;
  displayState: string;
  on: boolean;
  unknown: boolean;
  offline: boolean;
  paramLabel?: string;
  paramValue?: string;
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
  pinned: boolean;
  visibility: PreferenceVisibility;
  safetyLevel: PreferenceSafety;
  effectiveSafety: SafetyLevel;
  voiceAliases: string[];
  attributes: Record<string, unknown>;
  capabilities: EntityCapabilities;
  lastChanged: string;
  lastConfirmedAt: string;
  source: string;
}

export interface HomeControlLogView {
  id: string;
  memberId: string;
  memberName: string;
  entityId: string;
  entityName: string;
  action: string;
  params: Record<string, unknown>;
  via: string;
  outcome: CommandOutcome;
  status: string;
  error: string;
  createdAt: string;
}

export interface RoomEnvironmentSummary {
  room: string;
  areaId: string;
  floorName: string;
  temperature?: number;
  humidity?: number;
  pm25?: number;
  occupied?: boolean;
  openDoors: number;
  activeDevices: number;
  totalDevices: number;
  hasAlert: boolean;
}

export function domainOf(entityId: string): string {
  const dot = entityId.indexOf('.');
  return dot > 0 ? entityId.slice(0, dot) : '';
}

export function isSupportedHaEntity(entityId: string): boolean {
  const domain = domainOf(entityId);
  if (!domain || domain === 'camera') return false;
  return SUPPORTED_SET.has(domain);
}

export function isControllableDomain(domain: string): boolean {
  return CONTROLLABLE_SET.has(domain);
}

export function isSensorDomain(domain: string): boolean {
  return SENSOR_SET.has(domain);
}

export function isAutomationDomain(domain: string): boolean {
  return AUTOMATION_SET.has(domain);
}

export function classifyDomain(domain: string, deviceClass = ''): { kind: string; category: HomeCategoryTab } {
  switch (domain) {
    case 'light':
      return { kind: '灯', category: '灯光' };
    case 'climate':
      return { kind: '空调', category: '气候' };
    case 'humidifier':
      return { kind: '加湿器', category: '气候' };
    case 'water_heater':
      return { kind: '热水器', category: '气候' };
    case 'cover':
      return { kind: '窗帘', category: '窗帘' };
    case 'switch':
    case 'input_boolean':
      return { kind: '插座开关', category: '插座开关' };
    case 'fan':
      return { kind: '空气风扇', category: '空气清洁' };
    case 'vacuum':
      return { kind: '扫地机', category: '空气清洁' };
    case 'media_player':
      return { kind: '电视', category: '影音' };
    case 'lock':
      return { kind: '门锁', category: '门锁安防' };
    case 'valve':
      return { kind: '水阀', category: '门锁安防' };
    case 'binary_sensor':
      if (['moisture', 'smoke', 'gas', 'carbon_monoxide', 'tamper', 'door', 'window', 'lock', 'safety'].includes(deviceClass)) {
        return { kind: '安防', category: '门锁安防' };
      }
      return { kind: '传感器', category: '传感器' };
    case 'sensor':
      return { kind: '传感器', category: '传感器' };
    case 'select':
    case 'input_select':
    case 'number':
    case 'input_number':
    case 'button':
    case 'input_button':
    case 'remote':
      return { kind: '通用', category: '通用控制' };
    case 'scene':
      return { kind: '场景', category: '场景脚本' };
    case 'script':
      return { kind: '脚本', category: '场景脚本' };
    case 'automation':
      return { kind: '自动化', category: '自动化' };
    default:
      return { kind: '家电', category: '通用控制' };
  }
}

export function isEntityUnknown(state: string): boolean {
  return state === 'unknown' || state === '' || state === 'unavailable';
}

export function isEntityOffline(state: string): boolean {
  return state === 'unavailable';
}

export function isEntityOn(domain: string, state: string): boolean {
  if (isEntityOffline(state) || state === 'unknown' || !state) return false;
  switch (domain) {
    case 'cover':
    case 'valve':
      return state === 'open' || state === 'opening';
    case 'climate':
    case 'water_heater':
      return state !== 'off';
    case 'media_player':
      return state !== 'off' && state !== 'standby' && state !== 'idle';
    case 'vacuum':
      return state === 'cleaning' || state === 'returning';
    case 'lock':
      return state === 'unlocked' || state === 'unlocking';
    case 'binary_sensor':
      return state === 'on';
    case 'sensor':
    case 'select':
    case 'input_select':
    case 'number':
    case 'input_number':
    case 'button':
    case 'input_button':
    case 'scene':
      return false;
    default:
      return state === 'on';
  }
}

const HVAC_LABELS: Record<string, string> = {
  off: '关闭',
  heat: '制热',
  cool: '制冷',
  heat_cool: '冷暖',
  auto: '自动',
  dry: '除湿',
  fan_only: '送风',
};

const VACUUM_LABELS: Record<string, string> = {
  cleaning: '清扫中',
  docked: '已回充',
  paused: '已暂停',
  idle: '待机',
  returning: '回充中',
  error: '异常',
};

const LOCK_LABELS: Record<string, string> = {
  locked: '已上锁',
  unlocked: '未上锁',
  locking: '上锁中',
  unlocking: '解锁中',
  jammed: '门锁卡死',
};

const COVER_LABELS: Record<string, string> = {
  open: '已打开',
  closed: '已关闭',
  opening: '打开中',
  closing: '关闭中',
};

const MEDIA_LABELS: Record<string, string> = {
  playing: '播放中',
  paused: '已暂停',
  idle: '空闲',
  standby: '待机',
  off: '已关闭',
  buffering: '缓冲中',
  on: '已开启',
};

export function translateHvacMode(mode: string): string {
  return HVAC_LABELS[mode] ?? mode;
}

export function formatBinarySensorState(deviceClass: string, state: string): string {
  if (state === 'unavailable') return '离线';
  if (state === 'unknown' || !state) return '未知';
  const on = state === 'on';
  switch (deviceClass) {
    case 'occupancy':
    case 'presence':
      return on ? '有人' : '无人';
    case 'motion':
      return on ? '检测到移动' : '无移动';
    case 'door':
    case 'window':
    case 'opening':
    case 'garage_door':
      return on ? '已打开' : '已关闭';
    case 'moisture':
      return on ? '漏水告警' : '正常干燥';
    case 'smoke':
      return on ? '烟雾告警' : '正常';
    case 'gas':
      return on ? '燃气告警' : '正常';
    case 'carbon_monoxide':
      return on ? '一氧化碳告警' : '正常';
    case 'tamper':
      return on ? '防拆触发' : '正常';
    case 'lock':
      return on ? '未上锁' : '已上锁';
    case 'battery':
      return on ? '低电量' : '电量正常';
    case 'plug':
    case 'power':
      return on ? '已通电' : '未通电';
    default:
      return on ? '触发' : '正常';
  }
}

export function formatEntityReading(
  domain: string,
  state: string,
  attrs: Record<string, unknown> = {},
): { paramLabel: string | null; paramValue: string | null; displayState: string } {
  if (state === 'unavailable') {
    return { paramLabel: null, paramValue: null, displayState: '离线' };
  }
  if (state === 'unknown' || !state) {
    return { paramLabel: null, paramValue: null, displayState: '未知' };
  }
  const deviceClass = asText(attrs.device_class);
  const unit = asText(attrs.unit_of_measurement);

  if (domain === 'light') {
    const brightness = asNumber(attrs.brightness);
    if (brightness !== null) {
      const pct = `${Math.round((brightness / 255) * 100)}%`;
      return { paramLabel: '亮度', paramValue: pct, displayState: state === 'on' ? `开启 · ${pct}` : '关闭' };
    }
    return { paramLabel: null, paramValue: null, displayState: state === 'on' ? '开启' : '关闭' };
  }
  if (domain === 'climate') {
    const cur = asNumber(attrs.current_temperature);
    const target = asNumber(attrs.temperature);
    const mode = translateHvacMode(state);
    if (cur !== null) {
      return {
        paramLabel: '温度',
        paramValue: `${cur}°C`,
        displayState: state === 'off' ? `关闭 · 室温 ${cur}°C` : `${mode}${target !== null ? ` ${target}°C` : ''} · 室温 ${cur}°C`,
      };
    }
    if (target !== null) {
      return { paramLabel: '目标', paramValue: `${target}°C`, displayState: `${mode} ${target}°C` };
    }
    return { paramLabel: null, paramValue: null, displayState: mode };
  }
  if (domain === 'cover') {
    const pos = asNumber(attrs.current_position);
    if (pos !== null) {
      return { paramLabel: '开合', paramValue: `${pos}%`, displayState: `${COVER_LABELS[state] ?? state} · ${pos}%` };
    }
    return { paramLabel: null, paramValue: null, displayState: COVER_LABELS[state] ?? state };
  }
  if (domain === 'fan') {
    const pct = asNumber(attrs.percentage);
    const preset = asText(attrs.preset_mode);
    if (pct !== null) {
      return { paramLabel: '风速', paramValue: `${pct}%`, displayState: state === 'on' ? `${preset ? `${preset} · ` : ''}${pct}%` : '关闭' };
    }
    if (preset) {
      return { paramLabel: '模式', paramValue: preset, displayState: state === 'on' ? preset : '关闭' };
    }
    return { paramLabel: null, paramValue: null, displayState: state === 'on' ? '开启' : '关闭' };
  }
  if (domain === 'humidifier') {
    const cur = asNumber(attrs.current_humidity);
    const target = asNumber(attrs.humidity);
    if (target !== null) {
      return { paramLabel: '目标湿度', paramValue: `${target}%`, displayState: state === 'on' ? `目标 ${target}%${cur !== null ? ` · 当前 ${cur}%` : ''}` : '关闭' };
    }
    return { paramLabel: null, paramValue: null, displayState: state === 'on' ? '开启' : '关闭' };
  }
  if (domain === 'vacuum') {
    const label = VACUUM_LABELS[state] ?? state;
    const battery = asNumber(attrs.battery_level);
    return {
      paramLabel: battery !== null ? '电量' : '状态',
      paramValue: battery !== null ? `${battery}%` : label,
      displayState: battery !== null ? `${label} · 电量 ${battery}%` : label,
    };
  }
  if (domain === 'lock') {
    const label = LOCK_LABELS[state] ?? state;
    return { paramLabel: '门锁', paramValue: label, displayState: label };
  }
  if (domain === 'media_player') {
    const label = MEDIA_LABELS[state] ?? state;
    const vol = asNumber(attrs.volume_level);
    if (vol !== null && state !== 'off') {
      const volPct = `${Math.round(vol * 100)}%`;
      return { paramLabel: '音量', paramValue: volPct, displayState: `${label} · 音量 ${volPct}` };
    }
    return { paramLabel: '状态', paramValue: state, displayState: label };
  }
  if (domain === 'water_heater') {
    const target = asNumber(attrs.temperature);
    const cur = asNumber(attrs.current_temperature);
    if (target !== null) {
      return { paramLabel: '水温', paramValue: `${target}°C`, displayState: `${state === 'off' ? '关闭' : `${target}°C`}${cur !== null ? ` · 当前 ${cur}°C` : ''}` };
    }
    return { paramLabel: null, paramValue: null, displayState: state === 'off' ? '关闭' : state };
  }
  if (domain === 'valve') {
    const pos = asNumber(attrs.current_position);
    return {
      paramLabel: pos !== null ? '开度' : '阀门',
      paramValue: pos !== null ? `${pos}%` : (COVER_LABELS[state] ?? state),
      displayState: pos !== null ? `${COVER_LABELS[state] ?? state} · ${pos}%` : (COVER_LABELS[state] ?? state),
    };
  }
  if (domain === 'select' || domain === 'input_select') {
    return { paramLabel: '当前项', paramValue: state, displayState: state };
  }
  if (domain === 'number' || domain === 'input_number') {
    const val = unit ? `${state}${unit}` : state;
    return { paramLabel: '数值', paramValue: val, displayState: val };
  }
  if (domain === 'button' || domain === 'input_button') {
    return { paramLabel: null, paramValue: null, displayState: '可触发' };
  }
  if (domain === 'binary_sensor') {
    const label = formatBinarySensorState(deviceClass, state);
    return { paramLabel: '状态', paramValue: label, displayState: label };
  }
  if (domain === 'sensor') {
    const val = unit ? `${state} ${unit}` : state;
    const labelMap: Record<string, string> = {
      temperature: '温度',
      humidity: '湿度',
      pm25: 'PM2.5',
      power: '功率',
      energy: '用电',
      battery: '电量',
      illuminance: '光照',
      carbon_dioxide: 'CO₂',
      volatile_organic_compounds: 'VOC',
    };
    const paramLabel = labelMap[deviceClass] ?? '读数';
    return { paramLabel, paramValue: val, displayState: val };
  }
  if (domain === 'automation') {
    return { paramLabel: '状态', paramValue: state === 'on' ? '已启用' : '已停用', displayState: state === 'on' ? '已启用' : '已停用' };
  }
  if (domain === 'scene') {
    return { paramLabel: null, paramValue: null, displayState: 'HA 场景' };
  }
  if (domain === 'script') {
    return { paramLabel: null, paramValue: null, displayState: state === 'on' ? '运行中' : 'HA 脚本' };
  }
  return { paramLabel: null, paramValue: null, displayState: state === 'on' ? '开启' : state === 'off' ? '关闭' : state };
}

export function extractCompactAttributes(domain: string, attrs: Record<string, unknown> = {}): Record<string, unknown> {
  const pick = (keys: string[]) => {
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      if (attrs[key] !== undefined && attrs[key] !== null) out[key] = attrs[key];
    }
    return out;
  };
  const common = ['friendly_name', 'device_class', 'unit_of_measurement', 'supported_features', 'battery_level', 'icon'];
  const byDomain: Record<string, string[]> = {
    light: ['brightness', 'color_temp_kelvin', 'min_color_temp_kelvin', 'max_color_temp_kelvin', 'color_temp', 'min_mireds', 'max_mireds', 'rgb_color', 'supported_color_modes', 'color_mode', 'effect_list', 'effect'],
    climate: ['hvac_modes', 'hvac_action', 'current_temperature', 'temperature', 'min_temp', 'max_temp', 'target_temp_step', 'fan_modes', 'fan_mode', 'swing_modes', 'swing_mode', 'preset_modes', 'preset_mode', 'current_humidity'],
    cover: ['current_position', 'current_tilt_position'],
    fan: ['percentage', 'percentage_step', 'preset_modes', 'preset_mode', 'oscillating', 'direction'],
    humidifier: ['humidity', 'current_humidity', 'min_humidity', 'max_humidity', 'available_modes', 'mode'],
    vacuum: ['fan_speed', 'fan_speed_list', 'status'],
    media_player: ['volume_level', 'is_volume_muted', 'source', 'source_list', 'media_title', 'media_artist', 'app_name'],
    water_heater: ['temperature', 'current_temperature', 'min_temp', 'max_temp', 'operation_mode', 'operation_list'],
    valve: ['current_position'],
    select: ['options'],
    input_select: ['options'],
    number: ['min', 'max', 'step', 'mode'],
    input_number: ['min', 'max', 'step', 'mode'],
    automation: ['last_triggered', 'mode'],
    script: ['last_triggered'],
    remote: ['activity_list', 'current_activity'],
  };
  return pick([...common, ...(byDomain[domain] ?? [])]);
}

export function parseEntityCapabilities(domain: string, attrs: Record<string, unknown> = {}): EntityCapabilities {
  const features = asNumber(attrs.supported_features) ?? 0;
  const strList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

  if (domain === 'light') {
    const modes = strList(attrs.supported_color_modes);
    const hasBrightness = attrs.brightness !== undefined || modes.some((m) => ['brightness', 'color_temp', 'hs', 'rgb', 'rgbw', 'rgbww', 'xy'].includes(m));
    const hasColorTemp = attrs.color_temp_kelvin !== undefined || attrs.color_temp !== undefined || modes.includes('color_temp');
    const hasRgb = attrs.rgb_color !== undefined || modes.some((m) => ['rgb', 'rgbw', 'rgbww', 'hs', 'xy'].includes(m));
    const minK = asNumber(attrs.min_color_temp_kelvin) ?? (asNumber(attrs.max_mireds) ? Math.round(1_000_000 / Number(attrs.max_mireds)) : 2700);
    const maxK = asNumber(attrs.max_color_temp_kelvin) ?? (asNumber(attrs.min_mireds) ? Math.round(1_000_000 / Number(attrs.min_mireds)) : 6500);
    return {
      supportsOnOff: true,
      brightness: hasBrightness,
      colorTemp: hasColorTemp,
      minColorTempKelvin: hasColorTemp ? minK : undefined,
      maxColorTempKelvin: hasColorTemp ? maxK : undefined,
      rgb: hasRgb,
      effects: strList(attrs.effect_list),
    };
  }
  if (domain === 'climate') {
    return {
      supportsOnOff: true,
      hvacModes: strList(attrs.hvac_modes),
      minTemp: asNumber(attrs.min_temp) ?? 16,
      maxTemp: asNumber(attrs.max_temp) ?? 30,
      tempStep: asNumber(attrs.target_temp_step) ?? 1,
      fanModes: strList(attrs.fan_modes),
      swingModes: strList(attrs.swing_modes),
      presetModes: strList(attrs.preset_modes),
    };
  }
  if (domain === 'cover') {
    return {
      supportsOnOff: true,
      coverPosition: attrs.current_position !== undefined || (features & 4) !== 0,
      coverStop: features === 0 || (features & 8) !== 0,
      coverTilt: attrs.current_tilt_position !== undefined || (features & 128) !== 0,
    };
  }
  if (domain === 'fan') {
    return {
      supportsOnOff: true,
      percentage: attrs.percentage !== undefined || (features & 1) !== 0,
      oscillate: attrs.oscillating !== undefined || (features & 2) !== 0,
      direction: attrs.direction !== undefined || (features & 4) !== 0,
      presetModes: strList(attrs.preset_modes),
    };
  }
  if (domain === 'humidifier') {
    return {
      supportsOnOff: true,
      minHumidity: asNumber(attrs.min_humidity) ?? 30,
      maxHumidity: asNumber(attrs.max_humidity) ?? 80,
      availableModes: strList(attrs.available_modes),
    };
  }
  if (domain === 'vacuum') {
    return {
      supportsOnOff: false,
      vacuumPause: features === 0 || (features & 4) !== 0,
      vacuumStop: features === 0 || (features & 8) !== 0,
      vacuumReturn: features === 0 || (features & 16) !== 0,
      vacuumLocate: features === 0 || (features & 512) !== 0,
      vacuumFanSpeeds: strList(attrs.fan_speed_list),
    };
  }
  if (domain === 'media_player') {
    return {
      supportsOnOff: true,
      mediaPlayPause: features === 0 || (features & (1 | 16384)) !== 0,
      mediaVolume: attrs.volume_level !== undefined || (features & 4) !== 0,
      mediaMute: attrs.is_volume_muted !== undefined || (features & 8) !== 0,
      mediaNextPrev: (features & (16 | 32)) !== 0,
      mediaSources: strList(attrs.source_list),
    };
  }
  if (domain === 'lock') {
    return { supportsOnOff: false };
  }
  if (domain === 'water_heater') {
    return {
      supportsOnOff: true,
      minTemp: asNumber(attrs.min_temp) ?? 30,
      maxTemp: asNumber(attrs.max_temp) ?? 65,
      operationModes: strList(attrs.operation_list),
    };
  }
  if (domain === 'valve') {
    return {
      supportsOnOff: true,
      valvePosition: attrs.current_position !== undefined || (features & 4) !== 0,
      valveStop: (features & 8) !== 0,
    };
  }
  if (domain === 'select' || domain === 'input_select') {
    return { options: strList(attrs.options) };
  }
  if (domain === 'number' || domain === 'input_number') {
    return {
      minValue: asNumber(attrs.min) ?? 0,
      maxValue: asNumber(attrs.max) ?? 100,
      step: asNumber(attrs.step) ?? 1,
    };
  }
  if (domain === 'switch' || domain === 'input_boolean' || domain === 'remote') {
    return { supportsOnOff: true };
  }
  return {};
}

export function resolveSafetyLevel(input: {
  domain: string;
  action: string;
  prefSafety?: PreferenceSafety;
  isBatch?: boolean;
  source?: 'web' | 'voice' | 'agent';
}): { level: SafetyLevel; reason: string } {
  const { domain, action, prefSafety = 'auto', isBatch = false, source = 'web' } = input;

  // L3 hard-protected actions regardless of source
  if (domain === 'lock' && action === 'unlock') {
    return { level: 'L3', reason: '智能门锁解锁属于高危操作，需二次强确认' };
  }
  if (domain === 'valve') {
    return { level: 'L3', reason: '水阀操作涉及家庭用水安全，需二次强确认' };
  }
  if (prefSafety === 'protected') {
    return { level: 'L3', reason: '该设备已开启「防误触保护」（如关键插座/重要家电），需二次强确认' };
  }

  // Batch, scene, script, automation trigger, or agent-initiated physical controls -> L2
  if (isBatch) {
    return { level: 'L2', reason: '批量设备控制将同时影响多台设备，请预览确认' };
  }
  if (domain === 'scene' || domain === 'script' || (domain === 'automation' && action === 'trigger')) {
    if (prefSafety === 'instant' && source === 'web') {
      return { level: 'L1', reason: '已设为一键直触场景' };
    }
    return { level: 'L2', reason: '场景/脚本/自动化触发可能联动多台设备，请预览确认' };
  }
  if (source === 'agent') {
    return { level: 'L2', reason: 'AI 管家发起的物理设备控制需预览确认' };
  }
  if (prefSafety === 'confirm') {
    return { level: 'L2', reason: '该设备已设置为控制前预览确认' };
  }

  return { level: 'L1', reason: '日常单体设备控制，即时执行' };
}

export interface ValidatedServiceCall {
  domain: string;
  service: string;
  data?: Record<string, unknown>;
  label: string;
}

const FORBIDDEN_DOMAINS = new Set(['homeassistant', 'hassio', 'shell_command', 'recorder', 'system_log', 'persistent_notification', 'camera']);

export function buildHaServiceCall(
  domain: string,
  action: string,
  params: Record<string, unknown> = {},
): { ok: true; call: ValidatedServiceCall } | { ok: false; error: string } {
  if (!domain || FORBIDDEN_DOMAINS.has(domain) || !SUPPORTED_SET.has(domain)) {
    return { ok: false, error: `不支持或已禁止的控制域：${domain || 'unknown'}` };
  }

  const num = (key: string, min: number, max: number) => {
    const raw = params[key];
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    if (!Number.isFinite(n) || n < min || n > max) return null;
    return n;
  };
  const str = (key: string) => (typeof params[key] === 'string' && params[key].trim() ? params[key].trim() : null);
  const bool = (key: string) => (typeof params[key] === 'boolean' ? params[key] : null);

  switch (domain) {
    case 'light': {
      if (action === 'turn_off') return { ok: true, call: { domain, service: 'turn_off', label: '关闭灯光' } };
      if (action === 'toggle') return { ok: true, call: { domain, service: 'toggle', label: '切换灯光' } };
      if (action === 'turn_on' || action === 'set_brightness' || action === 'set_color_temp' || action === 'set_rgb' || action === 'set_effect') {
        const data: Record<string, unknown> = {};
        if (params.brightness_pct !== undefined) {
          const pct = num('brightness_pct', 0, 100);
          if (pct === null) return { ok: false, error: '亮度范围需在 0–100%' };
          data.brightness_pct = Math.round(pct);
        }
        if (params.color_temp_kelvin !== undefined) {
          const k = num('color_temp_kelvin', 1500, 9000);
          if (k === null) return { ok: false, error: '色温范围需在 1500–9000K' };
          data.color_temp_kelvin = Math.round(k);
        }
        if (params.rgb_color !== undefined) {
          const rgb = params.rgb_color;
          if (!Array.isArray(rgb) || rgb.length !== 3 || rgb.some((v) => typeof v !== 'number' || v < 0 || v > 255)) {
            return { ok: false, error: 'RGB 颜色需为 3 个 0–255 整数' };
          }
          data.rgb_color = rgb.map((v) => Math.round(v));
        }
        const effect = str('effect');
        if (effect) data.effect = effect;
        return {
          ok: true,
          call: {
            domain,
            service: 'turn_on',
            ...(Object.keys(data).length ? { data } : {}),
            label: data.brightness_pct !== undefined ? `调亮度至 ${data.brightness_pct}%` : data.color_temp_kelvin !== undefined ? `调色温至 ${data.color_temp_kelvin}K` : '开启灯光',
          },
        };
      }
      return { ok: false, error: `灯光不支持动作：${action}` };
    }
    case 'climate': {
      if (action === 'turn_on') return { ok: true, call: { domain, service: 'turn_on', label: '开启空调' } };
      if (action === 'turn_off') return { ok: true, call: { domain, service: 'turn_off', label: '关闭空调' } };
      if (action === 'set_hvac_mode') {
        const mode = str('hvac_mode');
        if (!mode) return { ok: false, error: '缺少空调模式 hvac_mode' };
        return { ok: true, call: { domain, service: 'set_hvac_mode', data: { hvac_mode: mode }, label: `切至${translateHvacMode(mode)}模式` } };
      }
      if (action === 'set_temperature') {
        const t = num('temperature', 10, 38);
        if (t === null) return { ok: false, error: '目标温度需在 10–38°C' };
        const hvacMode = str('hvac_mode');
        return {
          ok: true,
          call: {
            domain,
            service: 'set_temperature',
            data: { temperature: t, ...(hvacMode ? { hvac_mode: hvacMode } : {}) },
            label: `设定温度 ${t}°C`,
          },
        };
      }
      if (action === 'set_fan_mode') {
        const fanMode = str('fan_mode');
        if (!fanMode) return { ok: false, error: '缺少风速模式 fan_mode' };
        return { ok: true, call: { domain, service: 'set_fan_mode', data: { fan_mode: fanMode }, label: `设定风速 ${fanMode}` } };
      }
      if (action === 'set_swing_mode') {
        const swingMode = str('swing_mode');
        if (!swingMode) return { ok: false, error: '缺少扫风模式 swing_mode' };
        return { ok: true, call: { domain, service: 'set_swing_mode', data: { swing_mode: swingMode }, label: `设定扫风 ${swingMode}` } };
      }
      if (action === 'set_preset_mode') {
        const presetMode = str('preset_mode');
        if (!presetMode) return { ok: false, error: '缺少预设模式 preset_mode' };
        return { ok: true, call: { domain, service: 'set_preset_mode', data: { preset_mode: presetMode }, label: `切换预设 ${presetMode}` } };
      }
      return { ok: false, error: `空调不支持动作：${action}` };
    }
    case 'cover': {
      if (action === 'open_cover' || action === 'turn_on') return { ok: true, call: { domain, service: 'open_cover', label: '打开窗帘' } };
      if (action === 'close_cover' || action === 'turn_off') return { ok: true, call: { domain, service: 'close_cover', label: '关闭窗帘' } };
      if (action === 'stop_cover') return { ok: true, call: { domain, service: 'stop_cover', label: '停止窗帘' } };
      if (action === 'set_cover_position') {
        const pos = num('position', 0, 100);
        if (pos === null) return { ok: false, error: '窗帘开合度需在 0–100%' };
        return { ok: true, call: { domain, service: 'set_cover_position', data: { position: Math.round(pos) }, label: `调节开合度至 ${Math.round(pos)}%` } };
      }
      if (action === 'set_cover_tilt_position') {
        const tilt = num('tilt_position', 0, 100);
        if (tilt === null) return { ok: false, error: '百叶倾角需在 0–100%' };
        return { ok: true, call: { domain, service: 'set_cover_tilt_position', data: { tilt_position: Math.round(tilt) }, label: `调节倾角至 ${Math.round(tilt)}%` } };
      }
      return { ok: false, error: `窗帘不支持动作：${action}` };
    }
    case 'switch':
    case 'input_boolean':
    case 'remote': {
      if (action === 'turn_on') return { ok: true, call: { domain, service: 'turn_on', label: '开启' } };
      if (action === 'turn_off') return { ok: true, call: { domain, service: 'turn_off', label: '关闭' } };
      if (action === 'toggle') return { ok: true, call: { domain, service: 'toggle', label: '切换开关' } };
      return { ok: false, error: `${domain} 不支持动作：${action}` };
    }
    case 'fan': {
      if (action === 'turn_on') return { ok: true, call: { domain, service: 'turn_on', label: '开启' } };
      if (action === 'turn_off') return { ok: true, call: { domain, service: 'turn_off', label: '关闭' } };
      if (action === 'set_percentage') {
        const pct = num('percentage', 0, 100);
        if (pct === null) return { ok: false, error: '风速百分比需在 0–100%' };
        return { ok: true, call: { domain, service: 'set_percentage', data: { percentage: Math.round(pct) }, label: `调风速至 ${Math.round(pct)}%` } };
      }
      if (action === 'set_preset_mode') {
        const preset = str('preset_mode');
        if (!preset) return { ok: false, error: '缺少预设模式 preset_mode' };
        return { ok: true, call: { domain, service: 'set_preset_mode', data: { preset_mode: preset }, label: `切换模式 ${preset}` } };
      }
      if (action === 'oscillate') {
        const oscillating = bool('oscillating');
        if (oscillating === null) return { ok: false, error: '缺少摇头开关 oscillating' };
        return { ok: true, call: { domain, service: 'oscillate', data: { oscillating }, label: oscillating ? '开启摇头' : '关闭摇头' } };
      }
      if (action === 'set_direction') {
        const direction = str('direction');
        if (direction !== 'forward' && direction !== 'reverse') return { ok: false, error: '风向仅支持 forward 或 reverse' };
        return { ok: true, call: { domain, service: 'set_direction', data: { direction }, label: direction === 'forward' ? '正向送风' : '反向送风' } };
      }
      return { ok: false, error: `风扇/净化器不支持动作：${action}` };
    }
    case 'humidifier': {
      if (action === 'turn_on') return { ok: true, call: { domain, service: 'turn_on', label: '开启加湿器' } };
      if (action === 'turn_off') return { ok: true, call: { domain, service: 'turn_off', label: '关闭加湿器' } };
      if (action === 'set_humidity') {
        const humidity = num('humidity', 10, 95);
        if (humidity === null) return { ok: false, error: '目标湿度需在 10–95%' };
        return { ok: true, call: { domain, service: 'set_humidity', data: { humidity: Math.round(humidity) }, label: `设定湿度 ${Math.round(humidity)}%` } };
      }
      if (action === 'set_mode') {
        const mode = str('mode');
        if (!mode) return { ok: false, error: '缺少模式 mode' };
        return { ok: true, call: { domain, service: 'set_mode', data: { mode }, label: `切换模式 ${mode}` } };
      }
      return { ok: false, error: `加湿器不支持动作：${action}` };
    }
    case 'vacuum': {
      if (action === 'start' || action === 'turn_on') return { ok: true, call: { domain, service: 'start', label: '开始清扫' } };
      if (action === 'pause') return { ok: true, call: { domain, service: 'pause', label: '暂停清扫' } };
      if (action === 'stop' || action === 'turn_off') return { ok: true, call: { domain, service: 'stop', label: '停止清扫' } };
      if (action === 'return_to_base') return { ok: true, call: { domain, service: 'return_to_base', label: '返回充电' } };
      if (action === 'locate') return { ok: true, call: { domain, service: 'locate', label: '定位响铃' } };
      if (action === 'set_fan_speed') {
        const speed = str('fan_speed');
        if (!speed) return { ok: false, error: '缺少吸力档位 fan_speed' };
        return { ok: true, call: { domain, service: 'set_fan_speed', data: { fan_speed: speed }, label: `吸力切至 ${speed}` } };
      }
      return { ok: false, error: `扫地机不支持动作：${action}` };
    }
    case 'media_player': {
      if (action === 'turn_on') return { ok: true, call: { domain, service: 'turn_on', label: '开机' } };
      if (action === 'turn_off') return { ok: true, call: { domain, service: 'turn_off', label: '关机' } };
      if (action === 'media_play') return { ok: true, call: { domain, service: 'media_play', label: '播放' } };
      if (action === 'media_pause') return { ok: true, call: { domain, service: 'media_pause', label: '暂停' } };
      if (action === 'media_play_pause') return { ok: true, call: { domain, service: 'media_play_pause', label: '播放/暂停' } };
      if (action === 'media_next_track') return { ok: true, call: { domain, service: 'media_next_track', label: '下一首' } };
      if (action === 'media_previous_track') return { ok: true, call: { domain, service: 'media_previous_track', label: '上一首' } };
      if (action === 'volume_set') {
        const level = num('volume_level', 0, 1);
        if (level === null) return { ok: false, error: '音量需在 0–1 之间' };
        return { ok: true, call: { domain, service: 'volume_set', data: { volume_level: Number(level.toFixed(2)) }, label: `调音量至 ${Math.round(level * 100)}%` } };
      }
      if (action === 'volume_mute') {
        const muted = bool('is_volume_muted');
        if (muted === null) return { ok: false, error: '缺少静音参数 is_volume_muted' };
        return { ok: true, call: { domain, service: 'volume_mute', data: { is_volume_muted: muted }, label: muted ? '静音' : '取消静音' } };
      }
      if (action === 'select_source') {
        const source = str('source');
        if (!source) return { ok: false, error: '缺少输入源 source' };
        return { ok: true, call: { domain, service: 'select_source', data: { source }, label: `切换输入源 ${source}` } };
      }
      return { ok: false, error: `影音设备不支持动作：${action}` };
    }
    case 'lock': {
      if (action === 'lock') return { ok: true, call: { domain, service: 'lock', label: '上锁' } };
      if (action === 'unlock') return { ok: true, call: { domain, service: 'unlock', label: '解锁门锁' } };
      return { ok: false, error: `门锁不支持动作：${action}` };
    }
    case 'water_heater': {
      if (action === 'turn_on') return { ok: true, call: { domain, service: 'turn_on', label: '开启热水器' } };
      if (action === 'turn_off') return { ok: true, call: { domain, service: 'turn_off', label: '关闭热水器' } };
      if (action === 'set_temperature') {
        const t = num('temperature', 25, 75);
        if (t === null) return { ok: false, error: '热水器温度需在 25–75°C' };
        return { ok: true, call: { domain, service: 'set_temperature', data: { temperature: t }, label: `设定水温 ${t}°C` } };
      }
      if (action === 'set_operation_mode') {
        const mode = str('operation_mode');
        if (!mode) return { ok: false, error: '缺少运行模式 operation_mode' };
        return { ok: true, call: { domain, service: 'set_operation_mode', data: { operation_mode: mode }, label: `切换模式 ${mode}` } };
      }
      return { ok: false, error: `热水器不支持动作：${action}` };
    }
    case 'valve': {
      if (action === 'open_valve' || action === 'turn_on') return { ok: true, call: { domain, service: 'open_valve', label: '打开水阀' } };
      if (action === 'close_valve' || action === 'turn_off') return { ok: true, call: { domain, service: 'close_valve', label: '关闭水阀' } };
      if (action === 'stop_valve') return { ok: true, call: { domain, service: 'stop_valve', label: '停止水阀' } };
      if (action === 'set_valve_position') {
        const pos = num('position', 0, 100);
        if (pos === null) return { ok: false, error: '水阀开度需在 0–100%' };
        return { ok: true, call: { domain, service: 'set_valve_position', data: { position: Math.round(pos) }, label: `调节水阀开度 ${Math.round(pos)}%` } };
      }
      return { ok: false, error: `水阀不支持动作：${action}` };
    }
    case 'select':
    case 'input_select': {
      if (action === 'select_option') {
        const option = str('option');
        if (!option) return { ok: false, error: '缺少选项 option' };
        return { ok: true, call: { domain, service: 'select_option', data: { option }, label: `选择「${option}」` } };
      }
      return { ok: false, error: `${domain} 不支持动作：${action}` };
    }
    case 'number':
    case 'input_number': {
      if (action === 'set_value') {
        const value = num('value', -1_000_000, 1_000_000);
        if (value === null) return { ok: false, error: '缺少有效数值 value' };
        return { ok: true, call: { domain, service: 'set_value', data: { value }, label: `设定为 ${value}` } };
      }
      return { ok: false, error: `${domain} 不支持动作：${action}` };
    }
    case 'button':
    case 'input_button': {
      if (action === 'press') return { ok: true, call: { domain, service: 'press', label: '触发按键' } };
      return { ok: false, error: `${domain} 不支持动作：${action}` };
    }
    case 'scene': {
      if (action === 'turn_on' || action === 'trigger') return { ok: true, call: { domain: 'scene', service: 'turn_on', label: '激活场景' } };
      return { ok: false, error: `场景不支持动作：${action}` };
    }
    case 'script': {
      if (action === 'turn_on' || action === 'trigger') return { ok: true, call: { domain: 'script', service: 'turn_on', label: '运行脚本' } };
      if (action === 'turn_off') return { ok: true, call: { domain: 'script', service: 'turn_off', label: '停止脚本' } };
      return { ok: false, error: `脚本不支持动作：${action}` };
    }
    case 'automation': {
      if (action === 'turn_on') return { ok: true, call: { domain: 'automation', service: 'turn_on', label: '启用自动化' } };
      if (action === 'turn_off') return { ok: true, call: { domain: 'automation', service: 'turn_off', label: '停用自动化' } };
      if (action === 'trigger') return { ok: true, call: { domain: 'automation', service: 'trigger', label: '手动触发自动化' } };
      return { ok: false, error: `自动化不支持动作：${action}` };
    }
    default:
      return { ok: false, error: `只读域不可控制：${domain}` };
  }
}

export function computeRoomEnvironments(
  entities: HomeEntityView[],
  areas: HomeAreaView[],
): RoomEnvironmentSummary[] {
  const byRoom = new Map<string, RoomEnvironmentSummary>();
  for (const area of areas) {
    byRoom.set(area.name, {
      room: area.name,
      areaId: area.id,
      floorName: area.floorName,
      openDoors: 0,
      activeDevices: 0,
      totalDevices: 0,
      hasAlert: false,
    });
  }
  const ensure = (entity: HomeEntityView) => {
    const key = entity.room || '未分区';
    let item = byRoom.get(key);
    if (!item) {
      item = {
        room: key,
        areaId: entity.areaId,
        floorName: entity.floorName,
        openDoors: 0,
        activeDevices: 0,
        totalDevices: 0,
        hasAlert: false,
      };
      byRoom.set(key, item);
    }
    return item;
  };

  const sensorTempRooms = new Set<string>();
  for (const entity of entities) {
    const bucket = ensure(entity);
    if (isControllableDomain(entity.domain) && entity.isPrimary && entity.visibility !== 'hide') {
      bucket.totalDevices += 1;
      if (entity.on && !entity.offline) bucket.activeDevices += 1;
    }
    if (entity.offline || entity.unknown) continue;

    if (entity.domain === 'sensor') {
      const val = Number(entity.state);
      if (Number.isFinite(val)) {
        if (entity.deviceClass === 'temperature' && !sensorTempRooms.has(bucket.room)) {
          bucket.temperature = val;
          sensorTempRooms.add(bucket.room);
        }
        if (entity.deviceClass === 'humidity' && bucket.humidity === undefined) bucket.humidity = val;
        if (entity.deviceClass === 'pm25' && bucket.pm25 === undefined) bucket.pm25 = val;
      }
    } else if (entity.domain === 'climate' && bucket.temperature === undefined) {
      const t = asNumber(entity.attributes.current_temperature);
      if (t !== null) bucket.temperature = t;
    } else if (entity.domain === 'binary_sensor') {
      if ((entity.deviceClass === 'occupancy' || entity.deviceClass === 'presence' || entity.deviceClass === 'motion') && entity.state === 'on') {
        bucket.occupied = true;
      } else if ((entity.deviceClass === 'occupancy' || entity.deviceClass === 'presence') && bucket.occupied === undefined && entity.state === 'off') {
        bucket.occupied = false;
      }
      if ((entity.deviceClass === 'door' || entity.deviceClass === 'window') && entity.state === 'on') {
        bucket.openDoors += 1;
      }
      if (['moisture', 'smoke', 'gas', 'carbon_monoxide', 'tamper'].includes(entity.deviceClass) && entity.state === 'on') {
        bucket.hasAlert = true;
      }
    } else if (entity.domain === 'lock' && entity.state === 'jammed') {
      bucket.hasAlert = true;
    }
  }
  return [...byRoom.values()].filter(
    (row) => row.totalDevices > 0 || row.temperature !== undefined || row.humidity !== undefined || row.occupied !== undefined || row.openDoors > 0 || row.hasAlert,
  );
}

export function isStateStale(lastConfirmedAt: string, nowMs = Date.now(), maxAgeMs = 10 * 60_000): boolean {
  if (!lastConfirmedAt) return true;
  const parsed = Date.parse(lastConfirmedAt);
  if (!Number.isFinite(parsed)) return true;
  return nowMs - parsed > maxAgeMs;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
