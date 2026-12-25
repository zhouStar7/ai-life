import { wardrobePatch } from './wardrobePatch';
import type { WeatherDraft, WeatherReport, WeatherSettings } from '../../shared/weather';
import { useModules } from './modules';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createContext, useContext } from 'react';
import { api, ApiError, errorDetail, mutationKey } from './api/client';
import { loadSnapshot, saveSnapshot } from './api/snapshot';
import { defaultOccasion, normalizeCloset, resolveModelLook, samePieces, wearCounts } from '../../shared/wardrobe';
import { localDate, useLocalDate } from './localDate';
import { estimateMeal as estimateMealText, pickRecipe, type MealDraft } from './dietPlan';
import { HomeConfirmation, type HomePreview, type HomeResult } from './components/HomeConfirmation';
import { uid } from './format';
import { adviseOutfitRules, planOutfit, planOutfits } from './wardrobePlan';
import { localOrderPreview, type ImportPreview } from './wardrobeImport';
import { buildShoppingDiff, inferIngredientCategory, normalizeIngredientName, normalizeUnit } from '../../shared/diet';
import type { TaobaoProduct } from '../../shared/taobaoImport';
import {
  SEED_ALERTS,
  SEED_BUDGETS,
  SEED_DEVICES,
  SEED_EXPENSES,
  SEED_ITEMS,
  SEED_MEALS,
  SEED_NOTICES,
  SEED_OUTFITS,
  SEED_RECIPES,
  SEED_TARGETS,
  SEED_TRIPS,
} from './seed';
import type {
  Budgets,
  Device,
  BillDraft,
  BillImportReceipt,
  ClothingDraft,
  Expense,
  HomeAlert,
  HomeAreaView,
  HomeControlLogView,
  HomeEntityView,
  HomeLink,
  PreferenceSafety,
  PreferenceVisibility,
  ItineraryDraft,
  Meal,
  MealPlan,
  NoticePrefs,
  NutritionTarget,
  PackingTemplate,
  PantryItem,
  PhotoMealDraft,
  PhotoMealResult,
  Outfit,
  OutfitAdvice,
  OutfitCandidate,
  OutfitPlan,
  PlanOutfitsOptions,
  WearLog,
  Recipe,
  RecipeImportPreview,
  RecipeIngredient,
  SceneName,
  ShoppingItem,
  Toast,
  Trip,
  TripChain,
  WardrobeItem,
} from './types';

type Source = 'loading' | 'api' | 'cached' | 'offline' | 'demo';

const emptyImageModel = { configured: false, baseUrl: '', model: '', useSameEndpoint: true };
const defaultWeather: WeatherSettings = { configured: false, apiHost: '', provider: 'open-meteo' };
export type ModelConnection = { baseUrl: string; model: string; apiKey: string };
export type ModelSettingsDraft = ModelConnection & { imageModel: ModelConnection & { useSameEndpoint: boolean } };

export interface OutfitSuggestionsPayload {
  options: OutfitCandidate[];
  missingSlots: string[];
  note: string;
  source: 'rules' | 'model';
  weatherOn: boolean;
  weatherLabel: string;
  prompt: string;
  anchorItemId: string | null;
  excludeItemIds: string[];
}

type CalendarEntry = { date: string; note: string; occasion: string };
interface StoreValue {
  calendarEntries: CalendarEntry[];
  occasionFor: (date: string) => string;
  saveEntry: (entry: CalendarEntry) => Promise<boolean>;
  source: Source;
  offlineViewer: boolean;
  cacheMemberId: string | null;
  cacheSession?: string;
  demoMode: boolean;
  saving: boolean;
  writeMessage: string;
  reconnect: () => Promise<boolean>;
  refreshWeather: (city: string) => Promise<WeatherReport | undefined>;
  setWeather: (input: WeatherDraft) => Promise<boolean>;
  items: WardrobeItem[];
  outfits: Outfit[];
  archivedItems: WardrobeItem[];
  outfitPlans: OutfitPlan[];
  wearLogs: WearLog[];
  suggestionIndex: number;
  weatherOn: boolean;
  outfitAdopted: boolean;
  activeOutfitId: string | null;
  meals: Meal[];
  recipes: Recipe[];
  mealPlans: MealPlan[];
  pantryItems: PantryItem[];
  shoppingItems: ShoppingItem[];
  targets: NutritionTarget;
  devices: Device[];
  alerts: HomeAlert[];
  activeScene: SceneName | null;
  trips: Trip[];
  activeTripId: string;
  expenses: Expense[];
  budgets: Budgets;
  notices: NoticePrefs;
  adoptedTips: string[];
  toasts: Toast[];
  saveWish: (draft: ClothingDraft) => Promise<boolean>;
  finishWish: (id: string, buy: boolean) => Promise<boolean>;
  addItem: (input: Omit<WardrobeItem, 'id' | 'wears' | 'createdAt'>) => Promise<boolean>;
  createWearItem: (input: ClothingDraft) => Promise<string | undefined>;
  addItems: (inputs: ClothingDraft[]) => Promise<boolean>;
  recognizeClothing: (image: string) => Promise<ClothingDraft | 'manual' | null>;
  draftFromOrder: (input: string | TaobaoProduct[], useModel?: boolean) => Promise<ImportPreview>;
  updateItem: (previous: WardrobeItem, item: WardrobeItem) => Promise<boolean>;
  restoreItem: (id: string) => Promise<boolean>;
  savePlan: (plan: Omit<OutfitPlan, 'id'> & { originalIds?: string[] }, id?: string) => Promise<boolean>;
  saveWear: (log: Omit<WearLog, 'id'>, id?: string) => Promise<boolean>;
  removeRecord: (kind: 'plan' | 'wear', id: string) => Promise<boolean>;
  removeItem: (id: string, force?: boolean) => Promise<boolean>;
  addOutfit: (input: { occasion?: string; layoutJson?: string; name: string; itemIds: string[]; date: string; photo?: string; note?: string; favorite?: boolean; allowDuplicate?: boolean }) => Promise<boolean>;
  updateOutfit: (id: string, patch: Partial<Pick<Outfit, 'layoutJson' | 'name' | 'itemIds' | 'date' | 'photo' | 'note' | 'favorite'>>) => Promise<boolean>;
  removeOutfit: (id: string) => Promise<boolean>;
  toggleFavorite: (id: string) => Promise<boolean>;
  applyOutfit: (id: string, date?: string) => Promise<boolean>;
  saveSuggestion: () => Promise<boolean>;
  adoptOutfitSuggestion: () => Promise<boolean>;
  refreshSuggestion: () => Promise<boolean>;
  fetchOutfitSuggestions: (options?: PlanOutfitsOptions & { avoidSets?: string[][] }) => Promise<OutfitSuggestionsPayload>;
  adviseOutfit: (input: { weatherLabel?: string; itemIds: string[]; prompt?: string; occasion?: string; excludeItemIds?: string[]; anchorItemId?: string }) => Promise<OutfitAdvice>;
  toggleWeather: () => Promise<boolean>;
  addMeal: (input: Omit<Meal, 'id'> & { expense?: { amount: number; merchant?: string; subCategory?: string; note?: string } }, shortcutDraftId?: string) => Promise<boolean>;
  estimateMeal: (text: string) => Promise<MealDraft | null>;
  recognizeMealPhoto: (image: string, note?: string) => Promise<PhotoMealResult>;
  updateMeal: (meal: Meal) => Promise<boolean>;
  removeMeal: (id: string) => Promise<boolean>;
  addRecipe: (input: Omit<Recipe, 'id'>) => Promise<boolean>;
  previewRecipeImport: (input: { urlOrText?: string; text?: string; images?: string[] }) => Promise<RecipeImportPreview>;
  updateRecipe: (id: string, patch: Partial<Omit<Recipe, 'id'>>) => Promise<boolean>;
  removeRecipe: (id: string) => Promise<boolean>;
  kitchen: (id: string, action: 'save' | 'plan' | 'shop' | 'finish', date: string, servings: number, deduct?: boolean) => Promise<boolean>;
  applyRecipe: (id: string, date?: string, servings?: number) => Promise<boolean>;
  addMealPlan: (input: { date: string; slot: Meal['slot']; recipeId?: string; title?: string; plannedServings?: number; note?: string }) => Promise<boolean>;
  updateMealPlan: (id: string, patch: Partial<Pick<MealPlan, 'date' | 'slot' | 'title' | 'plannedServings' | 'status' | 'note'>>) => Promise<boolean>;
  removeMealPlan: (id: string) => Promise<boolean>;
  completeMealPlan: (id: string, input?: { actualServings?: number; time?: string; note?: string; kcal?: number; protein?: number; carb?: number; fat?: number }) => Promise<{ ok: boolean; mealId?: string; recipeIngredients: RecipeIngredient[] }>;
  addPantryItem: (input: { name: string; category?: PantryItem['category']; storage?: PantryItem['storage']; trackingMode?: PantryItem['trackingMode']; quantity?: number | null; unit?: string; stockStatus?: PantryItem['stockStatus']; purchasedAt?: string; expiresAt?: string | null; remindDaysBefore?: number; note?: string }) => Promise<boolean>;
  updatePantryItem: (id: string, patch: Partial<Omit<PantryItem, 'id' | 'normalizedName'>>) => Promise<boolean>;
  removePantryItem: (id: string) => Promise<boolean>;
  consumePantryItem: (id: string, input?: { delta?: number; removeWhenZero?: boolean; nextStatus?: PantryItem['stockStatus'] }) => Promise<boolean>;
  generateShoppingList: (input: { from: string; to: string; mode?: 'replace_unbought' | 'append' }) => Promise<boolean>;
  addShoppingItem: (input: { name: string; quantity?: number | null; unit?: string; rawAmount?: string; category?: PantryItem['category'] }) => Promise<boolean>;
  updateShoppingItem: (id: string, patch: Partial<Pick<ShoppingItem, 'checked' | 'status' | 'quantity' | 'unit' | 'rawAmount'>>) => Promise<boolean>;
  removeShoppingItem: (id: string) => Promise<boolean>;
  clearBoughtShopping: () => Promise<boolean>;
  restockShoppingItems: (items: Array<{ shoppingItemId: string; name: string; category?: PantryItem['category']; storage: PantryItem['storage']; trackingMode: PantryItem['trackingMode']; quantity?: number | null; unit?: string; expiresAt?: string | null; remindDaysBefore?: number }>) => Promise<boolean>;
  setTargets: (targets: NutritionTarget) => Promise<boolean>;
  toggleDevice: (id: string) => Promise<boolean>;
  controlEntity: (
    entityId: string,
    action: string,
    params?: Record<string, unknown>,
    label?: string,
  ) => Promise<{ ok: boolean; outcome?: string; previewed?: boolean; error?: string }>;
  controlBatch: (
    title: string,
    items: { entityId: string; action: string; params?: Record<string, unknown> }[],
  ) => Promise<boolean>;
  triggerScript: (entityId: string, name: string) => Promise<boolean>;
  toggleAutomation: (entityId: string, on: boolean) => Promise<boolean>;
  triggerAutomation: (entityId: string, name: string) => Promise<boolean>;
  updateHomePreference: (
    entityId: string,
    patch: Partial<{
      pinned: boolean;
      visibility: PreferenceVisibility;
      customName: string;
      voiceAliases: string[];
      customRoom: string;
      safetyLevel: PreferenceSafety;
      sortOrder: number;
    }>,
  ) => Promise<boolean>;
  fetchHomeCatalog: () => Promise<{ areas: HomeAreaView[]; entities: HomeEntityView[] } | null>;
  fetchHomeLogs: (limit?: number) => Promise<HomeControlLogView[]>;
  unbindDevice: (id: string) => Promise<boolean>;
  bindSampleDevices: () => Promise<boolean>;
  applyScene: (name: SceneName) => Promise<boolean>;
  bindScene: (name: SceneName, target: string) => Promise<boolean>;
  handleAlert: (id: string) => Promise<boolean>;
  dismissHomeAlerts: () => Promise<boolean>;
  saveTripLooks: (id: string, token: string) => Promise<boolean>;
  selectTrip: (id: string) => Promise<boolean>;
  togglePack: (tripId: string, packId: string) => Promise<boolean>;
  addTrip: (input: Pick<Trip, 'title' | 'status' | 'transport' | 'dateLabel' | 'startDate' | 'endDate'>) => Promise<boolean>;
  removeTrip: (id: string) => Promise<boolean>;
  adoptPrep: (tripId: string, confirmation: string, outfit: TripChain['outfit']) => Promise<boolean>;
  addExpense: (input: Omit<Expense, 'id'>) => Promise<boolean>;
  previewBills: (input: { csv?: string; image?: string }) => Promise<BillDraft[] | null>;
  importExpenses: (rows: BillDraft[]) => Promise<BillImportReceipt | { reviewRows: BillDraft[] } | null>;
  removeExpense: (id: string) => Promise<boolean>;
  setBudgets: (budgets: Budgets) => Promise<boolean>;
  setNotice: (key: keyof NoticePrefs, value: boolean) => Promise<boolean>;
  adoptProteinTip: () => Promise<boolean>;
  adoptFilterTip: () => Promise<boolean>;
  executeCrossPlan: (date?: string) => Promise<boolean>;
  markTip: (id: string) => Promise<boolean>;
  adoptActions: (actions: unknown[], key?: string, arrangementId?: string) => Promise<boolean>;
  setModel: (input: ModelSettingsDraft) => Promise<boolean>;
  setHome: (input: { baseUrl: string; token: string }) => Promise<boolean>;
  syncHome: () => Promise<boolean>;
  parseTrip: (text: string) => Promise<ItineraryDraft | null>;
  importTrip: (draft: ItineraryDraft) => Promise<boolean>;
  runChain: (tripId: string, month?: string) => Promise<TripChain | null>;
  adoptTripMeal: (tripId: string, name: string) => Promise<boolean>;
  addPackingLine: (tripId: string, text: string) => Promise<boolean>;
  editPackingLine: (tripId: string, packId: string, text: string) => Promise<boolean>;
  savePackingTemplate: (tripId: string, name: string) => Promise<boolean>;
  applyPackingTemplate: (tripId: string, templateId: string) => Promise<boolean>;
  addTripExpense: (tripId: string, input: { amount: number; merchant: string; kind: '票务' | '食宿' }) => Promise<boolean>;
  weatherLabel: string;
  weatherCity: string;
  weatherSource: string;
  weatherUpdatedAt: string;
  online: boolean;
  imageModel: typeof emptyImageModel;
  weatherSettings: WeatherSettings;
  model: { configured: boolean; baseUrl: string; model: string };
  home: HomeLink;
  packingTemplates: PackingTemplate[];
  suggestion: { title: string; reason: string; itemIds: string[]; source: 'model' | 'rules' };
}

