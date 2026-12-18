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

export async function itemPhotosFromFile(file: File) {
  if (file.size > MAX_ORIGINAL_BYTES) throw new Error('原图不能超过 16 MB。');
  const cover = await coverFromFile(file);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return { cover, originalCover: cover };
  const originalCover = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return { cover, originalCover };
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
