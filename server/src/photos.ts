import { randomUUID } from 'node:crypto';
import { deleteMedia, readMedia, writeMedia, type MediaBucket } from './mediaStorage.js';
import { currentMemberId, requestContext } from './requestContext.js';
import type { Prisma } from '@prisma/client';

const PHOTO_PREFIX = 'photo:';
const DIET_PHOTO_PREFIX = 'diet-photo:';
const DATA_IMAGE = /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-zA-Z0-9+/]+={0,2})$/;

type PhotoDb = Pick<Prisma.TransactionClient, 'wardrobePhoto' | 'wardrobeItem' | 'outfit' | 'wearLog' | 'wishlistItem'>;
type DietPhotoDb = Pick<Prisma.TransactionClient, 'dietPhoto' | 'meal' | 'recipe'>;

export function photoData(value: unknown) {
  if (typeof value !== 'string' || value.length > 1_500_000) return null;
  return DATA_IMAGE.exec(value);
}

export async function storePhoto(data: string, bucket: MediaBucket) {
  const ref = await writeMedia(bucket, data);
  requestContext.getStore()?.files?.rollback.push(() => deleteMedia(ref));
  return ref;
}

function photoUrl(url: string, ref: string) {
  if (!ref) return '';
  const version = ref.startsWith(PHOTO_PREFIX) ? ref.slice(PHOTO_PREFIX.length)
    : ref.startsWith('media:') ? ref.split('/').at(-1) : '';
  return version ? `${url}?v=${encodeURIComponent(version)}` : url;
}

export function coverUrl(id: string, cover: string, original = false) {
  const url = photoUrl(`/api/items/${encodeURIComponent(id)}/cover`, cover);
  if (!original || !url) return url;
  return `${url}${url.includes('?') ? '&' : '?'}original=1`;
}

export function wearPhotoUrl(id: string, photo: string) {
  return photoUrl(`/api/wardrobe/wear-logs/${encodeURIComponent(id)}/photo`, photo);
}

export function outfitPhotoUrl(id: string, photo: string) {
  return photoUrl(`/api/outfits/${encodeURIComponent(id)}/photo`, photo);
}

export async function readPhoto(db: Pick<Prisma.TransactionClient, 'wardrobePhoto'>, cover: string) {
  if (cover.startsWith('media:')) return readMedia(cover);
  const image = cover.startsWith(PHOTO_PREFIX)
    ? photoData((await db.wardrobePhoto.findUnique({
      where: { id: cover.slice(PHOTO_PREFIX.length), memberId: currentMemberId() },
    }))?.data)
    : photoData(cover);
  return image ? { mime: image[1], bytes: Buffer.from(image[2], 'base64') } : null;
}

export async function removeUnusedPhoto(db: PhotoDb, cover: string) {
  if (!cover.startsWith(PHOTO_PREFIX) && !cover.startsWith('media:')) return;
  const memberId = currentMemberId();
  const where = { memberId, OR: [{ cover }, { originalCover: cover }] };
  const counts = await Promise.all([
    db.wardrobeItem.count({ where }),
    db.wishlistItem.count({ where }),
    db.outfit.count({ where: { memberId, photo: cover } }),
    db.wearLog.count({ where: { memberId, photo: cover } }),
  ]);
  if (counts.some(Boolean)) return;
  if (cover.startsWith(PHOTO_PREFIX)) {
    await db.wardrobePhoto.deleteMany({ where: { id: cover.slice(PHOTO_PREFIX.length), memberId } });
    return;
  }
  const files = requestContext.getStore()?.files;
  if (files) files.commit.push(() => deleteMedia(cover));
  else await deleteMedia(cover);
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
