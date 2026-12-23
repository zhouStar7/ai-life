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
  if (/外套|大衣|风衣|羽绒|夹克|西装/.test(text)) return '外套';
  if (/裙/.test(text)) return skirt(text);
  if (/连帽卫衣|连帽衫/.test(text)) return '上衣';
  if (/帽|围巾|腰带|墨镜|首饰|项链|耳环|手链/.test(text)) return '配饰';
  const accessory = shoesOrBag(text);
  if (accessory) return accessory;
  if (/裤|牛仔/.test(text)) return '裤装';
  if (/衬衫|上衣|T恤|针织|毛衣|卫衣|打底|开衫|背心/.test(text)) return '上衣';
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

export interface PlanOutfitsOptions {
  index?: number;
  weatherOn?: boolean;
  weatherLabel?: string;
  count?: number;
  anchorItemId?: string;
  excludeItemIds?: string[];
  prompt?: string;
  occasion?: string;
  avoid?: string[];
  avoidSets?: string[][];
}

export interface OutfitCandidate {
  id: string;
  title: string;
  styleTag: string;
  occasion: string;
  reason: string;
  tradeoff: string;
  itemIds: string[];
  missingSlots: string[];
  source: 'rules' | 'model';
}

export interface OutfitPlanResult {
  options: OutfitCandidate[];
  missingSlots: string[];
  note: string;
}

export type AdviceVerdict = '推荐' | '可优化' | '注意';

export interface AdviceScore {
  verdict: AdviceVerdict;
  comment: string;
}

export interface OutfitSwapSuggestion {
  id: string;
  replaceItemId: string;
  replacementItemId: string;
  reason: string;
  effectSummary: string;
  dimension: 'color' | 'silhouette' | 'weather' | 'occasion';
}

export interface OutfitAdvice {
  source: 'rules' | 'model';
  summary: string;
  scores: {
    color: AdviceScore;
    silhouette: AdviceScore;
    weather: AdviceScore;
    occasion: AdviceScore;
  };
  highlights: string[];
  swaps: OutfitSwapSuggestion[];
}

type NormalizedItem = ClosetItem & { category: string };

interface PromptIntent {
  raw: string;
  occasion: string | null;
  wantCasual: boolean;
  wantFormal: boolean;
  wantLayering: boolean;
  wantLight: boolean;
  wantDress: boolean;
  wantSkirt: boolean;
  wantPants: boolean;
  wantCoat: boolean;
  wantSneaker: boolean;
  wantBag: boolean;
  colorKeywords: string[];
  keywords: string[];
}

const NEUTRAL_COLOR = /白|黑|灰|米|卡其|深蓝|藏青|棕|驼|杏|燕麦|银/;
const LIGHT_COLOR = /白|米|杏|浅|粉|天蓝|燕麦|鹅黄/;
const DARK_COLOR = /黑|深蓝|藏青|深灰|炭|酒红|深棕|墨绿/;
const PATTERN_COLOR = /碎花|格纹|条纹|印花|波点|迷彩|拼色/;
const INNER_TOP = /打底|T恤|t恤|衬衫|背心|吊带|长袖/;
const MID_TOP = /针织|毛衣|卫衣|开衫|马甲|套头/;
const COLOR_TOKENS = ['白色', '黑色', '灰色', '米色', '卡其', '深蓝', '藏青', '蓝色', '红色', '绿色', '粉色', '棕色', '驼色', '碎花', '浅色', '深色'];

export function temperatureFromLabel(label: string): number | null {
  const match = label.match(/(-?\d+)\s*°/);
  return match ? Number(match[1]) : null;
}

export function normalizeCloset(items: ClosetItem[], excludeItemIds: string[] = []): NormalizedItem[] {
  const excluded = new Set(excludeItemIds);
  return items
    .filter(item => item.status !== 'archived' && !excluded.has(item.id))
    .map(item => ({ ...item, category: migrateLegacyCategory(item.category, item.name) }))
    .filter(item => item.category !== '鞋包');
}

export function isValidOutfitCombination(items: ClosetItem[], allowBagWithoutShoe = false): boolean {
  if (items.length === 0) return false;
  const seen = new Set<string>();
  let tops = 0;
  let pants = 0;
  let skirts = 0;
  let dresses = 0;
  let coats = 0;
  let shoes = 0;
  let bags = 0;
  for (const raw of items) {
    if (raw.status === 'archived' || seen.has(raw.id)) return false;
    seen.add(raw.id);
    const category = migrateLegacyCategory(raw.category, raw.name);
    if (category === '鞋包') return false;
    if (category === '上衣') tops += 1;
    else if (category === '裤装') pants += 1;
    else if (category === '半身裙') skirts += 1;
    else if (category === '连衣裙') dresses += 1;
    else if (category === '外套') coats += 1;
    else if (category === '鞋') shoes += 1;
    else if (category === '包袋') bags += 1;
  }
  if (tops === 2) {
    const [inner, outer] = items.filter(item => migrateLegacyCategory(item.category, item.name) === '上衣');
    if (!canLayerTops(inner, outer)) return false;
  }
  if (dresses > 1) return false;
  if (dresses > 0 && (tops > 0 || pants > 0 || skirts > 0)) return false;
  if (pants > 0 && skirts > 0) return false;
  if (pants > 1 || skirts > 1 || tops > 2 || coats > 1 || shoes > 1 || bags > 1) return false;
  if (bags > 0 && shoes === 0 && !allowBagWithoutShoe) return false;
  return true;
}

