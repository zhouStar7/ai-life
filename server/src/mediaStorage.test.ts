import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { CATEGORIES, migrateLegacyCategory, planOutfit } from '../../shared/wardrobe.js';
import { createApp } from './app.js';
import { openSession } from './auth.js';
import { mediaDirectory, serverRoot } from './databaseEnvironment.js';
import { deleteMedia, readMedia, writeMedia } from './mediaStorage.js';
import { readPhoto, removeUnusedPhoto, storePhoto } from './photos.js';
import { contextualDb, requestContext } from './requestContext.js';
import { seedIfEmpty } from './seed.js';
import { draftsFromOrder } from './wardrobePlan.js';

const dir = await mkdtemp(path.join(tmpdir(), 'ai-life-media-'));
const root = path.join(dir, 'nas');
process.env.AI_LIFE_MEDIA_DIR = root;
process.env.DATABASE_URL = `file:${path.join(dir, 'test.sqlite')}`;
execFileSync(process.execPath, ['--import', 'tsx', 'src/prepareDatabase.ts'], { cwd: serverRoot });
const raw = new PrismaClient();
const db = contextualDb(raw);
after(() => raw.$disconnect());
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const webp = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
const bytes = (data: string) => Buffer.from(data.split(',')[1], 'base64');
const other = { memberId: 'other' };
const garment = { name: '背带裙', color: '白', category: '连衣裙', season: '夏', occasion: '通勤', wears: 7, createdAt: '2026-12-17' };

test('media paths are rooted, opaque and member-scoped, even through symlinks', async () => {
  assert.equal(mediaDirectory({}, dir), path.join(dir, 'data', 'media'));
  const ref = await writeMedia('reference', png);
  assert.match(ref, /^media:reference\/[0-9a-f-]{36}\.png$/);
  const file = path.join(root, 'local', ref.slice(6));
  assert.deepEqual(await readFile(file), bytes(png));
  assert.deepEqual(await readMedia(ref), { mime: 'image/png', bytes: bytes(png) });
  const name = path.basename(file);
  for (const bad of ['../local', 'other', 'linked']) {
    if (bad === 'linked') await symlink(path.join(root, 'local'), path.join(root, bad));
    await requestContext.run({ memberId: bad }, async () => {
      assert.equal(await readMedia(ref), null);
      await deleteMedia(ref);
      if (bad !== 'other') await assert.rejects(writeMedia('reference', png));
    });
  }
  for (const bad of [`media:../../local/reference/${name}`, `media:reference/../reference/${name}`,
    `media:reference/%2e%2e/${name}`, ref + '.js', ref.replace('reference', 'unknown')]) {
    assert.equal(await readMedia(bad), null);
    await deleteMedia(bad);
  }
  const link = `media:reference/${randomUUID()}.png`;
  await symlink(file, path.join(root, 'local', link.slice(6)));
  assert.equal(await readMedia(link), null);
  await deleteMedia(link);
  assert.deepEqual(await readFile(file), bytes(png));
  await assert.rejects(writeMedia('reference', png.replace('png', 'jpeg')));
  await deleteMedia(ref);
  assert.equal(await readMedia(ref), null);
});

test('old photo refs, categories and historical counts survive startup twice', async () => {
  const id = randomUUID();
  await raw.wardrobePhoto.create({ data: { id, data: png } });
  await raw.wardrobeItem.createMany({ data: [
    { ...garment, id: 'old', category: '裙装', cover: `photo:${id}` },
    { ...garment, id: 'bag', ...other, category: '鞋包', name: '托特' },
    { ...garment, id: 'pending', category: '鞋包', name: '夏日款' },
  ] });
  await seedIfEmpty(raw, 'personal');
  await raw.wardrobeItem.update({ where: { id: 'old' }, data: { wears: 8 } });
  await seedIfEmpty(raw, 'personal');
  const old = await db.wardrobeItem.findUniqueOrThrow({ where: { id: 'old' } });
  assert.equal(old.category, '连衣裙');
  assert.equal(old.status, 'wearing');
  assert.equal(old.legacyWears, 7);
  assert.equal((await raw.wardrobeItem.findUniqueOrThrow({ where: { id: 'bag' } })).category, '包袋');
  assert.equal((await db.wardrobeItem.findUniqueOrThrow({ where: { id: 'pending' } })).category, '鞋包');
  assert.deepEqual((await readPhoto(db, old.cover))?.bytes, bytes(png));
  assert.equal(await requestContext.run(other, () => readPhoto(db, old.cover)), null);
  const image = await createApp(raw).request('/api/items/old/cover');
  assert.equal(image.status, 200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), bytes(png));
});

