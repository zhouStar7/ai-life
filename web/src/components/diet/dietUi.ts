import type { MealSlot } from '../../types';

export const RECIPE_PLATFORM_LABELS: Record<string, string> = {
  xiaohongshu: '小红书',
  bilibili: 'B站',
  xiachufang: '下厨房',
  web: '网页',
  manual: '自建',
};

export function slotToneClass(slot: MealSlot): string {
  switch (slot) {
    case '早餐':
      return 'tone-breakfast';
    case '午餐':
      return 'tone-lunch';
    case '晚餐':
      return 'tone-dinner';
    case '加餐':
      return 'tone-snack';
  }
}
