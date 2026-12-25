import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import dns from 'node:dns/promises';
import net from 'node:net';
import { complete, type ModelConfig } from './model.js';
import { extractJson } from '../json.js';
import {
  inferIngredientCategory,
  normalizeUnit,
  PANTRY_CATEGORIES,
  round2,
  type PantryCategory,
  type RecipeIngredient,
  type RecipeSourcePlatform,
} from '../../../shared/diet.js';

const SLOTS = ['早餐', '午餐', '晚餐', '加餐'] as const;
export type MealSlot = (typeof SLOTS)[number];
const CATEGORY_SET = new Set<string>(PANTRY_CATEGORIES);
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 1_000_000;
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export type RecipeImportStatus = 'ok' | 'partial' | 'blocked' | 'manual';

export interface RecipeImportDraft {
  name: string;
  slot: MealSlot;
  tags: string[];
  servings: number;
  prepMinutes: number;
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
  ingredients: RecipeIngredient[];
  steps: string[];
  sourceUrl: string;
  sourcePlatform: RecipeSourcePlatform;
  notes: string;
}

export interface RecipeImportPreview {
  fetchStatus: RecipeImportStatus;
  message: string;
  draft: RecipeImportDraft;
}

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedUrlError';
  }
}

export interface RecipeImportDeps {
  fetchFn?: typeof fetch;
  allowHost?: (host: string) => boolean;
  lookupFn?: (hostname: string) => Promise<string[]>;
}

export function extractUrlAndShareText(raw: string): { url: string; shareText: string } {
  const input = raw.trim();
  if (!input) return { url: '', shareText: '' };
  const match = /(https?:\/\/[^\s<>"'\]）)】]+)/i.exec(input);
  if (!match) return { url: '', shareText: input };
  const url = match[1].replace(/[.,;!?，。；！？、]+$/, '');
  const shareText = `${input.slice(0, match.index)} ${input.slice(match.index + match[0].length)}`
    .replace(/\s+/g, ' ')
    .trim();
  return { url, shareText };
}

export function detectPlatform(url: string): RecipeSourcePlatform {
  if (!url) return 'manual';
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host === 'xhslink.com' || host.endsWith('.xhslink.com')) {
      return 'xiaohongshu';
    }
    if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv' || host.endsWith('.b23.tv')) {
      return 'bilibili';
    }
    if (host === 'xiachufang.com' || host.endsWith('.xiachufang.com')) {
      return 'xiachufang';
    }
    return 'web';
  } catch {
    return 'manual';
  }
}

export function isPrivateIp(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (normalized.startsWith('::ffff:')) {
    return isPrivateIp(normalized.slice(7));
  }
  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && (b === 0 || b === 88 && parts[2] === 99)) return true;
    if (a === 198 && (b === 18 || b === 19 || b === 51 && parts[2] === 100)) return true;
    if (a === 203 && b === 0 && parts[2] === 113) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    if (normalized.includes('%')) return true;
    const [prefix, subnet] = new URL('http://[' + normalized + ']').hostname.slice(1,-1).split(':');
    const group = parseInt(subnet || '0', 16);
    return !/^[23]/.test(prefix) || prefix.length !== 4 || prefix === '2002' ||
      (prefix === '2001' && (group < 512 || group === 0xdb8)) || /^3ff[0-f]$/.test(prefix);
  }
  return true;
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const records = await dns.lookup(hostname, { all: true });
  return records.map((r) => r.address);
}

export async function assertSafePublicUrl(rawUrl: string, lookupFn: (hostname: string) => Promise<string[]> = defaultLookup): Promise<URL> {
  return (await resolvePublic(rawUrl, { lookupFn })).url;
}

