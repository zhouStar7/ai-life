export const SPEND_TAGS = ['衣', '食', '住', '行'] as const;
export type SpendTag = (typeof SPEND_TAGS)[number];

import type { WardrobeCategory, WardrobeStatus } from '../../shared/wardrobe';
export {
  CATEGORIES,
  type AdviceScore,
  type AdviceVerdict,
  type OutfitAdvice,
  type OutfitCandidate,
  type OutfitPlanResult,
  type OutfitSwapSuggestion,
  type PlanOutfitsOptions,
  type WardrobeCategory,
} from '../../shared/wardrobe';

export const MEAL_SLOTS = ['早餐', '午餐', '晚餐', '加餐'] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export const ROOMS = ['客厅', '卧室', '厨房', '阳台', '玄关'] as const;
export type Room = (typeof ROOMS)[number];

export const SCENES = ['回家', '离家', '睡眠', '影院'] as const;
export type SceneName = (typeof SCENES)[number];

export type AlertLevel = '高' | '中' | '低';
import type { TripDates, TripStatus } from '../../shared/trips';
export type { TripStatus } from '../../shared/trips';
import type {
  MealAccuracy,
  MealFoodItem,
  MealPlanStatus,
  MealSource,
  PantryCategory,
  PantryStockStatus,
  PantryStorage,
  PantryTrackingMode,
  RecipeIngredient,
  RecipeSourcePlatform,
  ShoppingItemStatus,
} from '../../shared/diet';
export type {
  FoodSubCategory,
  MealAccuracy,
  MealFoodItem,
  MealPlanStatus,
  MealSource,
  PantryCategory,
  PantryExpiryStatus,
  PantryStockStatus,
  PantryStorage,
  PantryTrackingMode,
  RecipeIngredient,
  RecipeSourcePlatform,
  ShoppingItemStatus,
} from '../../shared/diet';

export interface ClothingArchive {
  brand?: string | null;
  purchaseDate?: string | null;
  purchaseChannel?: string | null;
  sourceUrl?: string | null;
  sizeInfo?: string | null;
  style?: string | null;
  fit?: string | null;
  material?: string | null;
  thickness?: string | null;
  careInfo?: string | null;
  fitFeeling?: string | null;
  tempMin?: number | null;
  tempMax?: number | null;
  comfort?: number | null;
  liking?: number | null;
}
export interface WardrobeItem extends ClothingArchive {
  storageLocation?: string | null;
  homeLayoutId?: string | null;
  homeRoomId?: string | null;
  homeFurnitureId?: string | null;

  id: string;
  name: string;
  category: WardrobeCategory | '鞋包';
  status?: WardrobeStatus;
  standardized?: boolean;
  originalCover?: string;
  legacyWears?: number | null;
  season: string;
  color: string;
  occasion: string;
  wears: number;
  createdAt: string;
  cover?: string;
  price?: number | null;
}

export interface Outfit {
  layoutJson?: string | null;
  id: string;
  name: string;
  itemIds: string[];
  favorite: boolean;
  date: string;
  photo?: string;
  note?: string;
}

export interface OutfitPlan {
  layoutJson?: string;
  id: string;
  date: string;
  title: string;
  itemIds: string[];
  occasion?: string;
  source?: string;
  tripId?: string | null;
  weatherSummary?: string;
}

export interface WearLog {
  id: string;
  date: string;
  itemIds: string[];
  confirmed: boolean;
  photo?: string;
  occasion?: string;
  note?: string;
  weatherSnapshot?: string | null;
}

export interface OutfitSuggestion {
  title: string;
  reason: string;
  itemIds: string[];
  weather: boolean;
}

export interface Meal {
  id: string;
  slot: MealSlot;
  name: string;
  time: string;
  date: string;
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
  photo?: string;
  items?: MealFoodItem[];
  accuracy?: MealAccuracy;
  source?: MealSource;
  recipeId?: string;
  servings?: number;
  note?: string;
}

export interface PhotoMealDraft {
  name: string;
  slot: MealSlot;
  time: string;
  items: MealFoodItem[];
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
  confidence: 'high' | 'medium' | 'low';
  note: string;
  accuracy: MealAccuracy;
  source: MealSource;
}

export type PhotoMealResult =
  | { status: 'ok'; draft: PhotoMealDraft }
  | { status: 'unavailable' | 'unreadable' | 'failed'; message: string };

export interface RecipeImportDraft {
  name: string;
  slot: MealSlot;
  tags: string[];
  servings: number;
  prepMinutes: number;
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
  ingredients: RecipeIngredient[];
  steps: string[];
  sourceUrl: string;
  sourcePlatform: RecipeSourcePlatform;
  notes: string;
}

export interface RecipeImportPreview {
  fetchStatus: 'ok' | 'partial' | 'blocked' | 'manual';
  message: string;
  draft: RecipeImportDraft;
}

