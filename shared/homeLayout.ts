import type { HomeAreaView, HomeEntityView } from './home.js';

export const LAYOUT_FORMAT_VERSION = 'ai-life-home-layout-v1' as const;
export const MAX_LAYOUT_JSON_BYTES = 2 * 1024 * 1024;
export const MAX_FLOORPLAN_BYTES = 10 * 1024 * 1024;

export type FloorMaterial = 'wood' | 'tile' | 'stone' | 'carpet' | 'terrazzo';
export type WallSide = 'north' | 'south' | 'east' | 'west';
export type OpeningKind = 'door' | 'sliding_door' | 'window' | 'archway';
export type FurnitureKind =
  | 'sofa'
  | 'coffee_table'
  | 'bed'
  | 'wardrobe'
  | 'dining_table'
  | 'desk'
  | 'chair'
  | 'tv_cabinet'
  | 'plant'
  | 'fridge'
  | 'washer';

export type DeviceAppearanceStyle =
  | 'auto'
  | 'ceiling_light'
  | 'spotlight'
  | 'floor_lamp'
  | 'ac_wall'
  | 'curtain'
  | 'tv'
  | 'purifier'
  | 'vacuum'
  | 'plug'
  | 'lock'
  | 'sensor';

export interface LayoutOpening {
  id: string;
  kind: OpeningKind;
  wall: WallSide;
  /** Offset in meters along the wall from its start corner */
  offset: number;
  /** Width in meters */
  width: number;
  height: number;
}

export interface LayoutRoom {
  id: string;
  name: string;
  areaId: string;
  /** Center or top-left origin in meters (top-left x, z) */
  x: number;
  z: number;
  width: number;
  depth: number;
  wallHeight: number;
  floorMaterial: FloorMaterial;
  floorColor: string;
  wallColor: string;
  openings: LayoutOpening[];
}

export interface LayoutFurniture {
  id: string;
  kind: FurnitureKind;
  label: string;
  roomId: string;
  /** Center position in world meters */
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  /** Degrees 0..360 */
  rotation: number;
  color: string;
}

export interface LayoutDevicePlacement {
  id: string;
  entityId: string;
  label: string;
  roomId: string;
  x: number;
  y: number;
  z: number;
  rotation: number;
  style: DeviceAppearanceStyle;
  color: string;
  /** Light visual pool parameters (meters / 0..2 intensity) */
  lightRadius: number;
  lightIntensity: number;
}

export interface LayoutFloorplanRef {
  imageId: string;
  widthMeters: number;
  depthMeters: number;
  offsetX: number;
  offsetZ: number;
  opacity: number;
  visible: boolean;
}

export interface HomeLayoutData {
  unit: 'meters';
  floorplan?: LayoutFloorplanRef | null;
  rooms: LayoutRoom[];
  furniture: LayoutFurniture[];
  devices: LayoutDevicePlacement[];
}

export interface HomeLayoutSchemeView {
  id: string;
  name: string;
  active: boolean;
  version: number;
  floorplanId: string;
  data: HomeLayoutData;
  updatedAt: string;
}

export interface HomeLayoutTransferFile {
  format: typeof LAYOUT_FORMAT_VERSION;
  exportedAt: string;
  name: string;
  data: HomeLayoutData;
}

export const FLOOR_MATERIAL_PRESETS: Record<FloorMaterial, { label: string; defaultColor: string }> = {
  wood: { label: '原木地板', defaultColor: '#c9a679' },
  tile: { label: '浅灰瓷砖', defaultColor: '#d7dad8' },
  stone: { label: '米白石材', defaultColor: '#e4ded2' },
  carpet: { label: '暖色地毯', defaultColor: '#cfc5b4' },
  terrazzo: { label: '水磨石', defaultColor: '#dad6ce' },
};

export const FURNITURE_CATALOG: Record<
  FurnitureKind,
  { label: string; width: number; depth: number; height: number; color: string }
