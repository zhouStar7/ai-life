import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  isValidOutfitCombination,
  migrateLegacyCategory,
  samePieces,
} from '../../../shared/wardrobe';
import { colorHex } from '../format';
import { localDate, useLocalDate } from '../localDate';
import { useStore, type OutfitSuggestionsPayload } from '../store';
import type {
  OutfitAdvice,
  OutfitCandidate,
  OutfitSwapSuggestion,
  WardrobeCategory,
  WardrobeItem,
} from '../types';
import { Icon } from './Icon';
import { FreeformCanvas } from './FreeformCanvas';
import { Select } from './ui/select';
import { fitLayers, readLayers, stepHistory, type Layer } from '../../../shared/wardrobeLayout';
import { OutfitCollage } from './OutfitCollage';
import { Empty } from './ui';

const OCCASIONS = ['不限', '通勤', '休闲', '正式', '约会', '运动'] as const;
const QUICK_PROMPTS = [
  '今天想穿轻松一点，别太正式',
  '降温想叠穿外套保暖',
  '清爽利落一点适合通勤',
  '柔和一点适合约会逛街',
] as const;

const SCORE_LABELS: Array<{ key: keyof OutfitAdvice['scores']; label: string }> = [
  { key: 'color', label: '配色' },
  { key: 'silhouette', label: '版型' },
  { key: 'weather', label: '天气' },
  { key: 'occasion', label: '场合' },
];

function shiftDate(base: string, days: number) {
  const date = new Date(`${base}T12:00:00`);
  date.setDate(date.getDate() + days);
  return localDate(date);
}

type Frame = { ids: string[]; layers: Layer[] };
interface EditorHistory {
  past: Frame[];
  present: Frame;
  future: Frame[];
}

function fresh(ids: string[], layers: Layer[] = []): EditorHistory {
  return { past: [], present: { ids, layers }, future: [] };
}