// Model suggestions must resolve in full. Rule plans may intentionally show missing slots.
export function resolveModelLook(ids: unknown, byId: ReadonlyMap<string, ClosetItem>, anchor?: string) {
  if (!Array.isArray(ids) || (anchor && !ids.includes(anchor))) return null;
  const picked: ClosetItem[] = [];
  for (const id of ids) {
    const item = typeof id === 'string' && byId.get(id);
    if (!item) return null;
    picked.push(item);
  }
  if (!isValidOutfitCombination(picked) || missingSlotsFor(normalizeCloset(picked), false, []).length) return null;
  return picked;
}

export function parsePromptIntent(prompt = '', occasion = ''): PromptIntent {
  const raw = prompt.trim();
  const combined = `${occasion} ${raw}`.trim();
  let targetOccasion: string | null = null;
  if (/正式|商务|会议|面试|重要/.test(combined)) targetOccasion = '正式';
  else if (/约会|浪漫|温柔|聚餐|见朋友|晚餐/.test(combined)) targetOccasion = '约会';
  else if (/运动|户外|健走|跑步|逛街|耐走|暴走/.test(combined)) targetOccasion = '运动';
  else if (/休闲|轻松|舒适|周末|松弛|日常|别太正式|不要太正式|随意/.test(combined)) targetOccasion = '休闲';
  else if (/通勤|上班|职场|办公|干练|利落/.test(combined)) targetOccasion = '通勤';

  const colorKeywords = COLOR_TOKENS.filter(token => raw.includes(token.replace(/色$/, '')) || raw.includes(token));
  const keywords = raw
    .split(/[\s,，。、；;！!？?]+/)
    .map(part => part.trim())
    .filter(part => part.length >= 2);

  return {
    raw,
    occasion: targetOccasion,
    wantCasual: /轻松|休闲|舒适|周末|松弛|别太正式|不要太正式|随意/.test(raw),
    wantFormal: /正式|商务|干练|利落|会议|面试/.test(raw) && !/别太正式|不要太正式/.test(raw),
    wantLayering: /叠穿|保暖|怕冷|加外套|风衣|大衣|层次|微凉|防风/.test(raw),
    wantLight: /清爽|轻便|凉快|透气|不加外套|单穿|轻薄/.test(raw),
    wantDress: /连衣裙/.test(raw),
    wantSkirt: /半身裙|碎花裙|裙子|穿裙/.test(raw) && !/连衣裙/.test(raw),
    wantPants: /牛仔裤|长裤|裤装|裤子/.test(raw),
    wantCoat: /外套|风衣|大衣|夹克|西装/.test(raw),
    wantSneaker: /运动鞋|小白鞋|板鞋|耐走|好走/.test(raw),
    wantBag: /包|托特|斜挎|手提/.test(raw),
    colorKeywords,
    keywords,
  };
}

function seasonFits(season: string, temp: number | null, weatherOn: boolean) {
  if (!weatherOn || temp === null || !season || season.includes('四季')) return true;
  if (temp <= 10) return /冬|秋/.test(season);
  if (temp >= 26) return /夏/.test(season);
  if (temp <= 17) return /秋|冬|春/.test(season);
  return !season.includes('冬') || season.includes('秋');
}

function seasonScore(item: ClosetItem, temp: number | null, weatherOn: boolean): number {
  if (!weatherOn || temp === null) return 4;
  if (!item.season || item.season.includes('四季')) return 9;
  if (temp <= 10) return /冬/.test(item.season) ? 12 : /秋/.test(item.season) ? 9 : -6;
  if (temp <= 17) return /秋|春/.test(item.season) ? 11 : /冬/.test(item.season) ? 6 : -3;
  if (temp >= 26) return /夏/.test(item.season) ? 12 : /春/.test(item.season) ? 5 : -8;
  return /春|秋|夏/.test(item.season) ? 9 : -4;
}

function itemMatchesOccasion(item: ClosetItem, occasion: string): boolean {
  const text = `${item.occasion} ${item.name}`;
  if (occasion === '休闲') return /休闲|日常|外出|运动|牛仔|运动鞋|卫衣|T恤/.test(text);
  if (occasion === '正式') return /正式|通勤|商务|衬衫|乐福|风衣|大衣|西装/.test(text);
  if (occasion === '通勤') return /通勤|日常|正式|衬衫|乐福|牛仔|风衣/.test(text);
  if (occasion === '约会') return /约会|优雅|温柔|裙|碎花|风衣|乐福/.test(text);
  if (occasion === '运动') return /运动|户外|日常|休闲|运动鞋|卫衣|牛仔/.test(text);
  return text.includes(occasion);
}

function colorHarmonyScore(items: ClosetItem[]): number {
  const colors = items.map(item => item.color).filter(Boolean);
  if (colors.length <= 1) return 6;
  const patterns = colors.filter(c => PATTERN_COLOR.test(c)).length;
  if (patterns >= 2) return -6;
  const neutrals = colors.filter(c => NEUTRAL_COLOR.test(c)).length;
  const distinct = new Set(colors.map(c => c.replace(/色$/, ''))).size;
  let score = 6;
  if (neutrals >= colors.length - 1) score += 6;
  if (patterns === 1 && neutrals >= colors.length - 1) score += 2;
  if (distinct >= 2 && distinct <= 3) score += 4;
  if (distinct > 4) score -= 4;
  return score;
}

export function missingSlotsFor(combo: NormalizedItem[], wantCoat: boolean, closet: NormalizedItem[]): string[] {
  const cats = new Set(combo.map(item => item.category));
  const missing: string[] = [];
  if (!cats.has('连衣裙')) {
    if (!cats.has('上衣')) missing.push('上衣');
    if (!cats.has('裤装') && !cats.has('半身裙')) missing.push('下装（裤装/半身裙）');
  }
  if (!cats.has('鞋')) missing.push('鞋');
  if (wantCoat && !cats.has('外套') && !closet.some(item => item.category === '外套')) {
    missing.push('外套');
  }
  return missing;
}

