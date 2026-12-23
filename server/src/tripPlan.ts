import { migrateLegacyCategory } from '../../shared/wardrobe.js';

export type WardrobePick = {
  id: string;
  name: string;
  category: string;
  season: string;
  occasion: string;
};

export type MealPick = {
  slot: string;
  name: string;
  time: string;
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
};

const COLD_CITIES = ['哈尔滨', '长春', '沈阳'];
const HOT_CITIES = ['广州', '深圳', '三亚', '海口'];

export function destinationOf(title: string, details: string[]) {
  const known = ['北京', '上海', '杭州', '广州', '深圳', '成都', '哈尔滨', '长春', '沈阳', '三亚', '海口'];
  const text = [title, ...details].join(' ');
  return known.find((city) => text.includes(city)) ?? '';
}

export function pickTravelOutfit(items: WardrobePick[], destination: string, weatherLabel: string, weatherOn: boolean) {
  const temp = weatherOn ? Number(weatherLabel.match(/-?\d+/)?.[0]) : null;
  const rainy = weatherOn && /雨/.test(weatherLabel);
  const cold = weatherOn && (rainy || COLD_CITIES.some((city) => destination.includes(city)) || (temp !== null && temp <= 16));
  const hot = weatherOn && !rainy && (HOT_CITIES.some((city) => destination.includes(city)) || (temp !== null && temp >= 28));
  const top = find(items, '上衣', ['通勤', '外出']) ?? find(items, '上衣');
  const bottom = find(items, '裤装') ?? (!cold ? find(items, '半身裙') : undefined);
  const shoes = find(items, '鞋', cold || !hot ? ['通勤', '外出'] : ['运动', '日常', '通勤']) ?? find(items, '鞋');
  const coat = cold ? find(items, '外套') : undefined;
  const dress = !top || !bottom ? find(items, '连衣裙') : undefined;
  const picked = unique(dress ? [coat, dress, shoes] : [coat, top, bottom, shoes]);
  const place = destination || '这次出行';
  const reason = weatherOn
    ? `${place}，${weatherLabel}，从当前衣橱按目的地和天气选了这几件。`
    : `${place}，没拿到天气，按通勤场合从当前衣橱里选。`;
  return {
    title: picked.length > 0 ? picked.map((item) => item.name).join(' · ') : '衣橱里还没有能配的单品',
    reason,
    itemIds: picked.map((item) => item.id),
  };
}

export function suggestTripMeal(recipes: Array<Omit<MealPick, 'time'> & { time?: string }>, eaten: string[]): MealPick {
  const owned = new Set(eaten);
  const fresh = recipes.filter((recipe) => !owned.has(recipe.name));
  const pool = fresh.length > 0 ? fresh : recipes;
  const light = pool.filter((recipe) => recipe.kcal <= 550);
  const picked = light.find((recipe) => recipe.slot === '午餐')
    ?? light.slice().sort((a, b) => b.protein - a.protein)[0]
    ?? pool[0];
  return { ...picked, time: picked.time || '12:30' };
}

export function mealReason(meal: MealPick, destination: string) {
  const place = destination || '途中';
  return `${place}可以吃「${meal.name}」，确认后记进今天的${meal.slot}。`;
}

function find(items: WardrobePick[], category: string, occasions?: string[]) {
  const rows = items.filter((item) => migrateLegacyCategory(item.category, item.name) === category);
  if (!occasions) return rows[0];
  return rows.find((item) => occasions.includes(item.occasion)) ?? rows[0];
}

function unique(items: Array<WardrobePick | undefined>) {
  const seen = new Set<string>();
  return items.filter((item): item is WardrobePick => {
    if (!item || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

import { localDate, isLocalDate } from './localDate.js';
import type { Forecast } from '../../shared/weather.js';

export function tripDays(start: string, end: string) {
  if (!isLocalDate(start) || !isLocalDate(end) || start > end) return [];
  const cursor = new Date(start + 'T12:00:00');
  const days: string[] = [];
  while (days.length < 366) {
    const date = localDate(cursor);
    days.push(date);
    if (date === end) return days;
    cursor.setDate(cursor.getDate() + 1);
  }
  return [];
}

export function travelLooks(days: string[], city: string, forecast: Forecast['daily'],
  items: (WardrobePick & { tempMin?: number | null; tempMax?: number | null })[], context: string) {
  const formal = /出差|差旅|会议|商务/.test(context);
  return days.map(date => {
    // Anchor rotation to the day so shifting the start leaves overlapping dates intact.
    const index = Math.floor(Date.parse(date + 'T12:00:00Z') / 86400000) + 1000000;
    const day = forecast.find(d => d.date === date);
    const rain = day && (/雨/.test(day.condition) || Number(day.precipitation) > 0);
    const label = day ? day.low + '–' + day.high + '°C ' + day.condition + (rain ? ' · 注意防雨' : '') : '待临近更新';
    const score = (item: typeof items[number]) =>
      (rain && /防水|雨衣|雨靴/.test(item.name) ? 6 : 0) +
      ((formal ? /通勤|正式/ : /休闲|日常|运动/).test(item.occasion) ? 2 : 0) +
      (day && (day.low <= 12 ? /冬/.test(item.season) : day.high >= 28 && /夏/.test(item.season)) ? 3 : 0);
    const pool = items.filter(item => !day || ((item.tempMin ?? -100) <= day.high && (item.tempMax ?? 100) >= day.low))
      .sort((a,b) => score(b) - score(a) || a.id.localeCompare(b.id));
    const pick = (category: string, rotate = false) => {
      const matches = pool.filter(i => migrateLegacyCategory(i.category, i.name) === category);
      const equal = matches.filter(i => score(i) === score(matches[0]));
      return equal.length ? equal[rotate ? index % equal.length : 0] : undefined;
    };
    const top = pick('上衣', true), bottom = pick('裤装') ?? pick('半身裙');
    const dress = (!top || !bottom) && pick('连衣裙', true);
    const coat = day && (day.low <= 16 || rain) ? pick('外套') : undefined;
    const selected = unique([coat, ...(dress ? [dress] : [top,bottom]), pick('鞋')]);
    return { date, weatherSummary: city + ' · ' + label, title: selected.map(i => i.name).join(' · '),
      itemIds: selected.map(i => i.id) };
  });
}