async function resolvePublic(rawUrl: string, { lookupFn = defaultLookup, allowHost }: RecipeImportDeps) {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BlockedUrlError('链接格式无效');
  }
  if (/(^|\.)(xiachufang\.com|meishichina\.com|lxjchina\.com)\.?$/i.test(parsed.hostname)) {
    throw new BlockedUrlError('该平台不支持直接读取，请使用有权使用的截图或文字');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BlockedUrlError('仅支持 http 或 https 公开链接');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (parsed.username || parsed.password || parsed.port || (allowHost && !allowHost(host)))
    throw new BlockedUrlError('不支持此目标地址');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new BlockedUrlError('出于安全限制，不允许访问本机或内网地址');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new BlockedUrlError('出于安全限制，不允许访问私有或保留 IP 地址');
    return { url: parsed, address: host };
  }
  let addresses: string[];
  try {
    addresses = await lookupFn(host);
  } catch {
    throw new BlockedUrlError('无法解析链接域名');
  }
  if (addresses.length === 0 || addresses.some((addr) => isPrivateIp(addr))) {
    throw new BlockedUrlError('出于安全限制，目标域名指向内网或保留地址');
  }
  return { url: parsed, address: addresses.find(addr => net.isIPv4(addr)) ?? addresses[0] };
}

async function readBodyLimited(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return await response.text();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      const slice = value.length > limit - size ? value.subarray(0, limit - size) : value;
      chunks.push(slice);
      size += slice.length;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks, size));
}

// Connect directly to the validated IP. Preserve the original host for HTTP and TLS.
function pinnedGet(url: URL, address: string, headers: Record<string,string>, signal: AbortSignal) {
  return new Promise<Response>((resolve, reject) => {
    const secure = url.protocol === 'https:';
    const transport = secure ? https : http;
    const request = transport.request({
      hostname: address, agent: false, path: url.pathname + url.search,
      ...(secure && !net.isIP(url.hostname.replace(/^\[|\]$/g, ''))
        ? { servername: url.hostname } : {}),
      headers: { ...headers, Host: url.host }, signal,
    }, response => {
      const status = response.statusCode ?? 502;
      if (status < 200 || status > 599) {
        response.destroy();
        reject(new Error('无效的响应状态'));
        return;
      }
      const empty = [204,205,304].includes(status);
      if (empty) response.resume();
      resolve(new Response(empty ? null : Readable.toWeb(response) as ReadableStream<Uint8Array>, {
        status, headers: response.headers.location ? { location: response.headers.location } : {},
      }));
    });
    request.on('error', reject);
    request.end();
  });
}

export async function safeFetchText(
  startUrl: string,
  deps: RecipeImportDeps,
  accept = 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
): Promise<{ status: number; finalUrl: string; body: string }> {
  let current = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const { url, address } = await resolvePublic(current, deps);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const headers = { 'User-Agent': BROWSER_UA, Accept: accept, 'Accept-Language': 'zh-CN,zh;q=0.9' };
      const response = deps.fetchFn
        ? await deps.fetchFn(url.href, { method: 'GET', redirect: 'manual', signal: controller.signal, headers })
        : await pinnedGet(url, address, headers, controller.signal);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        void response.body?.cancel().catch(() => {});
        const location = response.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) {
          return { status: response.status, finalUrl: current, body: '' };
        }
        current = new URL(location, url).href;
        continue;
      }
      const body = await readBodyLimited(response, MAX_BODY_BYTES);
      return { status: response.status, finalUrl: current, body };
    } finally {
      clearTimeout(timer);
    }
  }
  return { status: 0, finalUrl: current, body: '' };
}

function decodeHtml(value: string): string {
  const map: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (full, entity: string) => {
    if (!entity.startsWith('#')) return map[entity.toLowerCase()] ?? full;
    const hex = entity[1].toLowerCase() === 'x';
    const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
  });
}

