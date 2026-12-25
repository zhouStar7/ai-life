import { weatherSettings } from './adapters/weather.js';
import type { PrismaClient } from '@prisma/client';
import { DEFAULT_HA_BASE } from './adapters/home-assistant.js';
import { isVisiblePrimaryDevice, toHomeEntityView } from './homeBridge.js';
import { readSceneBook } from './homeLink.js';
import { readJson } from './ids.js';
import { defaultSpendingMonth, spendingSummary } from '../../shared/spending.js';
import { localDate } from './localDate.js';
import { centsToYuan, expenseToYuan } from './money.js';
import { listPlans, listWearLogs } from './wardrobeRecords.js';
import { coverUrl, mealPhotoUrl, outfitPhotoUrl, recipeCoverUrl } from './photos.js';
import { currentMemberId } from './requestContext.js';
import { tripStatus } from '../../shared/trips.js';
import type { MealFoodItem, RecipeIngredient } from '../../shared/diet.js';

export async function readSnapshot(db: PrismaClient, selectedMonth = defaultSpendingMonth(localDate(), process.env.AI_LIFE_MODE === 'demo')) {
  const owner = { memberId: currentMemberId() };
  const state = await db.memberState.findUniqueOrThrow({ where: owner });
  const wardrobeEnabled = Boolean(state.moduleMask & 1);
  const diet = Boolean(state.moduleMask & 2);
  const home = Boolean(state.moduleMask & 4);
  const travel = Boolean(state.moduleMask & 8);
  const spending = Boolean(state.moduleMask & 16);
  const [calendarEntries, items, outfits, outfitPlans, wearLogs, meals, recipes, mealPlans, pantryItems, shoppingItems, target, devices, homeAreas, homePreferences, alerts, trips, expenses, budget, notice, session, profile, packingTemplates] = await Promise.all([
    wardrobeEnabled ? db.calendarEntry.findMany({ where: owner, select: { date: true, occasion: true, note: true } }) : [],
    wardrobeEnabled ? db.wardrobeItem.findMany({ where: owner, orderBy: { createdAt: 'desc' } }) : [],
    wardrobeEnabled ? db.outfit.findMany({ where: owner, orderBy: [{ date: 'desc' }, { id: 'desc' }] }) : [],
    wardrobeEnabled ? listPlans(db) : [],
    wardrobeEnabled ? listWearLogs(db) : [],
    diet ? db.meal.findMany({ where: owner }) : [],
    diet ? db.recipe.findMany({ where: owner }) : [],
    diet ? db.mealPlan.findMany({ where: owner, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }) : [],
    diet ? db.pantryItem.findMany({ where: owner, orderBy: { updatedAt: 'desc' } }) : [],
    diet ? db.shoppingItem.findMany({ where: owner, orderBy: { createdAt: 'desc' } }) : [],
    diet ? db.nutritionTarget.findUniqueOrThrow({ where: owner }) : null,
    home ? db.device.findMany() : [],
    home ? db.homeArea.findMany({ orderBy: { sortOrder: 'asc' } }) : [],
    home ? db.homeEntityPreference.findMany() : [],
    home ? db.alert.findMany() : [],
    travel ? db.trip.findMany({ where: owner }) : [],
    spending ? db.expense.findMany({ where: owner, orderBy: { date: 'desc' } }) : [],
    spending ? db.budget.findUniqueOrThrow({ where: owner }) : null,
    db.notice.findUniqueOrThrow({ where: owner }),
    db.sessionState.findUniqueOrThrow({ where: { id: 'local' } }),
    db.profile.findUniqueOrThrow({ where: { id: 'local' } }),
    travel ? db.packingTemplate.findMany({ where: owner, orderBy: { name: 'asc' } }) : [],
  ]);

  const liveHome = home && session.haConnected && Boolean(profile.haToken);
  const haConfigured = Boolean(profile.haToken);
  const sourceDevices = haConfigured
    ? devices.filter((device) => device.source === 'ha')
    : devices.filter((device) => device.source !== 'ha');
  const prefById = new Map(homePreferences.map((pref) => [pref.entityId, pref]));
  const homeEntities = sourceDevices.map((device) => toHomeEntityView(device, prefById.get(device.id)));
  const visibleDevices = haConfigured
    ? homeEntities.filter(isVisiblePrimaryDevice)
    : homeEntities;
  const sceneBook = readSceneBook(home ? session.haScenes : '{}');

  const wardrobe = items.map(({ memberId: _memberId, cover, originalCover, priceCents, ...item }) => ({
    ...item, standardized: cover.startsWith('media:wardrobe-cutout/'), cover: coverUrl(item.id, cover), originalCover: coverUrl(item.id, originalCover, true),
    price: priceCents === null ? null : centsToYuan(priceCents),
  }));
  const today = localDate();
  const hasTodayPlan = outfitPlans.some(plan => plan.date === today);
  return {
    items: wardrobe.filter(item => item.status !== 'archived'),
    archivedItems: wardrobe.filter(item => item.status === 'archived'),
    outfitPlans,
    calendarEntries,
    wearLogs,
    outfits: outfits.map(({ memberId: _memberId, itemIds, photo, ...outfit }) => ({
      ...outfit,
      itemIds: readJson<string[]>(itemIds, []),
      photo: outfitPhotoUrl(outfit.id, photo),
    })),
    meals: meals.map(({ memberId: _memberId, photo, itemsJson, ...meal }) => ({
      ...meal,
      photo: mealPhotoUrl(meal.id, photo),
      items: readJson<MealFoodItem[]>(itemsJson, []),
    })),
    recipes: recipes.map(({ memberId: _memberId, tags, ingredientsJson, stepsJson, cover, ...recipe }) => ({
      ...recipe,
      tags: readJson<string[]>(tags, []),
      ingredients: readJson<RecipeIngredient[]>(ingredientsJson, []),
      steps: readJson<string[]>(stepsJson, []),
      cover: recipeCoverUrl(recipe.id, cover),
    })),
    mealPlans: mealPlans.map(({ memberId: _memberId, createdAt, ...plan }) => ({
      ...plan,
      createdAt: createdAt.toISOString(),
    })),
    pantryItems: pantryItems.map(({ memberId: _memberId, updatedAt, ...item }) => ({
      ...item,
      updatedAt: updatedAt.toISOString(),
    })),
    shoppingItems: shoppingItems.map(({ memberId: _memberId, sourcePlanIds, createdAt, ...item }) => ({
      ...item,
      sourcePlanIds: readJson<string[]>(sourcePlanIds, []),
      createdAt: createdAt.toISOString(),
    })),
    moduleMask: state.moduleMask,
    ...(target && { targets: { kcal: target.kcal, protein: target.protein, carb: target.carb, fat: target.fat } }),
    devices: visibleDevices.map((device) => ({
      id: device.id,
      name: device.name,
      room: device.room,
      kind: device.kind,
      on: device.on,
      paramLabel: device.paramLabel ?? undefined,
      paramValue: device.paramValue ?? undefined,
      offline: device.offline || undefined,
    })),
    alerts,
    trips: trips.map(({ memberId: _memberId, ...trip }) => ({
      ...trip,
      status: tripStatus(trip, localDate()),
      tickets: readJson(trip.tickets, []),
      timeline: readJson(trip.timeline, []),
      packing: readJson<{ id: string; text: string; done: boolean }[]>(trip.packing, []),
    })),
    expenses: expenses.map(expenseToYuan),
    packingTemplates: packingTemplates.map((template) => ({
      id: template.id,
      name: template.name,
      items: readJson<string[]>(template.items, []),
    })),
    ...(budget && { budgets: { total: centsToYuan(budget.totalCents), 衣: centsToYuan(budget.clothCents), 食: centsToYuan(budget.foodCents), 住: centsToYuan(budget.homeCents), 行: centsToYuan(budget.tripCents) } }),
    notices: { outfit: notice.outfit, budget: notice.budget, device: notice.device },
    suggestionIndex: state.suggestionIndex,
    weatherSettings: weatherSettings(profile),
    weatherOn: session.weatherOn,
    weatherLabel: session.weatherLabel,
    weatherCity: session.weatherCity,
    weatherSource: session.weatherSource,
    weatherUpdatedAt: session.weatherUpdatedAt,
    outfitAdopted: hasTodayPlan,
    activeOutfitId: state.activeOutfitId,
    activeScene: session.activeScene,
    activeTripId: state.activeTripId,
    adoptedTips: readJson<string[]>(state.adoptedTips, []),
    imageModel: {
      configured: Boolean(profile.imageModelName && (profile.imageModelUseSameEndpoint ? profile.modelBase : profile.imageModelBase)),
      useSameEndpoint: profile.imageModelUseSameEndpoint,
      baseUrl: profile.imageModelBase,
      model: profile.imageModelName,
    },
    model: {
      configured: Boolean(profile.modelBase),
      baseUrl: profile.modelBase,
      model: profile.modelName,
    },
    home: {
      configured: haConfigured,
      baseUrl: profile.haBase || DEFAULT_HA_BASE,
      connected: liveHome,
      realtimeConnected: session.haRealtimeConnected && liveHome,
      syncedAt: session.haSyncedAt,
      lastError: session.haLastError,
      sceneCatalog: sceneBook.catalog,
      scriptCatalog: sceneBook.scripts,
      sceneBindings: sceneBook.bindings,
      areas: homeAreas,
      entities: homeEntities,
    },
    spending: spendingSummary(expenses, selectedMonth, (row) => row.amountCents),
  };
}

export type Snapshot = Awaited<ReturnType<typeof readSnapshot>>;