export interface Recipe {
  id: string;
  name: string;
  tags: string[];
  slot: MealSlot;
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
  servings?: number;
  prepMinutes?: number;
  ingredients?: RecipeIngredient[];
  steps?: string[];
  sourceUrl?: string;
  sourcePlatform?: RecipeSourcePlatform;
  cover?: string;
  notes?: string;
}

export interface MealPlan {
  id: string;
  date: string;
  slot: MealSlot;
  recipeId: string;
  title: string;
  plannedServings: number;
  status: MealPlanStatus;
  mealId: string;
  note: string;
  createdAt?: string;
}

export interface PantryItem {
  id: string;
  name: string;
  normalizedName: string;
  category: PantryCategory;
  storage: PantryStorage;
  trackingMode: PantryTrackingMode;
  quantity: number | null;
  unit: string;
  stockStatus: PantryStockStatus;
  purchasedAt: string;
  expiresAt: string | null;
  remindDaysBefore: number;
  note: string;
  updatedAt?: string;
}

export interface ShoppingItem {
  id: string;
  name: string;
  normalizedName: string;
  category: PantryCategory;
  quantity: number | null;
  unit: string;
  rawAmount: string;
  status: ShoppingItemStatus;
  pantrySummary: string;
  sourcePlanIds: string[];
  dateRange: string;
  checked: boolean;
  pantrySynced: boolean;
  createdAt?: string;
}

export interface NutritionTarget {
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
}

import type { HomeAreaView, HomeEntityView } from '../../shared/home';
export type {
  CommandOutcome,
  EntityCapabilities,
  HomeAreaView,
  HomeCategoryTab,
  HomeControlLogView,
  HomeEntityPreferenceView,
  HomeEntityView,
  PreferenceSafety,
  PreferenceVisibility,
  RoomEnvironmentSummary,
  SafetyLevel,
} from '../../shared/home';
export { HOME_CATEGORY_TABS } from '../../shared/home';

export interface SceneOption {
  id: string;
  name: string;
}

export interface HomeLink {
  configured: boolean;
  baseUrl: string;
  connected: boolean;
  realtimeConnected?: boolean;
  syncedAt?: string;
  lastError?: string;
  sceneCatalog: SceneOption[];
  scriptCatalog?: SceneOption[];
  sceneBindings: Partial<Record<SceneName, string>>;
  areas?: HomeAreaView[];
  entities?: HomeEntityView[];
}

export interface ItineraryDraft extends TripDates {
  title: string;
  status: TripStatus;
  transport: string;
  dateLabel: string;
  tickets: TripTicket[];
  timeline: TripNode[];
  packing: string[];
  source?: 'rules' | 'model';
  importId?: string;
  existingTrip?: { id: string; title: string } | null;
}

export interface TripChain {
  packing: string[];
  confirmation: string;
  trip: { id: string; title: string };
  outfit: { title: string; reason: string; itemIds: string[] };
  scene: { name: string; via: 'local' | 'home-assistant' };
  meal: { name: string; slot: string; reason: string };
  budget: { month: string; spent: number; budget: number; remain: number; trip: number };
}

export interface PackingTemplate {
  id: string;
  name: string;
  items: string[];
}

export interface Device {
  id: string;
  name: string;
  room: string;
  kind: '灯' | '空调' | '窗帘' | '电视' | '传感器' | '净水' | '家电' | '门锁';
  on: boolean;
  paramLabel?: string;
  paramValue?: string;
  offline?: boolean;
}

export interface HomeAlert {
  id: string;
  level: AlertLevel;
  title: string;
  detail: string;
  handled: boolean;
}

export interface PackItem {
  id: string;
  text: string;
  done: boolean;
}

export interface TripTicket {
  label: string;
  status: string;
}

export interface TripNode {
  time: string;
  title: string;
  detail: string;
}

export interface Trip extends TripDates {
  destination?: string;
  id: string;
  title: string;
  status: TripStatus;
  transport: string;
  dateLabel: string;
  tickets: TripTicket[];
  timeline: TripNode[];
  packing: PackItem[];
  prepAdopted: boolean;
}

export interface Expense {
  id: string;
  tag: SpendTag;
  subCategory?: string;
  amount: number;
  date: string;
  merchant: string;
  note: string;
  tripId?: string;
}

export type { BillImportReceipt } from '../../shared/bills';
import type { BillIdentity } from '../../shared/bills';

export interface BillDraft extends BillIdentity {
  tag: SpendTag | null;
  amount: number;
  date: string;
  merchant: string;
  note: string;
}

export type ClothingDraft = ClothingArchive & Pick<WardrobeItem, 'status' | 'storageLocation' | 'homeLayoutId' | 'homeRoomId' | 'homeFurnitureId' |  'name' | 'category' | 'season' | 'color' | 'occasion' | 'cover' | 'standardized' | 'originalCover' | 'price'>;

export interface Budgets {
  total: number;
  衣: number;
  食: number;
  住: number;
  行: number;
}

export interface NoticePrefs {
  outfit: boolean;
  budget: boolean;
  device: boolean;
}

export interface Toast {
  id: string;
  message: string;
}