function stripHtmlTags(html: string): string {
  return decodeHtml(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<\/?(?:p|div|li|br|h[1-6]|tr)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export function parseMetaTags(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [tag] of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attrs: Record<string, string> = {};
    for (const [, key, d, s, u] of tag.matchAll(/([^\s=<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs[key.toLowerCase()] = decodeHtml(d ?? s ?? u ?? '');
    }
    const name = (attrs.property ?? attrs.name ?? '').toLowerCase();
    if (name && attrs.content && !out[name]) out[name] = attrs.content.trim();
  }
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch) out.title = decodeHtml(titleMatch[1]).replace(/\s+/g, ' ').trim();
  return out;
}

function parseIsoDurationMinutes(value: unknown): number {
  if (typeof value !== 'string') return 0;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/i.exec(value.trim());
  if (!m) return 0;
  return (Number(m[1] || 0) * 24 * 60) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
}

export function parseIngredientLine(line: string): RecipeIngredient | null {
  const clean = line.replace(/^[-•*·\d.、)\s]+/, '').trim();
  if (!clean) return null;

  // Pattern 1: "番茄 2个" / "鸡胸肉 300g" / "番茄 2 个（去皮）"
  const tailQty = /^([^\d:：]+?)[\s:：]+(\d+(?:\.\d+)?)\s*([a-zA-Z\u4e00-\u9fa5]{1,6})?(?:\s*(.*))?$/.exec(clean);
  if (tailQty) {
    const name = tailQty[1].trim().slice(0, 60);
    const quantity = round2(Number(tailQty[2]));
    const unit = normalizeUnit(tailQty[3] ?? '');
    const note = (tailQty[4] ?? '').trim().slice(0, 60);
    if (name) {
      return { name, quantity: quantity > 0 ? quantity : null, unit, ...(note ? { note } : {}), category: inferIngredientCategory(name) };
    }
  }

  // Pattern 2: "盐 少许" / "生抽 适量"
  const fuzzy = /^([^\s:：]+)[\s:：]+(.+)$/.exec(clean);
  if (fuzzy) {
    const name = fuzzy[1].trim().slice(0, 60);
    const note = fuzzy[2].trim().slice(0, 60);
    if (name) {
      return { name, quantity: null, unit: '', note, category: inferIngredientCategory(name) };
    }
  }

  return { name: clean.slice(0, 60), quantity: null, unit: '', category: inferIngredientCategory(clean) };
}

export function extractJsonLdRecipe(html: string): Partial<RecipeImportDraft> | null {
  const scripts = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const [, raw] of scripts) {
    try {
      const parsed = JSON.parse(raw.trim());
      const candidates: unknown[] = [];
      const pushNode = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          node.forEach(pushNode);
          return;
        }
        const obj = node as Record<string, unknown>;
        if (Array.isArray(obj['@graph'])) pushNode(obj['@graph']);
        candidates.push(obj);
      };
      pushNode(parsed);

      const recipeObj = candidates.find((node) => {
        const type = (node as Record<string, unknown>)['@type'];
        if (typeof type === 'string') return type.toLowerCase() === 'recipe';
        if (Array.isArray(type)) return type.some((t) => typeof t === 'string' && t.toLowerCase() === 'recipe');
        return false;
      }) as Record<string, unknown> | undefined;

      if (!recipeObj) continue;
      const name = typeof recipeObj.name === 'string' ? decodeHtml(recipeObj.name).trim() : '';
      const rawIngredients = Array.isArray(recipeObj.recipeIngredient) ? recipeObj.recipeIngredient : [];
      const ingredients = rawIngredients
        .map((line) => (typeof line === 'string' ? parseIngredientLine(decodeHtml(line)) : null))
        .filter((item): item is RecipeIngredient => item !== null);

      const steps: string[] = [];
      const rawInst = recipeObj.recipeInstructions;
      if (typeof rawInst === 'string') {
        steps.push(...rawInst.split(/\r?\n/).map((s) => decodeHtml(s).trim()).filter(Boolean));
      } else if (Array.isArray(rawInst)) {
        for (const item of rawInst) {
          if (typeof item === 'string' && item.trim()) steps.push(decodeHtml(item).trim());
          else if (item && typeof item === 'object') {
            const text = (item as Record<string, unknown>).text ?? (item as Record<string, unknown>).name;
            if (typeof text === 'string' && text.trim()) steps.push(decodeHtml(text).trim());
          }
        }
      }

      const prepMinutes = parseIsoDurationMinutes(recipeObj.totalTime) || parseIsoDurationMinutes(recipeObj.prepTime) || parseIsoDurationMinutes(recipeObj.cookTime);
      let servings = 2;
      if (typeof recipeObj.recipeYield === 'number' && recipeObj.recipeYield > 0) servings = recipeObj.recipeYield;
      else if (typeof recipeObj.recipeYield === 'string') {
        const m = /(\d+(?:\.\d+)?)/.exec(recipeObj.recipeYield);
        if (m) servings = Math.max(0.5, Number(m[1]));
      }

      const nutrition = recipeObj.nutrition && typeof recipeObj.nutrition === 'object'
        ? (recipeObj.nutrition as Record<string, unknown>)
        : null;
      const numFrom = (v: unknown) => {
        if (typeof v === 'number') return Math.max(0, Math.round(v));
        if (typeof v === 'string') {
          const m = /(\d+(?:\.\d+)?)/.exec(v);
          return m ? Math.max(0, Math.round(Number(m[1]))) : 0;
        }
        return 0;
      };

      const keywords = typeof recipeObj.keywords === 'string'
        ? recipeObj.keywords.split(/[,，、\s]+/).map((t) => t.trim()).filter(Boolean).slice(0, 5)
        : [];

      if (name || ingredients.length > 0 || steps.length > 0) {
        return {
          name,
          servings,
          prepMinutes,
          ingredients,
          steps,
          tags: keywords,
          kcal: nutrition ? numFrom(nutrition.calories) : 0,
          protein: nutrition ? numFrom(nutrition.proteinContent) : 0,
          carb: nutrition ? numFrom(nutrition.carbohydrateContent) : 0,
          fat: nutrition ? numFrom(nutrition.fatContent) : 0,
        };
      }
    } catch {
      continue;
    }
  }
  return null;
}

