import { parseMetaTags, safeFetchText, extractUrlAndShareText, type RecipeImportDeps } from './recipeImport.js';
import { blankDraft, draftsFromOrder } from '../wardrobePlan.js';

const platforms = [
  ['天猫', 'tmall.com', 'tmall.hk'], ['淘宝', 'taobao.com', 'tb.cn'],
  ['京东', 'jd.com', '3.cn'], ['抖音', 'douyin.com', 'jinritemai.com'],
  ['小红书', 'xiaohongshu.com', 'xhslink.com'],
];

export async function productImport(text: string, deps: RecipeImportDeps = {}) {
  const { url, shareText } = extractUrlAndShareText(text);
  let host = '';
  try { host = new URL(url).hostname; } catch { /* 文案仍可核对 */ }
  const platform = platforms.find(([, ...domains]) => domains.some(d => host === d || host.endsWith('.' + d)));
  const purchaseChannel = platform?.[0] ?? platforms.find(([name]) => shareText.includes(name))?.[0] ?? '';
  const sourceUrl = platform && !new URL(url).port && /^https?:\/\//i.test(url) && !new URL(url).username && !new URL(url).password ? url : '';
  let title = '';
  if (sourceUrl) {
    try {
      const page = await safeFetchText(sourceUrl, { ...deps, allowHost: host =>
        platforms.some(([, ...domains]) => domains.some(domain => host === domain || host.endsWith('.' + domain))) });
      if (page.status === 200) {
        const meta = parseMetaTags(page.body);
        title = [meta['og:title'], meta.title, meta['og:description'], meta.description].filter(Boolean).join('\n');
      }
    } catch { /* 登录墙或网络不可用时降级为分享文案 */ }
  }
  const draft = draftsFromOrder(title)[0] ?? draftsFromOrder(shareText)[0];
  return { drafts: [{ ...(draft ?? blankDraft()), purchaseChannel, sourceUrl }],
    note: draft ? '请核对商品名称、颜色和规格。' : '未能读取商品详情，请手填或使用商品截图。' };
}
