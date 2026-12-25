import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';
import {
  assertSafePublicUrl,
  BlockedUrlError,
  detectPlatform,
  extractBvid,
  extractJsonLdRecipe,
  extractUrlAndShareText,
  previewRecipeImport,
} from './adapters/recipeImport.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-recipe-import-'));
process.env.DATABASE_URL = `file:${path.join(dir, 'test.sqlite')}`;
execSync('npx prisma db push --skip-generate', {
  cwd: path.join(import.meta.dirname, '..'),
  env: process.env,
  stdio: 'pipe',
});

const db = new PrismaClient();
await seedIfEmpty(db, 'personal');
const app = createApp(db);

after(async () => {
  await db.$disconnect();
});

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('M3 extracts URLs from Xiaohongshu share text, detects platforms, and parses Xiachufang JSON-LD', () => {
  const xhs = extractUrlAndShareText('超好吃的番茄牛腩做法！ https://xhslink.com/a/abc123 复制后打开小红书');
  assert.equal(xhs.url, 'https://xhslink.com/a/abc123');
  assert.equal(detectPlatform(xhs.url), 'xiaohongshu');
  assert.match(xhs.shareText, /番茄牛腩/);

  assert.equal(detectPlatform('https://www.bilibili.com/video/BV1xx411c7mD/'), 'bilibili');
  assert.equal(extractBvid('https://www.bilibili.com/video/BV1xx411c7mD/'), 'BV1xx411c7mD');
  assert.equal(detectPlatform('https://www.xiachufang.com/recipe/10001/'), 'xiachufang');

  const html = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    name: '红烧排骨',
    recipeYield: '3人份',
    totalTime: 'PT45M',
    recipeIngredient: ['排骨 500克', '冰糖 20g', '生抽 少许'],
    recipeInstructions: [{ '@type': 'HowToStep', text: '排骨焯水' }, { '@type': 'HowToStep', text: '炒糖色炖煮 35 分钟' }],
    nutrition: { calories: '820 kcal', proteinContent: '48 g' },
  })}</script></head><body></body></html>`;
  const parsed = extractJsonLdRecipe(html);
  assert.ok(parsed);
  assert.equal(parsed.name, '红烧排骨');
  assert.equal(parsed.servings, 3);
  assert.equal(parsed.prepMinutes, 45);
  assert.equal(parsed.kcal, 820);
  assert.equal(parsed.ingredients?.length, 3);
  assert.deepEqual(parsed.ingredients?.[0], { name: '排骨', quantity: 500, unit: 'g', category: '肉禽蛋' });
  assert.equal(parsed.steps?.length, 2);
});

test('M3 SSRF guard blocks loopback, metadata, private IPs, and non-http schemes', async () => {
  await assert.rejects(() => assertSafePublicUrl('http://127.0.0.1:8080/secret'), BlockedUrlError);
  await assert.rejects(() => assertSafePublicUrl('http://169.254.169.254/latest/meta-data/'), BlockedUrlError);
  await assert.rejects(() => assertSafePublicUrl('http://localhost:3000/'), BlockedUrlError);
  await assert.rejects(() => assertSafePublicUrl('file:///etc/passwd'), BlockedUrlError);
  await assert.rejects(
    () => assertSafePublicUrl('https://evil.example.com/recipe', async () => ['10.0.0.5']),
    BlockedUrlError,
  );

  for (const urlOrText of ['http://127.0.0.1/test', 'http://169.254.169.254/', 'file:///etc/passwd']) {
    const res = await app.request('/api/recipes/import/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ urlOrText }),
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'blocked_url');
  }
});

test('M3 handles Xiaohongshu 403 block, Bilibili metadata partial/ok, and multi-image preview without writing DB', async () => {
  const publicLookup = async () => ['93.184.216.34'];
  const recipesBefore = await db.recipe.count();

  // 1) Xiaohongshu blocked (403) degrades gracefully and preserves sourceUrl.
  const xhsPreview = await previewRecipeImport(
    { urlOrText: '低脂鸡胸肉 https://xhslink.com/a/blocked1' },
    null,
    {
      lookupFn: publicLookup,
      fetchFn: async () => new Response('<html><title>安全验证 - 小红书</title></html>', { status: 403 }),
    },
  );
  assert.equal(xhsPreview.fetchStatus, 'blocked');
  assert.equal(xhsPreview.draft.sourceUrl, 'https://xhslink.com/a/blocked1');
  assert.equal(xhsPreview.draft.sourcePlatform, 'xiaohongshu');

  // 2) Bilibili short video with short desc returns partial and keeps title + sourceUrl.
  const biliPreview = await previewRecipeImport(
    { urlOrText: 'https://www.bilibili.com/video/BV1xx411c7mD' },
    null,
    {
      lookupFn: publicLookup,
      fetchFn: async () => new Response(JSON.stringify({
        code: 0,
        data: { title: '五分钟快手蛋炒饭', desc: '点赞关注！', pages: [{ part: '正片' }] },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    },
  );
  assert.equal(biliPreview.fetchStatus, 'partial');
  assert.equal(biliPreview.draft.name, '五分钟快手蛋炒饭');
  assert.equal(biliPreview.draft.sourcePlatform, 'bilibili');

  // 3) Screenshot + text mode sends multimodal payload and parses structured recipe.
  const originalFetch = globalThis.fetch;
  let capturedBody = '';
  globalThis.fetch = async (input, init) => {
    if (String(input).includes('chat/completions')) {
      capturedBody = String(init?.body ?? '');
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              name: '蒜蓉西兰花',
              slot: '晚餐',
              tags: ['减脂', '素菜'],
              servings: 2,
              prepMinutes: 10,
              kcal: 190,
              protein: 9,
              carb: 18,
              fat: 8,
              ingredients: [
                { name: '西兰花', quantity: 300, unit: 'g', category: '蔬菜' },
                { name: '大蒜', quantity: 4, unit: '瓣', category: '蔬菜' },
              ],
              steps: ['西兰花焯水 1 分钟', '蒜末爆香翻炒出锅'],
              notes: '清淡少油',
            }),
          },
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return originalFetch(input, init);
  };

  try {
    await db.profile.update({
      where: { id: 'local' },
      data: { modelBase: 'http://vision.local/v1', modelName: 'vision-test', modelKey: 'k' },
    });
    const res = await app.request('/api/recipes/import/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'recipe-import-preview-1' },
      body: JSON.stringify({
        text: '小红书刷到的减脂素菜',
        images: [TINY_PNG, TINY_PNG],
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.fetchStatus, 'ok');
    assert.equal(body.draft.name, '蒜蓉西兰花');
    assert.equal(body.draft.ingredients.length, 2);
    assert.equal(body.draft.steps.length, 2);
    assert.equal(capturedBody.split(TINY_PNG).length - 1, 2);
    // Preview must NEVER write into Recipe table.
    assert.equal(await db.recipe.count(), recipesBefore);
  } finally {
    globalThis.fetch = originalFetch;
    await db.profile.update({ where: { id: 'local' }, data: { modelBase: '', modelName: '', modelKey: '' } });
  }
});

test('excluded publishers never reach network lookup', async () => {
  for (const domain of ['www.xiachufang.com','meishichina.com','www.lxjchina.com']) {
    await assert.rejects(assertSafePublicUrl('https://'+domain,async()=>assert.fail('unexpected lookup')),BlockedUrlError);
  }
});
