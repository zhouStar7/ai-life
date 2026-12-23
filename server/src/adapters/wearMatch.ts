import type { WardrobeItem } from '@prisma/client';
import { extractJson } from '../json.js';
import { complete, type ModelConfig } from './model.js';
import { CATEGORIES, clothingFromModel } from './vision.js';

const prompt = `逐件提取实穿照中可见衣物，只返回 JSON 数组。每件格式 {"name":"衬衫","category":"上衣","color":"白色","style":"通勤","fit":"宽松","material":"棉","detail":"尖领","season":"四季"}。category 限于${CATEGORIES.join('、')}。不确定的细节留空，无衣物返回 []。`;

export async function extractWear(config: ModelConfig, image: string, context = '') {
  const rows = extractJson(await complete(config, [
    { role: 'system', content: context + prompt },
    { role: 'user', content: [{ type: 'image_url', image_url: { url: image } }] },
  ]));
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 12).flatMap(row => {
    const draft = clothingFromModel(JSON.stringify(row));
    if (!draft) return [];
    const clean = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 80) : '';
    return [{ ...draft, name: clean(draft.name), color: clean(draft.color), occasion: clean(draft.occasion),
      season: clean(draft.season), style: clean(row.style), fit: clean(row.fit),
      material: clean(row.material), detail: clean(row.detail) }];
  });
}

type Piece = Awaited<ReturnType<typeof extractWear>>[number];
type Item = Pick<WardrobeItem, 'id' | 'category' | 'color' | 'name' | 'fit' | 'material' | 'style' | 'occasion'>;

function overlap(a: string, b: string) {
  const left = new Set(a.trim().toLowerCase());
  const right = new Set(b.trim().toLowerCase());
  return [...left].filter(char => right.has(char)).length / Math.max(left.size, right.size, 1);
}

export function candidates(piece: Piece, items: Item[]) {
  return items.filter(item => item.category === piece.category).map(item => {
    const color = overlap(piece.color.replaceAll('色', ''), item.color.replaceAll('色', ''));
    const name = Math.max(overlap(piece.name, item.name), overlap(piece.detail, item.name));
    const fit = overlap(piece.fit, item.fit || item.name);
    const material = overlap(piece.material, item.material || item.name);
    const style = overlap(piece.style, item.style || item.occasion);
    const score = Math.round(25 + color * 30 + name * 20 + fit * 10 + material * 10 + style * 5);
    return { id: item.id, score };
  }).filter(row => row.score > 30).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 3);
}
