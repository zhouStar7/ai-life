import type { PrismaClient } from '@prisma/client';
import { computeRoomEnvironments, isControllableDomain } from '../../../shared/home.js';
import { localDate } from '../localDate.js';
import { readJson } from '../ids.js';
import { readSnapshot } from '../snapshot.js';

export async function buildContext(db: PrismaClient) {
  const snap = await readSnapshot(db);
  const today = localDate();
  const meals = snap.meals.filter((meal) => meal.date === today);
  const protein = meals.reduce((sum, meal) => sum + meal.protein, 0);
  const kcal = meals.reduce((sum, meal) => sum + meal.kcal, 0);
  const upcoming = snap.trips.find((trip) => trip.status === '即将开始' || trip.status === '进行中') ?? snap.trips[0];
  const packing = upcoming?.packing ?? [];
  const openAlerts = snap.alerts.filter((alert) => !alert.handled);
  const entities = snap.home.entities ?? [];
  const areas = snap.home.areas ?? [];
  const roomEnvs = computeRoomEnvironments(entities, areas);
  const activeDevices = entities
    .filter((e) => isControllableDomain(e.domain) && e.isPrimary && e.visibility !== 'hide' && !e.offline && e.on)
    .slice(0, 12)
    .map((e) => ({ id: e.id, name: e.name, room: e.room, domain: e.domain, displayState: e.displayState }));
  const controllableSample = entities
    .filter((e) => isControllableDomain(e.domain) && e.isPrimary && e.visibility !== 'hide' && !e.offline)
    .slice(0, 18)
    .map((e) => ({ id: e.id, name: e.name, room: e.room, domain: e.domain, on: e.on, displayState: e.displayState }));
  const pantryStock = snap.pantryItems
    .filter((p) => p.stockStatus !== 'out')
    .slice(0, 10)
    .map((p) => ({ name: p.name, storage: p.storage, expiresAt: p.expiresAt }));

  return {
    date: today,
    weatherOn: snap.weatherOn,
    weatherLabel: snap.weatherLabel,
    weatherCity: snap.weatherCity,
    outfitPlans: snap.outfitPlans.filter(plan => plan.date === today).map(({ title, itemIds }) => ({ title, itemIds })),
    items: snap.items.map((item) => ({ id: item.id, name: item.name, category: item.category, color: item.color, occasion: item.occasion, wears: item.wears })),
    meals: meals.map((meal) => ({ slot: meal.slot, name: meal.name, kcal: meal.kcal, protein: meal.protein })),
    recipes: [...snap.recipes]
      .sort((a, b) => b.protein - a.protein)
      .slice(0, 5)
      .map((recipe) => ({ name: recipe.name, kcal: recipe.kcal, protein: recipe.protein })),
    pantry: pantryStock,
    kcal,
    protein,
    proteinGap: snap.targets ? Math.max(0, snap.targets.protein - protein) : 0,
    homeConnected: snap.home.connected,
    roomEnvs: roomEnvs.slice(0, 8),
    activeDevices,
    controllableDevices: controllableSample,
    scenes: snap.home.sceneCatalog.slice(0, 8),
    scripts: (snap.home.scriptCatalog ?? []).slice(0, 8),
    alerts: openAlerts.slice(0, 5).map((alert) => ({ id: alert.id, title: alert.title })),
    trip: upcoming
      ? { id: upcoming.id, title: upcoming.title, missing: packing.filter((item) => !item.done).map((item) => item.text) }
      : null,
    spend: snap.spending.byTag,
    budgetLeft: snap.budgets ? snap.budgets.total - snap.spending.monthTotal : 0,
  };
}

export function contextText(summary: Awaited<ReturnType<typeof buildContext>>) {
  const weather = summary.weatherOn
    ? `${summary.weatherCity || '本地'} ${summary.weatherLabel}`
    : '未开启天气，穿搭按通勤场合';
  const eaten = summary.meals.length > 0
    ? `${summary.meals.map((meal) => `${meal.slot}${meal.name} ${meal.kcal}kcal/${meal.protein}g`).join('；')}；合计 ${summary.kcal}kcal，蛋白质缺口 ${summary.proteinGap}g`
    : `今天还没记录饮食，蛋白质缺口 ${summary.proteinGap}g`;
  const envText = summary.roomEnvs.length > 0
    ? summary.roomEnvs.map((r) => [
      r.room,
      r.temperature !== undefined ? `${r.temperature}°C` : '',
      r.humidity !== undefined ? `${r.humidity}%` : '',
      r.occupied ? '有人' : '',
      r.openDoors > 0 ? `${r.openDoors}门窗开` : '',
    ].filter(Boolean).join(' ')).join('；')
    : '无实时环境传感器';
  const devText = summary.controllableDevices.length > 0
    ? summary.controllableDevices.map((d) => `${d.id} ${d.room}${d.name}(${d.displayState})`).join('；')
    : '无已连接可控设备';
  const pantryText = summary.pantry.length > 0
    ? summary.pantry.map((p) => `${p.name}(${p.storage}${p.expiresAt ? ` 到期${p.expiresAt}` : ''})`).join('、')
    : '空';
  return [
    `天气：${weather}`,
    `衣橱：${summary.items.map((item) => `${item.id} ${item.name}/${item.color}/${item.occasion}/确认实穿${item.wears}次`).join('；') || '空'}`,
    `今日穿搭计划（未计入实穿）：${summary.outfitPlans.map(plan => `${plan.title} [${plan.itemIds.join(',')}]`).join('；') || '暂无'}`,
    `今日饮食：${eaten}`,
    `冰箱库存：${pantryText}`,
    `食谱：${summary.recipes.map((recipe) => `${recipe.name} ${recipe.kcal}kcal/${recipe.protein}g`).join('；') || '无'}`,
    `室内环境：${envText}`,
    `家居设备：${devText}`,
    `可用脚本：${summary.scripts.map((s) => `${s.id} ${s.name}`).join('；') || '无'}`,
    `未处理提醒：${summary.alerts.map((alert) => `${alert.id} ${alert.title}`).join('；') || '无'}`,
    `即将出行：${summary.trip ? `${summary.trip.id} ${summary.trip.title}，未勾 ${summary.trip.missing.join('、') || '无'}` : '无'}`,
    `本月支出 ${JSON.stringify(summary.spend)}，预算剩余 ${summary.budgetLeft}`,
  ].join('\n');
}

export { readJson };
