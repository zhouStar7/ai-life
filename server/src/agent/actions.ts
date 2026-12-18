import { localDate, isLocalDate } from '../localDate.js';
import { centsToYuan, yuanToCents } from '../money.js';

export const TAGS = ['衣', '食', '住', '行'] as const;
export const SLOTS = ['早餐', '午餐', '晚餐', '加餐'] as const;
export const SCENES = ['回家', '离家', '睡眠', '影院'] as const;
export const ROUTES = ['/', '/wardrobe', '/diet', '/home', '/travel', '/spending', '/settings'];

export type Action =
  | { type: 'adopt_outfit'; itemIds: string[]; date?: string; title?: string }
  | { type: 'add_meal'; id?: string; slot: string; name: string; time: string; kcal: number; protein: number; carb: number; fat: number }
  | { type: 'apply_scene'; name: string }
  | { type: 'control_home'; entityId: string; action: string; params?: Record<string, unknown>; label?: string }
  | { type: 'trigger_script'; entityId: string; label?: string }
  | { type: 'add_shopping_item'; name: string; quantity?: number; unit?: string }
  | { type: 'append_packing'; tripId: string; items: string[] }
  | { type: 'add_expense'; id?: string; tag: string; amount: number; date: string; merchant: string; note: string }
  | { type: 'handle_alert'; id: string };

export const crossActions = (): Action[] => [
  { type: 'adopt_outfit', itemIds: ['w1', 'w2', 'w3'] },
  { type: 'add_meal', id: 'm-cross', slot: '午餐', name: '鸡胸温蔬藜麦', time: '12:40', kcal: 550, protein: 45, carb: 48, fat: 14 },
  { type: 'apply_scene', name: '离家' },
  { type: 'append_packing', tripId: 't-bj', items: ['防风风衣', '保暖内胆'] },
  { type: 'add_expense', id: 'e-cross', tag: '行', amount: 2400, date: localDate(), merchant: '差旅专账', note: '技术交流会' },
  { type: 'handle_alert', id: 'a-filter' },
];

export function parseActions(value: unknown): Action[] {
  if (!Array.isArray(value)) return [];
  const actions: Action[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    if (row.type === 'adopt_outfit' && Array.isArray(row.itemIds)) {
      if (row.date !== undefined && !isLocalDate(row.date)) continue;
      if (!row.itemIds.every(id => typeof id === 'string')) continue;
      actions.push({
        type: 'adopt_outfit', itemIds: row.itemIds, date: row.date,
        title: typeof row.title === 'string' ? row.title.trim().slice(0, 100) : undefined,
      });
    } else if (row.type === 'add_meal' && typeof row.name === 'string' && SLOTS.includes(row.slot as (typeof SLOTS)[number])) {
      actions.push({
        type: 'add_meal',
        id: typeof row.id === 'string' ? row.id : undefined,
        slot: String(row.slot),
        name: row.name,
        time: typeof row.time === 'string' ? row.time : '12:30',
        kcal: Number(row.kcal) || 0,
        protein: Number(row.protein) || 0,
        carb: Number(row.carb) || 0,
        fat: Number(row.fat) || 0,
      });
    } else if (row.type === 'apply_scene' && SCENES.includes(row.name as (typeof SCENES)[number])) {
      actions.push({ type: 'apply_scene', name: String(row.name) });
    } else if (row.type === 'control_home' && typeof row.entityId === 'string' && typeof row.action === 'string' && row.entityId.trim() && row.action.trim()) {
      actions.push({
        type: 'control_home',
        entityId: row.entityId.trim(),
        action: row.action.trim(),
        params: row.params && typeof row.params === 'object' && !Array.isArray(row.params) ? (row.params as Record<string, unknown>) : undefined,
        label: typeof row.label === 'string' ? row.label.trim() : undefined,
      });
    } else if (row.type === 'trigger_script' && typeof row.entityId === 'string' && row.entityId.startsWith('script.')) {
      actions.push({
        type: 'trigger_script',
        entityId: row.entityId.trim(),
        label: typeof row.label === 'string' ? row.label.trim() : undefined,
      });
    } else if (row.type === 'add_shopping_item' && typeof row.name === 'string' && row.name.trim()) {
      actions.push({
        type: 'add_shopping_item',
        name: row.name.trim(),
        quantity: typeof row.quantity === 'number' && Number.isFinite(row.quantity) ? row.quantity : undefined,
        unit: typeof row.unit === 'string' ? row.unit.trim() : undefined,
      });
    } else if (row.type === 'append_packing' && typeof row.tripId === 'string' && Array.isArray(row.items)) {
      actions.push({
        type: 'append_packing',
        tripId: row.tripId,
        items: row.items.filter((item): item is string => typeof item === 'string' && item.trim().length > 0),
      });
    } else if (row.type === 'add_expense' && TAGS.includes(row.tag as (typeof TAGS)[number])) {
      const cents = yuanToCents(row.amount);
      if (!cents || (row.date != null && !isLocalDate(row.date))) continue;
      actions.push({
        type: 'add_expense',
        id: typeof row.id === 'string' ? row.id : undefined,
        tag: String(row.tag),
        amount: centsToYuan(cents),
        date: row.date ?? localDate(),
        merchant: typeof row.merchant === 'string' ? row.merchant : '手动记账',
        note: typeof row.note === 'string' ? row.note : '',
      });
    } else if (row.type === 'handle_alert' && typeof row.id === 'string') {
      actions.push({ type: 'handle_alert', id: row.id });
    }
  }
  return actions;
}
