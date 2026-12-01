export const MAX_TAOBAO_ROWS = 20;
export const MAX_TAOBAO_TEXT = 10_000;
export const TAOBAO_IMPORT_HASH = '#taobao-import=';

export type TaobaoProduct = {
  title: string;
  variant?: string;
  image?: string;
  price?: number;
  displayPrice?: number;
};

const PRODUCT_PATHS: Record<string, string> = {
  'item.taobao.com': '/item.htm',
  'detail.tmall.com': '/item.htm',
  'detail.tmall.hk': '/item.htm',
  'detail.m.tmall.com': '/item.htm',
  'h5.m.taobao.com': '/awp/core/detail.htm',
  'm.intl.taobao.com': '/detail/detail.html',
};
const PRODUCT_HOSTS = new Set(Object.keys(PRODUCT_PATHS));
const SHORT_HOSTS = new Set(['m.tb.cn', 'e.tb.cn', 's.click.taobao.com']);
const IMAGE_HOSTS = new Set(['img.alicdn.com', 'gw.alicdn.com', 'g.alicdn.com', 'gd1.alicdn.com', 'gd2.alicdn.com', 'gd3.alicdn.com', 'gd4.alicdn.com', 'img01.taobaocdn.com', 'img02.taobaocdn.com', 'img03.taobaocdn.com', 'img04.taobaocdn.com']);

function allowedUrl(value: string, hosts: Set<string>) {
  try {
    const url = new URL(value.startsWith('//') ? `https:${value}` : value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port || !hosts.has(url.hostname)) return null;
    url.protocol = 'https:';
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

export function taobaoProductUrl(value: string) {
  const product = allowedUrl(value, PRODUCT_HOSTS);
  if (product && product.pathname === PRODUCT_PATHS[product.hostname] && /^\d{5,24}$/.test(product.searchParams.get('id') ?? '')) {
    return new URL(`${product.pathname}?id=${product.searchParams.get('id')}`, product.origin);
  }
  const short = allowedUrl(value, SHORT_HOSTS);
  return short && short.pathname !== '/' ? short : null;
}

export function isTaobaoShortUrl(url: URL) {
  return SHORT_HOSTS.has(url.hostname);
}

export function taobaoImageUrl(value: string) {
  return allowedUrl(value, IMAGE_HOSTS);
}

function cleanText(value: unknown, limit: number) {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim().slice(0, limit) : '';
}

function amount(value: unknown) {
  return typeof value === 'number' && /^\d{1,14}(\.\d{1,2})?$/.test(String(value)) && value < 2 ** 46 ? value : undefined;
}

export function taobaoProducts(value: unknown): TaobaoProduct[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_TAOBAO_ROWS).flatMap((row) => {
    const title = cleanText(row?.title, 300);
    if (!title) return [];
    const variant = cleanText(row.variant, 120);
    const image = typeof row.image === 'string' && row.image.length <= 1_000 ? taobaoImageUrl(row.image)?.href : undefined;
    return [{ title, variant, image, price: amount(row.price), displayPrice: amount(row.displayPrice) }];
  });
}

export type TaobaoTextRow = { product?: TaobaoProduct; url?: URL; text?: string; unreadLink?: true };

export function taobaoTextRows(value: string): TaobaoTextRow[] {
  const text = value.slice(0, MAX_TAOBAO_TEXT).replace(/\r\n?/g, '\n');
  const links = /https?:\/\/[^\s<>"'，。！、；）》」』】）]+/gi;
  const rows: TaobaoTextRow[] = [];
  for (const line of text.split('\n')) {
    const matches = [...line.matchAll(links)];
    const urls = matches.map(([url]) => taobaoProductUrl(url.replace(/[.,;!?]+$/, ''))).filter((url) => url !== null);
    const withoutLinks = line.replace(links, '').trim();
    if (urls.length || /【(?:淘宝|天猫)[^】]*】|打开(?:手机)?淘宝|复制.*打开.*淘宝/.test(withoutLinks)) {
      const share = withoutLinks.replace(/【(?:淘宝|天猫)[^】]*】/g, ' ');
      const title = cleanText(share.match(/[「『“"]([^」』”"]+)[」』”"]|【([^】]+)】/)?.slice(1).find(Boolean), 300);
      if (title) rows.push({ product: { title }, url: urls.shift() });
      for (const url of urls) rows.push({ url });
      if (!title && !urls.length) rows.push({ unreadLink: true });
    } else if (matches.length) {
      rows.push({ unreadLink: true });
    } else if (withoutLinks) {
      rows.push({ text: withoutLinks });
    }
    if (rows.length >= MAX_TAOBAO_ROWS) break;
  }
  return rows.slice(0, MAX_TAOBAO_ROWS);
}

export function productDraft<T extends { name: string; price?: number | null }>(product: TaobaoProduct, parse: (text: string) => T[], blank: () => T) {
  const name = product.variant ? `${product.title} · ${product.variant}` : product.title;
  return { ...(parse(name)[0] ?? blank()), name, price: product.price, displayPrice: product.displayPrice };
}