> = {
  sofa: { label: '三人沙发', width: 2.2, depth: 0.92, height: 0.82, color: '#8f9b93' },
  coffee_table: { label: '茶几', width: 1.2, depth: 0.65, height: 0.42, color: '#9c7853' },
  bed: { label: '双人床', width: 1.85, depth: 2.1, height: 0.58, color: '#d9d3c7' },
  wardrobe: { label: '衣柜', width: 1.8, depth: 0.6, height: 2.2, color: '#b79e82' },
  dining_table: { label: '餐桌', width: 1.6, depth: 0.9, height: 0.76, color: '#a88058' },
  desk: { label: '书桌', width: 1.4, depth: 0.7, height: 0.75, color: '#b08b63' },
  chair: { label: '单椅', width: 0.55, depth: 0.55, height: 0.82, color: '#7d857e' },
  tv_cabinet: { label: '电视柜', width: 2.0, depth: 0.45, height: 0.48, color: '#7e654e' },
  plant: { label: '绿植', width: 0.5, depth: 0.5, height: 1.25, color: '#4c7c58' },
  fridge: { label: '冰箱(示意)', width: 0.82, depth: 0.72, height: 1.85, color: '#cbd2d6' },
  washer: { label: '洗烘机(示意)', width: 0.62, depth: 0.62, height: 0.88, color: '#d8dde0' },
};

export const OPENING_LABELS: Record<OpeningKind, { label: string; width: number; height: number }> = {
  door: { label: '平开门', width: 0.9, height: 2.1 },
  sliding_door: { label: '推拉门', width: 1.8, height: 2.1 },
  window: { label: '窗户', width: 1.5, height: 1.4 },
  archway: { label: '开放通道', width: 1.6, height: 2.2 },
};

export const DEVICE_STYLE_LABELS: Record<DeviceAppearanceStyle, string> = {
  auto: '自动匹配',
  ceiling_light: '吸顶灯',
  spotlight: '筒灯/射灯',
  floor_lamp: '落地灯/台灯',
  ac_wall: '挂机空调',
  curtain: '窗帘',
  tv: '电视/影音',
  purifier: '空气净化器/风扇',
  vacuum: '扫地机器人',
  plug: '智能插座/开关',
  lock: '智能门锁',
  sensor: '环境/人体传感器',
};

