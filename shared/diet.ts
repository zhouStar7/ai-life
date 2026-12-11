export const PANTRY_CATEGORIES = [
  '蔬菜',
  '肉禽蛋',
  '海鲜',
  '乳品',
  '主食',
  '水果',
  '调料粮油',
  '零食饮品',
  '其他',
] as const;
export type PantryCategory = (typeof PANTRY_CATEGORIES)[number];

export const PANTRY_STORAGES = ['冷藏', '冷冻', '常温'] as const;
export type PantryStorage = (typeof PANTRY_STORAGES)[number];

export const FOOD_SUBCATEGORIES = ['买菜食材', '外卖', '堂食', '零食饮品'] as const;
export type FoodSubCategory = (typeof FOOD_SUBCATEGORIES)[number];

export type MealAccuracy = 'exact' | 'estimated' | 'unknown';
export type MealSource = 'photo' | 'text' | 'recipe' | 'plan' | 'shortcut' | 'manual';
export type RecipeSourcePlatform = 'xiaohongshu' | 'bilibili' | 'xiachufang' | 'web' | 'manual';
export type MealPlanStatus = 'planned' | 'cooked' | 'skipped';
export type PantryTrackingMode = 'quantity' | 'status';
export type PantryStockStatus = 'plenty' | 'low' | 'out';
export type PantryExpiryStatus = 'expired' | 'expiring_soon' | 'fresh' | 'none';
export type ShoppingItemStatus = 'need_buy' | 'need_confirm' | 'in_stock' | 'bought';

export interface MealFoodItem {
  name: string;
  portion: string;
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
}

export interface RecipeIngredient {
  name: string;
  quantity: number | null;
  unit: string;
  note?: string;
  category?: PantryCategory;
}

export interface PantryExpiryInfo {
  status: PantryExpiryStatus;
  daysLeft: number | null;
  label: string;
}

export const PANTRY_EXPIRY_PRESETS = [
  { days: 3, label: '+3天（叶菜/鲜肉）' },
  { days: 7, label: '+7天（果蔬/鲜奶）' },
  { days: 14, label: '+14天（鸡蛋/菌菇）' },
  { days: 30, label: '+30天（冷冻/干货）' },
  { days: 180, label: '+180天（调料/米面）' },
] as const;

const INGREDIENT_SYNONYMS: Record<string, string> = {
  西红柿: '番茄',
  圣女果: '番茄',
  小番茄: '番茄',
  马铃薯: '土豆',
  洋芋: '土豆',
  土鸡蛋: '鸡蛋',
  草鸡蛋: '鸡蛋',
  笨鸡蛋: '鸡蛋',
  柴鸡蛋: '鸡蛋',
  生抽酱油: '生抽',
  老抽酱油: '老抽',
  小葱: '葱',
  香葱: '葱',
  大葱: '葱',
  葱花: '葱',
  生姜: '姜',
  老姜: '姜',
  嫩姜: '姜',
  蒜头: '大蒜',
  蒜瓣: '大蒜',
  蒜末: '大蒜',
  蒜: '大蒜',
  鸡胸: '鸡胸肉',
  鸡小胸: '鸡胸肉',
  牛腩肉: '牛腩',
  食盐: '盐',
  细盐: '盐',
  白糖: '白砂糖',
  食用油: '植物油',
  菜籽油: '植物油',
  花生油: '植物油',
  玉米油: '植物油',
  纯牛奶: '牛奶',
  鲜牛奶: '牛奶',
  鲜奶: '牛奶',
  卷心菜: '包菜',
  圆白菜: '包菜',
  青菜: '小白菜',
  上海青: '小白菜',
  油菜: '小白菜',
};

const UNIT_SYNONYMS: Record<string, string> = {
  克: 'g',
  g: 'g',
  gm: 'g',
  gram: 'g',
  grams: 'g',
  千克: 'kg',
  公斤: 'kg',
  kg: 'kg',
  斤: '斤',
  两: '两',
  毫升: 'ml',
  ml: 'ml',
  升: 'l',
  l: 'l',
  个: '个',
  颗: '个',
  枚: '个',
  只: '只',
  根: '根',
  条: '条',
  块: '块',
  片: '片',
  瓣: '瓣',
  勺: '勺',
  汤匙: '勺',
  大勺: '勺',
  小勺: '小勺',
  茶匙: '小勺',
  杯: '杯',
  盒: '盒',
  袋: '袋',
  包: '包',
  瓶: '瓶',
  把: '把',
  朵: '朵',
  棵: '棵',
  碗: '碗',
  份: '份',
};

