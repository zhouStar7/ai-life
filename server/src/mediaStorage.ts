import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { MAX_COVER_DATA_LENGTH, MAX_ORIGINAL_BYTES } from '../../shared/wardrobe.js';
import { mediaDirectory } from './databaseEnvironment.js';
import { currentMemberId } from './requestContext.js';

const buckets = ['wardrobe-orig', 'wardrobe-std', 'wardrobe-cutout', 'outfit-photo', 'reference'] as const;
export type MediaBucket = (typeof buckets)[number];
const types = { png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg' } as const;
const reference = /^media:([a-z-]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|webp|jpg))$/;

export function mediaImage(data: unknown, original = false) {
  const maxLength = original ? 4 * Math.ceil(MAX_ORIGINAL_BYTES / 3) + 32 : MAX_COVER_DATA_LENGTH;
  if (typeof data !== 'string' || data.length > maxLength) return null;
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!match || match[2].length % 4) return null;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > MAX_ORIGINAL_BYTES) return null;
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const valid = ext === 'png' ? bytes.toString('hex', 0, 8) === '89504e470d0a1a0a'
    : ext === 'jpg' ? bytes.toString('hex', 0, 3) === 'ffd8ff'
    : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  return valid ? { bytes, ext } : null;
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

// Only the configured root is trusted. Check each child before descending, including on writes.
async function location(ref: string, create: boolean) {
  const match = reference.exec(ref);
  const member = currentMemberId();
  if (!match || !buckets.some(bucket => bucket === match[1]) || !/^[a-zA-Z0-9_-]+$/.test(member)) return null;
  const root = mediaDirectory();
  if (create) await mkdir(root, { recursive: true, mode: 0o700 });
  let dir = root;
  for (const segment of [member, match[1]]) {
    dir = path.join(dir, segment);
    if (create) {
      try { await mkdir(dir, { mode: 0o700 }); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    if (!(await lstat(dir)).isDirectory()) return null;
  }
  return { file: path.join(dir, match[2]), mime: types[match[3] as keyof typeof types] };
}

export async function writeMedia(bucket: MediaBucket, data: string) {
  const image = mediaImage(data, bucket === 'wardrobe-orig');
  if (!image) throw new Error('Invalid wardrobe image');
  const ref = `media:${bucket}/${randomUUID()}.${image.ext}`;
  const target = await location(ref, true);
  if (!target) throw new Error('Invalid media location');
  const handle = await open(target.file, 'wx', 0o600);
  try {
    await handle.writeFile(image.bytes);
  } catch (error) {
    await unlink(target.file);
    throw error;
  } finally {
    await handle.close();
  }
  return ref;
}

export async function readMedia(ref: string) {
  try {
    const target = await location(ref, false);
    if (!target || !(await lstat(target.file)).isFile()) return null;
    const handle = await open(target.file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      return { mime: target.mime, bytes: await handle.readFile() };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export async function deleteMedia(ref: string) {
  try {
    const target = await location(ref, false);
    if (target && (await lstat(target.file)).isFile()) await unlink(target.file);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}