test('new private models enforce member ownership', async () => {
  const row = { id: 'isolated', date: '2026-12-17' };
  await db.outfitPlan.create({ data: row });
  await db.wearLog.create({ data: row });
  await db.wardrobeProfile.create({ data: {} });
  await db.styleSignal.create({ data: { id: row.id, kind: 'favorite' } });
  await db.wishlistItem.create({ data: { id: row.id, name: '鞋', category: '鞋' } });
  await db.calendarEntry.create({ data: row });
  const counts = () => Promise.all([db.outfitPlan.count(), db.wearLog.count(), db.wardrobeProfile.count(),
    db.styleSignal.count(), db.wishlistItem.count(), db.calendarEntry.count()]);
  assert.deepEqual(await counts(), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(await requestContext.run(other, counts), [0, 0, 0, 0, 0, 0]);
});

test('private item originals, covers and outfit photos use files, including idempotent writes', async () => {
  for (const id of ['local', other.memberId]) {
    await raw.member.create({ data: { id, username: id, name: id, passwordHash: '', createdAt: garment.createdAt } });
  }
  await seedIfEmpty(raw, 'personal');
  const cookie = `ailife=${await openSession(raw, 'local')}`;
  const peer = `ailife=${await openSession(raw, other.memberId)}`;
  const app = createApp(raw, { auth: true });
  const write = (url: string, body: unknown, method = 'POST', key = randomUUID()) => app.request(url, {
    method, headers: { cookie, 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body),
  });
  const data = { ...garment, cover: webp, originalCover: png };
  const key = randomUUID();
  const before = await raw.wardrobePhoto.count();
  const created = await write('/api/items', data, 'POST', key);
  assert.equal(created.status, 200);
  assert.equal((await write('/api/items', data, 'POST', key)).headers.get('idempotency-replayed'), 'true');
  const { snapshot } = await created.json();
  const item = snapshot.items.find((row: { id: string }) => row.id.startsWith('w-'));
  const stored = await raw.wardrobeItem.findUniqueOrThrow({ where: { id: item.id } });
  assert.match(stored.cover, /^media:wardrobe-std\/.+\.webp$/);
  assert.match(stored.originalCover, /^media:wardrobe-orig\/.+\.png$/);
  assert.doesNotMatch(JSON.stringify(snapshot), /media:|base64,/);
  const outfit = await (await write('/api/outfits', { photo: png })).json();
  const saved = await raw.outfit.findUniqueOrThrow({ where: { id: outfit.id } });
  assert.match(saved.photo, /^media:outfit-photo\/.+\.png$/);
  assert.equal(await raw.wardrobePhoto.count(), before);
  for (const [url, mime, data] of [[item.cover, 'image/webp', webp], [item.originalCover, 'image/png', png],
    [`/api/outfits/${saved.id}/photo`, 'image/png', png]]) {
    const res = await app.request(url, { headers: { cookie } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('content-type'), mime);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes(data));
    assert.equal((await app.request(url, { headers: { cookie: peer } })).status, 404);
    assert.equal((await app.request(url)).status, 401);
  }
  const url = `/api/items/${item.id}`;
  assert.equal((await write(url, item, 'PATCH')).status, 200);
  assert.equal((await write(url, { cover: stored.cover }, 'PATCH')).status, 400);
  assert.equal((await write('/api/items', { ...data, category: '鞋包' })).status, 400);
  assert.equal((await write(url, { cover: '' }, 'PATCH')).status, 200);
  assert.equal(await readMedia(stored.cover), null);
  assert.equal(await readMedia(stored.originalCover), null);
  assert.equal((await write(`/api/outfits/${saved.id}`, {}, 'DELETE')).status, 200);
  assert.equal(await readMedia(saved.photo), null);
});

test('reference counting and rollback protect existing photos and remove abandoned writes', async () => {
  const ref = await writeMedia('wardrobe-orig', png);
  await db.wardrobeItem.create({ data: { ...garment, id: 'shared', originalCover: ref } });
  await removeUnusedPhoto(db, ref);
  assert.ok(await readMedia(ref));
  let abandoned = '';
  await assert.rejects(db.$transaction(async tx => {
    abandoned = await storePhoto(webp, 'wardrobe-std');
    await tx.wardrobeItem.delete({ where: { id: 'shared' } });
    await removeUnusedPhoto(tx, ref);
    throw new Error('rollback');
  }), /rollback/);
  assert.equal(await readMedia(abandoned), null);
  assert.ok(await readMedia(ref));
  await db.$transaction(async tx => {
    await tx.wardrobeItem.delete({ where: { id: 'shared' } });
    await removeUnusedPhoto(tx, ref);
    assert.ok(await readMedia(ref));
  });
  assert.equal(await readMedia(ref), null);
});

test('all eight categories are recognized and dress, shoe and bag slots stay distinct', () => {
  assert.deepEqual(draftsFromOrder('衬衫\n长裤\n短裙\n礼服裙\n风衣\n凉拖\n斜挎\n围巾').map(row => row.category), CATEGORIES);
  for (const name of ['连衣裙', '背带裙', '吊带裙', '礼服裙']) assert.equal(migrateLegacyCategory('裙装', name), '连衣裙');
  assert.equal(migrateLegacyCategory('裙装', '百褶裙'), '半身裙');
  assert.equal(migrateLegacyCategory('鞋包', '短靴'), '鞋');
  const pieces = ['连衣裙', '上衣', '包袋', '鞋', '外套'].map(category => ({ ...garment, category, id: category }));
  assert.deepEqual(planOutfit(pieces, 0, true, '8°C 阴').itemIds, ['连衣裙', '鞋', '外套']);
  assert.deepEqual(planOutfit(pieces.slice(0, 3), 0, false, '').itemIds, ['连衣裙']);
});