const VALID_MATERIALS = new Set<string>(Object.keys(FLOOR_MATERIAL_PRESETS));
const VALID_WALLS = new Set<string>(['north', 'south', 'east', 'west']);
const VALID_OPENINGS = new Set<string>(Object.keys(OPENING_LABELS));
const VALID_FURNITURE = new Set<string>(Object.keys(FURNITURE_CATALOG));
const VALID_STYLES = new Set<string>(Object.keys(DEVICE_STYLE_LABELS));
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasForbiddenKeys(obj: unknown, depth = 0): boolean {
  if (depth > 8 || !obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) return obj.some((item) => hasForbiddenKeys(item, depth + 1));
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys((obj as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

function clamp(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Number(Math.min(max, Math.max(min, n)).toFixed(3));
}

function cleanColor(v: unknown, fallback: string): string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim() : fallback;
}

function cleanText(v: unknown, maxLen = 48, fallback = ''): string {
  return typeof v === 'string' ? v.trim().slice(0, maxLen) : fallback;
}

export function validateLayoutData(raw: unknown): { ok: true; data: HomeLayoutData } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '布局数据必须为 JSON 对象' };
  }
  if (hasForbiddenKeys(raw)) {
    return { ok: false, error: '布局包含非法字段名' };
  }
  const input = raw as Record<string, unknown>;
  const rawRooms = Array.isArray(input.rooms) ? input.rooms : [];
  const rawFurniture = Array.isArray(input.furniture) ? input.furniture : [];
  const rawDevices = Array.isArray(input.devices) ? input.devices : [];
  if (rawRooms.length > 40) return { ok: false, error: '单层方案最多支持 40 个房间' };
  if (rawFurniture.length > 200) return { ok: false, error: '单层方案最多支持 200 件家具' };
  if (rawDevices.length > 300) return { ok: false, error: '单层方案最多支持 300 个设备点位' };

  const rooms: LayoutRoom[] = [];
  const roomIds = new Set<string>();
  for (const item of rawRooms) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = cleanText(r.id, 48);
    const name = cleanText(r.name, 36);
    if (!id || !name || roomIds.has(id)) continue;
    roomIds.add(id);
    const width = clamp(r.width, 1.0, 30, 4);
    const depth = clamp(r.depth, 1.0, 30, 3.6);
    const wallHeight = clamp(r.wallHeight, 2.0, 6.0, 2.8);
    const floorMaterial: FloorMaterial = typeof r.floorMaterial === 'string' && VALID_MATERIALS.has(r.floorMaterial)
      ? (r.floorMaterial as FloorMaterial)
      : 'wood';
    const rawOpenings = Array.isArray(r.openings) ? r.openings : [];
    const openings: LayoutOpening[] = [];
    for (const o of rawOpenings.slice(0, 16)) {
      if (!o || typeof o !== 'object') continue;
      const op = o as Record<string, unknown>;
      const oid = cleanText(op.id, 48);
      const kind: OpeningKind = typeof op.kind === 'string' && VALID_OPENINGS.has(op.kind) ? (op.kind as OpeningKind) : 'door';
      const wall: WallSide = typeof op.wall === 'string' && VALID_WALLS.has(op.wall) ? (op.wall as WallSide) : 'south';
      if (!oid) continue;
      const wallLen = wall === 'north' || wall === 'south' ? width : depth;
      const w = clamp(op.width, 0.5, Math.max(0.6, wallLen - 0.2), OPENING_LABELS[kind].width);
      const offset = clamp(op.offset, 0.1, Math.max(0.1, wallLen - w - 0.1), Math.max(0.1, (wallLen - w) / 2));
      openings.push({
        id: oid,
        kind,
        wall,
        offset,
        width: w,
        height: clamp(op.height, 0.8, wallHeight - 0.1, OPENING_LABELS[kind].height),
      });
    }
    rooms.push({
      id,
      name,
      areaId: cleanText(r.areaId, 64),
      x: clamp(r.x, -50, 50, 0),
      z: clamp(r.z, -50, 50, 0),
      width,
      depth,
      wallHeight,
      floorMaterial,
      floorColor: cleanColor(r.floorColor, FLOOR_MATERIAL_PRESETS[floorMaterial].defaultColor),
      wallColor: cleanColor(r.wallColor, '#f4f1ea'),
      openings,
    });
  }

  const furniture: LayoutFurniture[] = [];
  for (const item of rawFurniture) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    const id = cleanText(f.id, 48);
    const kind: FurnitureKind = typeof f.kind === 'string' && VALID_FURNITURE.has(f.kind) ? (f.kind as FurnitureKind) : 'sofa';
    if (!id) continue;
    const preset = FURNITURE_CATALOG[kind];
    furniture.push({
      id,
      kind,
      label: cleanText(f.label, 36, preset.label),
      roomId: cleanText(f.roomId, 48),
      x: clamp(f.x, -50, 50, 0),
      z: clamp(f.z, -50, 50, 0),
      width: clamp(f.width, 0.25, 8, preset.width),
      depth: clamp(f.depth, 0.25, 8, preset.depth),
      height: clamp(f.height, 0.2, 3.2, preset.height),
      rotation: clamp(f.rotation, 0, 360, 0) % 360,
      color: cleanColor(f.color, preset.color),
    });
  }

  const devices: LayoutDevicePlacement[] = [];
  for (const item of rawDevices) {
    if (!item || typeof item !== 'object') continue;
    const d = item as Record<string, unknown>;
    const id = cleanText(d.id, 48);
    const entityId = cleanText(d.entityId, 120);
    if (!id || !entityId) continue;
    const style: DeviceAppearanceStyle = typeof d.style === 'string' && VALID_STYLES.has(d.style)
      ? (d.style as DeviceAppearanceStyle)
      : 'auto';
    devices.push({
      id,
      entityId,
      label: cleanText(d.label, 48),
      roomId: cleanText(d.roomId, 48),
      x: clamp(d.x, -50, 50, 0),
      y: clamp(d.y, 0, 4.5, 2.5),
      z: clamp(d.z, -50, 50, 0),
      rotation: clamp(d.rotation, 0, 360, 0) % 360,
      style,
      color: cleanColor(d.color, '#ffffff'),
      lightRadius: clamp(d.lightRadius, 1.0, 12.0, 4.2),
      lightIntensity: clamp(d.lightIntensity, 0.2, 2.0, 1.0),
    });
  }

  let floorplan: LayoutFloorplanRef | null = null;
  if (input.floorplan && typeof input.floorplan === 'object' && !Array.isArray(input.floorplan)) {
    const fp = input.floorplan as Record<string, unknown>;
    const imageId = cleanText(fp.imageId, 80);
    if (imageId) {
      floorplan = {
        imageId,
        widthMeters: clamp(fp.widthMeters, 2, 60, 12),
        depthMeters: clamp(fp.depthMeters, 2, 60, 9),
        offsetX: clamp(fp.offsetX, -50, 50, 0),
        offsetZ: clamp(fp.offsetZ, -50, 50, 0),
        opacity: clamp(fp.opacity, 0.1, 1, 0.65),
        visible: fp.visible !== false,
      };
    }
  }

  return {
    ok: true,
    data: {
      unit: 'meters',
      floorplan,
      rooms,
      furniture,
      devices,
    },
  };
}

