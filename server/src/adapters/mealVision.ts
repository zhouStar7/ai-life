import { extractJson } from '../json.js';
import { complete, type ModelConfig } from './model.js';
import type { MealAccuracy, MealFoodItem, MealSource } from '../../../shared/diet.js';

const SLOTS = ['早餐', '午餐', '晚餐', '加餐'] as const;
export type MealSlot = (typeof SLOTS)[number];

export interface PhotoMealDraft {
  name: string;
  slot: MealSlot;
  time: string;
  items: MealFoodItem[];
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
  confidence: 'high' | 'medium' | 'low';
  note: string;
  accuracy: MealAccuracy;
  source: MealSource;
}

const PROMPT = [
  '你是一名营养估算助手。观察这张餐食照片，识别画面中的所有食物并估算大致热量和三大营养素（蛋白质/碳水/脂肪，单位克）。',
  '只返回严格 JSON，不要包含解释文字或 markdown 代码块：',
  '{"name":"整餐简短名称","slot":"午餐","items":[{"name":"食物名","portion":"大致份量如1碗/150g","kcal":210,"protein":4,"carb":46,"fat":0}],"kcal":470,"protein":17,"carb":58,"fat":18,"confidence":"medium","note":"简短估算说明"}',
  '要求：slot 只能是 早餐、午餐、晚餐、加餐 之一；items 拆列出主要菜品/主食/饮品；数值为非负整数；若画面模糊无法辨认食物，items 返回空数组且 name 为空字符串。',
].join('\n');

function nonNegInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num);
}

export function inferSlotFromTime(now = new Date()): MealSlot {
  const hour = now.getHours();
  if (hour < 10) return '早餐';
  if (hour < 15) return '午餐';
  if (hour < 21) return '晚餐';
  return '加餐';
}

function formatTime(now = new Date()): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function sanitizeMealItems(raw: unknown): MealFoodItem[] {
  if (!Array.isArray(raw)) return [];
  const items: MealFoodItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const name = typeof row.name === 'string' ? row.name.trim().slice(0, 60) : '';
    if (!name) continue;
    const portion = typeof row.portion === 'string' ? row.portion.trim().slice(0, 40) : '';
    items.push({
      name,
      portion: portion || '1份',
      kcal: nonNegInt(row.kcal),
      protein: nonNegInt(row.protein),
      carb: nonNegInt(row.carb),
      fat: nonNegInt(row.fat),
    });
    if (items.length >= 20) break;
  }
  return items;
}

export function mealFromModel(content: string, now = new Date()): PhotoMealDraft | null {
  const parsed = extractJson(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const row = parsed as Record<string, unknown>;
  const items = sanitizeMealItems(row.items);
  const rawName = typeof row.name === 'string' ? row.name.trim().slice(0, 80) : '';
  const name = rawName || items.map((item) => item.name).slice(0, 3).join(' + ');
  if (!name && items.length === 0) return null;

  const slot: MealSlot = typeof row.slot === 'string' && SLOTS.includes(row.slot as MealSlot)
    ? (row.slot as MealSlot)
    : inferSlotFromTime(now);

  // Recalculate totals from items when items exist to prevent model arithmetic mistakes.
  const totals = items.length > 0
    ? items.reduce(
        (sum, item) => ({
          kcal: sum.kcal + item.kcal,
          protein: sum.protein + item.protein,
          carb: sum.carb + item.carb,
          fat: sum.fat + item.fat,
        }),
        { kcal: 0, protein: 0, carb: 0, fat: 0 },
      )
    : {
        kcal: nonNegInt(row.kcal),
        protein: nonNegInt(row.protein),
        carb: nonNegInt(row.carb),
        fat: nonNegInt(row.fat),
      };

  const confidence = row.confidence === 'high' || row.confidence === 'low' ? row.confidence : 'medium';
  const note = typeof row.note === 'string' ? row.note.trim().slice(0, 200) : 'AI 拍照估算，仅供参考';

  return {
    name,
    slot,
    time: formatTime(now),
    items,
    ...totals,
    confidence,
    note: note || 'AI 拍照估算，仅供参考',
    accuracy: 'estimated',
    source: 'photo',
  };
}

export async function recognizeMealPhoto(config: ModelConfig, image: string, note?: string, now = new Date()) {
  const userText = note?.trim()
    ? `识别这张餐食照片中的食物并估算热量与营养素。用户补充说明：${note.trim().slice(0, 120)}`
    : '识别这张餐食照片中的食物并估算大致热量和蛋白/碳水/脂肪。';
  const content = await complete(config, [
    { role: 'system', content: PROMPT },
    {
      role: 'user',
      content: [
        { type: 'text', text: userText },
        { type: 'image_url', image_url: { url: image } },
      ],
    },
  ]);
  return mealFromModel(content, now);
}
