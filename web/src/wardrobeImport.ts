import {
  productDraft, TAOBAO_IMPORT_HASH, taobaoProducts, taobaoTextRows, type TaobaoProduct, type TaobaoTextRow,
} from '../../shared/taobaoImport';
import type { ClothingDraft } from './types';
import { blankDraft, draftsFromOrder } from './wardrobePlan';

export type ImportDraft = ClothingDraft & { displayPrice?: number };
export type ImportPreview = { drafts: ImportDraft[]; unreadLinks: number; missingCovers: number };

export function readBookmarkImport(hash: string): TaobaoProduct[] | null {
  if (!hash.startsWith(TAOBAO_IMPORT_HASH) || hash.length > 80 * 1024) return null;
  try {
    const rows = taobaoProducts(JSON.parse(decodeURIComponent(hash.slice(TAOBAO_IMPORT_HASH.length))));
    return rows.length ? rows : null;
  } catch {
    return null;
  }
}

export function localOrderPreview(input: string | TaobaoProduct[]): ImportPreview {
  const rows: TaobaoTextRow[] = typeof input === 'string' ? taobaoTextRows(input) : input.map((product) => ({ product }));
  const preview: ImportPreview = { drafts: [], unreadLinks: 0, missingCovers: 0 };
  for (const { product, url, text, unreadLink } of rows) {
    if (product) {
      preview.drafts.push(productDraft(product, draftsFromOrder, blankDraft));
      if (product.image) preview.missingCovers++;
    } else if (text) {
      preview.drafts.push(...draftsFromOrder(text));
    } else if (url || unreadLink) {
      preview.unreadLinks++;
    }
  }
  return preview;
}