type RemoteSnapshot = {
  moduleMask: number;
  calendarEntries?: CalendarEntry[];
  items: WardrobeItem[];
  outfits: Outfit[];
  archivedItems: WardrobeItem[];
  outfitPlans: OutfitPlan[];
  wearLogs: WearLog[];
  meals: Meal[];
  recipes: Recipe[];
  mealPlans?: MealPlan[];
  pantryItems?: PantryItem[];
  shoppingItems?: ShoppingItem[];
  targets?: NutritionTarget;
  devices: Device[];
  alerts: HomeAlert[];
  trips: Trip[];
  expenses: Expense[];
  budgets?: Budgets;
  notices: NoticePrefs;
  suggestionIndex: number;
  weatherOn: boolean;
  weatherLabel: string;
  weatherCity: string;
  weatherSource: string;
  weatherUpdatedAt: string;
  outfitAdopted: boolean;
  activeOutfitId: string | null;
  activeScene: SceneName | null;
  activeTripId: string;
  adoptedTips: string[];
  imageModel: typeof emptyImageModel;
  weatherSettings: WeatherSettings;
  model: { configured: boolean; baseUrl: string; model: string };
  home: HomeLink;
  packingTemplates?: PackingTemplate[];
};

const StoreContext = createContext<StoreValue | null>(null);

function nextDevice(device: Device, scene: SceneName): Device {
  if (device.offline) return device;
  if (scene === '离家') {
    if (device.kind === '灯' || device.kind === '空调' || device.kind === '电视') {
      return { ...device, on: false };
    }
    return device;
  }
  if (scene === '回家') {
    if (device.kind === '灯') return { ...device, on: true, paramValue: device.paramLabel === '亮度' ? '70%' : device.paramValue };
    if (device.kind === '空调' && device.room === '客厅') return { ...device, on: true, paramValue: '24°C' };
    if (device.kind === '电视') return { ...device, on: false };
    return device;
  }
  if (scene === '睡眠') {
    if (device.kind === '灯' || device.kind === '电视') return { ...device, on: false };
    if (device.kind === '空调' && device.room === '客厅') return { ...device, on: false };
    if (device.kind === '空调' && device.room === '卧室') return { ...device, on: true, paramValue: '26°C' };
    return device;
  }
  if (device.room === '客厅' && device.kind === '灯') return { ...device, on: true, paramValue: '15%' };
  if (device.room === '客厅' && device.kind === '窗帘') return { ...device, on: true, paramValue: '闭合' };
  if (device.room === '客厅' && device.kind === '电视') return { ...device, on: true };
  return device;
}

