import {
  adviseOutfitRules,
  isValidOutfitCombination,
  normalizeCloset,
  resolveModelLook,
  missingSlotsFor,
  planOutfits,
  type AdviceScore,
  type ClosetItem,
  type OutfitAdvice,
  type OutfitCandidate,
  type OutfitSwapSuggestion,
  type PlanOutfitsOptions,
} from '../../../shared/wardrobe.js';
import { extractJson } from '../json.js';
import { complete, type ModelConfig } from './model.js';

const SUGGEST_PROMPT = [
  '你是私人穿搭助手。请只从给出的单品 id 中组合最多 3 套风格有明显区分的穿搭方案，不要因为穿次少而强推某件单品。',
  '只返回 JSON：{"outfits":[{"itemIds":[""],"styleTag":"","occasion":"","reason":"","tradeoff":""}]}。',
  '硬性规则：1) 连衣裙与上衣、裤装、半身裙严格互斥，可搭外套/鞋/包袋/配饰；2) 裤装与半身裙互斥；3) 鞋只能从分类为「鞋」的单品选，包袋与配饰绝不能代替鞋；4) 气温低于 18°C 或有雨/冷/降温时优先加外套，低于 12°C 或要求叠穿时支持两件上衣秋冬叠穿；5) 每套单品组合不得重复，若指定了围绕单品则每套必须包含它，被排除单品绝不可出现。',
].join('');

const ADVISE_PROMPT = [
  '你是私人穿搭顾问。请结合天气、场合与用户微调诉求，从配色、版型、天气适配、场合适配四个维度客观评价当前搭配，并只从给出的可用衣橱单品 id 里提出最多 3 条可落地的单品替换建议。',
  '只返回 JSON：{"summary":"","scores":{"color":{"verdict":"推荐|可优化|注意","comment":""},"silhouette":{"verdict":"推荐|可优化|注意","comment":""},"weather":{"verdict":"推荐|可优化|注意","comment":""},"occasion":{"verdict":"推荐|可优化|注意","comment":""}},"swaps":[{"replaceItemId":"","replacementItemId":"","reason":"","effectSummary":"","dimension":"color|silhouette|weather|occasion"}]}。',
  '硬性规则：replaceItemId 必须是当前搭配中的 id；replacementItemId 必须是可用衣橱中未在当前搭配里的同槽位单品 id；替换后必须遵守连衣裙互斥和鞋/包分离规则；禁止编造不存在的单品 id。',
].join('');

function canonicalKey(ids: string[]): string {
  return [...new Set(ids)].sort().join(',');
}

function validateModelOutfit(
  raw: Record<string, unknown>,
  byId: Map<string, ClosetItem>,
  anchorItemId?: string,
): OutfitCandidate | null {
  const { itemIds, reason, styleTag, occasion, tradeoff } = raw;
  const picked = resolveModelLook(itemIds, byId, anchorItemId);
  if (!picked) return null;
  return {
    id: 'model-look',
    title: picked.map(item => item.name).join(' · '),
    styleTag: (typeof styleTag === 'string' && styleTag.trim().slice(0, 24)) || 'AI 推荐',
    occasion: (typeof occasion === 'string' && occasion.trim().slice(0, 24)) || (picked[0]?.occasion || '日常'),
    reason: (typeof reason === 'string' && reason.trim().slice(0, 300)) || '结合天气与衣橱风格生成的搭配方案。',
    tradeoff: (typeof tradeoff === 'string' && tradeoff.trim().slice(0, 120)) || '可点击任意单品即时替换并对比效果',
    itemIds: picked.map(item => item.id),
    missingSlots: missingSlotsFor(normalizeCloset(picked), false, []),
    source: 'model',
  };
}

