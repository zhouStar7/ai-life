import { isLocalDate } from '../../localDate';
import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const merge = extendTailwindMerge({ prefix: 'tw' });

export function cn(...values: ClassValue[]) {
  return merge(clsx(values));
}

export function toDate(value?: string) {
  return isLocalDate(value) ? new Date(value + 'T12:00:00') : undefined;
}
