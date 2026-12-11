import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';

const PHOTO_PREFIX = 'photo:';
const DIET_PHOTO_PREFIX = 'diet-photo:';
const DATA_IMAGE = /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-zA-Z0-9+/]+={0,2})$/;

type PhotoDb = Pick<Prisma.TransactionClient, 'wardrobePhoto' | 'wardrobeItem' | 'outfit'>;
type DietPhotoDb = Pick<Prisma.TransactionClient, 'dietPhoto' | 'meal' | 'recipe'>;

export function photoData(value: unknown) {
  if (typeof value !== 'string' || value.length > 1_500_000) return null;
  return DATA_IMAGE.exec(value);
}

export async function storePhoto(db: Pick<Prisma.TransactionClient, 'wardrobePhoto'>, data: string) {
  const id = randomUUID();
  await db.wardrobePhoto.create({ data: { id, data } });
  return `${PHOTO_PREFIX}${id}`;
}

export function coverUrl(id: string, cover: string) {
  if (!cover) return '';
  const url = `/api/items/${encodeURIComponent(id)}/cover`;
  return cover.startsWith(PHOTO_PREFIX) ? `${url}?v=${encodeURIComponent(cover.slice(PHOTO_PREFIX.length))}` : url;
}

export function outfitPhotoUrl(id: string, photo: string) {
  if (!photo) return '';
  const url = `/api/outfits/${encodeURIComponent(id)}/photo`;
  return photo.startsWith(PHOTO_PREFIX) ? `${url}?v=${encodeURIComponent(photo.slice(PHOTO_PREFIX.length))}` : url;
}

export async function readPhoto(db: Pick<Prisma.TransactionClient, 'wardrobePhoto'>, cover: string) {
  if (!cover.startsWith(PHOTO_PREFIX)) return photoData(cover);
  const row = await db.wardrobePhoto.findUnique({ where: { id: cover.slice(PHOTO_PREFIX.length) } });
  return photoData(row?.data);
}

export async function removeUnusedPhoto(db: PhotoDb, cover: string) {
  if (!cover.startsWith(PHOTO_PREFIX)) return;
  const [itemRefs, outfitRefs] = await Promise.all([
    db.wardrobeItem.count({ where: { cover } }),
    db.outfit.count({ where: { photo: cover } }),
  ]);
  if (itemRefs + outfitRefs === 0) await db.wardrobePhoto.deleteMany({ where: { id: cover.slice(PHOTO_PREFIX.length) } });
}

export async function storeDietPhoto(db: Pick<Prisma.TransactionClient, 'dietPhoto'>, data: string) {
  const id = randomUUID();
  await db.dietPhoto.create({ data: { id, data } });
  return `${DIET_PHOTO_PREFIX}${id}`;
}

export function mealPhotoUrl(id: string, photo: string) {
  if (!photo) return '';
  const url = `/api/meals/${encodeURIComponent(id)}/photo`;
  return photo.startsWith(DIET_PHOTO_PREFIX) ? `${url}?v=${encodeURIComponent(photo.slice(DIET_PHOTO_PREFIX.length))}` : url;
}

export function recipeCoverUrl(id: string, cover: string) {
  if (!cover) return '';
  const url = `/api/recipes/${encodeURIComponent(id)}/cover`;
  return cover.startsWith(DIET_PHOTO_PREFIX) ? `${url}?v=${encodeURIComponent(cover.slice(DIET_PHOTO_PREFIX.length))}` : url;
}

export async function readDietPhoto(db: Pick<Prisma.TransactionClient, 'dietPhoto'>, ref: string) {
  if (!ref) return null;
  if (!ref.startsWith(DIET_PHOTO_PREFIX)) return photoData(ref);
  const row = await db.dietPhoto.findUnique({ where: { id: ref.slice(DIET_PHOTO_PREFIX.length) } });
  return photoData(row?.data);
}

export async function removeUnusedDietPhoto(db: DietPhotoDb, ref: string) {
  if (!ref.startsWith(DIET_PHOTO_PREFIX)) return;
  const [mealRefs, recipeRefs] = await Promise.all([
    db.meal.count({ where: { photo: ref } }),
    db.recipe.count({ where: { cover: ref } }),
  ]);
  if (mealRefs + recipeRefs === 0) {
    await db.dietPhoto.deleteMany({ where: { id: ref.slice(DIET_PHOTO_PREFIX.length) } });
  }
}