export function validateTransferFile(raw: unknown): { ok: true; file: HomeLayoutTransferFile } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '无效的布局导出文件' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== LAYOUT_FORMAT_VERSION) {
    return { ok: false, error: `不支持的布局文件格式（需要 ${LAYOUT_FORMAT_VERSION}）` };
  }
  const checked = validateLayoutData(obj.data);
  if (!checked.ok) return checked;
  return {
    ok: true,
    file: {
      format: LAYOUT_FORMAT_VERSION,
      exportedAt: cleanText(obj.exportedAt, 40, new Date().toISOString()),
      name: cleanText(obj.name, 48, '导入方案'),
      data: checked.data,
    },
  };
}

export function resolveDeviceStyle(domain: string, style: DeviceAppearanceStyle): Exclude<DeviceAppearanceStyle, 'auto'> {
  if (style !== 'auto') return style;
  switch (domain) {
    case 'light': return 'ceiling_light';
    case 'climate': return 'ac_wall';
    case 'cover': return 'curtain';
    case 'media_player': return 'tv';
    case 'fan':
    case 'humidifier': return 'purifier';
    case 'vacuum': return 'vacuum';
    case 'lock': return 'lock';
    case 'sensor':
    case 'binary_sensor': return 'sensor';
    default: return 'plug';
  }
}