export function StoreProvider({ children, cacheMemberId, cacheSession, demoMode = false, reconnectSession }: {
  children: ReactNode;
  cacheMemberId: string | null;
  cacheSession?: string;
  demoMode?: boolean;
  reconnectSession?: () => Promise<boolean>;
}) {
  const {mask, home: homeEnabled, wardrobe: wardrobeEnabled} = useModules();
  // A → B → A must invalidate callbacks from the first A as well.
  const generation = useMemo(() => ({ mask }), [mask]);
  const currentGeneration = useRef(generation);
  const issued = useRef(0);
  const applied = useRef(0);
  const [loaded, setLoaded] = useState<typeof generation>();
  useLayoutEffect(() => {
    currentGeneration.current = generation;
  }, [generation]);
  const today = useLocalDate();
  const [items, setItems] = useState<WardrobeItem[]>(() => demoMode ? SEED_ITEMS.map(item => ({ ...item, legacyWears: item.wears, wears: 0 })) : []);
  const [archivedItems, setArchivedItems] = useState<WardrobeItem[]>([]);
  const [outfitPlans, setOutfitPlans] = useState<OutfitPlan[]>([]);
  const [calendarEntries, setCalendarEntries] = useState<CalendarEntry[]>([]);
  const [wearLogs, setWearLogs] = useState<WearLog[]>([]);
  const [outfits, setOutfits] = useState<Outfit[]>(demoMode ? SEED_OUTFITS : []);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const [weatherOn, setWeatherOn] = useState(demoMode);
  const [activeOutfitId, setActiveOutfitId] = useState<string | null>(null);
  const [meals, setMeals] = useState<Meal[]>(demoMode ? SEED_MEALS : []);
  const [recipes, setRecipes] = useState<Recipe[]>(demoMode ? SEED_RECIPES : []);
  const [mealPlans, setMealPlans] = useState<MealPlan[]>([]);
  const [pantryItems, setPantryItems] = useState<PantryItem[]>([]);
  const [shoppingItems, setShoppingItems] = useState<ShoppingItem[]>([]);
  const [targets, setTargetsState] = useState<NutritionTarget>(SEED_TARGETS);
  const [devices, setDevices] = useState<Device[]>(demoMode ? SEED_DEVICES : []);
  const [alerts, setAlerts] = useState<HomeAlert[]>(demoMode ? SEED_ALERTS : []);
  const [activeScene, setActiveScene] = useState<SceneName | null>(null);
  const [trips, setTrips] = useState<Trip[]>(demoMode ? SEED_TRIPS : []);
  const [activeTripId, setActiveTripId] = useState(demoMode ? 't-bj' : '');
  const [expenses, setExpenses] = useState<Expense[]>(demoMode ? SEED_EXPENSES : []);
  const [budgets, setBudgetsState] = useState<Budgets>(SEED_BUDGETS);
  const [notices, setNotices] = useState<NoticePrefs>(SEED_NOTICES);
  const [adoptedTips, setAdoptedTips] = useState<string[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [weatherLabel, setWeatherLabel] = useState(demoMode ? '22°C 多云' : '');
  const [offlineViewer, setOfflineViewer] = useState(Boolean(reconnectSession));
  const [source, setSource] = useState<Source>(reconnectSession ? 'offline' : 'loading');
  const [saving, setSaving] = useState(false);
  const [writeMessage, setWriteMessage] = useState('');
  const [weatherInfo, setWeatherInfo] = useState({ weatherCity: '', weatherSource: '', weatherUpdatedAt: '' });
  const busy = useRef(false);
  const uncertain = useRef(false);
  const unconfirmedWrite = useRef<{ path: string; method?: string; body?: RequestInit['body']; key: string } | null>(null);
  const sourceRef = useRef<Source>(reconnectSession ? 'offline' : 'loading');

  function changeSource(next: Source) {
    sourceRef.current = next;
    setSource(next);
  }
  const [imageModel, setImageModel] = useState(emptyImageModel);
  const [weatherSettings, setWeatherSettings] = useState(defaultWeather);
  const [model, setModelState] = useState({ configured: false, baseUrl: '', model: '' });
  const [home, setHomeState] = useState<HomeLink>({
    configured: false,
    baseUrl: 'http://192.168.0.111:8123',
    connected: false,
    realtimeConnected: false,
    syncedAt: '',
    lastError: '',
    sceneCatalog: [],
    scriptCatalog: [],
    sceneBindings: {},
    areas: [],
    entities: [],
  });
  const [packingTemplates, setPackingTemplates] = useState<PackingTemplate[]>([]);

  function applyRemote(snapshot: RemoteSnapshot) {
    setItems(snapshot.wearLogs ? snapshot.items : snapshot.items.map(item => ({ ...item, legacyWears: item.legacyWears ?? item.wears, wears: 0 })));
    setArchivedItems(snapshot.archivedItems ?? []);
    setOutfitPlans(snapshot.outfitPlans ?? []);
    setCalendarEntries(snapshot.calendarEntries ?? []);
    setWearLogs(snapshot.wearLogs ?? []);
    setOutfits(snapshot.outfits);
    setMeals(snapshot.meals);
    setRecipes(snapshot.recipes);
    setMealPlans(snapshot.mealPlans ?? []);
    setPantryItems(snapshot.pantryItems ?? []);
    setShoppingItems(snapshot.shoppingItems ?? []);
    if (snapshot.targets) setTargetsState(snapshot.targets);
    setDevices(snapshot.devices);
    setAlerts(snapshot.alerts);
    setTrips(snapshot.trips);
    setExpenses(snapshot.expenses);
    if (snapshot.budgets) setBudgetsState(snapshot.budgets);
    setNotices(snapshot.notices);
    setSuggestionIndex(snapshot.suggestionIndex);
    setWeatherOn(snapshot.weatherOn);
    setWeatherLabel(snapshot.weatherLabel || '天气未知');
    setWeatherInfo({ weatherCity: snapshot.weatherCity || '', weatherSource: snapshot.weatherSource || '', weatherUpdatedAt: snapshot.weatherUpdatedAt || '' });
    setActiveOutfitId(snapshot.activeOutfitId);
    setActiveScene(snapshot.activeScene);
    setActiveTripId(snapshot.activeTripId || '');
    setAdoptedTips(snapshot.adoptedTips);
    setModelState(snapshot.model);
    setImageModel(snapshot.imageModel ?? emptyImageModel);
    setWeatherSettings(snapshot.weatherSettings ?? defaultWeather);
    setHomeState({
      configured: snapshot.home?.configured ?? false,
      baseUrl: snapshot.home?.baseUrl || 'http://192.168.0.111:8123',
      connected: snapshot.home?.connected ?? false,
      realtimeConnected: snapshot.home?.realtimeConnected ?? false,
      syncedAt: snapshot.home?.syncedAt ?? '',
      lastError: snapshot.home?.lastError ?? '',
      sceneCatalog: snapshot.home?.sceneCatalog ?? [],
      scriptCatalog: snapshot.home?.scriptCatalog ?? [],
      sceneBindings: snapshot.home?.sceneBindings ?? {},
      areas: snapshot.home?.areas ?? [],
      entities: snapshot.home?.entities ?? [],
    });
    setPackingTemplates(snapshot.packingTemplates ?? []);
  }

  function acceptSnapshot(snapshot: RemoteSnapshot, request: number) {
    if (currentGeneration.current !== generation || request <= applied.current) return false;
    if (snapshot.moduleMask !== mask) return false;
    const collections = ['items', 'outfits', 'meals', 'recipes', 'devices', 'alerts', 'trips', 'expenses', 'adoptedTips'] as const;
    if (collections.some((key) => !Array.isArray(snapshot?.[key])) || (snapshot.moduleMask & 16 && !snapshot.budgets) || (snapshot.moduleMask & 2 && !snapshot.targets) || !snapshot.model || !snapshot.notices) {
      throw new Error('服务未返回完整记录');
    }
    applied.current = request;
    setLoaded(generation);
    applyRemote(snapshot);
    setOfflineViewer(false);
    changeSource('api');
    // The database has already acknowledged the request. Browser caching is optional.
    void saveSnapshot(cacheMemberId, snapshot, cacheSession).catch(() => {});
    return true;
  }

  useEffect(() => {
    if (reconnectSession) return;
    let cancelled = false;
    async function start() {
      try {
        const request = ++issued.current;
        const snapshot = await api<RemoteSnapshot>('/api/snapshot');
        if (!cancelled) acceptSnapshot(snapshot, request);
      } catch {
        if (cancelled) return;
        if (sourceRef.current === 'api') {
          setWriteMessage('同步失败，请重试。');
          return;
        }
        const cached = await loadSnapshot(cacheMemberId, cacheSession).catch(() => null);
        if (cancelled) return;
        setOfflineViewer(!demoMode);
        changeSource(demoMode ? 'demo' : cached ? 'cached' : 'offline');
      }
    }
    void start();
    return () => { cancelled = true; };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [mask]);

  // Subscribe to real-time Home Assistant SSE updates when connected to local API
  useEffect(() => {
    if (!homeEnabled || !home.configured || source !== 'api' || typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/home/events');
    const onConnection = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data) as {
          connected?: boolean;
          realtimeConnected?: boolean;
          syncedAt?: string;
          lastError?: string;
        };
        setHomeState((current) => ({
          ...current,
          connected: data.connected ?? current.connected,
          realtimeConnected: data.realtimeConnected ?? current.realtimeConnected,
          syncedAt: data.syncedAt ?? current.syncedAt,
          lastError: data.lastError ?? current.lastError,
        }));
      } catch {
        // ignore malformed payload
      }
    };
    const onEntityUpdated = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data) as { entity?: HomeEntityView; syncedAt?: string };
        const entity = data.entity;
        if (!entity) return;
        setHomeState((current) => {
          const list = current.entities ?? [];
          const exists = list.some((e) => e.id === entity.id);
          return {
            ...current,
            syncedAt: data.syncedAt ?? current.syncedAt,
            entities: exists ? list.map((e) => (e.id === entity.id ? entity : e)) : [...list, entity],
          };
        });
        setDevices((current) => current.map((d) => (
          d.id === entity.id
            ? {
              ...d,
              name: entity.name,
              room: entity.room,
              on: entity.on,
              paramLabel: entity.paramLabel,
              paramValue: entity.paramValue,
              offline: entity.offline || undefined,
            }
            : d
        )));
      } catch {
        // ignore malformed payload
      }
    };
    const refreshQuietly = () => {
      if (busy.current || sourceRef.current !== 'api') return;
      if (currentGeneration.current !== generation) return;
      const request = ++issued.current;
      void api<RemoteSnapshot>('/api/snapshot').then((snap) => acceptSnapshot(snap, request)).catch(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshQuietly();
    };
    es.addEventListener('connection', onConnection as EventListener);
    es.addEventListener('entity_updated', onEntityUpdated as EventListener);
    es.addEventListener('home_resynced', refreshQuietly);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      es.close();
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [source, homeEnabled, home.configured, mask]);

  async function reconnect() {
    if (busy.current || sourceRef.current === 'loading') return false;
    busy.current = true;
    setSaving(true);
    try {
      if (reconnectSession) return await reconnectSession();
      const request = ++issued.current;
      if (!acceptSnapshot(await api<RemoteSnapshot>('/api/snapshot'), request)) return false;
      setWriteMessage(uncertain.current ? '已刷新记录。请核对上次操作，仅在确实需要时再次提交。' : '已重新连接，可以再次提交。');
      uncertain.current = false;
      return true;
    } catch (error) {
      setWriteMessage(`重连失败：${errorDetail(error)}。请启动本地服务后重试。`);
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  type WriteResponse = {
    itemId?: string;
    report?: WeatherReport;
    snapshot: RemoteSnapshot;
    imported?: number;
    receipt?: BillImportReceipt;
    reviewRows?: BillDraft[];
    duplicate?: boolean;
    results?: { type: string; error?: string }[];
    error?: string;
    scene?: HomeResult;
    chain?: TripChain;
    mealId?: string;
    recipeIngredients?: RecipeIngredient[];
    alreadyCompleted?: boolean;
    summary?: { needBuy: number; needConfirm: number; inStock: number };
    restocked?: number;
  };
  async function commit(path: string, init: RequestInit, demo?: () => void, saved?: (body: WriteResponse) => void) {
    if (busy.current) return false;
    const current = sourceRef.current;
    if (current === 'demo' && demo) {
      demo();
      setWriteMessage('演示更改仅保留在当前页面。');
      return true;
    }
    if (current !== 'api') {
      setWriteMessage(uncertain.current ? '上次操作结果待确认。请先刷新记录并核对。' : '未保存。请连接本地服务后再提交。');
      return false;
    }
    const previous = unconfirmedWrite.current;
    const headers = new Headers(init.headers);
    const key = previous?.path === path && previous.method === init.method && previous.body === init.body
      ? previous.key : headers.get('idempotency-key') ?? mutationKey();
    headers.set('idempotency-key', key);
    busy.current = true;
    setSaving(true);
    setWriteMessage('');
    try {
      const request = ++issued.current;
      const body = await api<WriteResponse>(path, { ...init, headers });
      acceptSnapshot(body.snapshot, request);
      unconfirmedWrite.current = null;
      if (body.error) {
        setWriteMessage(`操作未完成：${new ApiError(200, body.error).message}。请检查连接或设置后重试。`);
        return false;
      }
      if (body.results?.some(result => result.error === 'invalid_outfit')) {
        setWriteMessage('衣橱已变化，未加入穿搭计划。请核对其他安排后重新选搭。');
        return false;
      }
      saved?.(body);
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 425].includes(error.status) && !error.uncertain) {
        unconfirmedWrite.current = null;
        setWriteMessage(`未保存：${errorDetail(error)}。请核对输入后重试。`);
      } else {
        unconfirmedWrite.current = { path, method: init.method, body: init.body, key };
        uncertain.current = true;
        changeSource('cached');
        setWriteMessage(`保存结果待确认：${errorDetail(error)}。请先刷新并核对记录，以免重复操作。`);
      }
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const [avoidSuggestion, setAvoidSuggestion] = useState<{ index: number; ids: string[] } | null>(null);
  const avoidIds = avoidSuggestion && avoidSuggestion.index === suggestionIndex ? avoidSuggestion.ids : undefined;
  const occasionFor = (date: string) => calendarEntries.find(row => row.date === date)?.occasion
    || defaultOccasion(date);
  const todayOccasion = occasionFor(today);
  const localSuggestion = useMemo(
    () => ({ ...planOutfit(items, suggestionIndex, weatherOn, weatherLabel, avoidIds, todayOccasion), source: 'rules' as const }),
    [items, suggestionIndex, weatherLabel, weatherOn, avoidIds, todayOccasion],
  );
  const [remoteSuggestion, setRemoteSuggestion] = useState<{ key: string; value: StoreValue['suggestion'] } | null>(null);
  const suggestionKey = useMemo(() => wardrobeEnabled && source === 'api' && model.configured && items.length ? JSON.stringify([
    todayOccasion, model.baseUrl, model.model, suggestionIndex, weatherOn, weatherLabel,
    items.map(({ id, name, category, season, color, occasion }) => [id, name, category, season, color, occasion]).sort(),
  ]) : '', [wardrobeEnabled, todayOccasion, items, model, source, suggestionIndex, weatherOn, weatherLabel]);
  useEffect(() => {
    if (!suggestionKey) return;
    const request = new AbortController();
    const query = new URLSearchParams({ occasion: todayOccasion });
    for (const id of avoidIds ?? []) query.append('avoid', id);
    void api<StoreValue['suggestion']>(`/api/wardrobe/suggestion?${query}`, { signal: request.signal }).then((value) => {
      if (!request.signal.aborted) setRemoteSuggestion({ key: suggestionKey, value });
    }).catch(() => { /* The rule-based suggestion remains available. */ });
    return () => request.abort();
  }, [suggestionKey, avoidIds, todayOccasion]);
  const candidate = suggestionKey && remoteSuggestion?.key === suggestionKey ? remoteSuggestion.value : null;
  const suggestion = candidate?.source === 'model' && resolveModelLook(
    candidate.itemIds, new Map(normalizeCloset(items).map(item => [item.id, item])),
  ) ? candidate : localSuggestion;
  const outfitAdopted = outfitPlans.some(plan => plan.date === today && samePieces(plan.itemIds, suggestion.itemIds));

  function toast(message: string) {
    const id = uid('toast');
    setToasts((current) => [...current, { id, message }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, 2400);
  }

  function markTip(id: string) {
    setAdoptedTips((current) => (current.includes(id) ? current : [...current, id]));
  }

  function demoPlan(plan: Omit<OutfitPlan, 'id'>) {
    if (!plan.itemIds.length || plan.itemIds.some(id => !items.some(item => item.id === id))) return;
    const id = uid('plan');
    setOutfitPlans(current => current.some(row => row.date === plan.date && row.tripId === plan.tripId && samePieces(row.itemIds, plan.itemIds))
      ? current : [{ ...plan, id }, ...current]);
  }

  function demoWears(logs: WearLog[]) {
    setWearLogs(logs);
    const counts = wearCounts(logs);
    const recount = (item: WardrobeItem) => ({ ...item, wears: counts.get(item.id) ?? 0 });
    setItems(current => current.map(recount));
    setArchivedItems(current => current.map(recount));
  }

  const [control, setControl] = useState<{
    title: string;
    path: string;
    extraBody?: Record<string, unknown>;
    preview: HomePreview;
    result?: HomeResult;
    demo?: () => void;
  } | null>(null);
  const homeSession = useMemo(() => ({ enabled: homeEnabled }), [homeEnabled]);
  const currentHome = useRef(homeSession);
  useLayoutEffect(() => {
    currentHome.current = homeSession;
    if (!homeSession.enabled) setControl(null);
  }, [homeSession]);
  function homeActive() {
    return homeSession.enabled && currentHome.current === homeSession;
  }

  async function previewControl(
    title: string,
    path: string,
    demoSteps: HomePreview['steps'],
    demo: () => void,
    extraBody?: Record<string, unknown>,
  ) {
    if (!homeActive() || busy.current) return false;
    setWriteMessage('');
    if (sourceRef.current === 'demo') {
      setControl({ title, path, extraBody, preview: { token: '', via: 'local', steps: demoSteps }, demo });
      return true;
    }
    if (sourceRef.current !== 'api') { setWriteMessage('请连接本地服务后重新预览。'); return false; }
    try {
      const { preview } = await api<{ preview: HomePreview }>(path, {
        method: 'POST',
        ...(extraBody ? { body: JSON.stringify(extraBody) } : {}),
      });
      if (!homeActive()) return false;
      setControl({ title, path, extraBody, preview });
      return true;
    } catch (error) { setWriteMessage(`预览失败：${errorDetail(error)}`); return false; }
  }
  async function confirmControl() {
    if (!homeActive() || !control || control.result) return;
    const { preview, extraBody } = control;
    await commit(
      control.path,
      { method: 'POST', body: JSON.stringify({ ...(extraBody ?? {}), confirmation: preview.token }) },
      control.demo && (() => {
        control.demo?.();
        setControl({ ...control, result: { status: 'done', results: preview.steps.map((s) => ({ id: s.id, label: s.label, action: s.change?.on ? '开启' : '关闭' })) } });
      }),
      (body) => { if (homeActive()) setControl({ ...control, result: body.scene }); },
    );
  }
  function applyScene(name: SceneName, quiet = false) {
    setDevices((current) => current.map((device) => nextDevice(device, name)));
    setActiveScene(name);
    if (!quiet) toast(`已切换「${name}」`);
  }

  const value: StoreValue = {
    calendarEntries, occasionFor,
    saveEntry: entry => commit('/api/calendar/entries/' + entry.date, {
      method: 'PUT', body: JSON.stringify(entry),
    }, () => setCalendarEntries(rows => [...rows.filter(row => row.date !== entry.date), entry])),
    items,
    archivedItems,
    outfitPlans,
    wearLogs,
    outfits,
    suggestionIndex,
    weatherOn,
    outfitAdopted,
    activeOutfitId,
    meals,
    recipes,
    mealPlans,
    pantryItems,
    shoppingItems,
    targets,
    devices,
    alerts,
    activeScene,
    trips,
    activeTripId,
    expenses,
    budgets,
    notices,
    adoptedTips,
    toasts,
    suggestion,
    weatherLabel,
    online: source === 'api',
    source, offlineViewer, cacheMemberId, cacheSession, demoMode, saving, writeMessage, reconnect,
    ...weatherInfo,
    weatherSettings,
    imageModel,
    setWeather: input => commit('/api/weather', { method: 'PUT', body: JSON.stringify(input) }),
    refreshWeather: async city => {
      let report: WeatherReport | undefined;
      await commit('/api/weather/refresh', { method: 'POST', body: JSON.stringify({ city }) }, undefined, body => { report = body.report; });
      return report;
    },
    model,
    home,
    packingTemplates,
    saveWish: draft => commit('/api/wishlist', { method: 'POST', body: JSON.stringify(draft) }),
    finishWish: (id, buy) => commit('/api/wishlist/' + encodeURIComponent(id) + (buy ? '/purchase' : ''),
      { method: buy ? 'POST' : 'DELETE' }, undefined, () => toast(buy ? '已转入我的衣橱' : '已移出想买清单')),
    addItem: async (input) => {
      return commit('/api/items', { method: 'POST', body: JSON.stringify({ ...input, createdAt: localDate() }) }, () => {
        setItems((current) => [{ ...input, id: uid('w'), wears: 0, createdAt: localDate() }, ...current]);
        toast(`已加入「${input.name}」`);
      }, () => toast(`已加入「${input.name}」`));
    },
    createWearItem: async input => {
      let id: string | undefined;
      await commit('/api/items', { method: 'POST', body: JSON.stringify(input) }, undefined, body => { id = body.itemId; });
      return id;
    },
    addItems: async (inputs) => {
      if (inputs.length === 0) return false;
      return commit('/api/items/batch', { method: 'POST', body: JSON.stringify({ items: inputs, createdAt: localDate() }) }, () => {
        setItems((current) => [
          ...inputs.map((input) => ({ ...input, id: uid('w'), wears: 0, createdAt: localDate() })),
          ...current,
        ]);
        toast(inputs.length === 1 ? `已加入「${inputs[0].name}」` : `已加入 ${inputs.length} 件`);
      }, () => toast(inputs.length === 1 ? `已加入「${inputs[0].name}」` : `已加入 ${inputs.length} 件`));
    },
    recognizeClothing: async (image) => {
      if (sourceRef.current !== 'api') return 'manual';
      try {
        return await api<ClothingDraft>('/api/wardrobe/recognize', { method: 'POST', body: JSON.stringify({ image }) });
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 0;
        if (status === 503) return 'manual';
        toast(`这张照片没有识别出来：${errorDetail(error)}`);
        return null;
      }
    },
    draftFromOrder: async (input, useModel = false) => {
      if (sourceRef.current === 'api') {
        try {
          const taobao = typeof input === 'string' ? { text: input, useModel } : { products: input };
          return await api<ImportPreview>('/api/wardrobe/drafts', { method: 'POST', body: JSON.stringify({ taobao }) }, 40_000);
        } catch (error) {
          toast(`服务暂不可用，改用本机规则：${errorDetail(error)}`);
        }
      }
      return localOrderPreview(input);
    },
    updateItem: async (previous, item) => {
      return commit(`/api/items/${item.id}`, wardrobePatch(previous, item), () => {
        setItems((current) => current.map((row) => (row.id === item.id ? item : row)));
        toast('单品已更新');
      }, () => toast('单品已更新'));
    },
    removeItem: async (id, force = false) => {
      return commit(`/api/items/${id}${force ? '?force=true' : ''}`, { method: 'DELETE' }, () => {
        const item = items.find(row => row.id === id);
        if (item) {
          setItems(current => current.filter(row => row.id !== id));
          setArchivedItems(current => [{ ...item, status: 'archived' }, ...current]);
        } else if (force && ![...outfits, ...outfitPlans, ...wearLogs].some(row => row.itemIds.includes(id))) {
          setArchivedItems(current => current.filter(row => row.id !== id));
        }
      }, ({ snapshot }) => toast(snapshot.archivedItems.some(row => row.id === id) ? '单品已归档，历史记录已保留' : '单品已彻底删除'));
    },
    restoreItem: async (id) => commit(`/api/items/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'wearing' }) }, () => {
      const item = archivedItems.find(row => row.id === id);
      if (!item) return;
      setArchivedItems(current => current.filter(row => row.id !== id));
      setItems(current => [{ ...item, status: 'wearing' }, ...current]);
    }, () => toast('已恢复在穿')),
    savePlan: async (plan, id) => commit(`/api/wardrobe/plans${id ? '/' + id : ''}`, {
      method: id ? 'PATCH' : 'POST', body: JSON.stringify(plan),
    }, () => {
      if (id) setOutfitPlans(current => current.map(row => row.id === id ? { ...row, ...plan } : row));
      else demoPlan(plan);
    }, () => toast('穿搭计划已保存')),
    saveWear: async (log, id) => commit(`/api/wardrobe/wear-logs${id ? '/' + id : ''}`, {
      method: id ? 'PATCH' : 'POST', body: JSON.stringify(log),
    }, () => demoWears(id ? wearLogs.map(row => row.id === id ? { ...row, ...log } : row) : [{ ...log, id: uid('wear') }, ...wearLogs]),
    () => toast(log.confirmed ? '实穿已确认，穿次已更新' : '已保存待确认记录')),
    removeRecord: async (kind, id) => commit(`/api/wardrobe/${kind === 'plan' ? 'plans' : 'wear-logs'}/${id}`, { method: 'DELETE' }, () => {
      if (kind === 'plan') setOutfitPlans(current => current.filter(row => row.id !== id));
      else demoWears(wearLogs.filter(row => row.id !== id));
    }, () => toast(kind === 'plan' ? '已删除计划' : '已删除记录，穿次已更新')),
    addOutfit: async (input) => {
      const date = input.date;
      const payload = {
        name: input.name.trim(),
        occasion: input.occasion,
        layoutJson: input.layoutJson,
        itemIds: input.itemIds,
        date,
        photo: input.photo || '',
        note: input.note?.trim() || '',
        favorite: Boolean(input.favorite),
        allowDuplicate: input.allowDuplicate ?? true,
      };
      return commit('/api/outfits', { method: 'POST', body: JSON.stringify(payload) }, () => {
        setOutfits((current) => [
          {
            id: uid('o'),
            name: payload.name || `每日穿搭 ${current.length + 1}`,
            layoutJson: payload.layoutJson,
            itemIds: payload.itemIds,
            favorite: payload.favorite,
            date: payload.date,
            photo: payload.photo || undefined,
            note: payload.note || undefined,
          },
          ...current,
        ]);
        toast('已保存穿搭模板');
      }, (body) => toast(body.duplicate ? '模板已存在' : '已保存穿搭模板'));
    },
    updateOutfit: async (id, patch) => {
      return commit(`/api/outfits/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }, () => {
        setOutfits((current) => current.map((outfit) => (outfit.id === id ? { ...outfit, ...patch } : outfit)));
        toast('穿搭记录已更新');
      }, () => toast('穿搭记录已更新'));
    },
    removeOutfit: async (id) => {
      return commit(`/api/outfits/${id}`, { method: 'DELETE' }, () => {
        setOutfits((current) => current.filter((outfit) => outfit.id !== id));
        setActiveOutfitId((current) => (current === id ? null : current));
        toast('已删除穿搭记录');
      }, () => toast('已删除穿搭记录'));
    },
    toggleFavorite: async (id) => {
      return commit(`/api/outfits/${id}/favorite`, { method: 'POST' }, () => {
        setOutfits((current) => current.map((outfit) => (outfit.id === id ? { ...outfit, favorite: !outfit.favorite } : outfit)));
      });
    },
    applyOutfit: async (id, date = today) => {
      const outfit = outfits.find(item => item.id === id);
      if (!outfit) return false;
      return commit(`/api/outfits/${id}/apply`, { method: 'POST', body: JSON.stringify({ date }) }, () => {
        demoPlan({ date, itemIds: outfit.itemIds, title: outfit.name });
        setActiveOutfitId(id);
      }, () => toast('已加入穿搭计划'));
    },
    saveSuggestion: async () => value.addOutfit({
      itemIds: suggestion.itemIds, name: suggestion.title, date: '', favorite: true, allowDuplicate: false,
    }),
    adoptOutfitSuggestion: async () => {
      if (outfitAdopted || !suggestion.itemIds.length) return false;
      const plan = { date: today, title: suggestion.title, itemIds: suggestion.itemIds };
      return commit('/api/wardrobe/suggestion/adopt', { method: 'POST', body: JSON.stringify(plan) },
        () => demoPlan(plan), () => toast('已加入今日穿搭计划'));
    },
    refreshSuggestion: async () => {
      return commit('/api/wardrobe/suggestion/refresh', { method: 'POST' }, () => {
        setAvoidSuggestion({ index: suggestionIndex + 1, ids: suggestion.itemIds });
        setSuggestionIndex((index) => index + 1);
      }, ({ snapshot }) => {
        setAvoidSuggestion({ index: snapshot.suggestionIndex, ids: suggestion.itemIds });
      });
    },
    fetchOutfitSuggestions: async (options = {}) => {
      const label = options.weatherLabel ?? (weatherOn ? weatherLabel : '');
      const localFallback = (): OutfitSuggestionsPayload => {
        const result = planOutfits(items, {
          index: options.index ?? suggestionIndex,
          weatherOn: Boolean(label),
          weatherLabel: label,
          count: options.count ?? 3,
          anchorItemId: options.anchorItemId,
          excludeItemIds: options.excludeItemIds,
          prompt: options.prompt,
          occasion: options.occasion,
          avoid: options.avoid,
          avoidSets: options.avoidSets,
        });
        return {
          ...result,
          source: 'rules',
          weatherOn: Boolean(label),
          weatherLabel: label,
          prompt: (options.prompt ?? '').trim(),
          anchorItemId: options.anchorItemId ?? null,
          excludeItemIds: options.excludeItemIds ?? [],
        };
      };
      if (sourceRef.current !== 'api') return localFallback();
      try {
        const result = await api<OutfitSuggestionsPayload>('/api/wardrobe/suggestions', {
          method: 'POST',
          body: JSON.stringify({
            weatherLabel: label,
            index: options.index,
            count: options.count ?? 3,
            anchorItemId: options.anchorItemId,
            excludeItemIds: options.excludeItemIds ?? [],
            prompt: options.prompt ?? '',
            occasion: options.occasion ?? '',
            avoidSets: options.avoidSets ?? [],
          }),
        }, 35_000);
        const allowed = new Map(normalizeCloset(items, options.excludeItemIds).map(item => [item.id, item]));
        if (result.options.some(look => look.source === 'model' &&
          !resolveModelLook(look.itemIds, allowed, options.anchorItemId))) return localFallback();
        return result;
      } catch {
        return localFallback();
      }
    },
    adviseOutfit: async (input) => {
      const label = input.weatherLabel ?? (weatherOn ? weatherLabel : '');
      const localFallback = () => adviseOutfitRules(items, input.itemIds, {
        weatherOn: Boolean(label),
        weatherLabel: label,
        occasion: input.occasion,
        prompt: input.prompt,
        excludeItemIds: input.excludeItemIds,
        anchorItemId: input.anchorItemId,
      });
      if (sourceRef.current !== 'api') return localFallback();
      try {
        return await api<OutfitAdvice>('/api/wardrobe/advise', {
          method: 'POST',
          body: JSON.stringify({
            weatherLabel: label,
            itemIds: input.itemIds,
            prompt: input.prompt ?? '',
            occasion: input.occasion ?? '',
            excludeItemIds: input.excludeItemIds ?? [],
            anchorItemId: input.anchorItemId,
          }),
        }, 35_000);
      } catch {
        return localFallback();
      }
    },
    toggleWeather: async () => {
      return commit('/api/session/weather', { method: 'POST' }, () => {
        setWeatherOn((on) => !on);
        setWeatherLabel((label) => (label === '天气未知' ? '22°C 多云' : '天气未知'));
        setSuggestionIndex(0);
      });
    },
    addMeal: async (input, shortcutDraftId) => {
      const demo = shortcutDraftId ? undefined : () => {
        const date = input.date || localDate();
        const { expense, ...mealFields } = input;
        setMeals((current) => [...current, { ...mealFields, id: uid('m'), date }]);
        if (expense && expense.amount > 0) {
          setExpenses((current) => [
            {
              id: uid('e'),
              tag: '食',
              subCategory: expense.subCategory || '',
              amount: expense.amount,
              date,
              merchant: expense.merchant?.trim() || mealFields.name,
              note: expense.note?.trim() || `记餐消费：${mealFields.name}`,
            },
            ...current,
          ]);
        }
        toast(expense && expense.amount > 0 ? `已记下${input.slot}并同步记账` : `已记下${input.slot}`);
      };
      return commit(
        '/api/meals',
        { method: 'POST', body: JSON.stringify({ ...input, shortcutDraftId }) },
        demo,
        () => toast(input.expense && input.expense.amount > 0 ? `已记下${input.slot}并同步记账` : `已记下${input.slot}`),
      );
    },
    estimateMeal: async (text) => {
      const trimmed = text.trim();
      if (!trimmed) return null;
      if (sourceRef.current === 'api') {
        try {
          const body = await api<{ draft: MealDraft }>('/api/meals/estimate', { method: 'POST', body: JSON.stringify({ text: trimmed }) });
          return body.draft;
        } catch (error) {
          toast(`服务暂不可用，使用本机估算：${errorDetail(error)}`);
        }
      }
      return estimateMealText(trimmed, recipes);
    },
    recognizeMealPhoto: async (image, note) => {
      if (sourceRef.current !== 'api') {
        return { status: 'unavailable', message: '离线或演示模式下不调用视觉模型，可直接保存餐食照片并手动填报。' };
      }
      try {
        const body = await api<{ draft: PhotoMealDraft }>('/api/meals/recognize-photo', {
          method: 'POST',
          body: JSON.stringify({ image, note }),
        });
        return { status: 'ok', draft: body.draft };
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.status === 503) {
            return { status: 'unavailable', message: '尚未配置或无法连接视觉模型，可先保存餐食照片，热量标记为「待估算」。' };
          }
          if (error.status === 422) {
            return { status: 'unreadable', message: '未能清晰识别画面食物，可手动填写或先保存照片。' };
          }
          return { status: 'failed', message: errorDetail(error) };
        }
        return { status: 'failed', message: errorDetail(error) };
      }
    },
    updateMeal: async (meal) => {
      return commit(`/api/meals/${meal.id}`, { method: 'PATCH', body: JSON.stringify(meal) }, () => {
        setMeals((current) => current.map((row) => (row.id === meal.id ? meal : row)));
        toast('餐次已更新');
      }, () => toast('餐次已更新'));
    },
    removeMeal: async (id) => {
      return commit(`/api/meals/${id}`, { method: 'DELETE' }, () => {
        setMeals((current) => current.filter((meal) => meal.id !== id));
        toast('已删除这条餐次');
      }, () => toast('已删除这条餐次'));
    },
    addRecipe: async (input) => {
      const name = input.name.trim();
      if (!name) return false;
      const tags = input.tags.map((tag) => tag.trim()).filter(Boolean);
      return commit('/api/recipes', { method: 'POST', body: JSON.stringify({ ...input, name, tags }) }, () => {
        setRecipes((current) => [{ ...input, id: uid('r'), name, tags }, ...current]);
        toast(`已加入菜谱「${name}」`);
      }, () => toast(`已加入菜谱「${name}」`));
    },
    previewRecipeImport: async (input) => {
      if (sourceRef.current !== 'api') {
        const text = [input.urlOrText, input.text].filter(Boolean).join('\n').trim();
        return {
          fetchStatus: 'manual',
          message: '离线或演示模式无法在线抓取，已为你生成基础草稿，可直接编辑保存。',
          draft: {
            name: text.split(/\r?\n/)[0]?.slice(0, 36) || '',
            slot: '晚餐',
            tags: [],
            servings: 2,
            prepMinutes: 20,
            kcal: 0,
            protein: 0,
            carb: 0,
            fat: 0,
            ingredients: [],
            steps: [],
            sourceUrl: (/(https?:\/\/[^\s]+)/i.exec(text)?.[1] ?? ''),
            sourcePlatform: 'manual',
            notes: text.slice(0, 400),
          },
        };
      }
      return api<RecipeImportPreview>('/api/recipes/import/preview', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    updateRecipe: async (id, patch) => {
      return commit(`/api/recipes/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }, () => {
        setRecipes((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
        toast('菜谱已更新');
      }, () => toast('菜谱已更新'));
    },
    removeRecipe: async (id) => {
      return commit(`/api/recipes/${id}`, { method: 'DELETE' }, () => {
        setRecipes((current) => current.filter((row) => row.id !== id));
        setMealPlans((current) => current.map((plan) => (plan.recipeId === id ? { ...plan, recipeId: '' } : plan)));
        toast('已删除菜谱');
      }, () => toast('已删除菜谱'));
    },
    kitchen: (id, action, date, servings, deduct) => commit('/api/recipes/' + encodeURIComponent(id) + '/kitchen', {
      method: 'POST', body: JSON.stringify({ action, date, servings, deduct }),
    }, undefined, () => toast({ save: '已收藏到我的食谱', plan: '已排进餐单', shop: '已核对缺料并更新备菜清单', finish: '已记录饮食' }[action])),
    applyRecipe: async (id, date = localDate(), servings) => {
      const recipe = recipes.find((item) => item.id === id);
      if (!recipe) return false;
      return commit(`/api/recipes/${id}/apply`, { method: 'POST', body: JSON.stringify({ date, ...(servings !== undefined ? { servings } : {}) }) }, () => {
        const now = new Date();
        const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const factor = servings !== undefined ? servings / Math.max(recipe.servings || 1, 0.1) : 1;
        setMeals((current) => [
          ...current,
          {
            id: uid('m'),
            slot: recipe.slot,
            name: recipe.name,
            time,
            date,
            kcal: Math.round(recipe.kcal * factor),
            protein: Math.round(recipe.protein * factor),
            carb: Math.round(recipe.carb * factor),
            fat: Math.round(recipe.fat * factor),
            source: 'recipe',
            recipeId: recipe.id,
            servings: servings ?? (recipe.servings || 1),
          },
        ]);
        toast(`已把「${recipe.name}」记入${recipe.slot}`);
      }, () => toast(`已把「${recipe.name}」记入${recipe.slot}`));
    },
    addMealPlan: async (input) => {
      const recipe = input.recipeId ? recipes.find((r) => r.id === input.recipeId) : undefined;
      const title = (input.title || recipe?.name || '').trim();
      if (!title) return false;
      const plannedServings = input.plannedServings ?? recipe?.servings ?? 1;
      return commit('/api/meal-plans', { method: 'POST', body: JSON.stringify({ ...input, title, plannedServings }) }, () => {
        setMealPlans((current) => [
          ...current,
          {
            id: uid('mp'),
            date: input.date || localDate(),
            slot: input.slot,
            recipeId: input.recipeId || '',
            title,
            plannedServings,
            status: 'planned',
            mealId: '',
            note: input.note || '',
          },
        ]);
        toast(`已排入 ${input.date || localDate()} ${input.slot}「${title}」`);
      }, () => toast(`已排入 ${input.date || localDate()} ${input.slot}「${title}」`));
    },
    updateMealPlan: async (id, patch) => {
      return commit(`/api/meal-plans/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }, () => {
        setMealPlans((current) => current.map((plan) => (plan.id === id ? { ...plan, ...patch } : plan)));
        toast('餐单已更新');
      }, () => toast('餐单已更新'));
    },
    removeMealPlan: async (id) => {
      return commit(`/api/meal-plans/${id}`, { method: 'DELETE' }, () => {
        setMealPlans((current) => current.filter((plan) => plan.id !== id));
        toast('已移除餐单计划');
      }, () => toast('已移除餐单计划'));
    },
    completeMealPlan: async (id, input = {}) => {
      let mealId: string | undefined;
      let recipeIngredients: RecipeIngredient[] = [];
      const plan = mealPlans.find((row) => row.id === id);
      const ok = await commit(
        `/api/meal-plans/${id}/complete`,
        { method: 'POST', body: JSON.stringify(input) },
        () => {
          if (!plan || plan.status === 'cooked') return;
          const recipe = plan.recipeId ? recipes.find((r) => r.id === plan.recipeId) : undefined;
          const actualServings = input.actualServings ?? plan.plannedServings ?? 1;
          const factor = actualServings / Math.max(recipe?.servings || 1, 0.1);
          const nextMealId = uid('m');
          mealId = nextMealId;
          recipeIngredients = recipe?.ingredients ?? [];
          const now = new Date();
          const time = input.time || `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
          setMeals((current) => [
            ...current,
            {
              id: nextMealId,
              slot: plan.slot,
              name: plan.title,
              time,
              date: plan.date,
              kcal: input.kcal ?? (recipe ? Math.round(recipe.kcal * factor) : 0),
              protein: input.protein ?? (recipe ? Math.round(recipe.protein * factor) : 0),
              carb: input.carb ?? (recipe ? Math.round(recipe.carb * factor) : 0),
              fat: input.fat ?? (recipe ? Math.round(recipe.fat * factor) : 0),
              source: 'plan',
              recipeId: plan.recipeId,
              servings: actualServings,
              note: input.note ?? plan.note,
            },
          ]);
          setMealPlans((current) => current.map((row) => (row.id === id ? { ...row, status: 'cooked', mealId: nextMealId } : row)));
          toast(`已确认实吃「${plan.title}」`);
        },
        (body) => {
          mealId = body.mealId;
          recipeIngredients = body.recipeIngredients ?? [];
          toast(body.alreadyCompleted ? '这条餐单此前已记为已吃' : `已确认实吃「${plan?.title ?? '餐单'}」`);
        },
      );
      return { ok, mealId, recipeIngredients };
    },
    addPantryItem: async (input) => {
      const name = input.name.trim();
      if (!name) return false;
      return commit('/api/pantry', { method: 'POST', body: JSON.stringify(input) }, () => {
        const category = input.category ?? inferIngredientCategory(name);
        const trackingMode = input.trackingMode ?? (category === '调料粮油' ? 'status' : 'quantity');
        const quantity = trackingMode === 'quantity' ? (input.quantity ?? 1) : null;
        setPantryItems((current) => [
          {
            id: uid('pi'),
            name,
            normalizedName: normalizeIngredientName(name) || name.toLowerCase(),
            category,
            storage: input.storage ?? (category === '调料粮油' ? '常温' : '冷藏'),
            trackingMode,
            quantity,
            unit: trackingMode === 'quantity' ? normalizeUnit(input.unit ?? '') : '',
            stockStatus: input.stockStatus ?? (trackingMode === 'quantity' && quantity === 0 ? 'out' : 'plenty'),
            purchasedAt: input.purchasedAt ?? localDate(),
            expiresAt: input.expiresAt ?? null,
            remindDaysBefore: input.remindDaysBefore ?? 3,
            note: input.note ?? '',
          },
          ...current,
        ]);
        toast(`已入库「${name}」`);
      }, () => toast(`已入库「${name}」`));
    },
    updatePantryItem: async (id, patch) => {
      return commit(`/api/pantry/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }, () => {
        setPantryItems((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
      });
    },
    removePantryItem: async (id) => {
      return commit(`/api/pantry/${id}`, { method: 'DELETE' }, () => {
        setPantryItems((current) => current.filter((row) => row.id !== id));
        toast('已移除这项食材');
      }, () => toast('已移除这项食材'));
    },
    consumePantryItem: async (id, input = {}) => {
      return commit(`/api/pantry/${id}/consume`, { method: 'POST', body: JSON.stringify(input) }, () => {
        setPantryItems((current) => current.flatMap((row) => {
          if (row.id !== id) return [row];
          if (row.trackingMode === 'quantity') {
            const delta = input.delta ?? (row.quantity ?? 1);
            const nextQty = Math.max(0, Math.round(((row.quantity ?? 0) - delta) * 100) / 100);
            if (nextQty <= 0 && input.removeWhenZero) return [];
            return [{ ...row, quantity: nextQty, stockStatus: nextQty <= 0 ? 'out' : row.stockStatus }];
          }
          const nextStatus = input.nextStatus ?? (row.stockStatus === 'plenty' ? 'low' : 'out');
          return [{ ...row, stockStatus: nextStatus }];
        }));
      });
    },
    generateShoppingList: async (input) => {
      return commit('/api/shopping/generate', { method: 'POST', body: JSON.stringify(input) }, () => {
        const today = localDate();
        const selectedPlans = mealPlans.filter((p) => p.status === 'planned' && p.date >= input.from && p.date <= input.to);
        const diff = buildShoppingDiff(selectedPlans, recipes, pantryItems, today);
        const dateRange = input.from === input.to ? input.from : `${input.from}~${input.to}`;
        setShoppingItems((current) => {
          const kept = input.mode === 'append'
            ? current
            : current.filter((row) => row.status === 'bought' || !row.dateRange);
          const created: ShoppingItem[] = diff.map((item) => ({
            id: uid('si'),
            ...item,
            dateRange,
            checked: false,
            pantrySynced: false,
          }));
          return [...created, ...kept];
        });
        toast(`已按餐单生成清单：需买 ${diff.filter((d) => d.status === 'need_buy').length} 项，待确认 ${diff.filter((d) => d.status === 'need_confirm').length} 项`);
      }, (body) => {
        if (body.summary) {
          toast(`已生成清单：需买 ${body.summary.needBuy} 项 · 需确认 ${body.summary.needConfirm} 项 · 家里已有 ${body.summary.inStock} 项`);
        } else {
          toast('已按餐单生成购买清单');
        }
      });
    },
    addShoppingItem: async (input) => {
      const name = input.name.trim();
      if (!name) return false;
      return commit('/api/shopping', { method: 'POST', body: JSON.stringify(input) }, () => {
        const unit = normalizeUnit(input.unit ?? '');
        const qty = input.quantity ?? null;
        setShoppingItems((current) => [
          {
            id: uid('si'),
            name,
            normalizedName: normalizeIngredientName(name) || name.toLowerCase(),
            category: input.category ?? inferIngredientCategory(name),
            quantity: qty,
            unit,
            rawAmount: input.rawAmount?.trim() || (qty !== null ? `${qty}${unit}` : '1份'),
            status: 'need_buy',
            pantrySummary: '',
            sourcePlanIds: [],
            dateRange: '',
            checked: false,
            pantrySynced: false,
          },
          ...current,
        ]);
        toast(`已加入购买清单「${name}」`);
      }, () => toast(`已加入购买清单「${name}」`));
    },
    updateShoppingItem: async (id, patch) => {
      return commit(`/api/shopping/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }, () => {
        setShoppingItems((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
      });
    },
    removeShoppingItem: async (id) => {
      return commit(`/api/shopping/${id}`, { method: 'DELETE' }, () => {
        setShoppingItems((current) => current.filter((row) => row.id !== id));
      });
    },
    clearBoughtShopping: async () => {
      return commit('/api/shopping/clear-bought', { method: 'POST' }, () => {
        setShoppingItems((current) => current.filter((row) => row.status !== 'bought' && !row.checked));
        toast('已清理已买清单项');
      }, () => toast('已清理已买清单项'));
    },
    restockShoppingItems: async (items) => {
      if (items.length === 0) return false;
      return commit('/api/shopping/restock', { method: 'POST', body: JSON.stringify({ items }) }, () => {
        const today = localDate();
        const syncedIds = new Set(items.map((i) => i.shoppingItemId));
        setShoppingItems((current) => current.map((row) => (
          syncedIds.has(row.id) ? { ...row, status: 'bought', checked: true, pantrySynced: true } : row
        )));
        setPantryItems((current) => [
          ...items.map((i) => ({
            id: uid('pi'),
            name: i.name,
            normalizedName: normalizeIngredientName(i.name) || i.name.toLowerCase(),
            category: i.category ?? inferIngredientCategory(i.name),
            storage: i.storage,
            trackingMode: i.trackingMode,
            quantity: i.trackingMode === 'quantity' ? (i.quantity ?? 1) : null,
            unit: i.trackingMode === 'quantity' ? normalizeUnit(i.unit ?? '') : '',
            stockStatus: 'plenty' as const,
            purchasedAt: today,
            expiresAt: i.expiresAt ?? null,
            remindDaysBefore: i.remindDaysBefore ?? 3,
            note: '',
          })),
          ...current,
        ]);
        toast(`已将 ${items.length} 项食材入库`);
      }, (body) => toast(`已将 ${body.restocked ?? items.length} 项买菜食材入库家中`));
    },
    setTargets: async (next) => {
      return commit('/api/nutrition-target', { method: 'PUT', body: JSON.stringify(next) }, () => {
        setTargetsState(next);
        toast(next.kcal > 0 ? '营养目标已更新' : '已清除营养目标');
      }, () => toast(next.kcal > 0 ? '营养目标已更新' : '已清除营养目标'));
    },
    toggleDevice: async (id) => {
      const device = devices.find((item) => item.id === id);
      if (!device || device.offline) return false;
      return previewControl(device.name, `/api/devices/${encodeURIComponent(id)}/toggle`, [{ id, label: device.name, change: { on: !device.on } }], () => {
        setDevices((current) => current.map((item) => (item.id === id ? { ...item, on: !item.on } : item)));
      });
    },
    controlEntity: async (entityId, action, params = {}, label) => {
      if (!homeActive()) return { ok: false, error: 'disabled' };
      const entity = (home.entities ?? []).find((item) => item.id === entityId);
      const displayName = label || entity?.name || devices.find((d) => d.id === entityId)?.name || entityId;
      if (sourceRef.current === 'demo') {
        const nextOn = action === 'turn_off' || action === 'close_cover' || action === 'lock'
          ? false
          : action === 'turn_on' || action === 'open_cover' || action === 'unlock'
            ? true
            : !(entity?.on ?? devices.find((d) => d.id === entityId)?.on ?? false);
        setDevices((current) => current.map((d) => (d.id === entityId ? { ...d, on: nextOn } : d)));
        toast(`${displayName}已切换（演示）`);
        return { ok: true, outcome: 'confirmed' };
      }
      if (sourceRef.current !== 'api') {
        setWriteMessage('请连接本地服务后再控制设备。');
        return { ok: false, error: 'offline' };
      }
      try {
        const path = `/api/home/entities/${encodeURIComponent(entityId)}/control`;
        const request = ++issued.current;
        const res = await api<{
          preview?: HomePreview;
          control?: { outcome: string; status: string; label: string; error?: string };
          entity?: HomeEntityView;
          snapshot?: RemoteSnapshot;
        }>(path, {
          method: 'POST',
          headers: { 'idempotency-key': mutationKey() },
          body: JSON.stringify({ action, params }),
        });
        if (!homeActive()) return { ok: false, error: 'disabled' };
        if (res.preview) {
          setControl({ title: displayName, path, extraBody: { action, params }, preview: res.preview });
          return { ok: true, previewed: true };
        }
        if (res.snapshot) acceptSnapshot(res.snapshot, request);
        if (res.control?.status === 'failed') {
          toast(`${displayName}控制失败：${res.control.error || '请检查设备状态'}`);
          return { ok: false, outcome: 'rejected', error: res.control.error };
        }
        const suffix = res.control?.outcome === 'accepted' ? '（已发送，等待设备回读）' : '';
        toast(`${displayName} · ${res.control?.label || '已执行'}${suffix}`);
        return { ok: true, outcome: res.control?.outcome ?? 'confirmed' };
      } catch (error) {
        const msg = errorDetail(error);
        toast(`${displayName}控制失败：${msg}`);
        return { ok: false, error: msg };
      }
    },
    controlBatch: async (title, items) => {
      if (!items.length) return false;
      return previewControl(
        title,
        '/api/home/batch/control',
        items.map((item) => ({ id: item.entityId, label: item.entityId, change: { on: item.action !== 'turn_off' } })),
        () => {
          const map = new Map(items.map((i) => [i.entityId, i.action !== 'turn_off']));
          setDevices((current) => current.map((d) => (map.has(d.id) ? { ...d, on: map.get(d.id)! } : d)));
        },
        { items },
      );
    },
    triggerScript: async (entityId, name) => {
      return previewControl(name, `/api/home/scripts/${encodeURIComponent(entityId)}/trigger`, [{ id: entityId, label: name }], () => {
        toast(`已触发脚本「${name}」（演示）`);
      });
    },
    toggleAutomation: async (entityId, on) => {
      return commit(`/api/home/automations/${encodeURIComponent(entityId)}/toggle`, {
        method: 'POST',
        body: JSON.stringify({ on }),
      }, undefined, () => toast(on ? '已启用自动化' : '已停用自动化'));
    },
    triggerAutomation: async (entityId, name) => {
      return previewControl(name, `/api/home/automations/${encodeURIComponent(entityId)}/trigger`, [{ id: entityId, label: name }], () => {
        toast(`已触发自动化「${name}」（演示）`);
      });
    },
    updateHomePreference: async (entityId, patch) => {
      return commit(`/api/home/preferences/${encodeURIComponent(entityId)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }, undefined, () => toast('设备设置已保存'));
    },
    fetchHomeCatalog: async () => {
      if (sourceRef.current !== 'api') return null;
      try {
        return await api<{ areas: HomeAreaView[]; entities: HomeEntityView[] }>('/api/home/catalog');
      } catch (error) {
        toast(`读取实体目录失败：${errorDetail(error)}`);
        return null;
      }
    },
    fetchHomeLogs: async (limit = 50) => {
      if (sourceRef.current !== 'api') return [];
      try {
        const res = await api<{ logs: HomeControlLogView[] }>(`/api/home/logs?limit=${limit}`);
        return res.logs;
      } catch {
        return [];
      }
    },
    unbindDevice: async (id) => {
      return commit(`/api/devices/${id}`, { method: 'DELETE' }, () => {
        setDevices((current) => current.filter((device) => device.id !== id));
        toast('设备已解绑');
      }, () => toast('设备已解绑'));
    },
    bindSampleDevices: async () => {
      return commit('/api/devices/bind-sample', { method: 'POST' }, () => {
        setDevices((current) => {
          const ids = new Set(current.map((device) => device.id));
          const missing = SEED_DEVICES.filter((device) => !ids.has(device.id)).map((device) => ({ ...device }));
          return [...current, ...missing];
        });
        toast('已绑定演示设备');
      }, () => toast('已绑定演示设备'));
    },
    applyScene: async (name) => {
      const steps = devices.flatMap((device) => {
        const next = nextDevice(device, name);
        return next.on === device.on && next.paramValue === device.paramValue ? [] : [{ id: device.id, label: device.name, change: { on: next.on, paramValue: next.paramValue } }];
      });
      return previewControl(name, `/api/scenes/${encodeURIComponent(name)}`, steps, () => applyScene(name));
    },
    bindScene: async (name, target) => {
      return commit(`/api/home/scenes/${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify({ target }) }, () => {
        setHomeState((current) => ({ ...current, sceneBindings: { ...current.sceneBindings, [name]: target } }));
      }, () => toast(target === 'devices' ? `「${name}」改为按设备动作` : `「${name}」已绑到场景`));
    },
    handleAlert: async (id) => {
      return commit(`/api/alerts/${id}/handle`, { method: 'POST' }, () => {
        setAlerts((current) => current.map((alert) => (alert.id === id ? { ...alert, handled: true } : alert)));
        if (id === 'a-filter' || id.startsWith('ha-')) markTip('filter');
        toast('已记下，稍后处理');
      }, () => toast('已记下，稍后处理'));
    },
    saveTripLooks: (id, token) => commit(`/api/trips/${id}/outfits`, { method: 'POST', body: JSON.stringify({ token }) }),
    selectTrip: async (id) => {
      return commit(`/api/trips/${id}/select`, { method: 'POST' }, () => {
        setActiveTripId(id);
      });
    },
    togglePack: async (tripId, packId) => {
      return commit(`/api/trips/${tripId}/packing/${packId}`, { method: 'POST' }, () => {
        setTrips((current) =>
          current.map((trip) =>
            trip.id === tripId
              ? { ...trip, packing: trip.packing.map((item) => (item.id === packId ? { ...item, done: !item.done } : item)) }
              : trip,
          ),
        );
      });
    },
    addTrip: async (input) => {
      return commit('/api/trips', { method: 'POST', body: JSON.stringify(input) }, () => {
        const trip: Trip = {
          id: uid('trip'),
          ...input,
          tickets: [],
          timeline: [{ time: '待定', title: '出发', detail: '时间补上之后会出现在这里' }],
          packing: ['身份证', '充电器', '换洗衣物'].map((text) => ({ id: uid('p'), text, done: false })),
          prepAdopted: false,
        };
        setTrips((current) => [trip, ...current]);
        setActiveTripId(trip.id);
        toast('行程已创建');
      }, () => toast('行程已创建'));
    },
    removeTrip: async (id) => {
      return commit(`/api/trips/${id}`, { method: 'DELETE' }, () => {
        const remaining = trips.filter((trip) => trip.id !== id);
        setTrips(remaining);
        setActiveTripId((selected) => (selected === id ? (remaining[0]?.id ?? '') : selected));
        toast('行程已删除');
      }, () => toast('行程已删除'));
    },
    adoptPrep: async (tripId, confirmation, outfit) => {
      const trip = trips.find((item) => item.id === tripId);
      if (!trip || trip.prepAdopted) return false;
      return commit(`/api/trips/${tripId}/adopt-prep`, { method: 'POST', body: JSON.stringify({ confirmation }) }, () => {
        setTrips((current) => current.map((item) => (item.id === tripId ? { ...item, prepAdopted: true } : item)));
        demoPlan({ date: trip.startDate || today, title: outfit.title, itemIds: outfit.itemIds, tripId });
        markTip('prep');
        toast('已采纳出行准备包');
      }, () => toast('已采纳出行准备包'));
    },
    addExpense: async (input) => {
      return commit('/api/expenses', { method: 'POST', body: JSON.stringify(input) }, () => {
        setExpenses((current) => [{ ...input, id: uid('e') }, ...current]);
        toast('已记上一笔');
      }, () => toast('已记上一笔'));
    },
    previewBills: async (input) => {
      if (sourceRef.current !== 'api') {
        toast('本地服务没开，账单还导不进来');
        return null;
      }
      try {
        const body = await api<{ rows: BillDraft[] }>('/api/bills/preview', { method: 'POST', body: JSON.stringify(input) });
        return body.rows;
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 0;
        toast(status === 503 ? '先在设置里接上能看图的模型' : `这份账单没有读出来：${errorDetail(error)}`);
        return null;
      }
    },
    importExpenses: async (rows) => {
      let receipt: BillImportReceipt | { reviewRows: BillDraft[] } | null = null;
      await commit('/api/bills/import', { method: 'POST', body: JSON.stringify({ rows }) }, undefined, (body) => {
        receipt = body.reviewRows ? { reviewRows: body.reviewRows } : body.receipt ?? null;
      });
      return receipt;
    },
    removeExpense: async (id) => {
      return commit(`/api/expenses/${id}`, { method: 'DELETE' }, () => {
        setExpenses((current) => current.filter((item) => item.id !== id));
        toast('已删除这条流水');
      }, () => toast('已删除这条流水'));
    },
    setBudgets: async (next) => {
      return commit('/api/budgets', { method: 'PUT', body: JSON.stringify(next) }, () => {
        setBudgetsState(next);
        toast('预算已更新');
      }, () => toast('预算已更新'));
    },
    setNotice: async (key, value) => {
      return commit('/api/notices', { method: 'PUT', body: JSON.stringify({ [key]: value }) }, () => {
        setNotices((current) => ({ ...current, [key]: value }));
      });
    },
    setModel: async (input) => {
      return commit('/api/model', { method: 'PUT', body: JSON.stringify(input) }, undefined, () => toast('模型连接已保存'));
    },
    setHome: async (input) => {
      return commit('/api/home', { method: 'PUT', body: JSON.stringify(input) }, undefined, () => toast('家居地址已保存'));
    },
    syncHome: () => commit('/api/home/sync', { method: 'POST' }, undefined, () => toast('已从 Home Assistant 同步设备')),
    parseTrip: async (text) => {
      if (sourceRef.current !== 'api') {
        toast('本地服务没开，行程还解析不了');
        return null;
      }
      try {
        const body = await api<{ draft: ItineraryDraft }>('/api/trips/parse', { method: 'POST', body: JSON.stringify({ text }) });
        return body.draft;
      } catch (error) {
        toast(`这份短信或邮件没有读出行程：${errorDetail(error)}`);
        return null;
      }
    },
    importTrip: (draft) => commit('/api/trips/import', { method: 'POST', body: JSON.stringify({ draft }) }, undefined, body => toast(body.duplicate ? '已打开已有行程' : `已写入「${draft.title}」`)),
    runChain: async (tripId, month) => {
      try {
        const { chain } = await api<{ chain: TripChain }>(`/api/trips/${tripId}/chain${month ? `?month=${encodeURIComponent(month)}` : ''}`, { method: 'POST' });
        return chain;
      } catch (error) { setWriteMessage(`准备包预览失败：${errorDetail(error)}`); return null; }
    },
    adoptTripMeal: async (tripId, name) => {
      return commit(`/api/trips/${tripId}/meal`, { method: 'POST', body: JSON.stringify({ name }) }, () => {
        if (!meals.some((meal) => meal.name === name && meal.date === localDate())) {
          setMeals((current) => [...current, { id: uid('m'), slot: '午餐', name, time: '12:30', date: localDate(), kcal: 420, protein: 42, carb: 18, fat: 16 }]);
        }
        toast(`已记下「${name}」`);
      }, () => toast(`已记下「${name}」`));
    },
    addPackingLine: async (tripId, text) => {
      return commit(`/api/trips/${tripId}/packing`, { method: 'POST', body: JSON.stringify({ text }) }, () => {
        setTrips((current) => current.map((trip) => (
          trip.id === tripId && !trip.packing.some((item) => item.text === text)
            ? { ...trip, packing: [...trip.packing, { id: uid('p'), text, done: false }] }
            : trip
        )));
      });
    },
    editPackingLine: (tripId, packId, text) => commit(`/api/trips/${tripId}/packing/${packId}`, { method: 'PATCH', body: JSON.stringify({ text }) }, () => {
      setTrips(current => current.map(trip => trip.id === tripId ? { ...trip, packing: trip.packing.map(item => item.id === packId ? { ...item, text } : item) } : trip));
    }),
    savePackingTemplate: async (tripId, name) => {
      return commit('/api/packing-templates', { method: 'POST', body: JSON.stringify({ tripId, name }) }, () => {
        const trip = trips.find((item) => item.id === tripId);
        if (!trip) return;
        setPackingTemplates((current) => [...current, { id: uid('pack'), name, items: trip.packing.map((item) => item.text) }]);
        toast(`已保存行李模板「${name}」`);
      }, () => toast(`已保存行李模板「${name}」`));
    },
    applyPackingTemplate: async (tripId, templateId) => {
      return commit(`/api/trips/${tripId}/packing-template`, { method: 'POST', body: JSON.stringify({ templateId }) }, () => {
        const template = packingTemplates.find((item) => item.id === templateId);
        if (!template) return;
        setTrips((current) => current.map((trip) => {
          if (trip.id !== tripId) return trip;
          const owned = new Set(trip.packing.map((item) => item.text));
          const extra = template.items.filter((text) => !owned.has(text)).map((text) => ({ id: uid('p'), text, done: false }));
          return { ...trip, packing: [...trip.packing, ...extra] };
        }));
      });
    },
    addTripExpense: async (tripId, input) => {
      return commit(`/api/trips/${tripId}/expenses`, { method: 'POST', body: JSON.stringify(input) }, () => {
        setExpenses((current) => [{ id: uid('e'), tag: '行', amount: input.amount, date: localDate(), merchant: input.merchant, note: input.kind, tripId }, ...current]);
        toast('已记到这趟行程');
      }, () => toast('已记到这趟行程'));
    },
    adoptActions: async (actions, key, arrangementId) => {
      const ok = await commit('/api/agent/adopt', { method: 'POST', body: JSON.stringify({ key, actions, arrangementId }) }, () => {
        for (const action of actions) {
          const row = action as Partial<OutfitPlan> & { type?: string };
          if (row?.type === 'adopt_outfit' && Array.isArray(row.itemIds)) {
            demoPlan({ date: row.date ?? today, title: row.title || 'AI 穿搭', itemIds: row.itemIds });
          }
        }
        if (key === 'cross') {
          markTip('cross');
          toast('已按衣食住行支记下：风衣、清淡午餐、北京行李和差旅账。家居动作请单独确认');
        }
      }, () => toast(key === 'cross' ? '已按衣食住行支记下：风衣、清淡午餐、北京行李和差旅账。家居动作请单独确认' : '已采纳'));
      if (!ok) return false;
      // Trigger L2 confirmation preview for any physical home actions proposed by the AI agent
      const homeControls = actions.filter((a): a is { type: 'control_home'; entityId: string; action: string; params?: Record<string, unknown>; label?: string } => (
        Boolean(a && typeof a === 'object' && (a as { type?: unknown }).type === 'control_home' && typeof (a as { entityId?: unknown }).entityId === 'string')
      ));
      const scriptAction = actions.find((a): a is { type: 'trigger_script'; entityId: string; label?: string } => (
        Boolean(a && typeof a === 'object' && (a as { type?: unknown }).type === 'trigger_script' && typeof (a as { entityId?: unknown }).entityId === 'string')
      ));
      if (homeControls.length > 0) {
        void value.controlBatch(
          'AI 建议的家居控制动作',
          homeControls.map((c) => ({ entityId: c.entityId, action: c.action, params: c.params })),
        );
      } else if (scriptAction) {
        void value.triggerScript(scriptAction.entityId, scriptAction.label || scriptAction.entityId);
      }
      return true;
    },
    adoptProteinTip: async () => {
      const picked = pickRecipe(recipes, meals.filter((meal) => meal.date === localDate()), targets);
      if (!picked) return false;
      return commit('/api/agent/adopt', { method: 'POST', body: JSON.stringify({ key: 'protein' }) }, () => {
        if (!meals.some((meal) => meal.name === picked.name && meal.date === localDate())) {
          setMeals((current) => [
            ...current,
            { id: uid('m'), slot: picked.slot, name: picked.name, time: '18:30', date: localDate(), kcal: picked.kcal, protein: picked.protein, carb: picked.carb, fat: picked.fat },
          ]);
        }
        markTip('protein');
        toast(`已按建议补上${picked.name}`);
      }, () => toast(`已按建议补上${picked.name}`));
    },
    dismissHomeAlerts: async () => {
      const ids = alerts.filter((alert) => !alert.handled && alert.id.startsWith('ha-')).map((alert) => alert.id);
      for (const id of ids) {
        if (!await value.handleAlert(id)) return false;
      }
      return ids.length > 0;
    },
    adoptFilterTip: async () => {
      return commit('/api/agent/adopt', { method: 'POST', body: JSON.stringify({ key: 'filter' }) }, () => {
        setAlerts((current) => current.map((alert) => (alert.id === 'a-filter' ? { ...alert, handled: true } : alert)));
        markTip('filter');
        toast('已把滤芯更换记进待办');
      }, () => toast('已把滤芯更换记进待办'));
    },
    executeCrossPlan: async (date = today) => {
      return commit('/api/agent/adopt', { method: 'POST', body: JSON.stringify({ key: 'cross', date }) }, () => {
        demoPlan({ date, title: 'AI 穿搭', itemIds: ['w1', 'w2', 'w3'] });
        setMeals((current) => (
          current.some((meal) => meal.name === '鸡胸温蔬藜麦')
            ? current
            : [...current, { id: 'm-cross', slot: '午餐', name: '鸡胸温蔬藜麦', time: '12:40', date: localDate(), kcal: 550, protein: 45, carb: 48, fat: 14 }]
        ));
        markTip('protein');
        setTrips((current) => current.map((trip) => {
          if (trip.id !== 't-bj') return trip;
          const owned = new Set(trip.packing.map((item) => item.text));
          const extra = ['防风风衣', '保暖内胆']
            .filter((text) => !owned.has(text))
            .map((text) => ({ id: uid('p'), text, done: false }));
          return { ...trip, prepAdopted: true, packing: [...trip.packing, ...extra] };
        }));
        setActiveTripId('t-bj');
        markTip('prep');
        setExpenses((current) => (
          current.some((item) => item.id === 'e-cross')
            ? current
            : [{ id: 'e-cross', tag: '行', amount: 2400, date: localDate(), merchant: '差旅专账', note: '技术交流会' }, ...current]
        ));
        setAlerts((current) => current.map((alert) => (alert.id === 'a-filter' ? { ...alert, handled: true } : alert)));
        markTip('filter');
        markTip('cross');
        toast('已按衣食住行支记下：风衣、清淡午餐、北京行李和差旅账。家居动作请单独确认');
      }, () => toast('已采纳跨模块安排'));
    },
    markTip: async (id) => {
      return commit('/api/session/tips', { method: 'POST', body: JSON.stringify({ id }) }, () => {
        markTip(id);
      });
    },
  };

  const syncing = source === 'api' && loaded !== generation;
  return <StoreContext.Provider value={value}>
    {syncing && <main role="status">{writeMessage || '正在同步模块数据…'}
      <button className="btn" onClick={()=>void reconnect()}>重新同步</button></main>}
    <div style={{display:syncing ? 'none' : 'contents'}}>{children}</div>{homeEnabled && control && <HomeConfirmation {...control} saving={saving} message={writeMessage} onConfirm={() => void confirmControl()} onClose={() => setControl(null)} />}</StoreContext.Provider>;
}

// Hook lives next to the provider so pages share one session store.
// oxlint-disable-next-line react/only-export-components
export function useStore() {
  const store = useContext(StoreContext);
  if (!store) throw new Error('Store missing');
  return store;
}
