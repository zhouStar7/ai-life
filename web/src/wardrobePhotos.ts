import { api } from './api/client';
import { MAX_COVER_DATA_LENGTH, MAX_ORIGINAL_BYTES } from '../../shared/wardrobe';
import type { ClothingDraft } from './types';
import { blankDraft } from './wardrobePlan';

export async function coverFromFile(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('照片处理失败，请重试。');
    // Browsers without WebP encoding return PNG. Keep alpha even when reducing the size.
    for (const limit of [720, 600, 480]) {
      const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const cover = canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp', 0.85);
      if (cover.length <= MAX_COVER_DATA_LENGTH && cover.startsWith('data:image/')) return cover;
    }
    throw new Error('照片过大，请缩小后重试。');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function standardPhoto(input: { image: string } | { itemId: string }) {
  try {
    const result = await api<{ cover?: string }>('/api/wardrobe/standardize', {
      method: 'POST', body: JSON.stringify(input),
    }, 34000);
    if (!result.cover) return null;
    const image = new Image();
    image.src = result.cover;
    await image.decode();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const size = 720;
    canvas.width = canvas.height = size;
    const scale = size / Math.max(image.width, image.height);
    const w = Math.round(image.width * scale);
    const h = Math.round(image.height * scale);
    ctx.drawImage(image, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    let left = w, top = h, right = -1, bottom = -1, transparent = false;
    for (let i = 0; i < w * h; i++) {
      if (pixels[i * 4 + 3] < 16) { transparent = true; continue; }
      const x = i % w, y = Math.floor(i / w);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (!transparent || right < left) return null;
    const ratio = 0.9 * size / Math.max(right - left + 1, bottom - top + 1);
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(image, (size - (left + right + 1) * ratio) / 2, (size - (top + bottom + 1) * ratio) / 2, w * ratio, h * ratio);
    const cover = canvas.toDataURL('image/webp', 0.92);
    return cover.length <= MAX_COVER_DATA_LENGTH ? cover : null;
  } catch { return null; }
}

export async function itemPhotosFromFile(file: File) {
  if (file.size > MAX_ORIGINAL_BYTES) throw new Error('原图不能超过 16 MB。');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('请选择 PNG、JPEG 或 WebP 图片。');
  const preview = await coverFromFile(file);
  const originalCover = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const cover = await standardPhoto({ image: preview });
  return { cover: cover ?? preview, originalCover, standardized: Boolean(cover) };
}

export async function readClothingPhotos(files: File[], recognize: (image: string) => Promise<ClothingDraft | 'manual' | null>) {
  const drafts: ClothingDraft[] = [];
  let failed = 0;
  for (const file of files) {
    const photos = await itemPhotosFromFile(file).catch(() => null);
    if (!photos) {
      failed += 1;
      continue;
    }
    const result = await recognize(photos.cover).catch(() => null);
    drafts.push({ ...(result && result !== 'manual' ? result : blankDraft()), ...photos });
  }
  return { drafts, failed };
}

export type Replica = { itemIds: string[]; differences: string[]; fit: string };
export async function previewClothing(mode: 'replica' | 'split', file: File) {
  const image = await coverFromFile(file);
  const init = { method: 'POST', body: JSON.stringify({ image }) };
  if (mode === 'replica') return api<Replica>('/api/wardrobe/replica', init, 34000);
  const result = await api<{ drafts: ClothingDraft[] }>('/api/wardrobe/split', init, 34000).catch(() => null);
  if (!result) return { drafts: [{ ...blankDraft(), cover: image }], manual: true };
  return { drafts: result.drafts.map(draft => ({ ...draft, cover: image })) };
}