export function kelvinToHex(kelvin: number): string {
  const k = Math.min(6500, Math.max(2200, kelvin));
  const t = (k - 2200) / (6500 - 2200);
  const r = Math.round(255 - t * 20);
  const g = Math.round(178 + t * 68);
  const b = Math.round(108 + t * 147);
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

export function generateStarterLayout(
  areas: HomeAreaView[],
  entities: HomeEntityView[],
): HomeLayoutData {
  const roomNames: { name: string; areaId: string }[] = [];
  const seen = new Set<string>();
  for (const a of areas) {
    if (!seen.has(a.name)) {
      seen.add(a.name);
      roomNames.push({ name: a.name, areaId: a.id });
    }
  }
  for (const e of entities) {
    const r = e.room && e.room !== '未分区' ? e.room : '';
    if (r && !seen.has(r)) {
      seen.add(r);
      roomNames.push({ name: r, areaId: e.areaId });
    }
  }
  if (roomNames.length === 0) {
    roomNames.push(
      { name: '客厅', areaId: '' },
      { name: '卧室', areaId: '' },
      { name: '厨房', areaId: '' },
      { name: '书房', areaId: '' },
    );
  }

  const presets: Record<string, { w: number; d: number; mat: FloorMaterial; furn: FurnitureKind[] }> = {
    客厅: { w: 5.2, d: 4.2, mat: 'wood', furn: ['sofa', 'coffee_table', 'tv_cabinet', 'plant'] },
    卧室: { w: 4.0, d: 3.6, mat: 'wood', furn: ['bed', 'wardrobe'] },
    主卧: { w: 4.2, d: 3.8, mat: 'wood', furn: ['bed', 'wardrobe'] },
    次卧: { w: 3.6, d: 3.4, mat: 'wood', furn: ['bed', 'desk'] },
    厨房: { w: 3.2, d: 2.8, mat: 'tile', furn: ['fridge'] },
    餐厅: { w: 3.6, d: 3.2, mat: 'stone', furn: ['dining_table'] },
    书房: { w: 3.4, d: 3.2, mat: 'wood', furn: ['desk', 'chair', 'plant'] },
    阳台: { w: 3.8, d: 1.6, mat: 'terrazzo', furn: ['washer', 'plant'] },
    玄关: { w: 2.4, d: 2.2, mat: 'tile', furn: [] },
  };

  const rooms: LayoutRoom[] = [];
  const furniture: LayoutFurniture[] = [];
  const devices: LayoutDevicePlacement[] = [];
  const cols = Math.max(2, Math.ceil(Math.sqrt(roomNames.length)));
  let curX = 0;
  let curZ = 0;
  let rowMaxD = 0;

  roomNames.forEach((entry, idx) => {
    const p = presets[entry.name] ?? { w: 3.8, d: 3.4, mat: 'wood' as FloorMaterial, furn: [] };
    if (idx > 0 && idx % cols === 0) {
      curX = 0;
      curZ += rowMaxD;
      rowMaxD = 0;
    }
    const roomId = `room-${idx + 1}`;
    rooms.push({
      id: roomId,
      name: entry.name,
      areaId: entry.areaId,
      x: Number(curX.toFixed(2)),
      z: Number(curZ.toFixed(2)),
      width: p.w,
      depth: p.d,
      wallHeight: 2.8,
      floorMaterial: p.mat,
      floorColor: FLOOR_MATERIAL_PRESETS[p.mat].defaultColor,
      wallColor: '#f4f1ea',
      openings: [
        { id: `op-${roomId}-1`, kind: 'door', wall: 'south', offset: Number(Math.max(0.3, p.w * 0.2).toFixed(2)), width: 0.9, height: 2.1 },
        { id: `op-${roomId}-2`, kind: 'window', wall: 'north', offset: Number(Math.max(0.3, (p.w - 1.4) / 2).toFixed(2)), width: Math.min(1.5, p.w - 0.6), height: 1.4 },
      ],
    });

    // Place starter furniture cleanly inside room bounds
    p.furn.forEach((kind, fIdx) => {
      const cat = FURNITURE_CATALOG[kind];
      const fx = curX + Math.min(p.w - cat.width / 2 - 0.25, Math.max(cat.width / 2 + 0.25, 0.8 + (fIdx % 2) * (p.w * 0.45)));
      const fz = curZ + Math.min(p.d - cat.depth / 2 - 0.25, Math.max(cat.depth / 2 + 0.25, 0.9 + Math.floor(fIdx / 2) * (p.d * 0.42)));
      furniture.push({
        id: `furn-${roomId}-${fIdx + 1}`,
        kind,
        label: cat.label,
        roomId,
        x: Number(fx.toFixed(2)),
        z: Number(fz.toFixed(2)),
        width: cat.width,
        depth: cat.depth,
        height: cat.height,
        rotation: 0,
        color: cat.color,
      });
    });

    // Place synced primary entities belonging to this room
    const roomEntities = entities.filter((e) => (e.room === entry.name || (entry.areaId && e.areaId === entry.areaId)) && e.isPrimary && e.visibility !== 'hide');
    roomEntities.slice(0, 10).forEach((ent, eIdx) => {
      const colsInRoom = Math.max(2, Math.ceil(Math.sqrt(roomEntities.length)));
      const col = eIdx % colsInRoom;
      const row = Math.floor(eIdx / colsInRoom);
      const dx = curX + ((col + 1) / (colsInRoom + 1)) * p.w;
      const dz = curZ + ((row + 1) / (Math.ceil(roomEntities.length / colsInRoom) + 1)) * p.d;
      const isCeiling = ent.domain === 'light';
      const isWall = ent.domain === 'climate' || ent.domain === 'cover';
      devices.push({
        id: `dev-${roomId}-${eIdx + 1}`,
        entityId: ent.id,
        label: ent.name,
        roomId,
        x: Number(dx.toFixed(2)),
        y: isCeiling ? 2.65 : isWall ? 1.9 : 0.85,
        z: Number(dz.toFixed(2)),
        rotation: 0,
        style: 'auto',
        color: '#ffffff',
        lightRadius: Math.max(2.6, Math.min(6, Math.max(p.w, p.d) * 0.85)),
        lightIntensity: 1.0,
      });
    });

    curX += p.w;
    rowMaxD = Math.max(rowMaxD, p.d);
  });

  return { unit: 'meters', floorplan: null, rooms, furniture, devices };
}