export function outfitFromModel(content: string, items: ClosetItem[], anchorItemId?: string, excludeItemIds: string[] = []) {
  const parsed = extractJson(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const active = normalizeCloset(items, excludeItemIds);
  const byId = new Map(active.map(item => [item.id, item]));

  const rawFirst = Array.isArray(record.outfits) && record.outfits.length > 0 && typeof record.outfits[0] === 'object' && record.outfits[0]
    ? (record.outfits[0] as Record<string, unknown>)
    : record;
  const candidate = validateModelOutfit(rawFirst, byId, anchorItemId);
  if (!candidate) return null;
  return {
    title: candidate.title,
    reason: candidate.reason,
    itemIds: candidate.itemIds,
    unworn: [] as string[],
    styleTag: candidate.styleTag,
    occasion: candidate.occasion,
    tradeoff: candidate.tradeoff,
  };
}

export function outfitsFromModel(
  content: string,
  items: ClosetItem[],
  options: { count?: number; anchorItemId?: string; excludeItemIds?: string[]; avoidSets?: string[][] } = {},
): OutfitCandidate[] {
  const parsed = extractJson(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const record = parsed as Record<string, unknown>;
  const active = normalizeCloset(items, options.excludeItemIds ?? []);
  const byId = new Map(active.map(item => [item.id, item]));
  const avoidKeys = new Set((options.avoidSets ?? []).filter(set => set.length > 0).map(canonicalKey));
  const rawList: Record<string, unknown>[] = Array.isArray(record.outfits)
    ? record.outfits.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)))
    : Array.isArray(record.itemIds)
      ? [record]
      : [];

  const maxCount = Math.max(1, Math.min(6, options.count ?? 3));
  const seen = new Set<string>();
  const results: OutfitCandidate[] = [];
  for (const entry of rawList) {
    const valid = validateModelOutfit(entry, byId, options.anchorItemId);
    if (!valid) continue;
    const key = canonicalKey(valid.itemIds);
    if (seen.has(key) || avoidKeys.has(key)) continue;
    seen.add(key);
    results.push({ ...valid, id: `look-${results.length + 1}` });
    if (results.length >= maxCount) break;
  }
  return results;
}

export async function suggestOutfits(
  config: ModelConfig | null,
  items: ClosetItem[],
  options: PlanOutfitsOptions = {},
) {
  const {
    index = 0,
    weatherOn = true,
    weatherLabel = '',
    count = 3,
    anchorItemId,
    excludeItemIds = [],
    prompt = '',
    occasion = '',
    avoid = [],
    avoidSets = [],
  } = options;

  const rules = planOutfits(items, {
    index,
    weatherOn,
    weatherLabel,
    count,
    anchorItemId,
    excludeItemIds,
    prompt,
    occasion,
    avoid,
    avoidSets,
  });

  const active = normalizeCloset(items, excludeItemIds);
  const effectiveAvoidSets = [...avoidSets, ...(avoid.length ? [avoid] : [])];

  if (!config?.baseUrl || active.length === 0 || rules.options.length === 0) {
    return {
      options: rules.options,
      missingSlots: rules.missingSlots,
      note: rules.note,
      source: 'rules' as const,
      weatherOn,
      weatherLabel,
      prompt: prompt.trim(),
      anchorItemId: anchorItemId ?? null,
      excludeItemIds,
    };
  }

  try {
    const anchor = anchorItemId ? active.find(item => item.id === anchorItemId) : null;
    const userLines = [
      weatherOn ? `天气：${weatherLabel || '晴朗舒适'}` : '天气：未关联天气，按衣橱结构与场合来配',
      occasion ? `目标场合：${occasion}` : '目标场合：不限（请给出有区分度的多套日常方案）',
      prompt.trim() ? `本轮自然语言微调（仅影响本轮）：${prompt.trim()}` : '',
      anchor ? `必须围绕此单品搭配（每套必须包含）：${anchor.id} ${anchor.name}（${anchor.category}）` : '',
      effectiveAvoidSets.length ? `尽量避开重复组合：${effectiveAvoidSets.map(set => set.join('+')).join('；')}` : `换一批序号：${index}`,
      `需要套数：最多 ${Math.max(1, Math.min(6, count))} 套（每套风格与单品有明显区别，不够不凑数）`,
      '可用单品列表：',
      ...active.map(({ id, name, category, season, color, occasion: occ }) => `${id} | ${name} | ${category} | ${season} | ${color} | ${occ}`),
    ].filter(Boolean);

    const content = await complete(config, [
      { role: 'system', content: SUGGEST_PROMPT },
      { role: 'user', content: userLines.join('\n') },
    ]);
    const modelOptions = outfitsFromModel(content, items, {
      count,
      anchorItemId,
      excludeItemIds,
      avoidSets: effectiveAvoidSets,
    });
    if (modelOptions.length === 0) {
      return {
        options: rules.options,
        missingSlots: rules.missingSlots,
        note: rules.note,
        source: 'rules' as const,
        weatherOn,
        weatherLabel,
        prompt: prompt.trim(),
        anchorItemId: anchorItemId ?? null,
        excludeItemIds,
      };
    }

    // Supplement with distinct rule options if model returned fewer than requested and closet supports more
    const merged: OutfitCandidate[] = [...modelOptions];
    const seen = new Set(merged.map(opt => canonicalKey(opt.itemIds)));
    for (const ruleOpt of rules.options) {
      if (merged.length >= Math.max(1, Math.min(6, count))) break;
      const key = canonicalKey(ruleOpt.itemIds);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({ ...ruleOpt, id: `look-${merged.length + 1}` });
    }

    return {
      options: merged,
      missingSlots: rules.missingSlots,
      note: merged.length < count ? `当前衣橱可区分方案共 ${merged.length} 套，未重复凑数` : '',
      source: 'model' as const,
      weatherOn,
      weatherLabel,
      prompt: prompt.trim(),
      anchorItemId: anchorItemId ?? null,
      excludeItemIds,
    };
  } catch {
    return {
      options: rules.options,
      missingSlots: rules.missingSlots,
      note: rules.note,
      source: 'rules' as const,
      weatherOn,
      weatherLabel,
      prompt: prompt.trim(),
      anchorItemId: anchorItemId ?? null,
      excludeItemIds,
    };
  }
}

