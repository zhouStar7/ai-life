import { builtIn, discover, catalogCover } from '../recipeCatalog.js';
import type { PrismaClient } from '@prisma/client';
import type { Hono } from 'hono';
import { estimateMeal, mealDate, pickRecipe, recipeTags } from '../dietPlan.js';
import { isLocalDate, localDate } from '../localDate.js';
import { readJson, uid } from '../ids.js';
import { yuanToCents } from '../money.js';
import { readSnapshot } from '../snapshot.js';
import { currentMemberId } from '../requestContext.js';
import { ModelError } from '../adapters/model.js';
import { recognizeMealPhoto, sanitizeMealItems } from '../adapters/mealVision.js';
import { BlockedUrlError, previewRecipeImport } from '../adapters/recipeImport.js';
import { photoData, readDietPhoto, removeUnusedDietPhoto, storeDietPhoto } from '../photos.js';
import {
  buildShoppingDiff, normalizeIngredientName, pantryExpiryInfo,
  inferIngredientCategory,
  normalizeUnit,
  PANTRY_CATEGORIES,
  round2,
  type PantryCategory,
  type RecipeIngredient,
} from '../../../shared/diet.js';

const SLOTS = ['早餐', '午餐', '晚餐', '加餐'];
const ACCURACIES = new Set(['exact', 'estimated', 'unknown']);
const SOURCES = new Set(['photo', 'text', 'recipe', 'plan', 'shortcut', 'manual']);
const PLATFORMS = new Set(['xiaohongshu', 'bilibili', 'xiachufang', 'web', 'manual']);
const PLAN_EDIT_STATUSES = new Set(['planned', 'skipped']);
const CATEGORY_SET = new Set<string>(PANTRY_CATEGORIES);

function positiveNumber(value: unknown, fallback: number) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? round2(num) : fallback;
}

export function sanitizeIngredients(raw: unknown): RecipeIngredient[] {
  if (!Array.isArray(raw)) return [];
  const result: RecipeIngredient[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const name = typeof row.name === 'string' ? row.name.trim().slice(0, 60) : '';
    if (!name) continue;
    const rawQty = row.quantity;
    const qtyNum = rawQty === null || rawQty === undefined || rawQty === '' ? null : Number(rawQty);
    const quantity = qtyNum !== null && Number.isFinite(qtyNum) && qtyNum > 0 ? round2(qtyNum) : null;
    const unit = typeof row.unit === 'string' ? normalizeUnit(row.unit.slice(0, 20)) : '';
    const note = typeof row.note === 'string' ? row.note.trim().slice(0, 60) : '';
    const category: PantryCategory = typeof row.category === 'string' && CATEGORY_SET.has(row.category)
      ? (row.category as PantryCategory)
      : inferIngredientCategory(name);
    result.push({ name, quantity, unit, ...(note ? { note } : {}), category });
    if (result.length >= 60) break;
  }
  return result;
}

export function sanitizeSteps(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((step) => (typeof step === 'string' ? step.trim().slice(0, 400) : ''))
    .filter(Boolean)
    .slice(0, 40);
}

