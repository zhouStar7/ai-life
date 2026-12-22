import { categoryOf, type WardrobeCategory } from '../../shared/wardrobe.js';
import { centsToYuan, yuanToCents } from './money.js';
export {
  adviseOutfitRules,
  isValidOutfitCombination,
  planOutfit,
  planOutfits,
  similarItems,
  type AdviceScore,
  type AdviceVerdict,
  type ClosetItem,
  type OutfitAdvice,
  type OutfitCandidate,
  type OutfitPlanResult,
  type OutfitSwapSuggestion,
  type PlanOutfitsOptions,
} from '../../shared/wardrobe.js';

export type ClothingDraft = {
  name: string;
  category: WardrobeCategory;
  season: string;
  color: string;
  occasion: string;
  price?: number;
};

const COLORS = ['藏青色', '藏青', '深蓝色', '深蓝', '米白色', '米色', '白色', '黑色', '灰色', '红色', '蓝色', '绿色', '棕色', '粉色', '卡其', '碎花'];
const STYLES = ['通勤', '休闲', '正式', '运动', '约会'];
const SEASONS = ['春夏', '秋冬', '春秋', '四季', '夏', '冬', '春', '秋'];

export function blankDraft(): ClothingDraft {
  return { name: '', category: '上衣', season: '四季', color: '', occasion: '通勤' };
}

export function draftsFromOrder(text: string): ClothingDraft[] {
  return text
    .split(/\n+/)
    .map((line) => draftFromLine(line.trim()))
    .filter((item): item is ClothingDraft => item !== null);
}

function draftFromLine(line: string): ClothingDraft | null {
  const pricePattern = /[¥￥]\s*([+-]?\d[\d,]*(?:\.\d+)?)/g;
  const prices = [...line.matchAll(pricePattern)];
  const amount = prices.length === 1 ? prices[0][1] : '';
  const cents = /^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(amount) ? yuanToCents(amount.replaceAll(',', '')) : null;
  const cleaned = line
    .replace(/^(商品名称|商品|名称)\s*[:：]\s*/, '')
    .replace(pricePattern, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || /^(订单|合计|实付|运费|店铺|快递)/.test(cleaned)) return null;
  const category = categoryOf(cleaned);
  if (!category) return null;
  return {
    name: cleaned.slice(0, 40),
    ...(cents === null ? {} : { price: centsToYuan(cents) }),
    category,
    color: COLORS.find((color) => cleaned.includes(color)) ?? '',
    occasion: STYLES.find((style) => cleaned.includes(style)) ?? '通勤',
    season: SEASONS.find((season) => cleaned.includes(season)) ?? '四季',
  };
}