export async function suggestOutfit(
  config: ModelConfig | null,
  items: ClosetItem[],
  index: number,
  weatherOn: boolean,
  weatherLabel: string,
  avoid: string[] = [],
  extra: Pick<PlanOutfitsOptions, 'anchorItemId' | 'excludeItemIds' | 'prompt' | 'occasion' | 'count'> = {},
) {
  const result = await suggestOutfits(config, items, {
    index,
    weatherOn,
    weatherLabel,
    avoid,
    count: extra.count ?? 3,
    anchorItemId: extra.anchorItemId,
    excludeItemIds: extra.excludeItemIds,
    prompt: extra.prompt,
    occasion: extra.occasion,
  });
  const first = result.options[0];
  if (!first) {
    return {
      title: '',
      reason: weatherOn ? `${weatherLabel.trim() || '按当前天气来配'}。衣橱里还没有能搭配的单品` : '没拿到天气，按当前衣橱来配。衣橱里还没有能搭配的单品',
      itemIds: [] as string[],
      unworn: [] as string[],
      styleTag: '',
      occasion: '',
      tradeoff: '',
      missingSlots: result.missingSlots,
      options: [] as OutfitCandidate[],
      note: result.note,
      source: result.source,
    };
  }
  return {
    title: first.title,
    reason: first.reason,
    itemIds: first.itemIds,
    unworn: [] as string[],
    styleTag: first.styleTag,
    occasion: first.occasion,
    tradeoff: first.tradeoff,
    missingSlots: first.missingSlots,
    options: result.options,
    note: result.note,
    source: first.source,
  };
}

function parseAdviceScore(raw: unknown, fallback: AdviceScore): AdviceScore {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const obj = raw as Record<string, unknown>;
  const verdict = obj.verdict === '推荐' || obj.verdict === '注意' || obj.verdict === '可优化' ? obj.verdict : null;
  const comment = typeof obj.comment === 'string' ? obj.comment.trim().slice(0, 220) : '';
  if (!verdict && !comment) return fallback;
  return { verdict: verdict ?? fallback.verdict, comment: comment || fallback.comment };
}

function validDimension(value: unknown): OutfitSwapSuggestion['dimension'] {
  return value === 'color' || value === 'silhouette' || value === 'weather' || value === 'occasion' ? value : 'occasion';
}

