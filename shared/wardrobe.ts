export const MAX_ORIGINAL_BYTES = 16 * 1024 * 1024;
export const MAX_COVER_DATA_LENGTH = 1_500_000;

export const CATEGORIES = ['上衣', '裤装', '半身裙', '连衣裙', '外套', '鞋', '包袋', '配饰'] as const;
export type WardrobeCategory = (typeof CATEGORIES)[number];
export type WardrobeStatus = 'wearing' | 'seasonal' | 'idle' | 'archived';

export function isWardrobeCategory(value: unknown): value is WardrobeCategory {
  return CATEGORIES.some(category => category === value);
}

function skirt(name: string) {
  return /连衣裙|背带裙|礼服裙|吊带裙/.test(name) ? '连衣裙' : '半身裙';
}

function shoesOrBag(name: string) {
  if (/包|托特|双肩|斜挎|手提/.test(name)) return '包袋';
  if (/鞋|靴|凉拖/.test(name)) return '鞋';
  return null;
}

// Unknown shoe/bag rows remain visible for manual confirmation, outside either recommendation slot.
export function migrateLegacyCategory(category: string, name: string) {
  if (category === '裙装') return skirt(name);
  if (category === '鞋包') return shoesOrBag(name) ?? category;
  return category;
}

export function categoryOf(text: string): WardrobeCategory | null {
  if (/外套|大衣|风衣|羽绒/.test(text)) return '外套';
  if (/裙/.test(text)) return skirt(text);
  if (/连帽卫衣|连帽衫/.test(text)) return '上衣';
  if (/帽|围巾|腰带|墨镜|首饰|项链|耳环|手链/.test(text)) return '配饰';
  const accessory = shoesOrBag(text);
  if (accessory) return accessory;
  if (/裤|牛仔/.test(text)) return '裤装';
  if (/衬衫|上衣|T恤|针织|毛衣|卫衣/.test(text)) return '上衣';
  return null;
}

export type ClosetItem = {
  id: string;
  name: string;
  category: string;
  season: string;
  color: string;
  occasion: string;
  wears: number;
  status?: string;
};

const LOW_WEAR = 4;

export function planOutfit(items: ClosetItem[], index: number, weatherOn: boolean, weatherLabel: string, avoid: string[] = []) {
  const temp = weatherOn ? temperature(weatherLabel) : null;
  const wantCoat = weatherOn && ((temp !== null && temp < 18) || /雨|冷|降温/.test(weatherLabel));
  const closet = items.filter(item => item.status !== 'archived').map(item => ({ ...item, category: migrateLegacyCategory(item.category, item.name) }));
  const tops = ranked(closet.filter((item) => item.category === '上衣'), temp, weatherOn);
  const bottoms = ranked(closet.filter((item) => item.category === '裤装' || item.category === '半身裙'), temp, weatherOn);
  const shoes = ranked(closet.filter((item) => item.category === '鞋'), temp, weatherOn);
  const coats = wantCoat ? ranked(closet.filter((item) => item.category === '外套'), temp, weatherOn) : [];
  const dresses = ranked(closet.filter(item => item.category === '连衣裙'), temp, weatherOn);
  const bases: ClosetItem[][] = dresses.slice(0, 4).map(dress => [dress]);
  for (const top of tops.slice(0, 4)) {
    for (const bottom of bottoms.slice(0, 4)) bases.push([top, bottom]);
  }
  // Incomplete closets may have a single layer. Never fill a missing shoe slot with a bag.
  if (!bases.length) bases.push([...tops.slice(0, 1), ...bottoms.slice(0, 1)]);
  const combos: ClosetItem[][] = [];
  for (const base of bases) {
    for (const shoe of shoes.length ? shoes.slice(0, 3) : [null]) {
      for (const coat of coats.length ? coats.slice(0, 3) : [null]) {
        combos.push([...base, ...(shoe ? [shoe] : []), ...(coat ? [coat] : [])]);
      }
    }
  }
  combos.sort((a, b) => sumWears(a) - sumWears(b) || idsOf(a).localeCompare(idsOf(b)));
  const offset = combos.length > 0 ? mod(index, combos.length) : 0;
  const first = combos[offset] ?? [];
  const repeats = avoid.length === first.length && first.every(({ id }) => avoid.includes(id));
  const picked = repeats && combos.length > 1 ? combos[(offset + 1) % combos.length] : first;
  const unworn = picked.filter((item) => item.wears <= LOW_WEAR);
  const reason = [
    weatherOn ? (weatherLabel.trim() || '按当前天气来配') : '没拿到天气，按当前衣橱来配',
    unworn.length > 0 ? `实穿记录较少：${unworn.map((item) => item.name).join('、')}` : picked.length > 0 ? '这几件都穿过一阵了' : '衣橱里还没有能搭配的单品',
  ].join('。');
  return {
    title: picked.map((item) => item.name).join(' · '),
    reason,
    itemIds: picked.map((item) => item.id),
    unworn: unworn.map((item) => item.name),
  };
}