export function extractBvid(urlOrText: string): string | null {
  const m = /\b(BV[0-9A-Za-z]{10})\b/.exec(urlOrText);
  return m ? m[1] : null;
}

function emptyDraft(sourceUrl: string, sourcePlatform: RecipeSourcePlatform, name = '', notes = ''): RecipeImportDraft {
  return {
    name: name.slice(0, 80),
    slot: '晚餐',
    tags: [],
    servings: 2,
    prepMinutes: 20,
    kcal: 0,
    protein: 0,
    carb: 0,
    fat: 0,
    ingredients: [],
    steps: [],
    sourceUrl,
    sourcePlatform,
    notes: notes.slice(0, 1000),
  };
}

function ruleDraftFromText(rawText: string, base: RecipeImportDraft): RecipeImportDraft {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return base;

  const ingredients: RecipeIngredient[] = [...base.ingredients];
  const steps: string[] = [...base.steps];
  let mode: 'none' | 'ing' | 'step' = 'none';
  let name = base.name;

  for (const line of lines) {
    if (!name && line.length <= 36 && !/^https?:\/\//i.test(line)) {
      name = line.replace(/^[【\[]?|[】\]]?$/g, '').trim();
    }
    if (/^(食材|用料|配料|主料|辅料|调料)[：:\s]*$/.test(line)) {
      mode = 'ing';
      continue;
    }
    if (/^(步骤|做法|制作步骤|教程|方法)[：:\s]*$/.test(line)) {
      mode = 'step';
      continue;
    }
    if (mode === 'ing') {
      const parsed = parseIngredientLine(line);
      if (parsed) ingredients.push(parsed);
    } else if (mode === 'step') {
      steps.push(line.replace(/^\d+[.、)）\s]+/, '').trim());
    } else if (/^\d+[.、)）]\s*.{4,}/.test(line)) {
      steps.push(line.replace(/^\d+[.、)）\s]+/, '').trim());
    } else if (/^[^\s]{1,12}\s+\d+(?:\.\d+)?\s*[g克个颗勺瓣ml毫升斤两块片条根盒袋瓶]/.test(line)) {
      const parsed = parseIngredientLine(line);
      if (parsed) ingredients.push(parsed);
    }
  }

  return {
    ...base,
    name: name || base.name,
    ingredients: ingredients.slice(0, 50),
    steps: steps.slice(0, 30),
    notes: base.notes || (ingredients.length === 0 && steps.length === 0 ? rawText.slice(0, 600) : ''),
  };
}

