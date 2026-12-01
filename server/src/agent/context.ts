import type { PrismaClient } from '@prisma/client';
import { localDate } from '../localDate.js';
import { readJson } from '../ids.js';
import { readSnapshot } from '../snapshot.js';

export async function buildContext(db: PrismaClient) {
  const snap = await readSnapshot(db);
  const today = localDate();
  const meals = snap.meals.filter((meal) => meal.date === today);
  const protein = meals.reduce((sum, meal) => sum + meal.protein, 0);
  const kcal = meals.reduce((sum, meal) => sum + meal.kcal, 0);
  const upcoming = snap.trips.find((trip) => trip.status === '即将开始') ?? snap.trips[0];
  const packing = upcoming?.packing ?? [];
  const openAlerts = snap.alerts.filter((alert) => !alert.handled);
  return {
    date: today,
    weatherOn: snap.weatherOn,
    weatherLabel: snap.weatherLabel,
    weatherCity: snap.weatherCity,
    items: snap.items.map((item) => ({ id: item.id, name: item.name, category: item.category, color: item.color, occasion: item.occasion, wears: item.wears })),
    meals: meals.map((meal) => ({ slot: meal.slot, name: meal.name, kcal: meal.kcal, protein: meal.protein })),
    recipes: [...snap.recipes]
      .sort((a, b) => b.protein - a.protein)
      .slice(0, 5)
      .map((recipe) => ({ name: recipe.name, kcal: recipe.kcal, protein: recipe.protein })),
    kcal,
    protein,
    proteinGap: Math.max(0, snap.targets.protein - protein),
    alerts: openAlerts.slice(0, 5).map((alert) => ({ id: alert.id, title: alert.title })),
    trip: upcoming
      ? { id: upcoming.id, title: upcoming.title, missing: packing.filter((item) => !item.done).map((item) => item.text) }
      : null,
    spend: snap.spending.byTag,
    budgetLeft: snap.budgets.total - snap.spending.monthTotal,
  };
}

export function contextText(summary: Awaited<ReturnType<typeof buildContext>>) {
  const weather = summary.weatherOn
    ? `${summary.weatherCity || '本地'} ${summary.weatherLabel}`
    : '未开启天气，穿搭按通勤场合';
  const eaten = summary.meals.length > 0
    ? `${summary.meals.map((meal) => `${meal.slot}${meal.name} ${meal.kcal}kcal/${meal.protein}g`).join('；')}；合计 ${summary.kcal}kcal，蛋白质缺口 ${summary.proteinGap}g`
    : `今天还没记录饮食，蛋白质缺口 ${summary.proteinGap}g`;
  return [
    `天气：${weather}`,
    `衣橱：${summary.items.map((item) => `${item.id} ${item.name}/${item.color}/${item.occasion}/穿过${item.wears}`).join('；') || '空'}`,
    `今日饮食：${eaten}`,
    `食谱：${summary.recipes.map((recipe) => `${recipe.name} ${recipe.kcal}kcal/${recipe.protein}g`).join('；') || '无'}`,
    `未处理提醒：${summary.alerts.map((alert) => `${alert.id} ${alert.title}`).join('；') || '无'}`,
    `即将出行：${summary.trip ? `${summary.trip.id} ${summary.trip.title}，未勾 ${summary.trip.missing.join('、') || '无'}` : '无'}`,
    `本月支出 ${JSON.stringify(summary.spend)}，预算剩余 ${summary.budgetLeft}`,
  ].join('\n');
}

export { readJson };