function canonicalKey(items: { id: string }[]): string {
  return [...items].map(item => item.id).sort().join(',');
}

function canLayerTops(a: NormalizedItem, b: NormalizedItem): boolean {
  if (a.id === b.id) return false;
  return isInnerTop(a) && MID_TOP.test(b.name) || isInnerTop(b) && MID_TOP.test(a.name);
}

function isInnerTop(item: NormalizedItem): boolean {
  return INNER_TOP.test(item.name) && !MID_TOP.test(item.name);
}

function orderLayeringTops(a: NormalizedItem, b: NormalizedItem): [NormalizedItem, NormalizedItem] {
  return isInnerTop(a) ? [a, b] : [b, a];
}

function inferStyleMeta(
  combo: NormalizedItem[],
  weatherOn: boolean,
  weatherLabel: string,
  intent: PromptIntent,
  missingSlots: string[],
): { styleTag: string; occasion: string; reason: string; tradeoff: string } {
  const cats = new Set(combo.map(item => item.category));
  const topCount = combo.filter(item => item.category === '上衣').length;
  const hasCoat = cats.has('外套');
  const hasDress = cats.has('连衣裙');
  const hasSkirt = cats.has('半身裙');
  const hasSneaker = combo.some(item => /运动鞋|板鞋|小白鞋/.test(item.name) || item.occasion.includes('运动'));
  const hasLoafer = combo.some(item => /乐福|皮鞋|单鞋|高跟/.test(item.name) || item.occasion.includes('正式'));

  let styleTag = '日常平衡';
  let occasion = '日常';
  if (topCount >= 2 || (hasCoat && (temperatureFromLabel(weatherLabel) ?? 20) <= 16)) {
    styleTag = '秋冬叠穿';
    occasion = hasLoafer ? '通勤' : '外出';
  } else if (hasDress) {
    styleTag = hasCoat ? '优雅叠穿' : '一体裙装';
    occasion = '约会';
  } else if (hasSkirt) {
    styleTag = hasSneaker ? '轻盈休闲' : '柔和约会';
    occasion = hasSneaker ? '休闲' : '约会';
  } else if (hasCoat) {
    styleTag = '层次外出';
    occasion = '通勤';
  } else if (hasSneaker) {
    styleTag = '轻快休闲';
    occasion = '休闲';
  } else if (hasLoafer || combo.some(item => item.occasion.includes('通勤'))) {
    styleTag = '通勤利落';
    occasion = '通勤';
  }

  if (intent.raw) {
    if (intent.occasion) occasion = intent.occasion;
    if (intent.wantCasual && !hasLoafer) styleTag = '微调·轻松休闲';
    else if (intent.wantFormal) styleTag = '微调·利落正式';
    else if (intent.wantLayering && (hasCoat || topCount >= 2)) styleTag = '微调·保暖叠穿';
  }

  const parts: string[] = [];
  if (weatherOn && weatherLabel.trim()) {
    parts.push(weatherLabel.trim());
  } else {
    parts.push('未关联天气，按衣橱结构搭配');
  }
  if (topCount >= 2) {
    parts.push('采用双层上衣秋冬叠穿增强保暖与层次');
  } else if (hasCoat) {
    parts.push('外搭外套应对温差与防风');
  } else if (hasDress) {
    parts.push('连衣裙一体成型，线条利落不冗余');
  } else if (hasSkirt) {
    parts.push('半身裙柔和比例，风格更有区分度');
  } else if (hasSneaker) {
    parts.push('搭配运动鞋更轻快耐走');
  } else {
    parts.push('经典通勤配色，稳重易穿');
  }
  if (intent.raw) {
    parts.push(`已贴合本轮微调「${intent.raw.slice(0, 24)}」`);
  }
  if (missingSlots.length > 0) {
    parts.push(`当前缺件：${missingSlots.join('、')}`);
  }

  let tradeoff = '配色克制，日常切换场景成本低';
  if (missingSlots.length > 0) tradeoff = `库存缺少${missingSlots.join('、')}，建议手动补选或录入`;
  else if (topCount >= 2) tradeoff = '叠穿更保暖，室内偏暖时可脱外层';
  else if (hasCoat) tradeoff = '早晚防风稳妥，午间热时可敞穿或脱下';
  else if (hasSkirt) tradeoff = '更偏柔美放松，正式度略低于直筒裤';
  else if (hasSneaker) tradeoff = '步行舒适度高，正式感略低于乐福/皮鞋';
  else if (hasLoafer) tradeoff = '通勤利落感强，长时间步行舒适度略逊运动鞋';

  return { styleTag, occasion, reason: `${parts.join('，')}。`, tradeoff };
}