const LLM_PROMPT = [
  '你是一名专业菜谱结构化整理助手。根据提供的网页文本、视频简介、分享文案或菜谱截图，提炼出结构化家庭菜谱 JSON。',
  '只返回严格 JSON，不要包含解释文字或 markdown 代码块：',
  '{"name":"菜名","slot":"晚餐","tags":["家常","快手"],"servings":2,"prepMinutes":20,"kcal":520,"protein":28,"carb":35,"fat":26,"ingredients":[{"name":"番茄","quantity":2,"unit":"个","note":"去皮切块","category":"蔬菜"},{"name":"盐","quantity":null,"unit":"","note":"少许","category":"调料粮油"}],"steps":["第一步...","第二步..."],"notes":"简要小贴士"}',
  '约束：',
  '1. slot 只能是 早餐、午餐、晚餐、加餐 之一；',
  '2. ingredients 中能拆出数字用量的请填 quantity（正数）和 unit（如 g/个/勺/ml），模糊量（少许/适量）把 quantity 设为 null 并写入 note；',
  '3. category 只能是 蔬菜、肉禽蛋、海鲜、乳品、主食、水果、调料粮油、零食饮品、其他 之一；',
  '4. kcal/protein/carb/fat 为整道菜（servings 份合计）的大致估算非负整数。',
].join('\n');

export function recipeDraftFromModel(content: string, fallback: RecipeImportDraft): RecipeImportDraft | null {
  const parsed = extractJson(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const row = parsed as Record<string, unknown>;
  const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim().slice(0, 80) : fallback.name;

  const ingredients: RecipeIngredient[] = [];
  if (Array.isArray(row.ingredients)) {
    for (const item of row.ingredients) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const ingName = typeof obj.name === 'string' ? obj.name.trim().slice(0, 60) : '';
      if (!ingName) continue;
      const rawQty = obj.quantity;
      const qty = rawQty === null || rawQty === undefined || rawQty === '' ? null : Number(rawQty);
      const unit = typeof obj.unit === 'string' ? normalizeUnit(obj.unit.slice(0, 20)) : '';
      const note = typeof obj.note === 'string' ? obj.note.trim().slice(0, 60) : '';
      const category: PantryCategory = typeof obj.category === 'string' && CATEGORY_SET.has(obj.category)
        ? (obj.category as PantryCategory)
        : inferIngredientCategory(ingName);
      ingredients.push({
        name: ingName,
        quantity: qty !== null && Number.isFinite(qty) && qty > 0 ? round2(qty) : null,
        unit,
        ...(note ? { note } : {}),
        category,
      });
    }
  }

  const steps = Array.isArray(row.steps)
    ? row.steps.map((s) => (typeof s === 'string' ? s.trim().slice(0, 400) : '')).filter(Boolean).slice(0, 40)
    : [];

  if (!name && ingredients.length === 0 && steps.length === 0) return null;

  const slot: MealSlot = typeof row.slot === 'string' && SLOTS.includes(row.slot as MealSlot)
    ? (row.slot as MealSlot)
    : fallback.slot;
  const tags = Array.isArray(row.tags)
    ? row.tags.map((t) => (typeof t === 'string' ? t.trim() : '')).filter(Boolean).slice(0, 6)
    : fallback.tags;
  const nonNegInt = (v: unknown, fb: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : fb;
  };
  const posNum = (v: unknown, fb: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? round2(n) : fb;
  };

  return {
    name: name || fallback.name,
    slot,
    tags,
    servings: posNum(row.servings, fallback.servings || 2),
    prepMinutes: nonNegInt(row.prepMinutes, fallback.prepMinutes),
    kcal: nonNegInt(row.kcal, fallback.kcal),
    protein: nonNegInt(row.protein, fallback.protein),
    carb: nonNegInt(row.carb, fallback.carb),
    fat: nonNegInt(row.fat, fallback.fat),
    ingredients: ingredients.length > 0 ? ingredients : fallback.ingredients,
    steps: steps.length > 0 ? steps : fallback.steps,
    sourceUrl: fallback.sourceUrl,
    sourcePlatform: fallback.sourcePlatform,
    notes: typeof row.notes === 'string' && row.notes.trim() ? row.notes.trim().slice(0, 1000) : fallback.notes,
  };
}