export function registerDiet(app: Hono, db: PrismaClient) {
  app.post('/api/meals/estimate', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const text = String(body.text ?? '').trim();
    if (!text) return c.json({ error: 'invalid' }, 400);
    const recipes = await db.recipe.findMany();
    return c.json({
      draft: estimateMeal(
        text,
        recipes.map((recipe) => ({
          name: recipe.name,
          slot: recipe.slot,
          kcal: recipe.kcal,
          protein: recipe.protein,
          carb: recipe.carb,
          fat: recipe.fat,
        })),
      ),
    });
  });

  app.post('/api/meals/recognize-photo', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (!photoData(body.image)) return c.json({ error: 'invalid_image' }, 400);
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    if (!profile.modelBase) return c.json({ error: 'model_unavailable' }, 503);
    try {
      const draft = await recognizeMealPhoto(
        { baseUrl: profile.modelBase, model: profile.modelName, apiKey: profile.modelKey },
        body.image,
        typeof body.note === 'string' ? body.note : undefined,
      );
      if (!draft) return c.json({ error: 'unreadable' }, 422);
      return c.json({ draft });
    } catch (error) {
      if (error instanceof ModelError) {
        return c.json({ error: error.code, message: error.message }, 503);
      }
      throw error;
    }
  });

  app.get('/api/meals/:id/photo', async (c) => {
    const meal = await db.meal.findUnique({ where: { id: c.req.param('id') }, select: { photo: true } });
    const match = meal ? await readDietPhoto(db, meal.photo) : null;
    if (!match) return c.json({ error: 'missing' }, 404);
    const bytes = Buffer.from(match[2], 'base64');
    return new Response(bytes, {
      headers: {
        'Content-Type': match[1],
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.post('/api/meals', async (c) => {
    const body = await c.req.json();
    if (body.date != null && !isLocalDate(body.date)) return c.json({ error: 'invalid date' }, 400);
    if (!body.name || !SLOTS.includes(body.slot)) return c.json({ error: 'invalid' }, 400);
    if (body.photo !== undefined && body.photo !== '' && !photoData(body.photo)) {
      return c.json({ error: 'invalid_image' }, 400);
    }
    const items = sanitizeMealItems(body.items);
    const accuracy = typeof body.accuracy === 'string' && ACCURACIES.has(body.accuracy)
      ? body.accuracy
      : 'estimated';
    const source = typeof body.source === 'string' && SOURCES.has(body.source)
      ? body.source
      : (body.shortcutDraftId !== undefined ? 'shortcut' : (body.photo ? 'photo' : 'manual'));

    let linkedExpense: { amountCents: bigint; merchant: string; subCategory: string; note: string } | null = null;
    if (body.expense !== undefined && body.expense !== null) {
      if (typeof body.expense !== 'object') return c.json({ error: 'invalid_expense' }, 400);
      const cents = yuanToCents(body.expense.amount);
      if (!cents || cents <= 0n) return c.json({ error: 'invalid_expense' }, 400);
      const merchant = typeof body.expense.merchant === 'string' && body.expense.merchant.trim()
        ? body.expense.merchant.trim().slice(0, 60)
        : String(body.name).trim().slice(0, 60);
      const subCategory = typeof body.expense.subCategory === 'string' ? body.expense.subCategory.trim().slice(0, 20) : '';
      const note = typeof body.expense.note === 'string' && body.expense.note.trim()
        ? body.expense.note.trim().slice(0, 120)
        : `记餐消费：${String(body.name).trim().slice(0, 60)}`;
      linkedExpense = { amountCents: cents, merchant, subCategory, note };
    }

    const buildData = async (client: Pick<PrismaClient, 'dietPhoto'>) => ({
      id: uid('m'),
      slot: body.slot,
      name: String(body.name).trim(),
      time: body.time || '12:30',
      date: mealDate(body.date),
      kcal: Math.max(0, Math.round(Number(body.kcal) || 0)),
      protein: Math.max(0, Math.round(Number(body.protein) || 0)),
      carb: Math.max(0, Math.round(Number(body.carb) || 0)),
      fat: Math.max(0, Math.round(Number(body.fat) || 0)),
      photo: body.photo ? await storeDietPhoto(client, body.photo) : '',
      itemsJson: JSON.stringify(items),
      accuracy,
      source,
      recipeId: typeof body.recipeId === 'string' ? body.recipeId : '',
      servings: positiveNumber(body.servings, 1),
      note: typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '',
    });

    if (body.shortcutDraftId === undefined) {
      await db.$transaction(async (tx) => {
        const data = await buildData(tx);
        await tx.meal.create({ data });
        if (linkedExpense) {
          await tx.expense.create({
            data: {
              id: uid('e'),
              tag: '食',
              subCategory: linkedExpense.subCategory,
              amountCents: linkedExpense.amountCents,
              date: data.date,
              merchant: linkedExpense.merchant,
              note: linkedExpense.note,
            },
          });
        }
      });
    } else {
      const id = body.shortcutDraftId;
      if (typeof id !== 'string' || !String(body.name).trim()) return c.json({ error: 'invalid' }, 400);
      const confirmed = await db.$transaction(async (tx) => {
        const claimed = await tx.quickMealDraft.updateMany({ where: { id, status: 'pending' }, data: { status: 'saved' } });
        if (claimed.count) {
          const data = await buildData(tx);
          await tx.meal.create({ data });
          if (linkedExpense) {
            await tx.expense.create({
              data: {
                id: uid('e'),
                tag: '食',
                subCategory: linkedExpense.subCategory,
                amountCents: linkedExpense.amountCents,
                date: data.date,
                merchant: linkedExpense.merchant,
                note: linkedExpense.note,
              },
            });
          }
          return true;
        }
        return (await tx.quickMealDraft.findUnique({ where: { id }, select: { status: true } }))?.status === 'saved';
      });
      if (!confirmed) return c.json({ error: 'missing' }, 404);
    }
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.patch('/api/meals/:id', async (c) => {
    const body = await c.req.json();
    if (body.date !== undefined && !isLocalDate(body.date)) return c.json({ error: 'invalid date' }, 400);
    if (body.slot !== undefined && !SLOTS.includes(body.slot)) return c.json({ error: 'invalid' }, 400);
    const hasNewPhotoData = typeof body.photo === 'string' && body.photo.startsWith('data:');
    if (hasNewPhotoData && !photoData(body.photo)) return c.json({ error: 'invalid_image' }, 400);

    await db.$transaction(async (tx) => {
      const existing = await tx.meal.findUniqueOrThrow({ where: { id: c.req.param('id') } });
      let nextPhoto = existing.photo;
      if (hasNewPhotoData) {
        nextPhoto = await storeDietPhoto(tx, body.photo);
      } else if (body.photo === '') {
        nextPhoto = '';
      }
      await tx.meal.update({
        where: { id: existing.id },
        data: {
          slot: body.slot ?? existing.slot,
          name: body.name !== undefined ? String(body.name).trim() || existing.name : existing.name,
          time: body.time ?? existing.time,
          date: body.date ?? existing.date,
          kcal: body.kcal !== undefined ? Math.max(0, Math.round(Number(body.kcal) || 0)) : existing.kcal,
          protein: body.protein !== undefined ? Math.max(0, Math.round(Number(body.protein) || 0)) : existing.protein,
          carb: body.carb !== undefined ? Math.max(0, Math.round(Number(body.carb) || 0)) : existing.carb,
          fat: body.fat !== undefined ? Math.max(0, Math.round(Number(body.fat) || 0)) : existing.fat,
          photo: nextPhoto,
          ...(body.items !== undefined ? { itemsJson: JSON.stringify(sanitizeMealItems(body.items)) } : {}),
          ...(typeof body.accuracy === 'string' && ACCURACIES.has(body.accuracy) ? { accuracy: body.accuracy } : {}),
          ...(body.servings !== undefined ? { servings: positiveNumber(body.servings, existing.servings) } : {}),
          ...(typeof body.note === 'string' ? { note: body.note.trim().slice(0, 300) } : {}),
        },
      });
      if (existing.photo && existing.photo !== nextPhoto) {
        await removeUnusedDietPhoto(tx, existing.photo);
      }
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.delete('/api/meals/:id', async (c) => {
    await db.$transaction(async (tx) => {
      const existing = await tx.meal.delete({ where: { id: c.req.param('id') } });
      if (existing.photo) await removeUnusedDietPhoto(tx, existing.photo);
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.get('/api/recipes/:id/catalog-cover', c => {
    const bytes = catalogCover(c.req.param('id'));
    return bytes ? new Response(bytes, { headers: {
      'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    } }) : c.json({ error: 'missing' }, 404);
  });

  app.get('/api/recipes/discover', async c => {
    return c.json(discover(c.req.query(), await db.pantryItem.findMany()));
  });

  app.post('/api/recipes/:id/kitchen', async c => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const { action, servings, date } = body;
    if (!isLocalDate(date) || !Number.isInteger(servings) || servings < 1 || servings > 6 ||
        !['shop', 'finish', 'plan', 'save'].includes(action)) return c.json({ error: 'invalid' }, 400);
    const system = id.startsWith('builtin-') ? builtIn(id) : undefined;
    const personal = system ? null : await db.recipe.findUnique({ where: { id } });
    const dish = system ?? (personal && { ...personal, ingredients: readJson<RecipeIngredient[]>(personal.ingredientsJson, []) });
    if (!dish) return c.json({ error: 'missing' }, 404);
    const today = localDate();
    const factor = servings / Math.max(0.1, dish.servings);
    await db.$transaction(async tx => {
      if (action === 'save' || action === 'plan') {
        let recipeId = id;
        if (system) {
          const { name, tags, slot, kcal, protein, carb, fat, prepMinutes, notes } = system;
          const ingredientsJson = JSON.stringify(system.ingredients);
          const existing = await tx.recipe.findFirst({ where: { name, ingredientsJson, notes } });
          recipeId = existing?.id ?? uid('r');
          if (!existing) await tx.recipe.create({ data: {
            id: recipeId, name, tags: JSON.stringify(tags), slot, kcal, protein, carb, fat, prepMinutes,
            notes, ingredientsJson, stepsJson: JSON.stringify(system.steps), servings: system.servings,
          } });
        }
        if (action === 'plan') await tx.mealPlan.create({ data: {
          id: uid('mp'), date, recipeId, slot: dish.slot, title: dish.name, plannedServings: servings,
        } });
        return;
      }
      const pantry = await tx.pantryItem.findMany({ orderBy: { expiresAt: { sort: 'asc', nulls: 'last' } } });
      if (action === 'shop') {
        const diff = buildShoppingDiff([{ id, recipeId: id, status: 'planned', plannedServings: dish.servings }],
          [dish], pantry, today);
        const pending = await tx.shoppingItem.findMany({ where: { checked: false, status: { in: ['need_buy','need_confirm'] } } });
        for (const item of diff) {
          if (item.status === 'in_stock') continue;
          const { name, normalizedName, category, quantity, unit, rawAmount, status, pantrySummary } = item;
          const existing = pending.find(p => p.normalizedName === normalizedName && normalizeUnit(p.unit) === unit);
          if (!existing) await tx.shoppingItem.create({ data: {
            id: uid('shop'), name, normalizedName, category, quantity, unit, rawAmount, status, pantrySummary,
          } });
          else if (quantity != null && existing.quantity != null && quantity > existing.quantity) {
            await tx.shoppingItem.update({ where: { id: existing.id }, data: { quantity, rawAmount, status, pantrySummary } });
          }
        }
        return;
      }
      const now = new Date();
      await tx.meal.create({ data: {
        id: uid('m'), slot: dish.slot, name: dish.name, date, time: now.toTimeString().slice(0,5),
        kcal: Math.round(dish.kcal * factor), protein: Math.round(dish.protein * factor),
        carb: Math.round(dish.carb * factor), fat: Math.round(dish.fat * factor),
        accuracy: 'estimated', source: 'recipe', recipeId: system ? '' : id, servings,
      } });
      if (body.deduct !== true) return;
      for (const ingredient of dish.ingredients) {
        if (!ingredient.quantity || !ingredient.unit) continue;
        let left = round2(ingredient.quantity * factor);
        for (const p of pantry) {
          if (left <= 0) break;
          if (p.normalizedName !== normalizeIngredientName(ingredient.name) || p.trackingMode !== 'quantity' ||
              !p.quantity || p.stockStatus === 'out' || normalizeUnit(p.unit) !== normalizeUnit(ingredient.unit) ||
              pantryExpiryInfo(p.expiresAt, today, p.remindDaysBefore).status === 'expired') continue;
          const used = Math.min(left, p.quantity);
          p.quantity = round2(p.quantity - used);
          left = round2(left - used);
          await tx.pantryItem.update({ where: { id: p.id }, data: {
            quantity: p.quantity, stockStatus: p.quantity ? p.stockStatus : 'out',
          } });
        }
      }
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.get('/api/recipes', async (c) => c.json((await readSnapshot(db)).recipes));

  app.post('/api/recipes/import/preview', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const urlOrText = typeof body.urlOrText === 'string' ? body.urlOrText.slice(0, 4000) : '';
    const text = typeof body.text === 'string' ? body.text.slice(0, 8000) : '';
    const rawImages = Array.isArray(body.images) ? body.images : [];
    if (rawImages.length > 4) return c.json({ error: 'too_many_images' }, 400);
    const images: string[] = [];
    for (const img of rawImages) {
      if (!photoData(img)) return c.json({ error: 'invalid_image' }, 400);
      images.push(img as string);
    }
    if (!urlOrText.trim() && !text.trim() && images.length === 0) {
      return c.json({ error: 'empty' }, 400);
    }
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    const modelConfig = profile.modelBase
      ? { baseUrl: profile.modelBase, model: profile.modelName, apiKey: profile.modelKey }
      : null;
    try {
      const preview = await previewRecipeImport({ urlOrText, text, images }, modelConfig);
      return c.json(preview);
    } catch (error) {
      if (error instanceof BlockedUrlError) {
        return c.json({ error: 'blocked_url', message: error.message }, 400);
      }
      throw error;
    }
  });

  app.get('/api/diet/suggestion', async (c) => {
    const snap = await readSnapshot(db);
    if (!snap.targets) return c.json({ error: 'module_disabled' }, 409);
    const date = mealDate(c.req.query('date'));
    const recipe = pickRecipe(snap.recipes, snap.meals.filter((meal) => meal.date === date), snap.targets);
    return c.json({ recipe });
  });

  app.post('/api/recipes', async (c) => {
    const body = await c.req.json();
    const name = String(body.name ?? '').trim();
    if (!name || !SLOTS.includes(body.slot)) return c.json({ error: 'invalid' }, 400);
    if (body.cover !== undefined && body.cover !== '' && !photoData(body.cover)) {
      return c.json({ error: 'invalid_image' }, 400);
    }
    const sourcePlatform = typeof body.sourcePlatform === 'string' && PLATFORMS.has(body.sourcePlatform)
      ? body.sourcePlatform
      : 'manual';
    const ingredients = sanitizeIngredients(body.ingredients);
    const steps = sanitizeSteps(body.steps);
    await db.$transaction(async (tx) => {
      const cover = body.cover ? await storeDietPhoto(tx, body.cover) : '';
      await tx.recipe.create({
        data: {
          id: uid('r'),
          name,
          tags: JSON.stringify(recipeTags(body.tags)),
          slot: body.slot,
          kcal: Math.max(0, Math.round(Number(body.kcal) || 0)),
          protein: Math.max(0, Math.round(Number(body.protein) || 0)),
          carb: Math.max(0, Math.round(Number(body.carb) || 0)),
          fat: Math.max(0, Math.round(Number(body.fat) || 0)),
          servings: positiveNumber(body.servings, 1),
          prepMinutes: Math.max(0, Math.round(Number(body.prepMinutes) || 0)),
          ingredientsJson: JSON.stringify(ingredients),
          stepsJson: JSON.stringify(steps),
          sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl.trim().slice(0, 500) : '',
          sourcePlatform,
          cover,
          notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) : '',
        },
      });
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.get('/api/recipes/:id/cover', async (c) => {
    const recipe = await db.recipe.findUnique({ where: { id: c.req.param('id') }, select: { cover: true } });
    const match = recipe ? await readDietPhoto(db, recipe.cover) : null;
    if (!match) return c.json({ error: 'missing' }, 404);
    const bytes = Buffer.from(match[2], 'base64');
    return new Response(bytes, {
      headers: {
        'Content-Type': match[1],
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.patch('/api/recipes/:id', async (c) => {
    const body = await c.req.json();
    if (body.slot !== undefined && !SLOTS.includes(body.slot)) return c.json({ error: 'invalid' }, 400);
    const hasNewCover = typeof body.cover === 'string' && body.cover.startsWith('data:');
    if (hasNewCover && !photoData(body.cover)) return c.json({ error: 'invalid_image' }, 400);

    await db.$transaction(async (tx) => {
      const existing = await tx.recipe.findUniqueOrThrow({ where: { id: c.req.param('id') } });
      let nextCover = existing.cover;
      if (hasNewCover) {
        nextCover = await storeDietPhoto(tx, body.cover);
      } else if (body.cover === '') {
        nextCover = '';
      }
      await tx.recipe.update({
        where: { id: existing.id },
        data: {
          name: body.name !== undefined ? String(body.name).trim() || existing.name : existing.name,
          tags: body.tags !== undefined ? JSON.stringify(recipeTags(body.tags)) : existing.tags,
          slot: body.slot ?? existing.slot,
          kcal: body.kcal !== undefined ? Math.max(0, Math.round(Number(body.kcal) || 0)) : existing.kcal,
          protein: body.protein !== undefined ? Math.max(0, Math.round(Number(body.protein) || 0)) : existing.protein,
          carb: body.carb !== undefined ? Math.max(0, Math.round(Number(body.carb) || 0)) : existing.carb,
          fat: body.fat !== undefined ? Math.max(0, Math.round(Number(body.fat) || 0)) : existing.fat,
          servings: body.servings !== undefined ? positiveNumber(body.servings, existing.servings) : existing.servings,
          prepMinutes: body.prepMinutes !== undefined ? Math.max(0, Math.round(Number(body.prepMinutes) || 0)) : existing.prepMinutes,
          ...(body.ingredients !== undefined ? { ingredientsJson: JSON.stringify(sanitizeIngredients(body.ingredients)) } : {}),
          ...(body.steps !== undefined ? { stepsJson: JSON.stringify(sanitizeSteps(body.steps)) } : {}),
          ...(typeof body.sourceUrl === 'string' ? { sourceUrl: body.sourceUrl.trim().slice(0, 500) } : {}),
          ...(typeof body.sourcePlatform === 'string' && PLATFORMS.has(body.sourcePlatform) ? { sourcePlatform: body.sourcePlatform } : {}),
          ...(typeof body.notes === 'string' ? { notes: body.notes.trim().slice(0, 1000) } : {}),
          cover: nextCover,
        },
      });
      if (existing.cover && existing.cover !== nextCover) {
        await removeUnusedDietPhoto(tx, existing.cover);
      }
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.delete('/api/recipes/:id', async (c) => {
    await db.$transaction(async (tx) => {
      const existing = await tx.recipe.delete({ where: { id: c.req.param('id') } });
      await tx.mealPlan.updateMany({ where: { recipeId: existing.id }, data: { recipeId: '' } });
      if (existing.cover) await removeUnusedDietPhoto(tx, existing.cover);
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/recipes/:id/apply', async (c) => {
    const recipe = await db.recipe.findUniqueOrThrow({ where: { id: c.req.param('id') } });
    const body = await c.req.json().catch(() => ({}));
    if (body.date != null && !isLocalDate(body.date)) return c.json({ error: 'invalid date' }, 400);
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const servings = body.servings !== undefined ? positiveNumber(body.servings, 1) : null;
    const factor = servings !== null ? servings / Math.max(recipe.servings || 1, 0.1) : 1;
    await db.meal.create({
      data: {
        id: uid('m'),
        slot: recipe.slot,
        name: recipe.name,
        time,
        date: body.date ?? localDate(now),
        kcal: Math.round(recipe.kcal * factor),
        protein: Math.round(recipe.protein * factor),
        carb: Math.round(recipe.carb * factor),
        fat: Math.round(recipe.fat * factor),
        accuracy: 'estimated',
        source: 'recipe',
        recipeId: recipe.id,
        servings: servings ?? (recipe.servings || 1),
      },
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.get('/api/meal-plans', async (c) => {
    const from = c.req.query('from');
    const to = c.req.query('to');
    if (from && !isLocalDate(from)) return c.json({ error: 'invalid date' }, 400);
    if (to && !isLocalDate(to)) return c.json({ error: 'invalid date' }, 400);
    const where: { date?: { gte?: string; lte?: string } } = {};
    if (from || to) {
      where.date = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    }
    const rows = await db.mealPlan.findMany({ where, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
    return c.json({
      mealPlans: rows.map(({ memberId: _memberId, createdAt, ...plan }) => ({
        ...plan,
        createdAt: createdAt.toISOString(),
      })),
    });
  });

  app.post('/api/meal-plans', async (c) => {
    const body = await c.req.json();
    const date = body.date ? String(body.date) : localDate();
    if (!isLocalDate(date)) return c.json({ error: 'invalid date' }, 400);
    const recipeId = typeof body.recipeId === 'string' ? body.recipeId.trim() : '';
    const recipe = recipeId ? await db.recipe.findUnique({ where: { id: recipeId } }) : null;
    if (recipeId && !recipe) return c.json({ error: 'missing' }, 404);
    const slot = body.slot ?? recipe?.slot ?? '晚餐';
    if (!SLOTS.includes(slot)) return c.json({ error: 'invalid' }, 400);
    const title = String(body.title ?? recipe?.name ?? '').trim();
    if (!title) return c.json({ error: 'invalid' }, 400);
    const plannedServings = positiveNumber(body.plannedServings, recipe?.servings ?? 1);
    const plan = await db.mealPlan.create({
      data: {
        id: uid('mp'),
        date,
        slot,
        recipeId: recipe ? recipe.id : '',
        title,
        plannedServings,
        status: 'planned',
        mealId: '',
        note: typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '',
      },
    });
    return c.json({ id: plan.id, snapshot: await readSnapshot(db) });
  });

  app.patch('/api/meal-plans/:id', async (c) => {
    const body = await c.req.json();
    if (body.date !== undefined && !isLocalDate(body.date)) return c.json({ error: 'invalid date' }, 400);
    if (body.slot !== undefined && !SLOTS.includes(body.slot)) return c.json({ error: 'invalid' }, 400);
    if (body.status !== undefined && !PLAN_EDIT_STATUSES.has(body.status)) return c.json({ error: 'invalid' }, 400);
    const existing = await db.mealPlan.findUniqueOrThrow({ where: { id: c.req.param('id') } });
    await db.mealPlan.update({
      where: { id: existing.id },
      data: {
        date: body.date ?? existing.date,
        slot: body.slot ?? existing.slot,
        title: body.title !== undefined ? String(body.title).trim() || existing.title : existing.title,
        plannedServings: body.plannedServings !== undefined ? positiveNumber(body.plannedServings, existing.plannedServings) : existing.plannedServings,
        status: existing.status === 'cooked' ? existing.status : (body.status ?? existing.status),
        note: typeof body.note === 'string' ? body.note.trim().slice(0, 300) : existing.note,
      },
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.delete('/api/meal-plans/:id', async (c) => {
    await db.mealPlan.delete({ where: { id: c.req.param('id') } });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/meal-plans/:id/complete', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (body.photo !== undefined && body.photo !== '' && !photoData(body.photo)) {
      return c.json({ error: 'invalid_image' }, 400);
    }
    const planId = c.req.param('id');
    const now = new Date();
    const defaultTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const outcome = await db.$transaction(async (tx) => {
      const existing = await tx.mealPlan.findUnique({ where: { id: planId } });
      if (!existing) return { status: 'missing' as const };
      if (existing.status === 'cooked' && existing.mealId) {
        return { status: 'already' as const, mealId: existing.mealId, recipeIngredients: [] as RecipeIngredient[] };
      }
      const claimed = await tx.mealPlan.updateMany({
        where: { id: planId, status: { not: 'cooked' } },
        data: { status: 'cooked' },
      });
      if (claimed.count === 0) {
        const refreshed = await tx.mealPlan.findUniqueOrThrow({ where: { id: planId } });
        return { status: 'already' as const, mealId: refreshed.mealId, recipeIngredients: [] as RecipeIngredient[] };
      }

      const recipe = existing.recipeId ? await tx.recipe.findUnique({ where: { id: existing.recipeId } }) : null;
      const actualServings = positiveNumber(body.actualServings, existing.plannedServings || 1);
      const baseServings = recipe ? Math.max(recipe.servings || 1, 0.1) : 1;
      const factor = actualServings / baseServings;

      const kcal = body.kcal !== undefined ? Math.max(0, Math.round(Number(body.kcal) || 0)) : (recipe ? Math.round(recipe.kcal * factor) : 0);
      const protein = body.protein !== undefined ? Math.max(0, Math.round(Number(body.protein) || 0)) : (recipe ? Math.round(recipe.protein * factor) : 0);
      const carb = body.carb !== undefined ? Math.max(0, Math.round(Number(body.carb) || 0)) : (recipe ? Math.round(recipe.carb * factor) : 0);
      const fat = body.fat !== undefined ? Math.max(0, Math.round(Number(body.fat) || 0)) : (recipe ? Math.round(recipe.fat * factor) : 0);
      const photo = body.photo ? await storeDietPhoto(tx, body.photo) : '';
      const mealId = uid('m');

      await tx.meal.create({
        data: {
          id: mealId,
          slot: existing.slot,
          name: existing.title,
          time: typeof body.time === 'string' && body.time.trim() ? body.time.trim() : defaultTime,
          date: existing.date,
          kcal,
          protein,
          carb,
          fat,
          photo,
          itemsJson: '[]',
          accuracy: recipe || body.kcal !== undefined ? 'estimated' : 'unknown',
          source: 'plan',
          recipeId: existing.recipeId,
          servings: actualServings,
          note: typeof body.note === 'string' ? body.note.trim().slice(0, 300) : existing.note,
        },
      });
      await tx.mealPlan.update({ where: { id: planId }, data: { mealId } });
      const recipeIngredients = recipe ? readJson<RecipeIngredient[]>(recipe.ingredientsJson, []) : [];
      return { status: 'created' as const, mealId, recipeIngredients };
    });

    if (outcome.status === 'missing') return c.json({ error: 'missing' }, 404);
    return c.json({
      mealId: outcome.mealId,
      alreadyCompleted: outcome.status === 'already',
      recipeIngredients: outcome.recipeIngredients,
      snapshot: await readSnapshot(db),
    });
  });

  app.put('/api/nutrition-target', async (c) => {
    const body = await c.req.json();
    await db.nutritionTarget.update({
      where: { memberId: currentMemberId() },
      data: { kcal: Number(body.kcal) || 0, protein: Number(body.protein) || 0, carb: Number(body.carb) || 0, fat: Number(body.fat) || 0 },
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });
}