function scoreCombo(
  combo: NormalizedItem[],
  temp: number | null,
  weatherOn: boolean,
  weatherLabel: string,
  wantCoat: boolean,
  coldLayering: boolean,
  intent: PromptIntent,
): number {
  let score = 50;
  const cats = new Set(combo.map(item => item.category));
  const topCount = combo.filter(item => item.category === '上衣').length;
  const hasCoat = cats.has('外套');
  const hasDress = cats.has('连衣裙');
  const hasBottom = cats.has('裤装') || cats.has('半身裙');
  const hasShoe = cats.has('鞋');

  // Structural completeness (never reward low wear count!)
  if (hasDress || (topCount >= 1 && hasBottom)) score += 18;
  if (hasShoe) score += 12;

  // Season & weather fit
  score += combo.reduce((sum, item) => sum + seasonScore(item, temp, weatherOn), 0) / Math.max(1, combo.length);
  if (wantCoat) {
    score += hasCoat ? 16 : -14;
  } else if (weatherOn && temp !== null && temp >= 27) {
    score += hasCoat ? -18 : 6;
  } else if (weatherOn && temp !== null && temp >= 18 && temp <= 24) {
    score += hasCoat ? 2 : 5;
  }
  if (coldLayering) {
    if (topCount >= 2) score += 14;
    if (hasCoat) score += 10;
  } else if (topCount >= 2 && !intent.wantLayering) {
    score -= 16;
  }

  // Color harmony
  score += colorHarmonyScore(combo);

  // Occasion & natural-language prompt intent
  if (intent.occasion) {
    const matched = combo.filter(item => itemMatchesOccasion(item, intent.occasion!)).length;
    score += matched * 9;
  } else {
    // Neutral balanced daily baseline: mild boost for commute/daily versatility
    const dailyFit = combo.filter(item => /通勤|日常/.test(item.occasion)).length;
    score += dailyFit * 3;
  }

  if (intent.wantCasual) {
    if (combo.some(item => /运动鞋|牛仔|休闲|日常|卫衣|T恤/.test(`${item.name}${item.occasion}`))) score += 14;
    if (combo.some(item => /乐福|正式|西装/.test(`${item.name}${item.occasion}`))) score -= 10;
  }
  if (intent.wantFormal) {
    if (combo.some(item => /衬衫|乐福|西装|风衣|大衣|正式|通勤/.test(`${item.name}${item.occasion}`))) score += 14;
    if (combo.some(item => /运动鞋|碎花|运动/.test(`${item.name}${item.occasion}`))) score -= 12;
  }
  if (intent.wantLayering) {
    if (hasCoat) score += 16;
    if (topCount >= 2) score += 14;
  }
  if (intent.wantLight) {
    if (!hasCoat && topCount <= 1) score += 14;
    else score -= 10;
  }
  if (intent.wantDress) score += hasDress ? 20 : -8;
  if (intent.wantSkirt) score += cats.has('半身裙') ? 20 : -8;
  if (intent.wantPants) score += cats.has('裤装') ? 20 : -8;
  if (intent.wantCoat) score += hasCoat ? 18 : -8;
  if (intent.wantSneaker) score += combo.some(item => /运动鞋|小白鞋|板鞋/.test(item.name)) ? 20 : -8;
  if (intent.wantBag) score += cats.has('包袋') ? 14 : -4;
  for (const colorToken of intent.colorKeywords) {
    const core = colorToken.replace(/色$/, '');
    if (colorToken === '浅色') {
      score += combo.filter(item => LIGHT_COLOR.test(item.color)).length * 6;
    } else if (colorToken === '深色') {
      score += combo.filter(item => DARK_COLOR.test(item.color)).length * 6;
    } else if (combo.some(item => item.color.includes(core))) {
      score += 12;
    }
  }
  for (const kw of intent.keywords) {
    if (combo.some(item => item.name.includes(kw))) score += 12;
  }

  // Slight preference for concise core look unless bag/accessory requested or needed for variety
  if (!intent.wantBag && cats.has('包袋')) score -= 2;
  if (cats.has('配饰')) score -= 1;

  // Keep rain/wind label relevant
  if (weatherOn && /雨/.test(weatherLabel) && hasCoat) score += 6;

  return score;
}

function overlapRatio(a: NormalizedItem[], b: NormalizedItem[]): number {
  const setA = new Set(a.map(item => item.id));
  const setB = new Set(b.map(item => item.id));
  let inter = 0;
  for (const id of setA) if (setB.has(id)) inter += 1;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : inter / union;
}

function archetypeSignature(combo: NormalizedItem[]): string {
  const hasDress = combo.some(item => item.category === '连衣裙');
  const hasSkirt = combo.some(item => item.category === '半身裙');
  const hasCoat = combo.some(item => item.category === '外套');
  const topCount = combo.filter(item => item.category === '上衣').length;
  const shoeStyle = combo.some(item => /运动鞋|板鞋/.test(item.name)) ? 'sport' : 'classic';
  return `${hasDress ? 'dress' : hasSkirt ? 'skirt' : 'pants'}-${hasCoat ? 'coat' : 'bare'}-${topCount >= 2 ? 'layer' : 'single'}-${shoeStyle}`;
}