export async function previewRecipeImport(
  input: { urlOrText?: string; text?: string; images?: string[] },
  modelConfig: ModelConfig | null,
  deps: RecipeImportDeps = {},
): Promise<RecipeImportPreview> {
  const combinedRaw = [input.urlOrText ?? '', input.text ?? ''].filter(Boolean).join('\n').trim();
  const { url, shareText } = extractUrlAndShareText(input.urlOrText ?? '');
  const extraText = [shareText, input.text ?? ''].filter(Boolean).join('\n').trim();
  const images = input.images ?? [];
  const platform = detectPlatform(url);

  // If raw urlOrText looks like a non-http scheme (e.g. file:///etc/passwd), block explicitly.
  if (!url && /^[a-z][a-z0-9+.-]*:\/\//i.test((input.urlOrText ?? '').trim())) {
    throw new BlockedUrlError('仅支持 http 或 https 公开链接');
  }

  let draft = emptyDraft(url, platform);
  let collectedText = extraText;
  let fetchStatus: RecipeImportStatus = url ? 'ok' : (images.length > 0 || extraText ? 'ok' : 'manual');
  let message = '';

  if (url) {
    // Validate SSRF before attempting any network call.
    await assertSafePublicUrl(url, deps.lookupFn);

    if (platform === 'bilibili') {
      let bvid = extractBvid(url);
      let finalUrl = url;
      if (!bvid) {
        try {
          const resolved = await safeFetchText(url, deps);
          finalUrl = resolved.finalUrl || url;
          bvid = extractBvid(finalUrl) ?? extractBvid(resolved.body);
        } catch (err) {
          if (err instanceof BlockedUrlError) throw err;
        }
      }
      draft.sourceUrl = finalUrl;
      if (bvid) {
        try {
          const apiRes = await safeFetchText(
            `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
            deps,
            'application/json',
          );
          if (apiRes.status === 200) {
            const payload = JSON.parse(apiRes.body) as {
              code?: number;
              data?: { title?: string; desc?: string; pages?: Array<{ part?: string }> };
            };
            const title = payload.data?.title?.trim() ?? '';
            const desc = payload.data?.desc?.trim() ?? '';
            const parts = (payload.data?.pages ?? []).map((p) => p.part?.trim()).filter(Boolean);
            if (title) draft.name = title.slice(0, 80);
            const biliText = [title, desc, parts.length > 1 ? `分P: ${parts.join(' / ')}` : ''].filter(Boolean).join('\n');
            collectedText = [biliText, extraText].filter(Boolean).join('\n\n');
            const hasRecipeDetails = desc.length >= 25 && /(克|g|个|勺|食材|用料|步骤|做法|毫升|ml|少许|适量)/i.test(desc);
            if (!hasRecipeDetails && images.length === 0 && extraText.length < 25) {
              fetchStatus = 'partial';
              message = '该 B 站视频简介缺少完整配方，已提取标题与原链接；可补充粘贴简介/评论区配方或上传 1–3 张截图一键提取。';
            } else {
              fetchStatus = 'ok';
              message = '已从 B 站视频元数据提取菜谱信息，请核对后保存。';
            }
          } else {
            fetchStatus = 'partial';
            message = '未能读取 B 站视频详情，已保留原链接；可补充配方文案或上传截图提取。';
          }
        } catch (err) {
          if (err instanceof BlockedUrlError) throw err;
          fetchStatus = 'partial';
          message = '读取 B 站接口超时，已保留原链接；可补充配方文案或上传截图提取。';
        }
      } else {
        fetchStatus = 'partial';
        message = '未能从链接中解析出 B 站 BV 号，已保留原链接；可粘贴配方文案或上传截图。';
      }
    } else if (platform === 'xiaohongshu') {
      try {
        const res = await safeFetchText(url, deps);
        draft.sourceUrl = res.finalUrl || url;
        const meta = parseMetaTags(res.body);
        const ogTitle = (meta['og:title'] || meta.title || '').replace(/\s*[-_|]\s*小红书.*$/i, '').trim();
        const ogDesc = (meta['og:description'] || meta.description || '').trim();
        const looksBlocked = res.status === 401 || res.status === 403 || res.status === 429
          || /安全验证|登录|访问受限|captcha/i.test(ogTitle)
          || (!ogDesc && res.body.length < 2000);
        if (ogTitle && !/安全验证|登录/i.test(ogTitle)) draft.name = ogTitle.slice(0, 80);
        const fetchedText = [ogTitle, ogDesc].filter(Boolean).join('\n');
        if (fetchedText && !looksBlocked) {
          collectedText = [fetchedText, extraText].filter(Boolean).join('\n\n');
        }
        if ((looksBlocked || !ogDesc) && images.length === 0 && extraText.length < 25) {
          fetchStatus = 'blocked';
          message = '小红书页面受登录墙/反爬限制，已保留原链接与标题；请粘贴正文文字或上传 1–4 张菜谱截图一键提取。';
        } else {
          fetchStatus = 'ok';
          message = images.length > 0 ? '已结合截图与小红书信息提取菜谱草稿，请核对后保存。' : '已提取小红书菜谱信息，请核对后保存。';
        }
      } catch (err) {
        if (err instanceof BlockedUrlError) throw err;
        fetchStatus = images.length > 0 || extraText.length >= 25 ? 'ok' : 'blocked';
        message = fetchStatus === 'blocked'
          ? '小红书页面抓取受阻，已保留原链接；请粘贴正文文字或上传 1–4 张截图提取。'
          : '已按提供的文字/截图生成草稿并保留小红书原链接。';
      }
    } else {
      // xiachufang or generic public web page
      try {
        const res = await safeFetchText(url, deps);
        draft.sourceUrl = res.finalUrl || url;
        if (res.status >= 200 && res.status < 300 && res.body) {
          const jsonLd = extractJsonLdRecipe(res.body);
          const meta = parseMetaTags(res.body);
          if (jsonLd) {
            draft = {
              ...draft,
              ...jsonLd,
              name: jsonLd.name || (meta['og:title'] || meta.title || '').replace(/\s*[-_|]\s*下厨房.*$/i, '').trim(),
              sourceUrl: draft.sourceUrl,
              sourcePlatform: platform,
            };
            const summaryText = [
              draft.name,
              draft.ingredients.map((i) => `${i.name} ${i.quantity ?? ''}${i.unit} ${i.note ?? ''}`).join('\n'),
              draft.steps.join('\n'),
            ].filter(Boolean).join('\n');
            collectedText = [summaryText, extraText].filter(Boolean).join('\n\n');
            fetchStatus = 'ok';
            message = '已从页面结构化菜谱数据解析草稿，请核对后保存。';
          } else {
            const pageTitle = (meta['og:title'] || meta.title || '').replace(/\s*[-_|]\s*下厨房.*$/i, '').trim();
            if (pageTitle) draft.name = pageTitle.slice(0, 80);
            const stripped = stripHtmlTags(res.body).slice(0, 4500);
            collectedText = [pageTitle, meta['og:description'] || '', stripped, extraText].filter(Boolean).join('\n');
            fetchStatus = stripped.length > 40 || images.length > 0 ? 'ok' : 'partial';
            message = fetchStatus === 'ok'
              ? '已抓取网页正文并生成菜谱草稿，请核对后保存。'
              : '网页正文较少，已保留原链接，可补充文案或截图提取。';
          }
        } else {
          fetchStatus = images.length > 0 || extraText.length >= 25 ? 'ok' : 'blocked';
          message = fetchStatus === 'blocked'
            ? `目标网站返回 HTTP ${res.status}，无法直接抓取；已保留原链接，可粘贴正文或上传截图提取。`
            : '网页受限，已改用你提供的文字/截图生成草稿并保留原链接。';
        }
      } catch (err) {
        if (err instanceof BlockedUrlError) throw err;
        fetchStatus = images.length > 0 || extraText.length >= 25 ? 'ok' : 'blocked';
        message = fetchStatus === 'blocked'
          ? '网页抓取超时或受阻，已保留原链接；可粘贴正文或上传截图提取。'
          : '网页抓取失败，已改用你提供的文字/截图生成草稿并保留原链接。';
      }
    }
  }

  // Apply deterministic rule parsing on text first as baseline.
  if (collectedText) {
    draft = ruleDraftFromText(collectedText, draft);
  }

  // Upgrade with LLM (multimodal if images provided, text LLM if substantial text provided).
  const hasModel = Boolean(modelConfig && modelConfig.baseUrl);
  const shouldCallModel = hasModel && (images.length > 0 || collectedText.length >= 15);
  if (shouldCallModel && modelConfig) {
    try {
      const promptText = [
        draft.sourceUrl ? `来源链接：${draft.sourceUrl}` : '',
        collectedText ? `以下是菜谱相关文本：\n${collectedText.slice(0, 5000)}` : '按顺序合并同一道菜的所有截图，去除重叠内容，提取菜名、食材用量、步骤和营养估算。',
      ].filter(Boolean).join('\n\n');

      const userContent = images.length > 0
        ? [
            { type: 'text' as const, text: promptText },
            ...images.map((img) => ({ type: 'image_url' as const, image_url: { url: img } })),
          ]
        : promptText;

      const modelOutput = await complete(modelConfig, [
        { role: 'system', content: LLM_PROMPT },
        { role: 'user', content: userContent },
      ]);
      const refined = recipeDraftFromModel(modelOutput, draft);
      if (refined) {
        draft = refined;
        if (fetchStatus !== 'partial' || refined.ingredients.length > 0 || refined.steps.length > 0) {
          fetchStatus = 'ok';
          message = images.length > 0
            ? '已通过多模态识图提取结构化菜谱草稿，请核对后保存。'
            : '已提取结构化菜谱草稿，请核对后保存。';
        }
      }
    } catch {
      if (!message) {
        message = '模型暂时不可用，已使用本地规则提取基础草稿，你可直接编辑后保存。';
      }
    }
  } else if (!message) {
    if (images.length > 0 && !hasModel) {
      fetchStatus = 'partial';
      message = '未配置视觉模型，暂无法识别截图内容；你可以先手动填写食材与步骤并保存菜谱。';
    } else if (combinedRaw) {
      message = '已按本地规则整理为可编辑草稿，请核对后保存。';
    } else {
      fetchStatus = 'manual';
      message = '请输入链接、分享文案或上传菜谱截图。';
    }
  }

  if (!draft.name && shareText) {
    draft.name = shareText.split(/[\n。！!？?]/)[0].trim().slice(0, 40);
  }

  return { fetchStatus, message, draft };
}
