import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { contextualDb, requestContext } from './requestContext.js';
import { readDietPhoto, removeUnusedDietPhoto, storeDietPhoto } from './photos.js';
import {
  addLocalDays,
  normalizeIngredientName,
  normalizeUnit,
  pantryExpiryInfo,
  sortPantryItems,
} from '../../shared/diet.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-diet-m0-'));
process.env.DATABASE_URL = `file:${path.join(dir, 'test.sqlite')}`;
execSync('npx prisma db push --skip-generate', {
  cwd: path.join(import.meta.dirname, '..'),
  env: process.env,
  stdio: 'pipe',
});

const rawDb = new PrismaClient();
const db = contextualDb(rawDb);

after(async () => {
  await rawDb.$disconnect();
});

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('M0 shared diet normalization and expiry helpers handle synonyms and boundaries', () => {
  assert.equal(normalizeIngredientName(' 西红柿（去皮） '), '番茄');
  assert.equal(normalizeIngredientName('土鸡蛋'), '鸡蛋');
  assert.equal(normalizeIngredientName('生抽酱油'), '生抽');
  assert.equal(normalizeUnit('克'), 'g');
  assert.equal(normalizeUnit('G'), 'g');
  assert.equal(normalizeUnit('公斤'), 'kg');
  assert.equal(normalizeUnit('颗'), '个');

  assert.equal(addLocalDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addLocalDays('2028-02-28', 2), '2028-03-01');

  assert.deepEqual(pantryExpiryInfo(null, '2026-12-06'), { status: 'none', daysLeft: null, label: '未设保质期' });
  assert.deepEqual(pantryExpiryInfo('2026-12-05', '2026-12-06', 3), { status: 'expired', daysLeft: -1, label: '已过期 1 天' });
  assert.deepEqual(pantryExpiryInfo('2026-12-06', '2026-12-06', 3), { status: 'expiring_soon', daysLeft: 0, label: '今天到期' });
  assert.deepEqual(pantryExpiryInfo('2026-12-09', '2026-12-06', 3), { status: 'expiring_soon', daysLeft: 3, label: '剩 3 天' });
  assert.deepEqual(pantryExpiryInfo('2026-12-10', '2026-12-06', 3), { status: 'fresh', daysLeft: 4, label: '剩 4 天' });

  const sorted = sortPantryItems([
    { name: '盐', stockStatus: 'plenty', expiresAt: null },
    { name: '鸡胸肉', stockStatus: 'plenty', expiresAt: '2026-12-08', remindDaysBefore: 3 },
    { name: '生菜', stockStatus: 'plenty', expiresAt: '2026-12-05', remindDaysBefore: 3 },
    { name: '牛奶', stockStatus: 'out', expiresAt: '2026-12-04', remindDaysBefore: 3 },
    { name: '胡萝卜', stockStatus: 'plenty', expiresAt: '2026-12-20', remindDaysBefore: 3 },
  ], '2026-12-06');
  assert.deepEqual(sorted.map((item) => item.name), ['生菜', '鸡胸肉', '胡萝卜', '盐', '牛奶']);
});

test('M0 private diet models strictly isolate data across members', async () => {
  let alicePhotoRef = '';
  await requestContext.run({ memberId: 'member-alice' }, async () => {
    alicePhotoRef = await storeDietPhoto(db, TINY_PNG);
    assert.ok(alicePhotoRef.startsWith('diet-photo:'));
    assert.ok(await readDietPhoto(db, alicePhotoRef));

    await db.mealPlan.create({
      data: { id: 'mp-alice', date: '2026-12-06', slot: '晚餐', title: '番茄炒蛋' },
    });
    await db.pantryItem.create({
      data: { id: 'pi-alice', name: '番茄', normalizedName: '番茄', storage: '冷藏' },
    });
    await db.shoppingItem.create({
      data: { id: 'si-alice', name: '鸡蛋', normalizedName: '鸡蛋', status: 'need_buy' },
    });
  });

  await requestContext.run({ memberId: 'member-bob' }, async () => {
    assert.equal(await readDietPhoto(db, alicePhotoRef), null);
    assert.equal(await db.mealPlan.findUnique({ where: { id: 'mp-alice' } }), null);
    assert.equal(await db.pantryItem.findUnique({ where: { id: 'pi-alice' } }), null);
    assert.equal(await db.shoppingItem.findUnique({ where: { id: 'si-alice' } }), null);

    const delPlan = await db.mealPlan.deleteMany({ where: { id: 'mp-alice' } });
    const delPantry = await db.pantryItem.deleteMany({ where: { id: 'pi-alice' } });
    const delShop = await db.shoppingItem.deleteMany({ where: { id: 'si-alice' } });
    assert.equal(delPlan.count, 0);
    assert.equal(delPantry.count, 0);
    assert.equal(delShop.count, 0);
  });

  await requestContext.run({ memberId: 'member-alice' }, async () => {
    assert.ok(await db.mealPlan.findUnique({ where: { id: 'mp-alice' } }));
    assert.ok(await db.pantryItem.findUnique({ where: { id: 'pi-alice' } }));
    assert.ok(await db.shoppingItem.findUnique({ where: { id: 'si-alice' } }));

    // Referenced photo stays; unreferenced photo gets cleaned up.
    await db.meal.create({
      data: {
        id: 'm-alice-photo',
        slot: '午餐',
        name: '番茄炒蛋',
        time: '12:00',
        date: '2026-12-06',
        kcal: 300,
        protein: 15,
        carb: 12,
        fat: 18,
        photo: alicePhotoRef,
      },
    });
    await removeUnusedDietPhoto(db, alicePhotoRef);
    assert.ok(await readDietPhoto(db, alicePhotoRef));

    await db.meal.delete({ where: { id: 'm-alice-photo' } });
    await removeUnusedDietPhoto(db, alicePhotoRef);
    assert.equal(await readDietPhoto(db, alicePhotoRef), null);
  });
});