export function normalizeIngredientName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s+/g, '');
  if (!cleaned) return '';
  return INGREDIENT_SYNONYMS[cleaned] ?? cleaned;
}

export function normalizeUnit(unit: string): string {
  const cleaned = unit.trim().toLowerCase().replace(/\s+/g, '');
  if (!cleaned) return '';
  return UNIT_SYNONYMS[cleaned] ?? cleaned;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseYmdUtc(ymd: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return utc;
}

export function diffLocalDays(fromYmd: string, toYmd: string): number | null {
  const from = parseYmdUtc(fromYmd);
  const to = parseYmdUtc(toYmd);
  if (from === null || to === null) return null;
  return Math.round((to - from) / 86_400_000);
}

export function addLocalDays(ymd: string, days: number): string {
  const base = parseYmdUtc(ymd);
  if (base === null) return ymd;
  const target = new Date(base + days * 86_400_000);
  const year = String(target.getUTCFullYear()).padStart(4, '0');
  const month = String(target.getUTCMonth() + 1).padStart(2, '0');
  const day = String(target.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function pantryExpiryInfo(
  expiresAt: string | null | undefined,
  today: string,
  remindDaysBefore = 3,
): PantryExpiryInfo {
  if (!expiresAt) {
    return { status: 'none', daysLeft: null, label: '未设保质期' };
  }
  const daysLeft = diffLocalDays(today, expiresAt);
  if (daysLeft === null) {
    return { status: 'none', daysLeft: null, label: '未设保质期' };
  }
  if (daysLeft < 0) {
    return { status: 'expired', daysLeft, label: `已过期 ${Math.abs(daysLeft)} 天` };
  }
  if (daysLeft === 0) {
    return { status: 'expiring_soon', daysLeft: 0, label: '今天到期' };
  }
  const threshold = Math.max(0, Math.floor(remindDaysBefore));
  if (daysLeft <= threshold) {
    return { status: 'expiring_soon', daysLeft, label: `剩 ${daysLeft} 天` };
  }
  return { status: 'fresh', daysLeft, label: `剩 ${daysLeft} 天` };
}

const EXPIRY_ORDER: Record<PantryExpiryStatus, number> = {
  expired: 0,
  expiring_soon: 1,
  fresh: 2,
  none: 3,
};

export function sortPantryItems<
  T extends {
    name: string;
    stockStatus: PantryStockStatus | string;
    expiresAt?: string | null;
    remindDaysBefore?: number;
  },
>(items: T[], today: string): T[] {
  return [...items].sort((a, b) => {
    const aOut = a.stockStatus === 'out' ? 1 : 0;
    const bOut = b.stockStatus === 'out' ? 1 : 0;
    if (aOut !== bOut) return aOut - bOut;
    const aInfo = pantryExpiryInfo(a.expiresAt, today, a.remindDaysBefore ?? 3);
    const bInfo = pantryExpiryInfo(b.expiresAt, today, b.remindDaysBefore ?? 3);
    if (EXPIRY_ORDER[aInfo.status] !== EXPIRY_ORDER[bInfo.status]) {
      return EXPIRY_ORDER[aInfo.status] - EXPIRY_ORDER[bInfo.status];
    }
    if (aInfo.daysLeft !== null && bInfo.daysLeft !== null && aInfo.daysLeft !== bInfo.daysLeft) {
      return aInfo.daysLeft - bInfo.daysLeft;
    }
    return a.name.localeCompare(b.name, 'zh-Hans-CN');
  });
}

export function inferIngredientCategory(name: string): PantryCategory {
  const n = normalizeIngredientName(name);
  if (/生抽|老抽|盐|糖|油|醋|蚝油|料酒|胡椒|花椒|豆瓣|酱|淀粉|鸡精|味精|孜然|辣椒粉|五香|芝麻油|香油|耗油/.test(n)) {
    return '调料粮油';
  }
  if (/牛|猪|鸡|鸭|羊|蛋|排骨|五花|火腿|培根|肉/.test(n)) return '肉禽蛋';
  if (/虾|鱼|蟹|贝|蛤|鱿鱼|三文鱼|鳕鱼|海带|紫菜/.test(n)) return '海鲜';
  if (/奶|酸奶|芝士|黄油|奶油|奶酪/.test(n)) return '乳品';
  if (/米|面|粉|燕麦|面包|吐司|馒头|饺子|意面|挂面|年糕/.test(n)) return '主食';
  if (/苹果|香蕉|橙|柠檬|蓝莓|草莓|牛油果|葡萄|梨|西瓜|芒果|猕猴桃/.test(n)) return '水果';
  if (/番茄|土豆|白菜|青菜|生菜|菠菜|西兰花|花菜|黄瓜|胡萝卜|洋葱|葱|姜|蒜|芹菜|茄子|青椒|辣椒|菇|豆腐|豆芽|萝卜|冬瓜|南瓜|玉米|豌豆|荷兰豆|芦笋|秋葵|油麦菜|包菜/.test(n)) {
    return '蔬菜';
  }
  return '其他';
}

export interface DiffPlanInput {
  id: string;
  recipeId: string;
  plannedServings: number;
  status: string;
}

export interface DiffRecipeInput {
  id: string;
  servings?: number;
  ingredients?: RecipeIngredient[];
}

export interface DiffPantryInput {
  id: string;
  name: string;
  normalizedName?: string;
  trackingMode: string;
  quantity: number | null;
  unit: string;
  stockStatus: string;
  expiresAt?: string | null;
  remindDaysBefore?: number;
}

export interface ShoppingDiffItem {
  name: string;
  normalizedName: string;
  category: PantryCategory;
  quantity: number | null;
  unit: string;
  rawAmount: string;
  status: 'need_buy' | 'need_confirm' | 'in_stock';
  pantrySummary: string;
  sourcePlanIds: string[];
}

function formatQty(qty: number, unit: string): string {
  const clean = Number.isInteger(qty) ? String(qty) : String(round2(qty));
  return unit ? `${clean}${unit}` : clean;
}

export function buildShoppingDiff(
  plans: DiffPlanInput[],
  recipes: DiffRecipeInput[],
  pantryItems: DiffPantryInput[],
  today: string,
): ShoppingDiffItem[] {
  const recipeMap = new Map(recipes.map((r) => [r.id, r]));

  type DemandGroup = {
    name: string;
    normalizedName: string;
    category: PantryCategory;
    unitTotals: Map<string, number>;
    fuzzyNotes: string[];
    planIds: Set<string>;
  };

  const groups = new Map<string, DemandGroup>();

  for (const plan of plans) {
    if (plan.status !== 'planned' || !plan.recipeId) continue;
    const recipe = recipeMap.get(plan.recipeId);
    if (!recipe || !recipe.ingredients || recipe.ingredients.length === 0) continue;
    const baseServings = Math.max(recipe.servings || 1, 0.1);
    const scale = Math.max(plan.plannedServings || 1, 0.1) / baseServings;

    for (const ing of recipe.ingredients) {
      const displayName = ing.name.trim();
      const norm = normalizeIngredientName(displayName);
      if (!norm) continue;
      let group = groups.get(norm);
      if (!group) {
        group = {
          name: displayName,
          normalizedName: norm,
          category: ing.category ?? inferIngredientCategory(displayName),
          unitTotals: new Map<string, number>(),
          fuzzyNotes: [],
          planIds: new Set<string>(),
        };
        groups.set(norm, group);
      }
      group.planIds.add(plan.id);
      if (ing.quantity != null && Number.isFinite(ing.quantity) && ing.quantity > 0) {
        const unit = normalizeUnit(ing.unit || '');
        const needed = round2(ing.quantity * scale);
        group.unitTotals.set(unit, round2((group.unitTotals.get(unit) ?? 0) + needed));
      } else {
        const label = ing.note?.trim() || '适量';
        if (!group.fuzzyNotes.includes(label)) group.fuzzyNotes.push(label);
      }
    }
  }

  // Group pantry items by normalizedName
  const pantryByNorm = new Map<string, DiffPantryInput[]>();
  for (const item of pantryItems) {
    const norm = item.normalizedName || normalizeIngredientName(item.name);
    if (!norm) continue;
    const list = pantryByNorm.get(norm) ?? [];
    list.push(item);
    pantryByNorm.set(norm, list);
  }

  const results: ShoppingDiffItem[] = [];

  for (const group of groups.values()) {
    const unitEntries = [...group.unitTotals.entries()];
    const hasSingleQuantified = unitEntries.length === 1 && group.fuzzyNotes.length === 0;
    const neededQty = hasSingleQuantified ? unitEntries[0][1] : null;
    const neededUnit = hasSingleQuantified ? unitEntries[0][0] : '';

    const rawParts = [
      ...unitEntries.map(([u, q]) => formatQty(q, u)),
      ...group.fuzzyNotes,
    ];
    const demandText = rawParts.join(' + ') || '适量';
    const sourcePlanIds = [...group.planIds];

    const matchedPantry = pantryByNorm.get(group.normalizedName) ?? [];
    let hasExpiredPantry = false;
    let hasExpiringSoonPantry = false;
    const validPantry: DiffPantryInput[] = [];

    for (const p of matchedPantry) {
      if (p.stockStatus === 'out') continue;
      if (p.trackingMode === 'quantity' && (p.quantity ?? 0) <= 0) continue;
      const exp = pantryExpiryInfo(p.expiresAt, today, p.remindDaysBefore ?? 3);
      if (exp.status === 'expired') {
        hasExpiredPantry = true;
        continue;
      }
      if (exp.status === 'expiring_soon') {
        hasExpiringSoonPantry = true;
      }
      validPantry.push(p);
    }

    // 1. No usable inventory (none, out of stock, or expired)
    if (validPantry.length === 0) {
      results.push({
        name: group.name,
        normalizedName: group.normalizedName,
        category: group.category,
        quantity: neededQty,
        unit: neededUnit,
        rawAmount: demandText,
        status: 'need_buy',
        pantrySummary: hasExpiredPantry ? '家中已有但已过期，建议重新购买' : '',
        sourcePlanIds,
      });
      continue;
    }

    // 2. Status-mode pantry items (seasonings / staples)
    const statusItems = validPantry.filter((p) => p.trackingMode === 'status');
    if (statusItems.length > 0) {
      const hasPlenty = statusItems.some((p) => p.stockStatus === 'plenty');
      if (hasPlenty) {
        results.push({
          name: group.name,
          normalizedName: group.normalizedName,
          category: group.category,
          quantity: neededQty,
          unit: neededUnit,
          rawAmount: demandText,
          status: 'in_stock',
          pantrySummary: hasExpiringSoonPantry ? '家中常备充足（含临期优先使用）' : '家中常备充足',
          sourcePlanIds,
        });
      } else {
        results.push({
          name: group.name,
          normalizedName: group.normalizedName,
          category: group.category,
          quantity: neededQty,
          unit: neededUnit,
          rawAmount: demandText,
          status: 'need_confirm',
          pantrySummary: '家中偏少，确认是否补货',
          sourcePlanIds,
        });
      }
      continue;
    }

    // 3. Quantity-mode pantry items
    const qtyItems = validPantry.filter((p) => p.trackingMode === 'quantity');
    const pantryUnitMap = new Map<string, number>();
    for (const p of qtyItems) {
      const u = normalizeUnit(p.unit || '');
      pantryUnitMap.set(u, round2((pantryUnitMap.get(u) ?? 0) + (p.quantity ?? 0)));
    }
    const pantrySummaryText = [...pantryUnitMap.entries()].map(([u, q]) => formatQty(q, u)).join(' + ');

    if (hasSingleQuantified && neededQty !== null && pantryUnitMap.has(neededUnit)) {
      const available = pantryUnitMap.get(neededUnit) ?? 0;
      if (available >= neededQty) {
        results.push({
          name: group.name,
          normalizedName: group.normalizedName,
          category: group.category,
          quantity: neededQty,
          unit: neededUnit,
          rawAmount: demandText,
          status: 'in_stock',
          pantrySummary: `家中余 ${formatQty(available, neededUnit)}${hasExpiringSoonPantry ? '（含临期优先使用）' : ''}`,
          sourcePlanIds,
        });
      } else {
        const gap = round2(neededQty - available);
        results.push({
          name: group.name,
          normalizedName: group.normalizedName,
          category: group.category,
          quantity: gap,
          unit: neededUnit,
          rawAmount: formatQty(gap, neededUnit),
          status: 'need_buy',
          pantrySummary: `需 ${formatQty(neededQty, neededUnit)}，家中有 ${formatQty(available, neededUnit)}，补买 ${formatQty(gap, neededUnit)}`,
          sourcePlanIds,
        });
      }
      continue;
    }

    // Unit mismatch or fuzzy demand -> need_confirm
    results.push({
      name: group.name,
      normalizedName: group.normalizedName,
      category: group.category,
      quantity: neededQty,
      unit: neededUnit,
      rawAmount: demandText,
      status: 'need_confirm',
      pantrySummary: hasSingleQuantified
        ? `家中有 ${pantrySummaryText}（单位不同，请核对）`
        : `家中有 ${pantrySummaryText}（用量待核对）`,
      sourcePlanIds,
    });
  }

  const statusOrder = { need_buy: 0, need_confirm: 1, in_stock: 2 };
  return results.sort((a, b) => {
    if (statusOrder[a.status] !== statusOrder[b.status]) return statusOrder[a.status] - statusOrder[b.status];
    if (a.category !== b.category) return a.category.localeCompare(b.category, 'zh-Hans-CN');
    return a.name.localeCompare(b.name, 'zh-Hans-CN');
  });
}