export function planOutfits(items: ClosetItem[], options: PlanOutfitsOptions = {}): OutfitPlanResult {
  const {
    index = 0,
    weatherOn = true,
    weatherLabel = '',
    count = 3,
    anchorItemId,
    excludeItemIds = [],
    prompt = '',
    occasion = '',
    avoid = [],
    avoidSets = [],
  } = options;

  const targetCount = Math.max(1, Math.min(6, Math.floor(count)));
  const closet = normalizeCloset(items, excludeItemIds);
  if (closet.length === 0) {
    return {
      options: [],
      missingSlots: ['上衣', '下装（裤装/半身裙）', '鞋'],
      note: excludeItemIds.length > 0 ? '所有可用单品都在本轮排除列表中，恢复部分单品后可重新生成搭配。' : '衣橱里还没有可用于搭配的单品。',
    };
  }

  const anchor = anchorItemId ? closet.find(item => item.id === anchorItemId) ?? null : null;
  if (anchorItemId && !anchor) {
    return {
      options: [],
      missingSlots: [],
      note: '指定的围绕单品当前不可用（已归档或已本轮排除）。',
    };
  }

  const intent = parsePromptIntent(prompt, occasion);
  const temp = weatherOn ? temperatureFromLabel(weatherLabel) : null;
  const wantCoat = (weatherOn && ((temp !== null && temp < 18) || /雨|冷|降温|寒|雪/.test(weatherLabel))) || intent.wantCoat || intent.wantLayering;
  const coldLayering = (weatherOn && ((temp !== null && temp <= 12) || /冷|降温|寒|冬|雪/.test(weatherLabel))) || intent.wantLayering;
  const allowOptionalCoat = !wantCoat && !(weatherOn && temp !== null && temp >= 27) && !intent.wantLight;

  const sortPool = (list: NormalizedItem[]) => [...list].sort((a, b) => (
    seasonScore(b, temp, weatherOn) - seasonScore(a, temp, weatherOn) || a.id.localeCompare(b.id)
  ));

  const tops = sortPool(closet.filter(item => item.category === '上衣'));
  const bottoms = sortPool(closet.filter(item => item.category === '裤装' || item.category === '半身裙'));
  const dresses = sortPool(closet.filter(item => item.category === '连衣裙'));
  const shoes = sortPool(closet.filter(item => item.category === '鞋'));
  const coats = sortPool(closet.filter(item => item.category === '外套'));
  const bags = sortPool(closet.filter(item => item.category === '包袋'));
  const accessories = sortPool(closet.filter(item => item.category === '配饰'));

  // Build valid bases respecting dress exclusivity and anchor constraints
  const bases: NormalizedItem[][] = [];
  const dressAllowed = !anchor || !['上衣', '裤装', '半身裙'].includes(anchor.category);
  const topBottomAllowed = !anchor || anchor.category !== '连衣裙';

  if (dressAllowed) {
    const dressPool = anchor?.category === '连衣裙' ? [anchor] : dresses.slice(0, 5);
    for (const dress of dressPool) bases.push([dress]);
  }

  if (topBottomAllowed) {
    const topPool = anchor?.category === '上衣' ? [anchor] : tops.slice(0, 6);
    const bottomPool = anchor && (anchor.category === '裤装' || anchor.category === '半身裙') ? [anchor] : bottoms.slice(0, 6);

    for (const top of topPool) {
      if (bottomPool.length > 0) {
        for (const bottom of bottomPool) bases.push([top, bottom]);
      } else {
        bases.push([top]);
      }
    }
    if (topPool.length === 0 && bottomPool.length > 0) {
      for (const bottom of bottomPool) bases.push([bottom]);
    }

    // Autumn / winter two-top layering (base layer + mid knit/sweater)
    if (coldLayering && tops.length >= 2) {
      const layeredPairs: [NormalizedItem, NormalizedItem][] = [];
      for (let i = 0; i < Math.min(tops.length, 5); i += 1) {
        for (let j = i + 1; j < Math.min(tops.length, 5); j += 1) {
          const a = tops[i];
          const b = tops[j];
          if (anchor?.category === '上衣' && a.id !== anchor.id && b.id !== anchor.id) continue;
          if (!canLayerTops(a, b)) continue;
          layeredPairs.push(orderLayeringTops(a, b));
        }
      }
      for (const [inner, mid] of layeredPairs.slice(0, 6)) {
        if (bottomPool.length > 0) {
          for (const bottom of bottomPool.slice(0, 3)) bases.push([inner, mid, bottom]);
        } else {
          bases.push([inner, mid]);
        }
      }
    }
  }

  if (bases.length === 0 && anchor) {
    bases.push([anchor]);
  }

  const shoeChoices: (NormalizedItem | null)[] = anchor?.category === '鞋'
    ? [anchor]
    : shoes.length > 0 ? shoes.slice(0, 4) : [null];

  const coatChoices: (NormalizedItem | null)[] = anchor?.category === '外套'
    ? [anchor]
    : wantCoat
      ? (coats.length > 0 ? coats.slice(0, 3) : [null])
      : allowOptionalCoat && coats.length > 0
        ? [null, ...coats.slice(0, 2)]
        : [null];

  const bagChoices: (NormalizedItem | null)[] = anchor?.category === '包袋'
    ? [anchor]
    : (intent.wantBag && bags.length > 0)
      ? [bags[0], null]
      : [null];

  const accChoices: (NormalizedItem | null)[] = anchor?.category === '配饰'
    ? [anchor]
    : [null];

  const rawCombos = new Map<string, NormalizedItem[]>();
  const addCombo = (combo: NormalizedItem[]) => {
    const dedup = [...new Map(combo.map(item => [item.id, item])).values()];
    if (anchor && !dedup.some(item => item.id === anchor.id)) return;
    if (!isValidOutfitCombination(dedup, anchor?.category === '包袋')) return;
    const key = canonicalKey(dedup);
    if (!rawCombos.has(key)) rawCombos.set(key, dedup);
  };

  for (const base of bases) {
    for (const shoe of shoeChoices) {
      for (const coat of coatChoices) {
        for (const bag of bagChoices) {
          for (const acc of accChoices) {
            const combo: NormalizedItem[] = [
              ...base,
              ...(shoe ? [shoe] : []),
              ...(coat ? [coat] : []),
              ...(bag ? [bag] : []),
              ...(acc ? [acc] : []),
            ];
            addCombo(combo);
          }
        }
      }
    }
  }

  // If we still have fewer combos than targetCount and closet has bags/accessories + shoes, allow optional bag/accessory looks for extra real variety (only when shoe exists so bag never substitutes for shoe!)
  if (rawCombos.size < targetCount && shoes.length > 0 && (bags.length > 0 || accessories.length > 0)) {
    const existing = [...rawCombos.values()];
    for (const combo of existing) {
      if (bags.length > 0 && !combo.some(i => i.category === '包袋')) {
        addCombo([...combo, bags[0]]);
      }
      if (accessories.length > 0 && !combo.some(i => i.category === '配饰')) {
        addCombo([...combo, accessories[0]]);
      }
    }
  }

  const scored = [...rawCombos.values()]
    .map(combo => ({
      combo,
      key: canonicalKey(combo),
      score: scoreCombo(combo, temp, weatherOn, weatherLabel, wantCoat, coldLayering, intent),
    }))
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));

  if (scored.length === 0) {
    return {
      options: [],
      missingSlots: ['上衣', '下装（裤装/半身裙）', '鞋'],
      note: '当前单品无法组成有效搭配，请补充单品或调整排除项。',
    };
  }

  const avoidKeys = new Set<string>();
  if (avoid.length > 0) avoidKeys.add([...new Set(avoid)].sort().join(','));
  for (const set of avoidSets) {
    if (set.length > 0) avoidKeys.add([...new Set(set)].sort().join(','));
  }

  // Apply rotation via index so refresh gives genuinely different starting candidates
  const offset = scored.length > 0 ? mod(index, scored.length) : 0;
  let rotated = [...scored.slice(offset), ...scored.slice(0, offset)];
  const nonAvoid = rotated.filter(entry => !avoidKeys.has(entry.key));
  if (nonAvoid.length > 0) {
    rotated = [...nonAvoid, ...rotated.filter(entry => avoidKeys.has(entry.key))];
  }

  // Greedy differentiated selection
  const selected: typeof scored = [];
  const usedKeys = new Set<string>();
  const usedArchetypes = new Set<string>();

  const first = rotated[0];
  selected.push(first);
  usedKeys.add(first.key);
  usedArchetypes.add(archetypeSignature(first.combo));

  while (selected.length < targetCount && usedKeys.size < rotated.length) {
    let bestEntry: (typeof scored)[number] | null = null;
    let bestComposite = -Infinity;
    for (const entry of rotated) {
      if (usedKeys.has(entry.key)) continue;
      const maxOverlap = Math.max(...selected.map(picked => overlapRatio(entry.combo, picked.combo)));
      const arch = archetypeSignature(entry.combo);
      const archBonus = usedArchetypes.has(arch) ? 0 : 18;
      const avoidPenalty = avoidKeys.has(entry.key) ? -25 : 0;
      const diversityBonus = (1 - maxOverlap) * 32 + archBonus + avoidPenalty;
      const composite = entry.score + diversityBonus;
      if (composite > bestComposite) {
        bestComposite = composite;
        bestEntry = entry;
      }
    }
    if (!bestEntry) break;
    selected.push(bestEntry);
    usedKeys.add(bestEntry.key);
    usedArchetypes.add(archetypeSignature(bestEntry.combo));
  }

  const candidateOptions: OutfitCandidate[] = selected.map((entry, idx) => {
    const missing = missingSlotsFor(entry.combo, wantCoat, closet);
    const meta = inferStyleMeta(entry.combo, weatherOn, weatherLabel, intent, missing);
    return {
      id: `look-${idx + 1}`,
      title: entry.combo.map(item => item.name).join(' · '),
      styleTag: meta.styleTag,
      occasion: meta.occasion,
      reason: meta.reason,
      tradeoff: meta.tradeoff,
      itemIds: entry.combo.map(item => item.id),
      missingSlots: missing,
      source: 'rules',
    };
  });

  const unionMissing = [...new Set(candidateOptions.flatMap(opt => opt.missingSlots))];
  const noteParts: string[] = [];
  if (candidateOptions.length < targetCount) {
    noteParts.push(`当前衣橱可区分方案共 ${candidateOptions.length} 套，未重复凑数`);
  }
  if (unionMissing.length > 0) {
    noteParts.push(`缺件提示：${unionMissing.join('、')}`);
  }

  return {
    options: candidateOptions,
    missingSlots: unionMissing,
    note: noteParts.join('；'),
  };
}