export function similarItems<T extends { id: string; name: string; category: string; color: string }>(
  items: T[], draft: { name: string; category: string; color: string }, excludeId?: string,
) {
  const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const name = normalize(draft.name);
  const color = normalize(draft.color).replace(/色$/, '');
  return items.filter(item => {
    if (item.id === excludeId || item.category !== draft.category) return false;
    const other = normalize(item.name);
    const closeName = name.length >= 2 && other.length >= 2 && (other.includes(name) || name.includes(other));
    return closeName || Boolean(color && normalize(item.color).replace(/色$/, '') === color);
  });
}

function ranked(items: ClosetItem[], temp: number | null, weatherOn: boolean) {
  const fit = items.filter((item) => seasonFits(item.season, temp, weatherOn));
  return [...(fit.length > 0 ? fit : items)].sort(byWear);
}

function seasonFits(season: string, temp: number | null, weatherOn: boolean) {
  if (!weatherOn || temp === null || !season || season.includes('四季')) return true;
  if (temp <= 10) return /冬|秋/.test(season);
  if (temp >= 26) return /夏/.test(season);
  return !season.includes('冬') || season.includes('秋');
}

function temperature(label: string) {
  const match = label.match(/(-?\d+)\s*°/);
  return match ? Number(match[1]) : null;
}

function byWear(a: ClosetItem, b: ClosetItem) {
  return a.wears - b.wears || a.id.localeCompare(b.id);
}

function sumWears(items: ClosetItem[]) {
  return items.reduce((sum, item) => sum + item.wears, 0);
}

function idsOf(items: ClosetItem[]) {
  return items.map((item) => item.id).join();
}

function mod(index: number, size: number) {
  return ((index % size) + size) % size;
}

// The caller scopes records to one member. Multiple looks on a day count once per item.
export function wearCounts(logs: { date: string; confirmed: boolean; itemIds: string[] }[]) {
  const days = new Map<string, Set<string>>();
  for (const log of logs) {
    if (!log.confirmed) continue;
    for (const id of log.itemIds) {
      if (!days.has(id)) days.set(id, new Set());
      days.get(id)!.add(log.date);
    }
  }
  return new Map([...days].map(([id, dates]) => [id, dates.size]));
}

export function samePieces(a: string[], b: string[]) {
  return a.length === b.length && a.every(id => b.includes(id));
}

// Rule-based voice and text entry use the same local day as the calendar.
export function outfitTargetDate(text: string, today: string) {
  const explicit = text.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  if (explicit) return explicit;
  const offset = /后天/.test(text) ? 2 : /明天|明日/.test(text) ? 1 : 0;
  if (!offset) return today;
  const day = new Date(`${today}T12:00:00`);
  day.setDate(day.getDate() + offset);
  return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
}
