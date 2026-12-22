import { Link } from 'react-router-dom';
import { useMemo, useRef, useState } from 'react';
import { samePieces } from '../../../shared/wardrobe';
import { colorHex } from '../format';
import { isLocalDate, useLocalDate } from '../localDate';
import { useStore } from '../store';
import { CATEGORIES, type Outfit, type WardrobeCategory, type WardrobeItem } from '../types';
import { coverFromFile } from '../wardrobePhotos';
import { Icon } from './Icon';
import { Empty, Field, Modal } from './ui';

const filters = ['全部', '衣橱', '饮食', '行程'] as const;

function DayEntry({ date }: { date: string }) {
  const store = useStore();
  const entry = store.calendarEntries.find(row => row.date === date);
  const [picked, setOccasion] = useState<string>();
  const [draft, setNote] = useState<string>();
  const occasion = picked ?? entry?.occasion ?? '';
  const note = draft ?? entry?.note ?? '';
  const dirty = occasion !== (entry?.occasion ?? '') || note !== (entry?.note ?? '');
  return <div className="calendar-entry">
    <div className="wardrobe-facets" role="group" aria-label="当日场合">
      {['通勤', '休闲', '正式', '运动', '约会'].map(label =>
        <button key={label} aria-pressed={label === occasion} onClick={() => setOccasion(label === occasion ? '' : label)}>{label}</button>)}
    </div>
    <div className="calendar-note">
      <input className="select" aria-label="日程备注" maxLength={300} placeholder="日程、出行或场合备注" value={note} onChange={e => setNote(e.target.value)} />
      <button className="btn small" disabled={!dirty || store.saving} onClick={() => store.saveEntry({ date, occasion, note })}>保存</button>
    </div>
  </div>;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;
const PICKER_FILTERS = ['全部', ...CATEGORIES] as const;

interface CalendarCell {
  date: string;
  day: number;
  inMonth: boolean;
}

function pad2(value: number) {
  return String(value).padStart(2, '0');
}

function formatYmd(year: number, month: number, day: number) {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

function parseYm(ym: string) {
  const [y, m] = ym.split('-').map(Number);
  return { year: y || new Date().getFullYear(), month: m || 1 };
}

function shiftMonth(ym: string, delta: number) {
  const { year, month } = parseYm(ym);
  const date = new Date(year, month - 1 + delta, 1);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

function buildMonthCells(ym: string): CalendarCell[] {
  const { year, month } = parseYm(ym);
  const firstDay = new Date(year, month - 1, 1);
  const leading = (firstDay.getDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(year, month, 0).getDate();
  const totalCells = Math.ceil((leading + daysInMonth) / 7) * 7;
  const cells: CalendarCell[] = [];
  for (let index = 0; index < totalCells; index += 1) {
    const date = new Date(year, month - 1, 1 - leading + index);
    const cellYear = date.getFullYear();
    const cellMonth = date.getMonth() + 1;
    const cellDay = date.getDate();
    cells.push({
      date: formatYmd(cellYear, cellMonth, cellDay),
      day: cellDay,
      inMonth: cellYear === year && cellMonth === month,
    });
  }
  return cells;
}

function formatMonthLabel(ym: string) {
  const { year, month } = parseYm(ym);
  return `${year} 年 ${month} 月`;
}

function formatDateHeading(date: string, today: string) {
  if (!isLocalDate(date)) return '未标记日期';
  const parsed = new Date(`${date}T12:00:00`);
  const weekday = WEEKDAYS[(parsed.getDay() + 6) % 7];
  const month = parsed.getMonth() + 1;
  const day = parsed.getDate();
  const yearPrefix = date.slice(0, 4) === today.slice(0, 4) ? '' : `${date.slice(0, 4)} 年 `;
  return `${yearPrefix}${month} 月 ${day} 日 · 周${weekday}`;
}

function formatShortDate(date: string) {
  if (!isLocalDate(date)) return '未标记日期';
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
}

function OutfitVisual({
  outfit,
  items,
  variant,
}: {
  outfit: Outfit;
  items: WardrobeItem[];
  variant: 'cell' | 'hero' | 'card';
}) {
  const [failedSrcs, setFailedSrcs] = useState<Record<string, true>>({});
  const markFailed = (src: string) => setFailedSrcs((prev) => (prev[src] ? prev : { ...prev, [src]: true }));

  if (outfit.photo && !failedSrcs[outfit.photo]) {
    return (
      <div className={`outfit-visual outfit-visual--${variant} outfit-visual--photo`}>
        <img
          src={outfit.photo}
          alt={outfit.name}
          loading="lazy"
          decoding="async"
          onError={() => markFailed(outfit.photo!)}
        />
      </div>
    );
  }

  const displayItems = items.slice(0, 4);
  if (displayItems.length === 0) {
    return (
      <div className={`outfit-visual outfit-visual--${variant} outfit-visual--empty`} aria-hidden="true">
        <Icon name="wardrobe" />
      </div>
    );
  }

  return (
    <div
      className={`outfit-visual outfit-visual--${variant} outfit-collage outfit-collage--${displayItems.length}`}
      aria-hidden="true"
    >
      {displayItems.map((item) => {
        const hasPhoto = Boolean(item.cover && !failedSrcs[item.cover]);
        const swatch = colorHex(item.color);
        return (
          <span
            key={item.id}
            className={`outfit-collage-tile${hasPhoto ? ' has-photo' : ' is-swatch'}`}
            style={hasPhoto ? undefined : { '--swatch': swatch } as React.CSSProperties}
          >
            {hasPhoto ? (
              <img
                src={item.cover}
                alt=""
                loading="lazy"
                decoding="async"
                onError={() => markFailed(item.cover!)}
              />
            ) : (
              <span className="outfit-swatch-tile">
                <i className="outfit-swatch-dot" style={{ backgroundColor: swatch }} />
                <span className="outfit-swatch-label">
                  {variant === 'cell' ? item.category : item.name}
                </span>
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}

function MiniItemThumb({ item }: { item: WardrobeItem }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="outfit-item-thumb" aria-hidden="true">
      {item.cover && !failed ? (
        <img src={item.cover} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
      ) : (
        <span className="outfit-item-thumb-swatch" style={{ '--swatch': colorHex(item.color) } as React.CSSProperties}>
          <i style={{ backgroundColor: colorHex(item.color) }} />
        </span>
      )}
    </span>
  );
}

type CalendarLook = Outfit & { kind?: 'plan' | 'wear'; confirmed?: boolean; occasion?: string };

function lookLabel(look: CalendarLook) {
  if (look.kind === 'plan') return '计划';
  if (look.kind === 'wear') return look.confirmed ? '实穿' : '待确认';
  return look.date ? '历史' : '模板';
}

function OutfitModal({
  mode,
  initialDate,
  outfit,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'edit';
  initialDate: string;
  outfit?: CalendarLook;
  onClose: () => void;
  onSaved: (date: string) => void;
}) {
  const store = useStore();
  const [date, setDate] = useState(outfit?.date ?? initialDate);
  const today = useLocalDate();
  const [kind, setKind] = useState(outfit?.kind ?? (mode === 'edit' ? 'legacy' : initialDate > today ? 'plan' : 'wear'));
  const [confirmed, setConfirmed] = useState(outfit?.confirmed ?? true);
  const template = kind === 'legacy' && !date;
  const editingId = mode === 'edit' ? outfit?.id : undefined;
  const [name, setName] = useState(outfit?.kind === 'wear' ? outfit.occasion ?? '' : outfit?.name ?? '');
  const [note, setNote] = useState(outfit?.note ?? '');
  const [photo, setPhoto] = useState(outfit?.photo ?? '');
  const [favorite, setFavorite] = useState(outfit?.favorite ?? false);
  const choices = useMemo(() => [
    ...store.items, ...store.archivedItems.filter(item => mode === 'edit' && outfit?.itemIds.includes(item.id)),
  ], [store.items, store.archivedItems, mode, outfit]);
  const [itemIds, setItemIds] = useState(() => outfit?.itemIds.filter(id => choices.some(item => item.id === id)) ?? []);
  const [filter, setFilter] = useState<'全部' | WardrobeCategory>('全部');
  const [readingPhoto, setReadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const photoInputRef = useRef<HTMLInputElement>(null);

  const visibleItems = useMemo(
    () => (filter === '全部' ? choices : choices.filter((item) => item.category === filter)),
    [filter, choices],
  );

  const busy = readingPhoto || store.saving;
  const futureWear = kind === 'wear' && confirmed && date > today;
  const canSubmit = !busy && !futureWear && (itemIds.length > 0 || (kind !== 'plan' && Boolean(photo)));

  function toggleItem(id: string) {
    setItemIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function selectPhoto(file?: File) {
    if (!file) return;
    setReadingPhoto(true);
    setPhotoError('');
    try {
      setPhoto(await coverFromFile(file));
    } catch {
      setPhotoError('配图读取失败，请选择 JPG、PNG 或 WebP 图片。');
    } finally {
      setReadingPhoto(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    const finalName = name.trim() || (template ? '穿搭模板' : `${formatShortDate(date)}穿搭`);
    let ok = false;
    if (kind === 'plan') {
      ok = await store.savePlan({ date, itemIds, title: finalName, occasion: note.trim() }, editingId);
    } else if (kind === 'wear') {
      ok = await store.saveWear({ date, itemIds, photo, confirmed, occasion: name.trim(), note: note.trim() }, editingId);
    } else if (editingId) {
      ok = await store.updateOutfit(editingId, { name: finalName, date, itemIds, photo, note: note.trim(), favorite });
    }
    if (ok) {
      onSaved(date);
      onClose();
    }
  }

  return (
    <Modal title={mode === 'edit' && outfit ? `编辑${lookLabel(outfit)}穿搭` : '记录穿搭'} onClose={onClose}>
      <form className="outfit-form" onSubmit={(event) => void handleSubmit(event)}>
        {mode === 'create' && !outfit && (
          <div className="wardrobe-facets" role="group" aria-label="记录类型">
            <button type="button" aria-pressed={kind === 'wear'} onClick={() => setKind('wear')}>实穿记录</button>
            <button type="button" aria-pressed={kind === 'plan'} onClick={() => setKind('plan')}>穿搭计划</button>
          </div>
        )}
        <div className="form-grid">
          {!template && <Field label="穿搭日期">
            <input type="date" required value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>}
          <Field label={kind === 'wear' ? '场合（选填）' : '穿搭名称'}>
            <input
              value={name}
              placeholder={kind === 'wear' ? '例如 通勤' : '例如 通勤简约'}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field label={kind === 'wear' ? '备注（选填）' : '天气 / 场合备注（选填）'} wide>
            <input
              value={note}
              placeholder="例如 20°C 晴 · 见客户 / 周末逛展"
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
        </div>

        {kind !== 'plan' && <div className="outfit-form-section">
          <div className="outfit-form-section-head">
            <span>穿搭配图（OOTD 照片）</span>
            <div className="row-actions">
              <button
                type="button"
                className="btn-ghost small"
                disabled={busy}
                onClick={() => photoInputRef.current?.click()}
              >
                <Icon name="camera" />{readingPhoto ? '处理中…' : photo ? '更换配图' : '上传配图'}
              </button>
              {photo && (
                <button type="button" className="btn-text small" disabled={busy} onClick={() => setPhoto('')}>
                  移除配图
                </button>
              )}
            </div>
          </div>
          <input
            ref={photoInputRef}
            hidden
            type="file"
            accept="image/*"
            onChange={(event) => void selectPhoto(event.target.files?.[0])}
          />
          {photoError && <p className="entry-error" role="alert">{photoError}</p>}
          {photo ? (
            <div className="outfit-form-photo-preview">
              <img src={photo} alt="穿搭配图预览" />
            </div>
          ) : (
            <p className="wardrobe-meta">未上传穿搭照时，日历会自动用下方所选单品生成拼图。</p>
          )}
        </div>}

        <div className="outfit-form-section">
          <div className="outfit-form-section-head">
            <span>搭配单品（已选 {itemIds.length} 件）</span>
            <div className="wardrobe-facets outfit-picker-facets" role="group" aria-label="筛选可选单品">
              {PICKER_FILTERS.map((cat) => (
                <button
                  type="button"
                  key={cat}
                  aria-pressed={filter === cat}
                  onClick={() => setFilter(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>
          {choices.length === 0 ? (
            <p className="wardrobe-meta">{kind === 'plan' ? '请先添加单品。' : '衣橱里还没有单品，可以直接上传穿搭照保存。'}</p>
          ) : visibleItems.length === 0 ? (
            <p className="wardrobe-meta">这个分类下暂无单品。</p>
          ) : (
            <div className="outfit-item-picker" role="group" aria-label="选择搭配单品">
              {visibleItems.map((item) => {
                const picked = itemIds.includes(item.id);
                return (
                  <button
                    type="button"
                    key={item.id}
                    className={`outfit-picker-chip${picked ? ' is-selected' : ''}`}
                    aria-pressed={picked}
                    onClick={() => toggleItem(item.id)}
                  >
                    <MiniItemThumb item={item} />
                    <span className="outfit-picker-text">
                      <strong>{item.name}</strong>
                      <span>{item.category} · {item.color}{item.status === 'archived' && ' · 已归档'}</span>
                    </span>
                    <span className="outfit-picker-check" aria-hidden="true">
                      {picked && <Icon name="check" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {kind === 'wear' && <label className="outfit-favorite-check">
          <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          <span>确认当天穿过所选单品，同日同件只计一次</span>
        </label>}
        {kind === 'plan' && <p className="wardrobe-meta">计划仅用于安排穿搭，确认实穿后才会计次。</p>}
        {kind === 'legacy' && !template && <label className="outfit-favorite-check">
          <input type="checkbox" checked={favorite} onChange={(event) => setFavorite(event.target.checked)} />
          <span>加入精选收藏</span>
        </label>}

        {futureWear && <p className="wardrobe-meta">未来日期请先保存计划或待确认记录。</p>}
        {!canSubmit && !busy && !futureWear && (
          <p className="wardrobe-meta">{kind === 'plan' ? '请选择至少一件单品。' : '请至少上传一张穿搭配图，或选择一件搭配单品。'}</p>
        )}

        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn" disabled={!canSubmit}>
            {kind === 'wear' ? (confirmed ? '确认实穿' : '保存待确认') : kind === 'plan' ? '保存计划' : '保存修改'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function WardrobeCalendar({
  onOpenItem,
  selectedDate,
  onSelectDate,
}: {
  onOpenItem: (itemId: string) => void;
  selectedDate: string;
  onSelectDate: (date: string) => void;
}) {
  const store = useStore();
  const today = useLocalDate();
  const [browsedMonth, setBrowsedMonth] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'calendar' | 'favorites'>('calendar');
  const [focusedOutfitId, setFocusedOutfitId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ mode: 'create'; date: string; outfit?: CalendarLook } | { mode: 'edit'; outfit: CalendarLook } | null>(null);
  const [deleting, setDeleting] = useState<CalendarLook | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const quickPhotoRef = useRef<HTMLInputElement>(null);

  const [filter, setFilter] = useState<typeof filters[number]>('全部');
  const wardrobe = filter === '全部' || filter === '衣橱';
  const diet = filter === '全部' || filter === '饮食';
  const travel = filter === '全部' || filter === '行程';
  function events(date: string) {
    const rows: string[] = [];
    if (travel) {
      for (const t of store.trips) {
        if (t.startDate && t.startDate <= date && date <= (t.endDate || t.startDate)) rows.push('出行 · ' + t.title + ' ' + t.transport);
      }
    }
    if (diet) {
      for (const plan of store.mealPlans) if (plan.date === date) rows.push('餐单 · ' + plan.slot + ' ' + plan.title);
      for (const meal of store.meals) if (meal.date === date) rows.push('实吃 · ' + meal.slot + ' ' + meal.name);
    }
    return rows;
  }
  const viewMonth = browsedMonth ?? selectedDate.slice(0, 7);

  const itemsById = useMemo(() => new Map([...store.items, ...store.archivedItems].map((item) => [item.id, item])), [store.items, store.archivedItems]);

  const looks = useMemo<CalendarLook[]>(() => [
    ...store.wearLogs.map(log => ({
      ...log, kind: 'wear' as const, name: log.occasion || `${formatShortDate(log.date)}穿搭`, favorite: false,
    })),
    ...store.outfitPlans.map(plan => ({
      ...plan, kind: 'plan' as const, name: plan.title || '穿搭计划', note: plan.occasion, favorite: false,
    })),
    ...store.outfits.filter(row => isLocalDate(row.date)),
  ], [store.outfits, store.outfitPlans, store.wearLogs]);

  const outfitsByDate = useMemo(() => {
    const byDate = new Map<string, CalendarLook[]>();
    for (const row of looks) {
      if (!byDate.has(row.date)) byDate.set(row.date, []);
      byDate.get(row.date)!.push(row);
    }
    return byDate;
  }, [looks]);

  const cells = useMemo(() => buildMonthCells(viewMonth), [viewMonth]);

  const monthRecordedDays = useMemo(() => {
    let count = 0;
    for (const date of outfitsByDate.keys()) {
      if (date.startsWith(`${viewMonth}-`)) count += 1;
    }
    return count;
  }, [outfitsByDate, viewMonth]);

  const dayOutfits = outfitsByDate.get(selectedDate) ?? [];
  const activeOutfit = (focusedOutfitId && dayOutfits.find((row) => row.id === focusedOutfitId)) || dayOutfits[0] || null;
  const activeItems = activeOutfit
    ? activeOutfit.itemIds.flatMap((id) => {
      const found = itemsById.get(id);
      return found ? [found] : [];
    })
    : [];
  const reusable = (row: Outfit) => row.itemIds.length > 0 && row.itemIds.every(id => itemsById.has(id) && itemsById.get(id)?.status !== 'archived');
  const savedTemplate = activeOutfit && store.outfits.find(row => !row.date && samePieces(row.itemIds, activeOutfit.itemIds));

  const favoriteOutfits = useMemo(
    () => store.outfits.filter((outfit) => outfit.favorite || !outfit.date),
    [store.outfits],
  );

  const recentOutfits = useMemo(() => (
    [...looks]
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.date.localeCompare(a.date))
      .slice(0, 4)
  ), [looks]);

  function selectDate(date: string, outfitId?: string) {
    onSelectDate(date);
    setBrowsedMonth(null);
    setFocusedOutfitId(outfitId ?? null);
    setPhotoError('');
  }

  function goToday() {
    selectDate(today);
  }

  async function onQuickPhoto(file?: File) {
    if (!file || !activeOutfit) return;
    setUploadingPhoto(true);
    setPhotoError('');
    try {
      const photo = await coverFromFile(file);
      if (activeOutfit.kind === 'wear') {
        const log = store.wearLogs.find(row => row.id === activeOutfit.id);
        if (log) await store.saveWear({ ...log, photo }, log.id);
      } else await store.updateOutfit(activeOutfit.id, { photo });
    } catch {
      setPhotoError('配图读取失败，请重新选择 JPG、PNG 或 WebP 图片。');
    } finally {
      setUploadingPhoto(false);
      if (quickPhotoRef.current) quickPhotoRef.current.value = '';
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    const ok = deleting.kind ? await store.removeRecord(deleting.kind, deleting.id) : await store.removeOutfit(deleting.id);
    if (ok) setDeleting(null);
  }

  const isCurrentMonthAndToday = viewMonth === today.slice(0, 7) && selectedDate === today;

  return (
    <section className="card wardrobe-panel wardrobe-calendar-section" aria-labelledby="wardrobe-saved">
      <header className="outfit-cal-head">
        <div className="outfit-cal-title">
          <div className="outfit-cal-title-row">
            <h2 id="wardrobe-saved" tabIndex={-1}>统一日历</h2>
            <span className="wardrobe-meta">
              本月 {monthRecordedDays} 天穿搭 · 共 {looks.length} 条
            </span>
          </div>
          <p className="outfit-cal-sub">计划和收藏不计穿次。确认实穿后，同一天每件单品只计一次。</p>
        </div>
        <div className="outfit-cal-controls">
          <div className="wardrobe-facets" role="group" aria-label="穿搭集视图">
            <button type="button" aria-pressed={viewMode === 'calendar'} onClick={() => setViewMode('calendar')}>
              日历
            </button>
            <button type="button" aria-pressed={viewMode === 'favorites'} onClick={() => setViewMode('favorites')}>
              收藏与模板{favoriteOutfits.length > 0 ? ` ${favoriteOutfits.length}` : ''}
            </button>
          </div>
          {viewMode === 'calendar' && (
            <div className="outfit-month-nav" aria-label="切换月份">
              <button
                type="button"
                className="wardrobe-icon-button"
                aria-label="上个月"
                onClick={() => setBrowsedMonth(shiftMonth(viewMonth, -1))}
              >
                <Icon name="chevronLeft" />
              </button>
              <strong className="outfit-month-label">{formatMonthLabel(viewMonth)}</strong>
              <button
                type="button"
                className="wardrobe-icon-button"
                aria-label="下个月"
                onClick={() => setBrowsedMonth(shiftMonth(viewMonth, 1))}
              >
                <Icon name="chevronRight" />
              </button>
              {!isCurrentMonthAndToday && (
                <button type="button" className="btn-ghost small" onClick={goToday}>今天</button>
              )}
            </div>
          )}
          <button
            type="button"
            className="btn small outfit-add-btn"
            data-testid="add-outfit"
            disabled={store.saving}
            onClick={() => setEditor({ mode: 'create', date: selectedDate })}
          >
            <Icon name="plus" />记录穿搭
          </button>
        </div>
      </header>

      {viewMode === 'calendar' ? (
        <div className="outfit-cal-body">
          <div className="outfit-cal-grid-wrap">
            <div className="wardrobe-facets calendar-filter" role="group" aria-label="日历筛选">
              {filters.map(label => <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}
            </div>
            <div className="outfit-cal-weekdays" aria-hidden="true">
              {WEEKDAYS.map((day) => <span key={day}>周{day}</span>)}
            </div>
            <div className="outfit-cal-grid" role="grid" aria-label={`${formatMonthLabel(viewMonth)} 每日穿搭日历`}>
              {cells.map((cell) => {
                const list = wardrobe ? outfitsByDate.get(cell.date) ?? [] : [];
                const entry = travel && store.calendarEntries.find(row => row.date === cell.date);
                const labels = new Set(events(cell.date).map(row => row.split(' · ')[0]));
                if (entry && (entry.occasion || entry.note)) labels.add(entry.occasion || '备注');
                const markers = [...labels].join(' ');
                const primary = list[0];
                const primaryItems = primary
                  ? primary.itemIds.flatMap((id) => {
                    const found = itemsById.get(id);
                    return found ? [found] : [];
                  })
                  : [];
                const isToday = cell.date === today;
                const isSelected = cell.date === selectedDate;
                const hasFavorite = list.some((row) => row.favorite);
                const cellLabel = primary
                  ? `${cell.date}，${lookLabel(primary)} · ${primary.name}${list.length > 1 ? ` 等 ${list.length} 套穿搭` : ''}`
                  : `${cell.date}，未记录穿搭`;

                return (
                  <button
                    type="button"
                    key={cell.date}
                    className={[
                      'outfit-day',
                      cell.inMonth ? '' : 'is-outside',
                      isToday ? 'is-today' : '',
                      isSelected ? 'is-selected' : '',
                      primary ? 'has-outfit' : 'is-empty',
                      primary?.photo ? 'has-photo' : '',
                    ].filter(Boolean).join(' ')}
                    aria-label={cellLabel + ' ' + markers}
                    aria-pressed={isSelected}
                    onClick={() => selectDate(cell.date)}
                  >
                    {markers && <span className="calendar-mark">{markers}</span>}
                    {primary ? (
                      <>
                        <OutfitVisual outfit={primary} items={primaryItems} variant="cell" />
                        <span className="outfit-day-top">
                          <span className="outfit-day-num">{cell.day}</span>
                          <span className="outfit-day-badges">
                            {hasFavorite && <span className="outfit-day-star" aria-hidden="true"><Icon name="star" /></span>}
                            {list.length > 1 && <span className="outfit-day-count">+{list.length - 1}</span>}
                          </span>
                        </span>
                        <span className="outfit-day-caption">{lookLabel(primary)} · {primary.name}</span>
                      </>
                    ) : (
                      <>
                        <span className="outfit-day-top">
                          <span className="outfit-day-num">{cell.day}</span>
                          {isToday && <span className="outfit-day-today-tag">今</span>}
                        </span>
                        <span className="outfit-day-plus" aria-hidden="true"><Icon name="plus" /></span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="outfit-day-panel" aria-label="当日穿搭详情">
            <div className="outfit-day-panel-head">
              <div>
                <div className="outfit-day-panel-date">
                  <strong>{formatDateHeading(selectedDate, today)}</strong>
                  {selectedDate === today && <span className="wardrobe-source">今天</span>}
                </div>
                {wardrobe && dayOutfits.length > 0 && (
                  <span className="wardrobe-meta">已记录 {dayOutfits.length} 套</span>
                )}
              </div>
              {wardrobe && dayOutfits.length > 0 && (
                <button
                  type="button"
                  className="btn-ghost small"
                  disabled={store.saving}
                  onClick={() => setEditor({ mode: 'create', date: selectedDate })}
                >
                  <Icon name="plus" />再记一套
                </button>
              )}
            </div>

            {travel && <DayEntry key={selectedDate} date={selectedDate} />}
            <div className="calendar-events">
              {events(selectedDate).map((line, index) => <div key={index}>{line}</div>)}
              {diet && <Link className="btn-text" to={`/diet?date=${selectedDate}`}>查看餐单与记餐 →</Link>}
            </div>
            {wardrobe && dayOutfits.length > 1 && (
              <div className="outfit-day-switcher" role="tablist" aria-label="切换当日穿搭">
                {dayOutfits.map((row) => (
                  <button
                    type="button"
                    key={row.id}
                    role="tab"
                    aria-selected={activeOutfit?.id === row.id}
                    onClick={() => setFocusedOutfitId(row.id)}
                  >
                    {lookLabel(row)} · {row.name}
                  </button>
                ))}
              </div>
            )}

            {!wardrobe ? null : activeOutfit ? (
              <div className="outfit-day-detail">
                <div className="outfit-hero-wrap">
                  <OutfitVisual outfit={activeOutfit} items={activeItems} variant="hero" />
                  {activeOutfit.kind !== 'plan' && <>
                  <input
                    ref={quickPhotoRef}
                    hidden
                    type="file"
                    accept="image/*"
                    onChange={(event) => void onQuickPhoto(event.target.files?.[0])}
                  />
                  <button
                    type="button"
                    className="outfit-photo-trigger"
                    disabled={uploadingPhoto || store.saving}
                    onClick={() => quickPhotoRef.current?.click()}
                  >
                    <Icon name="camera" />
                    {uploadingPhoto ? '上传中…' : activeOutfit.photo ? '更换配图' : '上传穿搭照'}
                  </button>
                  </>}
                </div>
                {photoError && <p className="entry-error" role="alert">{photoError}</p>}

                <div className="outfit-detail-copy">
                  <div className="outfit-detail-title">
                    <span className="wardrobe-source">{lookLabel(activeOutfit)}</span>
                    <h3>{activeOutfit.name}</h3>
                    {store.activeOutfitId === activeOutfit.id && <span className="wardrobe-source">最近套用</span>}
                  </div>
                  {activeOutfit.note && <p className="outfit-note">{activeOutfit.note}</p>}
                </div>

                <div className="outfit-detail-actions">
                  {activeOutfit.kind === 'plan' && selectedDate <= today && (
                    <button type="button" className="btn small" disabled={store.saving || !reusable(activeOutfit)}
                      onClick={() => setEditor({ mode: 'create', date: selectedDate, outfit: {
                        ...activeOutfit, kind: 'wear', confirmed: true, occasion: activeOutfit.occasion, note: '',
                      } })}>记实穿</button>
                  )}
                  {activeOutfit.kind ? (
                    <button type="button" className="btn-ghost small" disabled={store.saving || !reusable(activeOutfit) || !!savedTemplate}
                      onClick={() => store.addOutfit({ name: activeOutfit.name, date: '', itemIds: activeOutfit.itemIds, favorite: true, allowDuplicate: false })}>
                      {savedTemplate ? '已存模板' : '存为模板'}
                    </button>
                  ) : (
                    <button type="button" className="wardrobe-icon-button wardrobe-favorite"
                      aria-label={`收藏 ${activeOutfit.name}`} aria-pressed={activeOutfit.favorite} disabled={store.saving}
                      onClick={() => store.toggleFavorite(activeOutfit.id)}><Icon name="star" /></button>
                  )}
                  {(!activeOutfit.kind || activeOutfit.date !== today) && (
                    <button type="button" className="btn-ghost small" disabled={store.saving || !reusable(activeOutfit)}
                      onClick={() => activeOutfit.kind
                        ? store.savePlan({ date: today, itemIds: activeOutfit.itemIds, title: activeOutfit.name })
                        : store.applyOutfit(activeOutfit.id)}>加入今日计划</button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost small"
                    aria-label={`编辑 ${activeOutfit.name}`}
                    disabled={store.saving}
                    onClick={() => setEditor({ mode: 'edit', outfit: activeOutfit })}
                  >
                    <Icon name="edit" />编辑
                  </button>
                  <button
                    type="button"
                    className="wardrobe-icon-button outfit-delete-btn"
                    aria-label={`删除 ${activeOutfit.name}`}
                    disabled={store.saving}
                    onClick={() => setDeleting(activeOutfit)}
                  >
                    <Icon name="trash" />
                  </button>
                </div>

                <div className="outfit-detail-items">
                  <div className="outfit-detail-items-head">
                    <span>搭配单品</span>
                    <span className="wardrobe-meta">{activeItems.length} 件</span>
                  </div>
                  {activeItems.length > 0 ? (
                    <ul className="outfit-piece-list">
                      {activeItems.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            className="outfit-piece-btn"
                            aria-haspopup="dialog"
                            onClick={() => onOpenItem(item.id)}
                          >
                            <MiniItemThumb item={item} />
                            <span className="outfit-piece-meta">
                              <strong>{item.name}</strong>
                              <span>{item.category} · {item.color}{item.status === 'archived' && ' · 已归档'}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="wardrobe-meta">仅记录了穿搭配图，可点击编辑关联单品。</p>
                  )}
                  {activeItems.some(item => item.status === 'archived') && (
                    <p className="wardrobe-meta">恢复已归档单品后可再次套用。</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="outfit-day-empty">
                <div className="outfit-day-empty-box">
                  <span className="outfit-day-empty-icon" aria-hidden="true"><Icon name="calendar" /></span>
                  <strong>{formatShortDate(selectedDate)}还没有记录穿搭</strong>
                  <p>可以提前安排穿搭，也可以补记当天实际穿过的单品。</p>
                  <div className="outfit-day-empty-actions">
                    <button
                      type="button"
                      className="btn small"
                      disabled={store.saving}
                      onClick={() => setEditor({ mode: 'create', date: selectedDate })}
                    >
                      <Icon name="plus" />记录这天穿搭
                    </button>
                    {selectedDate === today && store.suggestion.itemIds.length > 0 && !store.outfitAdopted && (
                      <button
                        type="button"
                        className="btn-ghost small"
                        disabled={store.saving}
                        onClick={() => store.adoptOutfitSuggestion()}
                      >
                        推荐加入计划
                      </button>
                    )}
                  </div>
                </div>

                {recentOutfits.length > 0 && (
                  <div className="outfit-recent-block">
                    <span className="outfit-recent-title">近期穿搭记录</span>
                    <ul className="outfit-recent-list">
                      {recentOutfits.map((row) => {
                        const rowItems = row.itemIds.flatMap((id) => {
                          const found = itemsById.get(id);
                          return found ? [found] : [];
                        });
                        return (
                          <li key={row.id}>
                            <button
                              type="button"
                              className="outfit-recent-row"
                              onClick={() => selectDate(row.date, row.id)}
                            >
                              <span className="outfit-recent-thumb">
                                <OutfitVisual outfit={row} items={rowItems} variant="cell" />
                              </span>
                              <span className="outfit-recent-info">
                                <strong>{lookLabel(row)} · {row.name}</strong>
                                <span>{formatShortDate(row.date)} · {rowItems.length ? `${rowItems.length} 件单品` : '穿搭照片'}</span>
                              </span>
                              {row.favorite && <span className="outfit-recent-star" aria-hidden="true"><Icon name="star" /></span>}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : favoriteOutfits.length > 0 ? (
        <div className="outfit-gallery-grid">
          {favoriteOutfits.map((outfit) => {
            const items = outfit.itemIds.flatMap((id) => {
              const found = itemsById.get(id);
              return found ? [found] : [];
            });
            return (
              <article key={outfit.id} className="outfit-gallery-card">
                <button
                  type="button"
                  className="outfit-gallery-cover"
                  onClick={() => {
                    if (!outfit.date) return setEditor({ mode: 'edit', outfit });
                    selectDate(outfit.date, outfit.id);
                    setViewMode('calendar');
                  }}
                >
                  <OutfitVisual outfit={outfit} items={items} variant="card" />
                  <span className="outfit-gallery-date">{outfit.date ? formatShortDate(outfit.date) : '模板'}</span>
                </button>
                <div className="outfit-gallery-body">
                  <div className="outfit-gallery-head">
                    <strong>{outfit.name}</strong>
                    {store.activeOutfitId === outfit.id && <span className="wardrobe-source">最近套用</span>}
                  </div>
                  <p className="wardrobe-meta">
                    {items.map((item) => item.name).join(' · ') || (outfit.photo ? '穿搭配图' : '没有可套用的单品')}
                  </p>
                  <div className="outfit-gallery-actions">
                    {outfit.date ? (
                      <button type="button" className="wardrobe-icon-button wardrobe-favorite" aria-label={`取消收藏 ${outfit.name}`}
                        aria-pressed={outfit.favorite} disabled={store.saving} onClick={() => store.toggleFavorite(outfit.id)}>
                        <Icon name="star" />
                      </button>
                    ) : (
                      <button type="button" className="wardrobe-icon-button" aria-label={`删除模板 ${outfit.name}`}
                        disabled={store.saving} onClick={() => setDeleting(outfit)}><Icon name="trash" /></button>
                    )}
                    <button type="button" className="btn-ghost small" disabled={store.saving || !reusable(outfit)}
                      onClick={() => store.applyOutfit(outfit.id)}>加入今日计划</button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <Empty
          title="还没有收藏的穿搭"
          desc="可以收藏今日推荐，也可以从日历里将搭配存为模板。"
          action={<button type="button" className="btn-ghost" onClick={() => setViewMode('calendar')}>返回日历</button>}
        />
      )}

      {editor && (
        <OutfitModal
          mode={editor.mode}
          initialDate={editor.mode === 'create' ? editor.date : editor.outfit.date || selectedDate}
          outfit={editor.outfit}
          onClose={() => setEditor(null)}
          onSaved={(savedDate) => {
            if (!isLocalDate(savedDate)) return;
            setViewMode('calendar');
            selectDate(savedDate, editor.mode === 'edit' ? editor.outfit.id : undefined);
          }}
        />
      )}

      {deleting && (
        <Modal title={`删除${lookLabel(deleting)}`} onClose={() => setDeleting(null)}>
          <p>确认删除「{deleting.name}」？{deleting.kind === 'wear' ? '相关单品的实穿次数将重新计算。' : '衣橱里的单品会保留。'}</p>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={() => setDeleting(null)}>取消</button>
            <button type="button" className="btn danger" onClick={() => void confirmDelete()}>确认删除</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