export function OutfitWorkbench({
  replica, anchorItemId,
  onChangeAnchor,
  onOpenItem,
  onGoCalendar,
  onGoItems,
}: {
  replica?: import('../wardrobePhotos').Replica;
  anchorItemId: string | null;
  onChangeAnchor: (id: string | null) => void;
  onOpenItem: (id: string) => void;
  onGoCalendar: (date: string) => void;
  onGoItems: () => void;
}) {
  const store = useStore();
  const today = useLocalDate();
  const tomorrow = useMemo(() => shiftDate(today, 1), [today]);

  const [targetDate, changeDate] = useState(today);
  const [forecast, setForecast] = useState<{ city: string; date: string; label: string } | null>(null);
  const weatherLabel = targetDate === today ? (store.weatherOn ? store.weatherLabel : '')
    : forecast?.city === store.weatherCity && forecast.date === targetDate ? forecast.label : '';
  async function queryForecast() {
    const report = await store.refreshWeather(store.weatherCity);
    const day = report?.daily.find(entry => entry.date === targetDate);
    setForecast({ city: store.weatherCity, date: targetDate, label: day ? `${day.low}°C 至 ${day.high}°C ${day.condition}` : '' });
  }
  const [override, setOccasion] = useState<string>();
  const occasion = override ?? store.occasionFor(targetDate);
  function setTargetDate(date: string) {
    changeDate(date);
    setOccasion(undefined);
  }
  const [promptInput, setPromptInput] = useState('');
  const [activePrompt, setActivePrompt] = useState('');
  const [excludeItemIds, setExcludeItemIds] = useState<string[]>([]);
  const [roundIndex, setRoundIndex] = useState(0);

  const [weatherPending, setWeatherPending] = useState(false);
  const [response, setResponse] = useState<{ key: string; seq: number; data: OutfitSuggestionsPayload } | null>(null);
  const [selectedCandidateIdx, setSelectedCandidateIdx] = useState(0);

  const [history, setHistory] = useState<EditorHistory>(fresh([]));
  const [free, setFree] = useState(false);
  const [opened, setOpened] = useState('');
  const [selectedSlotItemId, setSelectedSlotItemId] = useState<string | null>(null);
  const [addingCategory, setAddingCategory] = useState<WardrobeCategory | null>(null);

  const [advice, setAdvice] = useState<OutfitAdvice | null>(null);
  const [adviceKey, setAdviceKey] = useState('');
  const [advising, setAdvising] = useState(false);
  const [previewSwap, setPreviewSwap] = useState<OutfitSwapSuggestion | null>(null);

  const requestSeq = useRef(0);
  const selectionSeq = useRef(0);
  const itemsById = useMemo(() => new Map(store.items.map(item => [item.id, item])), [store.items]);
  const anchorItem = anchorItemId ? itemsById.get(anchorItemId) ?? null : null;

  // Keep excludeItemIds valid if closet changes
  const validExcludes = useMemo(
    () => excludeItemIds.filter(id => itemsById.has(id) && id !== anchorItemId),
    [excludeItemIds, itemsById, anchorItemId],
  );

  // Reload whenever closet items, weather, anchor, exclude, occasion, prompt, or round changes
  const closetSignature = useMemo(
    () => store.items.map(i => `${i.id}:${i.category}:${i.color}:${i.season}:${i.occasion}`).join('|'),
    [store.items],
  );
  const queryKey = JSON.stringify([store.source, closetSignature, targetDate, weatherLabel,
    anchorItemId, validExcludes, activePrompt, occasion, roundIndex]);

  const applied = useRef<typeof replica>(undefined);
  const loadCandidates = useEffectEvent(async (isActive: () => boolean) => {
    const seq = ++requestSeq.current;
    setResponse(null);
    const useLook = replica && applied.current !== replica;
    const result: OutfitSuggestionsPayload = useLook ? {
      options: [{ id: 'replica', title: '参考图复刻', styleTag: '复刻', occasion, reason: replica.fit,
        tradeoff: replica.differences.join('；'), itemIds: replica.itemIds, missingSlots: [], source: 'rules' }],
      missingSlots: [], source: 'rules', note: '', weatherOn: !!weatherLabel, weatherLabel,
      prompt: '', anchorItemId: null, excludeItemIds: [],
    } : await store.fetchOutfitSuggestions({
      index: roundIndex,
      weatherLabel,
      count: 3,
      anchorItemId: anchorItemId ?? undefined,
      excludeItemIds: validExcludes,
      prompt: activePrompt,
      occasion: occasion === '不限' ? '' : occasion,
    });
    if (!isActive() || seq !== requestSeq.current) return;
    if (useLook) applied.current = replica;
    setResponse({ key: queryKey, seq, data: result });
    setSelectedCandidateIdx(0);
    const firstIds = result.options[0]?.itemIds ?? [];
    setHistory(fresh(firstIds));
    setOpened('');
    setFree(false);
    setSelectedSlotItemId(null);
    setAddingCategory(null);
    setPreviewSwap(null);
    setAdvice(null);
    setAdviceKey('');
  });

  useEffect(() => {
    if (store.source === 'loading' || weatherPending) return;
    let active = true;
    queueMicrotask(() => { if (active) void loadCandidates(() => active); });
    return () => {
      active = false;
    };
  }, [store.source, queryKey, weatherPending, replica]);

  const payload = !weatherPending && response?.key === queryKey ? response.data : null;
  const loading = !payload;
  const candidates: OutfitCandidate[] = payload?.options ?? [];
  const activeCandidate = candidates[selectedCandidateIdx] ?? candidates[0] ?? null;

  const currentItems = useMemo(
    () => history.present.ids.map(id => itemsById.get(id)).filter((item): item is WardrobeItem => Boolean(item)),
    [history.present.ids, itemsById],
  );
  const currentSignature = useMemo(() => [...history.present.ids].sort().join(','), [history.present.ids]);
  const adviceStale = Boolean(advice && adviceKey && adviceKey !== currentSignature);

  const pushItems = useCallback((nextIds: string[]) => {
    setHistory(prev => {
      if (prev.present.ids.length === nextIds.length && prev.present.ids.every((id, i) => id === nextIds[i])) return prev;
      return {
        past: [...prev.past.slice(-29), prev.present],
        present: { ids: nextIds, layers: prev.present.layers.length
          ? fitLayers(prev.present.ids, nextIds, prev.present.layers) : [] },
        future: [],
      };
    });
    setPreviewSwap(null);
  }, []);

  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  const handleUndo = useCallback(() => {
    setSelectedSlotItemId(null);
    setAddingCategory(null);
    setHistory(prev => stepHistory(prev, 'undo'));
    setPreviewSwap(null);
  }, []);

  const handleRedo = useCallback(() => {
    setSelectedSlotItemId(null);
    setAddingCategory(null);
    setHistory(prev => stepHistory(prev, 'redo'));
    setPreviewSwap(null);
  }, []);

  // Keyboard shortcuts for Undo / Redo
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  function selectCandidate(idx: number) {
    const next = candidates[idx];
    if (!next) return;
    if (response?.seq !== requestSeq.current) return;
    selectionSeq.current++;
    setSelectedCandidateIdx(idx);
    setHistory(fresh(next.itemIds));
    setOpened('');
    setFree(false);
    setSelectedSlotItemId(null);
    setAddingCategory(null);
    setPreviewSwap(null);
    setAdvice(null);
    setAdviceKey('');
  }

  function handleApplyPrompt(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = promptInput.trim();
    setActivePrompt(cleaned);
    setRoundIndex(0);
  }

  function handleQuickPrompt(text: string) {
    setPromptInput(text);
    setActivePrompt(text);
    setRoundIndex(0);
  }

  function handleClearPrompt() {
    setPromptInput('');
    setActivePrompt('');
  }

  function handleExcludeItem(itemId: string) {
    if (itemId === anchorItemId) onChangeAnchor(null);
    setExcludeItemIds(prev => (prev.includes(itemId) ? prev : [...prev, itemId]));
    setSelectedSlotItemId(null);
  }

  function handleRestoreExcluded(itemId: string) {
    setExcludeItemIds(prev => prev.filter(id => id !== itemId));
  }

  function handleRefreshBatch() {
    handleClearPrompt();
    setExcludeItemIds([]);
    setRoundIndex(prev => prev + 1);
  }

  // Same-category replacement options for the selected piece
  const selectedSlotItem = selectedSlotItemId ? itemsById.get(selectedSlotItemId) ?? null : null;
  const replacementOptions = useMemo(() => {
    if (!selectedSlotItem) return [];
    const selectedCategory = migrateLegacyCategory(selectedSlotItem.category, selectedSlotItem.name);
    const excludeSet = new Set(validExcludes);
    return store.items.filter(candidate => {
      if (candidate.id === selectedSlotItem.id) return false;
      if (excludeSet.has(candidate.id)) return false;
      if (history.present.ids.includes(candidate.id)) return false;
      const cat = migrateLegacyCategory(candidate.category, candidate.name);
      if (cat === '鞋包') return false;
      if (cat !== selectedCategory || selectedSlotItem.id === anchorItemId) return false;
      const nextItems = currentItems.map(item => (item.id === selectedSlotItem.id ? candidate : item));
      return isValidOutfitCombination(nextItems, true);
    });
  }, [anchorItemId, selectedSlotItem, validExcludes, store.items, history.present.ids, currentItems]);

  function replacePiece(oldId: string, newId: string) {
    const next = history.present.ids.map(id => (id === oldId ? newId : id));
    pushItems(next);
    setSelectedSlotItemId(newId);
  }

  function removePiece(oldId: string) {
    if (history.present.ids.length <= 1) return;
    const next = history.present.ids.filter(id => id !== oldId);
    pushItems(next);
    if (selectedSlotItemId === oldId) setSelectedSlotItemId(null);
  }

  // Optional categories available to add (coat / bag / accessory / shoe / top layering)
  const addableCategories = useMemo(() => {
    const cats = new Set(currentItems.map(i => migrateLegacyCategory(i.category, i.name)));
    const excludeSet = new Set(validExcludes);
    const desired: WardrobeCategory[] = ['外套', '鞋', '包袋', '配饰', '上衣', '裤装', '半身裙'];
    return desired.filter(cat => {
      if (cats.has('连衣裙') && ['上衣', '裤装', '半身裙'].includes(cat)) return false;
      if (cat === '裤装' && cats.has('半身裙')) return false;
      if (cat === '半身裙' && cats.has('裤装')) return false;
      if (cat === '上衣' && currentItems.filter(i => migrateLegacyCategory(i.category, i.name) === '上衣').length >= 2) return false;
      if (['外套', '鞋', '包袋', '裤装', '半身裙'].includes(cat) && cats.has(cat)) return false;
      return store.items.some(item => !excludeSet.has(item.id) && !history.present.ids.includes(item.id) && migrateLegacyCategory(item.category, item.name) === cat);
    });
  }, [currentItems, validExcludes, store.items, history.present.ids]);

  const addableItems = useMemo(() => {
    if (!addingCategory) return [];
    const excludeSet = new Set(validExcludes);
    return store.items.filter(item => {
      if (excludeSet.has(item.id) || history.present.ids.includes(item.id)) return false;
      if (migrateLegacyCategory(item.category, item.name) !== addingCategory) return false;
      return isValidOutfitCombination([...currentItems, item], true);
    });
  }, [addingCategory, validExcludes, store.items, history.present.ids, currentItems]);

  function addPiece(newId: string) {
    pushItems([...history.present.ids, newId]);
    setAddingCategory(null);
  }

  async function requestAdvice() {
    if (!history.present.ids.length) return;
    const seq = requestSeq.current;
    const selection = selectionSeq.current;
    setAdvising(true);
    setPreviewSwap(null);
    try {
      const result = await store.adviseOutfit({
        itemIds: history.present.ids,
        weatherLabel,
        prompt: activePrompt,
        occasion: occasion === '不限' ? (activeCandidate?.occasion ?? '') : occasion,
        excludeItemIds: validExcludes,
        anchorItemId: anchorItemId ?? undefined,
      });
      if (seq !== requestSeq.current || selection !== selectionSeq.current) return;
      setAdvice(result);
      setAdviceKey(currentSignature);
    } finally {
      setAdvising(false);
    }
  }

  function applySwapFromAdvisor(swap: OutfitSwapSuggestion) {
    const next = history.present.ids.map(id => (id === swap.replaceItemId ? swap.replacementItemId : id));
    pushItems(next);
    setPreviewSwap(null);
  }

  const previewBeforeItems = currentItems;
  const previewAfterItems = useMemo(() => {
    if (!previewSwap) return [];
    const replacement = itemsById.get(previewSwap.replacementItemId);
    if (!replacement) return [];
    return currentItems.map(item => (item.id === previewSwap.replaceItemId ? replacement : item));
  }, [previewSwap, currentItems, itemsById]);

  const activeTitle = currentItems.map(item => item.name).join(' · ') || '自定义搭配';
  const plans = store.outfitPlans.filter(plan => plan.date === targetDate);
  const saved = plans.find(plan => plan.id === opened) ?? plans.find(plan => samePieces(plan.itemIds, history.present.ids));
  const layers = history.present.layers.length ? history.present.layers : fitLayers([], history.present.ids, []);
  const layoutJson = JSON.stringify(free ? layers : history.present.layers);
  const alreadyPlanned = !!saved && samePieces(saved.itemIds, history.present.ids)
    && (layoutJson === '[]' || (saved.layoutJson ?? '[]') === layoutJson);
  const available = plans.filter(plan => plan.itemIds.length && plan.itemIds.every(id => itemsById.has(id))
    && readLayers(plan.layoutJson ?? '[]', plan.itemIds.length)?.length);
  const templates = store.outfits.filter(row => !row.date && row.favorite && row.itemIds.length
    && row.itemIds.every(id => itemsById.has(id)) && readLayers(row.layoutJson ?? '[]', row.itemIds.length)?.length);
  function openCanvas(id: string, template = false) {
    const plan = (template ? templates : available).find(row => row.id === id);
    if (!plan) return;
    setHistory(fresh(plan.itemIds, readLayers(plan.layoutJson!, plan.itemIds.length)!));
    setOpened(template ? '' : id);
    setFree(true);
    setSelectedSlotItemId(null);
    setAddingCategory(null);
    setPreviewSwap(null);
    setAdvice(null);
  }
  const template = store.outfits.find(row => !row.date && row.favorite && samePieces(row.itemIds, history.present.ids));
  const alreadySavedTemplate = !!template && (layoutJson === '[]' ||
    (template.layoutJson === layoutJson && template.itemIds.every((id, i) => id === history.present.ids[i])));
  function canSave() {
    return !store.saving && activeCandidate && response?.seq === requestSeq.current &&
      history.present.ids.length > 0 && history.present.ids.every(id => itemsById.has(id) && !validExcludes.includes(id)) &&
      (!anchorItemId || history.present.ids.includes(anchorItemId));
  }

  async function handleSavePlan() {
    if (!canSave() || alreadyPlanned) return;
    await store.savePlan({
      originalIds: activeCandidate?.itemIds,
      date: targetDate,
      title: activeTitle.slice(0, 100),
      itemIds: history.present.ids,
      occasion: occasion === '不限' ? (activeCandidate?.occasion || '日常') : occasion,
      source: activeCandidate?.source === 'model' ? 'ai-workbench' : 'workbench',
      weatherSummary: weatherLabel, layoutJson,
    }, saved?.id);
  }

  async function handleSaveTemplate() {
    if (!canSave() || alreadySavedTemplate) return;
    if (template) {
      await store.updateOutfit(template.id, { itemIds: history.present.ids, layoutJson });
      return;
    }
    await store.addOutfit({
      occasion,
      layoutJson,
      name: activeTitle.slice(0, 80),
      itemIds: history.present.ids,
      date: '',
      favorite: true,
      allowDuplicate: true,
    });
  }

  if (store.source === 'loading') {
    return <section className="card workbench-loading"><p className="wardrobe-panel-empty">正在准备搭配工作台…</p></section>;
  }

  if (store.items.length === 0) {
    return (
      <section className="card">
        <Empty
          title="还没有可以拼搭的单品"
          desc="先拍照录入或手动添加几件常穿衣物，这里会自动为你生成多套风格有区分的穿搭拼图。"
          action={<button type="button" className="btn" onClick={onGoItems}>去单品库添加</button>}
        />
      </section>
    );
  }

  const targetDateLabel = targetDate === today ? '今日' : targetDate === tomorrow ? '明日' : targetDate.slice(5);

  return (
    <div className="workbench">
      {/* Top Context + Single-line NL Refinement Bar */}
      <section className="card workbench-controls" aria-label="搭配条件与自然语言微调">
        <div className="workbench-controls-top">
          <div className="workbench-context-pills">
            <button
              type="button"
              className="workbench-weather-pill"
              disabled={weatherPending || store.saving || (targetDate !== today && (!store.weatherCity || targetDate < today))}
              onClick={async () => {
                setWeatherPending(true);
                setResponse(null);
                try {
                  if (targetDate === today) await store.toggleWeather();
                  else await queryForecast();
                } finally {
                  setWeatherPending(false);
                }
              }}
            >
              <span className="workbench-dot" aria-hidden="true" />
              <span>{weatherLabel || (targetDate === today ? '未关联天气' : targetDate < today || !store.weatherCity ? '暂无预报' : forecast?.date === targetDate ? '暂无预报，重新查询' : '查询预报')}</span>
            </button>
            <div className="workbench-date-group" role="group" aria-label="计划日期">
              <button type="button" aria-pressed={targetDate === today} onClick={() => setTargetDate(today)}>今日</button>
              <button type="button" aria-pressed={targetDate === tomorrow} onClick={() => setTargetDate(tomorrow)}>明日</button>
              <input
                type="date"
                aria-label="选择计划日期"
                value={targetDate}
                onChange={(e) => { if (e.target.value) setTargetDate(e.target.value); }}
              />
            </div>
          </div>

          <div className="wardrobe-facets workbench-occasions" role="group" aria-label="场合筛选">
            {OCCASIONS.map(item => (
              <button
                type="button"
                key={item}
                aria-pressed={occasion === item}
                onClick={() => { setOccasion(item); setRoundIndex(0); }}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        <form className="workbench-prompt-bar" onSubmit={handleApplyPrompt}>
          <label className="workbench-prompt-input-wrap">
            <Icon name="spark" />
            <input
              type="text"
              value={promptInput}
              aria-label="本轮自然语言微调"
              data-testid="nl-refine-input"
              placeholder="说说这次想怎么穿，例如：今天想穿轻松一点，别太正式…"
              onChange={(e) => setPromptInput(e.target.value)}
            />
            {promptInput && (
              <button type="button" className="wardrobe-icon-button" aria-label="清空微调输入" onClick={handleClearPrompt}>
                <Icon name="close" />
              </button>
            )}
          </label>
          <button type="submit" className="btn" data-testid="nl-refine-submit" disabled={loading}>
            微调本轮
          </button>
        </form>

        <div className="workbench-quick-row">
          <span className="workbench-hint">仅作用于本轮候选，不修改长期偏好</span>
          <div className="workbench-quick-chips">
            {QUICK_PROMPTS.map(chip => (
              <button
                key={chip}
                type="button"
                className="workbench-chip"
                aria-pressed={activePrompt === chip}
                onClick={() => handleQuickPrompt(chip)}
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        {(anchorItem || validExcludes.length > 0 || activePrompt) && (
          <div className="workbench-constraints" role="region" aria-label="当前生效约束">
            {anchorItem && (
              <span className="constraint-pill is-anchor" data-testid="anchor-pill">
                <Icon name="pin" />
                围绕「{anchorItem.name}」搭配
                <button type="button" aria-label="取消围绕搭配" onClick={() => onChangeAnchor(null)}>
                  <Icon name="close" />
                </button>
              </span>
            )}
            {activePrompt && (
              <span className="constraint-pill is-prompt" data-testid="prompt-pill">
                <Icon name="spark" />
                本轮微调：{activePrompt}
                <button type="button" aria-label="清除本轮微调" onClick={handleClearPrompt}>
                  <Icon name="close" />
                </button>
              </span>
            )}
            {validExcludes.map(id => {
              const item = itemsById.get(id);
              if (!item) return null;
              return (
                <span key={id} className="constraint-pill is-exclude" data-testid={`exclude-pill-${id}`}>
                  <Icon name="ban" />
                  本次不用：{item.name}
                  <button type="button" aria-label={`恢复 ${item.name}`} onClick={() => handleRestoreExcluded(id)}>
                    <Icon name="close" />
                  </button>
                </span>
              );
            })}
            {validExcludes.length > 1 && (
              <button type="button" className="btn-text small" onClick={() => setExcludeItemIds([])}>
                恢复全部排除
              </button>
            )}
          </div>
        )}
      </section>

      {/* Multi-Outfit Differentiated Candidates Strip */}
      <section className="workbench-candidates-section" aria-labelledby="workbench-candidates-heading">
        <div className="workbench-section-head">
          <div>
            <h2 id="workbench-candidates-heading">
              推荐搭配
              <span className="workbench-count">{candidates.length} 套</span>
            </h2>
            <p className="wardrobe-meta">
              {payload?.note || '选一套搭配，在下方点选单品即可替换。'}
            </p>
          </div>
          <div className="workbench-section-actions">
            {payload && <span className="wardrobe-source">{(activeCandidate?.source ?? payload.source) === 'model' ? 'AI 推荐' : '规则引擎'}</span>}
            <button type="button" className="btn-ghost" data-testid="refresh-batch" disabled={loading} onClick={handleRefreshBatch}>
              <Icon name="refresh" />换一批
            </button>
          </div>
        </div>

        {loading ? <p role="status" className="wardrobe-panel-empty">正在更新搭配…</p> : candidates.length === 0 ? (
          <div className="card">
            <Empty
              title="本轮没有可组合的方案"
              desc={payload?.note || '试试恢复部分排除单品，或清除自然语言微调条件。'}
              action={validExcludes.length > 0 ? (
                <button type="button" className="btn" onClick={() => setExcludeItemIds([])}>恢复已排除单品</button>
              ) : undefined}
            />
          </div>
        ) : (
          <div className="workbench-candidate-grid" role="list" aria-label="多套候选穿搭">
            {candidates.map((candidate, idx) => {
              const candidateItems = candidate.itemIds
                .map(id => itemsById.get(id))
                .filter((item): item is WardrobeItem => Boolean(item));
              const isSelected = idx === selectedCandidateIdx;
              return (
                <article
                  key={`${candidate.id}-${candidate.itemIds.join('-')}`}
                  role="listitem"
                  className={`card candidate-card ${isSelected ? 'is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="candidate-card-trigger"
                    data-testid={`candidate-card-${idx}`}
                    aria-pressed={isSelected}
                    onClick={() => selectCandidate(idx)}
                  >
                    <div className="candidate-card-head">
                      <span className="candidate-style-tag">{candidate.styleTag}</span>
                      <span className="candidate-occasion">{candidate.occasion}</span>
                      {isSelected && <span className="candidate-active-pill">当前编辑</span>}
                    </div>
                    <OutfitCollage
                      items={candidateItems}
                      variant="card"
                      anchorItemId={anchorItemId}
                      missingSlots={candidate.missingSlots}
                    />
                    <div className="candidate-card-copy">
                      <h3>{candidate.title}</h3>
                      <p className="candidate-reason">{candidate.reason}</p>
                      <p className="candidate-tradeoff">取舍：{candidate.tradeoff}</p>
                    </div>
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Editor + AI Advisor Split */}
      {activeCandidate && history.present.ids.length > 0 && (
        <section className="workbench-editor-grid" aria-label="搭配编辑器与 AI 穿搭顾问">
          {/* Left: Interactive Collage + Same-Category Instant Replacement */}
          <div className="card workbench-editor-panel">
            <header className="workbench-editor-head">
              <div>
                <span className="workbench-kicker">{free ? '拖动单品调整位置 · 点击替换' : '自动排版工作台 · 点击任意单品即时替换'}</span>
                <h2>{activeTitle}</h2>
              </div>
              <div className="workbench-history-actions">
                <button
                  type="button"
                  className="btn-ghost small"
                  data-testid="workbench-undo"
                  disabled={!canUndo}
                  onClick={handleUndo}
                  title="撤销上一步换件 (Cmd/Ctrl+Z)"
                >
                  <Icon name="undo" />撤销{canUndo ? ` (${history.past.length})` : ''}
                </button>
                <button
                  type="button"
                  className="btn-ghost small"
                  data-testid="workbench-redo"
                  disabled={!canRedo}
                  onClick={handleRedo}
                  title="重做 (Cmd/Ctrl+Shift+Z)"
                >
                  <Icon name="redo" />重做
                </button>
              </div>
            </header>

            <div className="canvas-modes">
              <button className={free ? 'btn-ghost small' : 'btn small'} aria-pressed={!free} onClick={() => setFree(false)}>自动排版</button>
              <button className={free ? 'btn small' : 'btn-ghost small'} aria-pressed={free} onClick={() => setFree(true)}>自由画布</button>
              {!!available.length && <Select label="重开计划" value="" placeholder="重开已存画布"
                options={available.map(plan => ({ value: plan.id, label: plan.title || plan.date }))} onValueChange={openCanvas} />}
              {!!templates.length && <Select label="重开收藏模板" value="" placeholder="重开收藏模板"
                options={templates.map(row => ({ value: row.id, label: row.name }))} onValueChange={id => openCanvas(id, true)} />}
            </div>
            {free && currentItems.length === layers.length ? <FreeformCanvas items={currentItems} layers={layers}
              selected={selectedSlotItemId} select={id => { setSelectedSlotItemId(id); setAddingCategory(null); }}
              change={next => setHistory(prev => ({
                past: [...prev.past.slice(-29), { ...prev.present, layers }],
                present: { ...prev.present, layers: next }, future: [],
              }))} /> : <OutfitCollage
              items={currentItems}
              variant="editor"
              selectedItemId={selectedSlotItemId}
              anchorItemId={anchorItemId}
              missingSlots={activeCandidate?.missingSlots}
              onSelectItem={(item) => {
                setAddingCategory(null);
                setSelectedSlotItemId(prev => (prev === item.id ? null : item.id));
              }}
            />}

            {/* Instant Same-Category Swapper */}
            {selectedSlotItem && (
              <div className="workbench-swapper" role="region" aria-label={`替换 ${selectedSlotItem.name}`} data-testid="swapper-strip">
                <div className="workbench-swapper-head">
                  <div>
                    <strong>替换「{selectedSlotItem.name}」</strong>
                    <span className="wardrobe-meta">
                      同分类：{migrateLegacyCategory(selectedSlotItem.category, selectedSlotItem.name)} · 其余单品保持不动
                    </span>
                  </div>
                  <div className="workbench-swapper-tools">
                    <button
                      type="button"
                      className="btn-ghost small"
                      data-testid="action-anchor-selected"
                      onClick={() => onChangeAnchor(anchorItemId === selectedSlotItem.id ? null : selectedSlotItem.id)}
                    >
                      <Icon name="pin" />{anchorItemId === selectedSlotItem.id ? '取消围绕' : '围绕它搭配'}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost small"
                      data-testid="action-exclude-selected"
                      onClick={() => handleExcludeItem(selectedSlotItem.id)}
                    >
                      <Icon name="ban" />本次不用这件
                    </button>
                    {history.present.ids.length > 1 && selectedSlotItem.id !== anchorItemId && (
                      <button type="button" className="btn-text small" onClick={() => removePiece(selectedSlotItem.id)}>
                        移出本套
                      </button>
                    )}
                    <button type="button" className="btn-text small" onClick={() => onOpenItem(selectedSlotItem.id)}>
                      单品详情
                    </button>
                  </div>
                </div>

                {replacementOptions.length > 0 ? (
                  <div className="swapper-options">
                    {replacementOptions.map(option => (
                      <button
                        key={option.id}
                        type="button"
                        className="swapper-option"
                        data-testid={`swap-option-${option.id}`}
                        onClick={() => replacePiece(selectedSlotItem.id, option.id)}
                      >
                        <span className="swapper-option-thumb">
                          {option.cover ? (
                            <img src={option.cover} alt="" />
                          ) : (
                            <i style={{ backgroundColor: colorHex(option.color) }} aria-hidden="true" />
                          )}
                        </span>
                        <span className="swapper-option-info">
                          <strong>{option.name}</strong>
                          <span>{migrateLegacyCategory(option.category, option.name)} · {option.color} · {option.occasion}</span>
                        </span>
                        <span className="swapper-option-cta">替换</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="wardrobe-meta">衣橱里暂时没有其他同分类可替换单品，可以到「单品」录入更多款式。</p>
                )}
              </div>
            )}

            {/* Add Optional Layer / Accent Strip */}
            {addableCategories.length > 0 && (
              <div className="workbench-add-row">
                <span className="workbench-add-label">补充单品：</span>
                {addableCategories.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    className="workbench-chip"
                    aria-pressed={addingCategory === cat}
                    onClick={() => {
                      setSelectedSlotItemId(null);
                      setAddingCategory(prev => (prev === cat ? null : cat));
                    }}
                  >
                    + {cat}
                  </button>
                ))}
              </div>
            )}

            {addingCategory && addableItems.length > 0 && (
              <div className="workbench-swapper" role="region" aria-label={`添加 ${addingCategory}`}>
                <div className="workbench-swapper-head">
                  <strong>添加「{addingCategory}」到当前搭配</strong>
                  <button type="button" className="btn-text small" onClick={() => setAddingCategory(null)}>收起</button>
                </div>
                <div className="swapper-options">
                  {addableItems.map(option => (
                    <button key={option.id} type="button" className="swapper-option" onClick={() => addPiece(option.id)}>
                      <span className="swapper-option-thumb">
                        {option.cover ? <img src={option.cover} alt="" /> : <i style={{ backgroundColor: colorHex(option.color) }} aria-hidden="true" />}
                      </span>
                      <span className="swapper-option-info">
                        <strong>{option.name}</strong>
                        <span>{option.color} · {option.season}</span>
                      </span>
                      <span className="swapper-option-cta">加入</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Save Plan & Template Bar */}
            <footer className="workbench-save-bar">
              <div className="workbench-save-actions">
                <button
                  type="button"
                  className="btn"
                  data-testid="save-outfit-plan"
                  disabled={loading || store.saving || alreadyPlanned}
                  onClick={() => { void handleSavePlan(); }}
                >
                  <Icon name="check" />{alreadyPlanned ? `已保存为${targetDateLabel}计划` : `保存为${targetDateLabel}计划`}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={loading || store.saving || alreadySavedTemplate}
                  onClick={() => { void handleSaveTemplate(); }}
                >
                  <Icon name="star" />{alreadySavedTemplate ? '已收藏为模板' : template ? '更新模板布局' : '收藏为模板'}
                </button>
              </div>
              <p className="wardrobe-meta">
                保存仅写入穿搭计划，不增加穿次。
                <button type="button" className="btn-text small" onClick={() => onGoCalendar(targetDate)}>去日历记实穿 →</button>
              </p>
            </footer>
          </div>

          {/* Right: AI Styling Advisor & Before/After Replacement Comparison */}
          <aside className="card workbench-advisor-panel" aria-labelledby="advisor-heading">
            <header className="workbench-advisor-head">
              <div>
                <h2 id="advisor-heading">AI 穿搭顾问</h2>
                <p className="wardrobe-meta">配色 · 版型 · 天气 · 场合评价与衣橱替换对比</p>
              </div>
              <button
                type="button"
                className="btn-ghost small"
                data-testid="request-advisor"
                disabled={advising}
                onClick={() => { void requestAdvice(); }}
              >
                <Icon name="spark" />{advising ? '点评中…' : advice ? '重新点评' : '请顾问评价'}
              </button>
            </header>

            {!advice && !advising && (
              <div className="advisor-idle">
                <p>想听客观建议时点「请顾问评价」，顾问会结合当前天气、场合与你衣橱里的真实单品给出评价和可落地的替换方案。</p>
                <button
                  type="button"
                  className="btn"
                  data-testid="request-advisor-primary"
                  onClick={() => { void requestAdvice(); }}
                >
                  <Icon name="spark" />获取穿搭顾问评价与替换建议
                </button>
              </div>
            )}

            {advising && <p className="wardrobe-panel-empty">顾问正在结合配色、版型、天气与场合分析这套搭配…</p>}

            {advice && !advising && (
              <div className="advisor-body" data-testid="advisor-result">
                <div className="advisor-summary-box">
                  <div className="advisor-summary-top">
                    <span className="wardrobe-source">{advice.source === 'model' ? 'AI 模型顾问' : '规则穿搭顾问'}</span>
                    {adviceStale && <span className="advisor-stale-tag">搭配已改动，可重新点评</span>}
                  </div>
                  <p>{advice.summary}</p>
                </div>

                <div className="advisor-scores">
                  {SCORE_LABELS.map(({ key, label }) => {
                    const entry = advice.scores[key];
                    const tone = entry.verdict === '推荐' ? 'good' : entry.verdict === '注意' ? 'warn' : 'tune';
                    return (
                      <div key={key} className="advisor-score-card">
                        <div className="advisor-score-head">
                          <strong>{label}</strong>
                          <span className={`advisor-verdict is-${tone}`}>{entry.verdict}</span>
                        </div>
                        <p>{entry.comment}</p>
                      </div>
                    );
                  })}
                </div>

                {/* Advisor Swap Suggestions */}
                <div className="advisor-swaps">
                  <h3>衣橱替换建议</h3>
                  {advice.swaps.length === 0 ? (
                    <p className="wardrobe-meta">当前衣橱暂无更优同槽位可替换单品，现有搭配已经很稳妥。</p>
                  ) : (
                    <ul className="advisor-swap-list">
                      {advice.swaps.map(swap => {
                        const oldItem = itemsById.get(swap.replaceItemId);
                        const newItem = itemsById.get(swap.replacementItemId);
                        if (!oldItem || !newItem) return null;
                        const isPreviewing = previewSwap?.id === swap.id;
                        const canPreview = !adviceStale && history.present.ids.includes(swap.replaceItemId);
                        return (
                          <li key={swap.id} className={`advisor-swap-item ${isPreviewing ? 'is-previewing' : ''}`}>
                            <div className="advisor-swap-title">
                              <span>{oldItem.name}</span>
                              <Icon name="swap" />
                              <strong>{newItem.name}</strong>
                            </div>
                            <p>{swap.reason}</p>
                            <div className="advisor-swap-actions">
                              <button
                                type="button"
                                className="btn-ghost small"
                                data-testid={`preview-swap-${swap.id}`}
                                disabled={!canPreview}
                                onClick={() => setPreviewSwap(isPreviewing ? null : swap)}
                              >
                                {isPreviewing ? '收起对比' : '一键预览替换对比'}
                              </button>
                              <button
                                type="button"
                                className="btn-text small"
                                disabled={!canPreview}
                                onClick={() => applySwapFromAdvisor(swap)}
                              >
                                直接采用
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* One-Click Before / After Replacement Comparison */}
                {previewSwap && previewAfterItems.length > 0 && (
                  <div className="advisor-compare" role="region" aria-label="替换前后效果对比" data-testid="swap-compare-panel">
                    <header className="advisor-compare-head">
                      <strong>替换前后效果对比</strong>
                      <span>{previewSwap.effectSummary}</span>
                    </header>
                    <div className="advisor-compare-grid">
                      <div className="advisor-compare-col">
                        <span className="advisor-compare-label">替换前</span>
                        <OutfitCollage
                          items={previewBeforeItems}
                          variant="compare"
                          highlightItemId={previewSwap.replaceItemId}
                          highlightLabel="换出"
                        />
                      </div>
                      <div className="advisor-compare-col">
                        <span className="advisor-compare-label is-after">替换后</span>
                        <OutfitCollage
                          items={previewAfterItems}
                          variant="compare"
                          highlightItemId={previewSwap.replacementItemId}
                          highlightLabel="换入"
                        />
                      </div>
                    </div>
                    <div className="advisor-compare-actions">
                      <button
                        type="button"
                        className="btn"
                        data-testid="confirm-advisor-swap"
                        onClick={() => applySwapFromAdvisor(previewSwap)}
                      >
                        <Icon name="check" />确认采用此替换
                      </button>
                      <button type="button" className="btn-ghost" onClick={() => setPreviewSwap(null)}>
                        保留原搭配
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </aside>
        </section>
      )}
    </div>
  );
}

export function WishlistWorkbench({ wish }: { wish: WardrobeItem }) {
  const { items } = useStore();
  const [ids, setIds] = useState([wish.id]);
  const [selected, select] = useState<string | null>(wish.id);
  const [layers, change] = useState(() => fitLayers([], ids, []));
  const pieces = [{ ...wish, name: '想买 · ' + wish.name }, ...items.filter(i => ids.includes(i.id))];
  function toggle(id: string) {
    const next = [wish.id, ...items.filter(i => i.id === id ? !ids.includes(id) : ids.includes(i.id)).map(i => i.id)];
    change(fitLayers(ids, next, layers));
    setIds(next);
    select(next.includes(id) ? id : wish.id);
  }
  return <>
    <p>想买 · {wish.name}　仅模拟，不保存为计划或实穿。</p>
    <FreeformCanvas items={pieces} layers={layers} selected={selected} select={select} change={change} />
    <p>从我的衣橱添加或移除</p>
    <div className="row-actions">{items.map(i => <button key={i.id} aria-pressed={ids.includes(i.id)}
      className={ids.includes(i.id) ? 'btn' : 'btn-ghost'} onClick={() => toggle(i.id)}>{i.name}</button>)}</div>
  </>;
}