export function defaultOccasion(date: string) {
  return [0, 6].includes(new Date(date + 'T12:00:00').getDay()) ? '休闲' : '通勤';
}

export function planOutfit(items: ClosetItem[], index: number, weatherOn: boolean, weatherLabel: string, avoid: string[] = [], occasion = '') {
  const result = planOutfits(items, { index, weatherOn, weatherLabel, count: 1, avoid, occasion });
  const first = result.options[0];
  if (!first) {
    return {
      title: '',
      reason: weatherOn
        ? `${weatherLabel.trim() || '按当前天气来配'}。衣橱里还没有能搭配的单品`
        : '没拿到天气，按当前衣橱来配。衣橱里还没有能搭配的单品',
      itemIds: [] as string[],
      unworn: [] as string[],
    };
  }
  const weatherPrefix = weatherOn ? (weatherLabel.trim() || '按当前天气来配') : '没拿到天气，按当前衣橱来配';
  return {
    title: first.title,
    reason: weatherOn ? first.reason : `${weatherPrefix}。${first.tradeoff}`,
    itemIds: first.itemIds,
    unworn: [] as string[],
  };
}

export function adviseOutfitRules(
  closetItems: ClosetItem[],
  itemIds: string[],
  options: {
    weatherOn?: boolean;
    weatherLabel?: string;
    occasion?: string;
    prompt?: string;
    excludeItemIds?: string[];
    anchorItemId?: string;
  } = {},
): OutfitAdvice {
  const { weatherOn = true, weatherLabel = '', occasion = '', prompt = '', excludeItemIds = [], anchorItemId } = options;
  const activeCloset = normalizeCloset(closetItems, excludeItemIds);
  const byId = new Map(closetItems.map(item => [item.id, { ...item, category: migrateLegacyCategory(item.category, item.name) }]));
  const current = itemIds.map(id => byId.get(id)).filter((item): item is NormalizedItem => Boolean(item));
  const intent = parsePromptIntent(prompt, occasion);
  const temp = weatherOn ? temperatureFromLabel(weatherLabel) : null;
  const wantCoat = weatherOn && ((temp !== null && temp < 18) || /雨|冷|降温|寒|雪/.test(weatherLabel));

  // 1. Color critique
  const colors = current.map(i => i.color).filter(Boolean);
  const patternItems = current.filter(i => PATTERN_COLOR.test(i.color));
  const neutralItems = current.filter(i => NEUTRAL_COLOR.test(i.color));
  let colorScore: AdviceScore;
  if (patternItems.length >= 2) {
    colorScore = {
      verdict: '注意',
      comment: `同时出现多件花色单品（${patternItems.map(i => i.name).join('、')}），视觉焦点较分散，建议保留一件花色、其余换纯色中性单品收口。`,
    };
  } else if (colors.length > 0 && neutralItems.length >= Math.max(1, current.length - 1)) {
    colorScore = {
      verdict: '推荐',
      comment: `${colors.join(' + ')}以中性色为主基调${patternItems.length === 1 ? `，并用「${patternItems[0].name}」作局部亮点` : ''}，层次清爽耐看。`,
    };
  } else {
    colorScore = {
      verdict: '可优化',
      comment: `当前配色（${colors.join(' / ') || '未标明颜色'}）有一定对比度，若想更干净利落，可将其中一件换为白/黑/深蓝/米色基础款。`,
    };
  }

  // 2. Silhouette & layering critique
  const cats = new Set(current.map(i => i.category));
  const topCount = current.filter(i => i.category === '上衣').length;
  const missing = missingSlotsFor(current, wantCoat, activeCloset);
  let silhouetteScore: AdviceScore;
  if (!isValidOutfitCombination(current, true)) {
    silhouetteScore = {
      verdict: '注意',
      comment: '当前组合存在结构冲突（如连衣裙与上下装混搭，或裤装与半身裙重叠），建议移除冲突件保持主轮廓清晰。',
    };
  } else if (missing.length > 0) {
    silhouetteScore = {
      verdict: '可优化',
      comment: `目前主轮廓已成形，但缺少${missing.join('、')}，补齐后整体比例会更完整。`,
    };
  } else if (topCount >= 2 || cats.has('外套')) {
    silhouetteScore = {
      verdict: '推荐',
      comment: `${topCount >= 2 ? '双层上衣' : '外套'}构成清晰的内外层次，${cats.has('连衣裙') ? '连衣裙线条流畅' : '上下装比例均衡'}。`,
    };
  } else if (cats.has('连衣裙')) {
    silhouetteScore = {
      verdict: '推荐',
      comment: '连衣裙一体剪裁利落省心，与鞋履比例协调，不需要再叠加额外上下装。',
    };
  } else {
    silhouetteScore = {
      verdict: '推荐',
      comment: `${current.map(i => i.category).join(' + ')}结构完整，轮廓干净利落，适合直接出门。`,
    };
  }

  // 3. Weather critique
  let weatherScore: AdviceScore;
  if (!weatherOn || !weatherLabel.trim()) {
    weatherScore = {
      verdict: '可优化',
      comment: '当前未关联实时天气，已按常规室内外温差评估；出门前可结合降温或降雨情况决定是否加外套。',
    };
  } else if (wantCoat && !cats.has('外套')) {
    weatherScore = {
      verdict: '注意',
      comment: `当前天气「${weatherLabel}」偏凉或有风/雨，这套缺少外套，建议加一件外套或采用秋冬叠穿。`,
    };
  } else if (temp !== null && temp >= 27 && cats.has('外套')) {
    weatherScore = {
      verdict: '可优化',
      comment: `当前「${weatherLabel}」气温偏高，外套容易闷热，建议去掉外套或换轻薄透气的夏季单品。`,
    };
  } else {
    const unfit = current.filter(item => !seasonFits(item.season, temp, true));
    if (unfit.length > 0) {
      weatherScore = {
        verdict: '可优化',
        comment: `结合「${weatherLabel}」，「${unfit[0].name}」（${unfit[0].season}）厚薄可能略偏季节边界，可按体感微调。`,
      };
    } else {
      weatherScore = {
        verdict: '推荐',
        comment: `与「${weatherLabel}」温度适配度良好，${cats.has('外套') ? '外搭能照顾早晚温差' : '穿着透气不闷'}。`,
      };
    }
  }

  // 4. Occasion critique
  const targetOccasion = intent.occasion || occasion || '';
  const hasSneaker = current.some(i => /运动鞋|板鞋/.test(i.name) || i.occasion.includes('运动'));
  const hasLoafer = current.some(i => /乐福|皮鞋/.test(i.name) || i.occasion.includes('正式'));
  const hasSkirt = cats.has('半身裙');
  let occasionScore: AdviceScore;
  if (targetOccasion) {
    const matches = current.filter(i => itemMatchesOccasion(i, targetOccasion)).length;
    if (intent.wantCasual && hasLoafer) {
      occasionScore = {
        verdict: '可优化',
        comment: '你想穿得轻松一些，但当前鞋履偏正式通勤，换成运动鞋或休闲鞋会更松弛自然。',
      };
    } else if (intent.wantFormal && hasSneaker) {
      occasionScore = {
        verdict: '可优化',
        comment: '目标偏正式/商务场合，运动鞋略显随意，换成乐福鞋或皮鞋能明显提升利落感。',
      };
    } else if (matches >= Math.max(1, Math.ceil(current.length / 2))) {
      occasionScore = {
        verdict: '推荐',
        comment: `整体风格贴合「${targetOccasion}」氛围，单品正式度一致，切换场景不突兀。`,
      };
    } else {
      occasionScore = {
        verdict: '可优化',
        comment: `当前单品风格偏混搭，如要更贴近「${targetOccasion}」，可替换一件下装或鞋履来统一气质。`,
      };
    }
  } else {
    occasionScore = {
      verdict: '推荐',
      comment: hasSkirt
        ? '风格偏柔和轻快，适合约会、周末逛街或轻松通勤。'
        : hasSneaker
          ? '偏向松弛耐走的日常休闲感，适合长时间步行与周末外出。'
          : '干练克制的日常通勤风格，上班与常规外出都能胜任。',
    };
  }

  // 5. Concrete closet swap suggestions (strictly from active non-excluded closet, respecting slot rules)
  const currentSet = new Set(current.map(i => i.id));
  const swaps: OutfitSwapSuggestion[] = [];
  const usedPairs = new Set<string>();

  for (const existing of current) {
    if (anchorItemId && existing.id === anchorItemId) continue;
    const candidates = activeCloset.filter(alt => {
      if (currentSet.has(alt.id)) return false;
      if (alt.category === existing.category) return true;
      if ((existing.category === '裤装' && alt.category === '半身裙') || (existing.category === '半身裙' && alt.category === '裤装')) {
        return true;
      }
      return false;
    });

    for (const alt of candidates) {
      const nextCombo = current.map(item => (item.id === existing.id ? alt : item));
      if (!isValidOutfitCombination(nextCombo, true)) continue;
      const pairKey = `${existing.id}->${alt.id}`;
      if (usedPairs.has(pairKey)) continue;
      usedPairs.add(pairKey);

      let dimension: OutfitSwapSuggestion['dimension'] = 'occasion';
      let reason = `用「${alt.name}」替换「${existing.name}」，可切换整体搭配气质。`;
      let effectSummary = `${existing.name} → ${alt.name}`;

      if (existing.category === '鞋' && alt.category === '鞋') {
        dimension = 'occasion';
        if (/运动鞋|板鞋/.test(alt.name)) {
          reason = `将「${existing.name}」换成「${alt.name}」，减少拘束感，更轻快休闲且适合长时间走动。`;
          effectSummary = '正式度更柔和，步行更轻快松弛';
        } else {
          reason = `将「${existing.name}」换成「${alt.name}」，收束整体线条，通勤与正式感更足。`;
          effectSummary = '质感更利落，通勤正式感提升';
        }
      } else if ((existing.category === '裤装' && alt.category === '半身裙') || (existing.category === '半身裙' && alt.category === '裤装')) {
        dimension = 'silhouette';
        if (alt.category === '半身裙') {
          reason = `将「${existing.name}」换成「${alt.name}」，增加柔美动感与视觉亮点，更适合约会或轻休闲。`;
          effectSummary = '轮廓更柔和灵动，风格转向约会轻休闲';
        } else {
          reason = `将「${existing.name}」换成「${alt.name}」，版型更利落百搭，适配通勤与多变天气。`;
          effectSummary = '版型更简洁耐穿，通勤稳重感更强';
        }
      } else if (weatherOn && temp !== null && !seasonFits(existing.season, temp, true) && seasonFits(alt.season, temp, true)) {
        dimension = 'weather';
        reason = `「${alt.name}」（${alt.season}）比「${existing.name}」更贴合「${weatherLabel}」体感温度。`;
        effectSummary = '季节厚薄更贴合今日天气';
      } else if (colorHarmonyScore(nextCombo) > colorHarmonyScore(current)) {
        dimension = 'color';
        reason = `「${alt.name}」（${alt.color}）与其余单品色系更协调，整体配色更耐看。`;
        effectSummary = '色系统一感提升，配色更清爽';
      } else {
        dimension = 'color';
        reason = `换成「${alt.name}」（${alt.color}·${alt.occasion}），保留其余单品不变即可切换层次与风格。`;
        effectSummary = `切换为${alt.color}${alt.occasion}调性`;
      }

      swaps.push({
        id: `swap-${swaps.length + 1}`,
        replaceItemId: existing.id,
        replacementItemId: alt.id,
        reason,
        effectSummary,
        dimension,
      });
    }
  }

  // Prioritize swaps that match current prompt/occasion or address non-recommended verdicts
  swaps.sort((a, b) => {
    const scoreSwap = (swap: OutfitSwapSuggestion) => {
      let s = 0;
      const alt = byId.get(swap.replacementItemId);
      if (swap.dimension === 'occasion' && occasionScore.verdict !== '推荐') s += 15;
      if (swap.dimension === 'weather' && weatherScore.verdict !== '推荐') s += 15;
      if (swap.dimension === 'color' && colorScore.verdict !== '推荐') s += 15;
      if (alt && intent.occasion && itemMatchesOccasion(alt, intent.occasion)) s += 12;
      if (swap.dimension === 'occasion') s += 6;
      if (swap.dimension === 'silhouette') s += 4;
      return s;
    };
    return scoreSwap(b) - scoreSwap(a) || a.id.localeCompare(b.id);
  });

  const topSwaps = swaps.slice(0, 3);
  const highlights = [
    `配色：${colorScore.verdict}`,
    `版型：${silhouetteScore.verdict}`,
    `天气：${weatherScore.verdict}`,
    `场合：${occasionScore.verdict}`,
  ];
  const needsTuning = [colorScore, silhouetteScore, weatherScore, occasionScore].some(s => s.verdict !== '推荐');
  const summary = needsTuning
    ? `这套「${current.map(i => i.name).join(' · ')}」整体可穿，在细节上还有优化空间，可点下方替换建议直接对比前后效果。`
    : `这套「${current.map(i => i.name).join(' · ')}」配色、版型与天气场合适配均衡，可直接保存计划，或通过下方替换尝试不同风格。`;

  return {
    source: 'rules',
    summary,
    scores: {
      color: colorScore,
      silhouette: silhouetteScore,
      weather: weatherScore,
      occasion: occasionScore,
    },
    highlights,
    swaps: topSwaps,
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
