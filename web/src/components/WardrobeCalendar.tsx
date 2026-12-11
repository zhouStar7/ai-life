import { useMemo, useRef, useState } from 'react';
import { colorHex } from '../format';
import { isLocalDate, useLocalDate } from '../localDate';
import { useStore } from '../store';
import { CATEGORIES, type Outfit, type WardrobeCategory, type WardrobeItem } from '../types';
import { coverFromFile } from '../wardrobePhotos';
import { Icon } from './Icon';
import { Empty, Field, Modal } from './ui';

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

function OutfitModal({
  mode,
  initialDate,
  outfit,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'edit';
  initialDate: string;
  outfit?: Outfit;
  onClose: () => void;
  onSaved: (date: string) => void;
}) {
  const store = useStore();
  const [date, setDate] = useState(outfit?.date || initialDate);
  const [name, setName] = useState(outfit?.name ?? '');
  const [note, setNote] = useState(outfit?.note ?? '');
  const [photo, setPhoto] = useState(outfit?.photo ?? '');
  const [favorite, setFavorite] = useState(outfit?.favorite ?? false);
  const [itemIds, setItemIds] = useState<string[]>(() => (
    outfit ? outfit.itemIds.filter((id) => store.items.some((item) => item.id === id)) : []
  ));
  const [filter, setFilter] = useState<'全部' | WardrobeCategory>('全部');
  const [readingPhoto, setReadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const photoInputRef = useRef<HTMLInputElement>(null);

  const visibleItems = useMemo(
    () => (filter === '全部' ? store.items : store.items.filter((item) => item.category === filter)),
    [filter, store.items],
  );

  const busy = readingPhoto || store.saving;
  const canSubmit = !busy && (itemIds.length > 0 || Boolean(photo));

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
    const defaultName = date ? `${formatShortDate(date)}穿搭` : '每日穿搭';
    const finalName = name.trim() || defaultName;
    const ok = mode === 'edit' && outfit
      ? await store.updateOutfit(outfit.id, {
        name: finalName,
        date,
        itemIds,
        photo,
        note: note.trim(),
        favorite,
      })
      : await store.addOutfit({
        name: finalName,
        date,
        itemIds,
        photo,
        note: note.trim(),
        favorite,
        allowDuplicate: true,
      });
    if (ok) {
      onSaved(date);
      onClose();
    }
  }

  return (
    <Modal title={mode === 'edit' ? '编辑每日穿搭' : '记录每日穿搭'} onClose={onClose}>
      <form className="outfit-form" onSubmit={(event) => void handleSubmit(event)}>
        <div className="form-grid">
          <Field label="穿搭日期">
            <input type="date" required value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
          <Field label="穿搭名称">
            <input
              value={name}
              placeholder={date ? `${formatShortDate(date)}穿搭` : '例如 通勤简约'}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field label="天气 / 场合备注（选填）" wide>
            <input
              value={note}
              placeholder="例如 20°C 晴 · 见客户 / 周末逛展"
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
        </div>

        <div className="outfit-form-section">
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
        </div>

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
          {store.items.length === 0 ? (
            <p className="wardrobe-meta">衣橱里还没有单品，可以直接上传穿搭照保存。</p>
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
                      <span>{item.category} · {item.color}</span>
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

        <label className="outfit-favorite-check">
          <input type="checkbox" checked={favorite} onChange={(event) => setFavorite(event.target.checked)} />
          <span>加入精选收藏</span>
        </label>

        {!canSubmit && !busy && (
          <p className="wardrobe-meta">请至少上传一张穿搭配图，或选择一件搭配单品。</p>
        )}

        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn" disabled={!canSubmit}>
            {mode === 'edit' ? '保存修改' : '保存到日历'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function WardrobeCalendar({
  onOpenItem,
  alreadySavedToday,
  suggestedCount,
  selectedDate,
  onSelectDate,
}: {
  onOpenItem: (itemId: string) => void;
  alreadySavedToday: boolean;
  suggestedCount: number;
  selectedDate: string;
  onSelectDate: (date: string) => void;
}) {
  const store = useStore();
  const today = useLocalDate();
  const [browsedMonth, setBrowsedMonth] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'calendar' | 'favorites'>('calendar');
  const [focusedOutfitId, setFocusedOutfitId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ mode: 'create'; date: string } | { mode: 'edit'; outfit: Outfit } | null>(null);
  const [deleting, setDeleting] = useState<Outfit | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const quickPhotoRef = useRef<HTMLInputElement>(null);

  const viewMonth = browsedMonth ?? selectedDate.slice(0, 7);

  const itemsById = useMemo(() => new Map(store.items.map((item) => [item.id, item])), [store.items]);

  const { outfitsByDate, undatedOutfits } = useMemo(() => {
    const byDate = new Map<string, Outfit[]>();
    const undated: Outfit[] = [];
    for (const outfit of store.outfits) {
      if (isLocalDate(outfit.date)) {
        const list = byDate.get(outfit.date);
        if (list) list.push(outfit);
        else byDate.set(outfit.date, [outfit]);
      } else {
        undated.push(outfit);
      }
    }
    return { outfitsByDate: byDate, undatedOutfits: undated };
  }, [store.outfits]);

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
  const activeMissing = activeOutfit ? activeOutfit.itemIds.length - activeItems.length : 0;

  const favoriteOutfits = useMemo(
    () => store.outfits.filter((outfit) => outfit.favorite),
    [store.outfits],
  );

  const recentOutfits = useMemo(() => (
    [...store.outfits]
      .filter((outfit) => isLocalDate(outfit.date))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.date.localeCompare(a.date))
      .slice(0, 4)
  ), [store.outfits]);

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
      await store.updateOutfit(activeOutfit.id, { photo });
    } catch {
      setPhotoError('配图读取失败，请重新选择 JPG、PNG 或 WebP 图片。');
    } finally {
      setUploadingPhoto(false);
      if (quickPhotoRef.current) quickPhotoRef.current.value = '';
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    const ok = await store.removeOutfit(deleting.id);
    if (ok) setDeleting(null);
  }

  const isCurrentMonthAndToday = viewMonth === today.slice(0, 7) && selectedDate === today;

  return (
    <section className="card wardrobe-panel wardrobe-calendar-section" aria-labelledby="wardrobe-saved">
      <header className="outfit-cal-head">
        <div className="outfit-cal-title">
          <div className="outfit-cal-title-row">
            <h2 id="wardrobe-saved" tabIndex={-1}>穿搭集</h2>
            <span className="wardrobe-meta">
              本月 {monthRecordedDays} 天穿搭 · 共 {store.outfits.length} 套
            </span>
          </div>
          <p className="outfit-cal-sub">按日历配图回顾每日穿搭，点击任意日期查看或上传 OOTD 照片。</p>
        </div>
        <div className="outfit-cal-controls">
          <div className="wardrobe-facets" role="group" aria-label="穿搭集视图">
            <button type="button" aria-pressed={viewMode === 'calendar'} onClick={() => setViewMode('calendar')}>
              日历
            </button>
            <button type="button" aria-pressed={viewMode === 'favorites'} onClick={() => setViewMode('favorites')}>
              收藏{favoriteOutfits.length > 0 ? ` ${favoriteOutfits.length}` : ''}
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
            <div className="outfit-cal-weekdays" aria-hidden="true">
              {WEEKDAYS.map((day) => <span key={day}>周{day}</span>)}
            </div>
            <div className="outfit-cal-grid" role="grid" aria-label={`${formatMonthLabel(viewMonth)} 每日穿搭日历`}>
              {cells.map((cell) => {
                const list = outfitsByDate.get(cell.date) ?? [];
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
                  ? `${cell.date}，${primary.name}${list.length > 1 ? ` 等 ${list.length} 套穿搭` : ''}`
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
                    aria-label={cellLabel}
                    aria-pressed={isSelected}
                    onClick={() => selectDate(cell.date)}
                  >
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
                        <span className="outfit-day-caption">{primary.name}</span>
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
                {dayOutfits.length > 0 && (
                  <span className="wardrobe-meta">已记录 {dayOutfits.length} 套</span>
                )}
              </div>
              {dayOutfits.length > 0 && (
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

            {dayOutfits.length > 1 && (
              <div className="outfit-day-switcher" role="tablist" aria-label="切换当日穿搭">
                {dayOutfits.map((row) => (
                  <button
                    type="button"
                    key={row.id}
                    role="tab"
                    aria-selected={activeOutfit?.id === row.id}
                    onClick={() => setFocusedOutfitId(row.id)}
                  >
                    {row.name}
                  </button>
                ))}
              </div>
            )}

            {activeOutfit ? (
              <div className="outfit-day-detail">
                <div className="outfit-hero-wrap">
                  <OutfitVisual outfit={activeOutfit} items={activeItems} variant="hero" />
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
                </div>
                {photoError && <p className="entry-error" role="alert">{photoError}</p>}

                <div className="outfit-detail-copy">
                  <div className="outfit-detail-title">
                    <h3>{activeOutfit.name}</h3>
                    {store.activeOutfitId === activeOutfit.id && <span className="wardrobe-source">最近套用</span>}
                  </div>
                  {activeOutfit.note && <p className="outfit-note">{activeOutfit.note}</p>}
                </div>

                <div className="outfit-detail-actions">
                  <button
                    type="button"
                    className="wardrobe-icon-button wardrobe-favorite"
                    aria-label={`收藏 ${activeOutfit.name}`}
                    aria-pressed={activeOutfit.favorite}
                    disabled={store.saving}
                    onClick={() => store.toggleFavorite(activeOutfit.id)}
                  >
                    <Icon name="star" />
                  </button>
                  <button
                    type="button"
                    className="btn-ghost small"
                    aria-label={`套用 ${activeOutfit.name}`}
                    disabled={store.saving || activeItems.length === 0}
                    onClick={() => store.applyOutfit(activeOutfit.id)}
                  >
                    套用
                  </button>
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
                              <span>{item.category} · {item.color}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="wardrobe-meta">
                      {activeMissing > 0 ? '原搭配单品已从衣橱移除' : '仅记录了穿搭配图，可点击编辑关联单品。'}
                    </p>
                  )}
                  {activeMissing > 0 && activeItems.length > 0 && (
                    <p className="wardrobe-meta">{activeMissing} 件单品已移除</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="outfit-day-empty">
                <div className="outfit-day-empty-box">
                  <span className="outfit-day-empty-icon" aria-hidden="true"><Icon name="calendar" /></span>
                  <strong>{formatShortDate(selectedDate)}还没有记录穿搭</strong>
                  <p>拍一张每日 OOTD，或从衣橱挑几件单品记录这一天的搭配。</p>
                  <div className="outfit-day-empty-actions">
                    <button
                      type="button"
                      className="btn small"
                      disabled={store.saving}
                      onClick={() => setEditor({ mode: 'create', date: selectedDate })}
                    >
                      <Icon name="plus" />记录这天穿搭
                    </button>
                    {selectedDate === today && suggestedCount > 0 && !alreadySavedToday && (
                      <button
                        type="button"
                        className="btn-ghost small"
                        disabled={store.saving}
                        onClick={() => store.saveSuggestion(today)}
                      >
                        保存今日推荐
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
                                <strong>{row.name}</strong>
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
                    if (isLocalDate(outfit.date)) selectDate(outfit.date, outfit.id);
                    setViewMode('calendar');
                  }}
                >
                  <OutfitVisual outfit={outfit} items={items} variant="card" />
                  <span className="outfit-gallery-date">{formatShortDate(outfit.date)}</span>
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
                    <button
                      type="button"
                      className="wardrobe-icon-button wardrobe-favorite"
                      aria-label={`收藏 ${outfit.name}`}
                      aria-pressed={outfit.favorite}
                      disabled={store.saving}
                      onClick={() => store.toggleFavorite(outfit.id)}
                    >
                      <Icon name="star" />
                    </button>
                    <button
                      type="button"
                      className="btn-ghost small"
                      aria-label={`套用 ${outfit.name}`}
                      disabled={store.saving || items.length === 0}
                      onClick={() => store.applyOutfit(outfit.id)}
                    >
                      套用
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <Empty
          title="还没有收藏的穿搭"
          desc="在日历里选中喜欢的每日穿搭并点亮星标，就会集中展示在这里。"
          action={<button type="button" className="btn-ghost" onClick={() => setViewMode('calendar')}>返回日历</button>}
        />
      )}

      {undatedOutfits.length > 0 && (
        <div className="outfit-undated">
          <div className="outfit-undated-head">
            <strong>未标记日期的穿搭</strong>
            <span className="wardrobe-meta">{undatedOutfits.length} 套 · 点击编辑可归档到日历</span>
          </div>
          <ul className="wardrobe-saved-list">
            {undatedOutfits.map((outfit) => {
              const names = outfit.itemIds.flatMap((id) => {
                const item = itemsById.get(id);
                return item ? [item.name] : [];
              });
              return (
                <li key={outfit.id} className="wardrobe-saved-row">
                  <div>
                    <strong>{outfit.name}</strong>
                    {store.activeOutfitId === outfit.id && <span className="wardrobe-source">最近套用</span>}
                    <p className="wardrobe-meta">{names.join(' · ') || '没有可套用的单品'}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-ghost small"
                    onClick={() => setEditor({ mode: 'edit', outfit })}
                  >
                    设日期
                  </button>
                  <button
                    type="button"
                    className="btn-ghost small"
                    aria-label={`套用 ${outfit.name}`}
                    disabled={store.saving || names.length === 0}
                    onClick={() => store.applyOutfit(outfit.id)}
                  >
                    套用
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {editor && (
        <OutfitModal
          mode={editor.mode}
          initialDate={editor.mode === 'create' ? editor.date : editor.outfit.date || selectedDate}
          outfit={editor.mode === 'edit' ? editor.outfit : undefined}
          onClose={() => setEditor(null)}
          onSaved={(savedDate) => {
            if (isLocalDate(savedDate)) selectDate(savedDate);
          }}
        />
      )}

      {deleting && (
        <Modal title="删除穿搭记录" onClose={() => setDeleting(null)}>
          <p>确认删除「{deleting.name}」这条穿搭记录？衣橱里的单品本身不会被删除。</p>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={() => setDeleting(null)}>取消</button>
            <button type="button" className="btn danger" onClick={() => void confirmDelete()}>确认删除</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