export function adviceFromModel(
  content: string,
  closetItems: ClosetItem[],
  itemIds: string[],
  fallback: OutfitAdvice,
  excludeItemIds: string[] = [],
  anchorItemId?: string,
): OutfitAdvice | null {
  const parsed = extractJson(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const rawScores = record.scores && typeof record.scores === 'object' && !Array.isArray(record.scores)
    ? (record.scores as Record<string, unknown>)
    : null;

  const active = normalizeCloset(closetItems, excludeItemIds);
  const byId = new Map(active.map(item => [item.id, item]));
  const currentSet = new Set(itemIds);
  const currentItems = itemIds.map(id => byId.get(id)).filter((item): item is ClosetItem => Boolean(item));

  const swaps: OutfitSwapSuggestion[] = [];
  const seenPairs = new Set<string>();
  if (Array.isArray(record.swaps)) {
    for (const entry of record.swaps) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const replaceItemId = typeof obj.replaceItemId === 'string' ? obj.replaceItemId : '';
      const replacementItemId = typeof obj.replacementItemId === 'string' ? obj.replacementItemId : '';
      if (!replaceItemId || !replacementItemId || replaceItemId === replacementItemId) continue;
      if (anchorItemId && replaceItemId === anchorItemId) continue;
      if (!currentSet.has(replaceItemId) || currentSet.has(replacementItemId)) continue;
      const oldItem = byId.get(replaceItemId);
      const newItem = byId.get(replacementItemId);
      if (!oldItem || !newItem) continue;
      const sameSlot = oldItem.category === newItem.category
        || (oldItem.category === '裤装' && newItem.category === '半身裙')
        || (oldItem.category === '半身裙' && newItem.category === '裤装');
      if (!sameSlot) continue;
      const nextCombo = currentItems.map(item => (item.id === replaceItemId ? newItem : item));
      if (!isValidOutfitCombination(nextCombo, true)) continue;
      const pairKey = `${replaceItemId}->${replacementItemId}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      swaps.push({
        id: `swap-${swaps.length + 1}`,
        replaceItemId,
        replacementItemId,
        reason: (typeof obj.reason === 'string' && obj.reason.trim().slice(0, 200)) || `将「${oldItem.name}」替换为「${newItem.name}」。`,
        effectSummary: (typeof obj.effectSummary === 'string' && obj.effectSummary.trim().slice(0, 80)) || `${oldItem.name} → ${newItem.name}`,
        dimension: validDimension(obj.dimension),
      });
      if (swaps.length >= 3) break;
    }
  }

  const scores = {
    color: parseAdviceScore(rawScores?.color, fallback.scores.color),
    silhouette: parseAdviceScore(rawScores?.silhouette, fallback.scores.silhouette),
    weather: parseAdviceScore(rawScores?.weather, fallback.scores.weather),
    occasion: parseAdviceScore(rawScores?.occasion, fallback.scores.occasion),
  };

  if (!swaps.length && !(typeof record.summary === 'string' && record.summary.trim()) &&
      Object.entries(scores).every(([key, score]) => score === fallback.scores[key as keyof typeof scores])) return null;

  return {
    source: 'model',
    summary: (typeof record.summary === 'string' && record.summary.trim().slice(0, 260)) || fallback.summary,
    scores,
    highlights: [
      `配色：${scores.color.verdict}`,
      `版型：${scores.silhouette.verdict}`,
      `天气：${scores.weather.verdict}`,
      `场合：${scores.occasion.verdict}`,
    ],
    swaps: swaps.length > 0 ? swaps : fallback.swaps,
  };
}

export function resolveAdviceLook(items: ClosetItem[], ids: string[], excluded: string[] = []) {
  const active = normalizeCloset(items, excluded);
  const current = resolveModelLook(ids, new Map(active.map(item => [item.id, item])));
  return current ? { active, current } : null;
}

export async function adviseOutfit(
  config: ModelConfig | null,
  closetItems: ClosetItem[],
  itemIds: string[],
  options: {
    weatherOn?: boolean;
    weatherLabel?: string;
    occasion?: string;
    prompt?: string;
    excludeItemIds?: string[];
    anchorItemId?: string;
  } = {},
): Promise<OutfitAdvice> {
  const look = resolveAdviceLook(closetItems, itemIds, options.excludeItemIds);
  if (!look) throw new Error('Invalid outfit for advice');
  const fallback = adviseOutfitRules(closetItems, itemIds, options);
  if (!config?.baseUrl) return fallback;
  const { active, current } = look;
  const alternatives = active.filter(item => !itemIds.includes(item.id));

  try {
    const userLines = [
      options.weatherOn ? `天气：${options.weatherLabel || '晴朗舒适'}` : '天气：未关联实时天气',
      options.occasion ? `目标场合：${options.occasion}` : '目标场合：日常',
      options.prompt?.trim() ? `用户本轮微调诉求：${options.prompt.trim()}` : '',
      options.anchorItemId ? `锁定单品（不可替换）：${options.anchorItemId}` : '',
      '当前搭配单品：',
      ...current.map(({ id, name, category, season, color, occasion }) => `${id} | ${name} | ${category} | ${season} | ${color} | ${occasion}`),
      '衣橱内可替换候选单品：',
      ...(alternatives.length
        ? alternatives.map(({ id, name, category, season, color, occasion }) => `${id} | ${name} | ${category} | ${season} | ${color} | ${occasion}`)
        : ['（无其他可替换单品）']),
    ].filter(Boolean);

    const content = await complete(config, [
      { role: 'system', content: ADVISE_PROMPT },
      { role: 'user', content: userLines.join('\n') },
    ]);
    return adviceFromModel(content, closetItems, itemIds, fallback, options.excludeItemIds, options.anchorItemId) ?? fallback;
  } catch {
    return fallback;
  }
}
