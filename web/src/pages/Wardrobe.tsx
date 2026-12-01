import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { modelDestination } from '../../../shared/modelEndpoint';
import { TAOBAO_IMPORT_HASH, type TaobaoProduct } from '../../../shared/taobaoImport';
import { Icon } from '../components/Icon';
import { BatchModal, ItemModal, OrderModal } from '../components/WardrobeEntry';
import { Empty, Progress } from '../components/ui';
import { colorHex, monthExpenses, reportMonth, sumAmount, yuan } from '../format';
import { useLocalDate } from '../localDate';
import { useStore } from '../store';
import { CATEGORIES, type ClothingDraft, type WardrobeCategory, type WardrobeItem } from '../types';
import { readBookmarkImport, type ImportDraft } from '../wardrobeImport';
import { readClothingPhotos } from '../wardrobePhotos';
import './wardrobe.css';

const filters = ['全部', ...CATEGORIES] as const;
type Filter = '全部' | WardrobeCategory;
type Editor = { itemId: string } | { draft: ClothingDraft | 'new' };

function ClothingImage({ item }: { item: WardrobeItem }) {
  const [failedCover, setFailedCover] = useState<string>();
  return (
    <span className="wardrobe-image" aria-hidden="true">
      {item.cover && item.cover !== failedCover ? (
        <img className="item-cover" src={item.cover} alt="" loading="lazy" decoding="async" onError={() => setFailedCover(item.cover)} />
      ) : <span className="wardrobe-image-placeholder"><Icon name="wardrobe" /></span>}
    </span>
  );
}

function WardrobeCard({ item, onOpen }: { item: WardrobeItem; onOpen: () => void }) {
  return (
    <article className="card item-card wardrobe-card">
      <button type="button" className="wardrobe-card-photo" aria-label={`查看 ${item.name}`} aria-haspopup="dialog" onClick={onOpen}>
        <ClothingImage item={item} />
        {item.wears <= 4 && <span className="wardrobe-low-wear">较少穿着</span>}
      </button>
      <div className="wardrobe-card-body">
        <div className="wardrobe-card-head">
          <h3>{item.name}</h3>
          <button type="button" className="wardrobe-icon-button" aria-label={`${item.name} 的详情与操作`} aria-haspopup="dialog" onClick={onOpen}><Icon name="more" /></button>
        </div>
        <p className="wardrobe-meta"><span>{item.category}</span><span>{item.season}</span><span>{item.occasion}</span></p>
        <div className="wardrobe-wear">
          <span><i style={{ backgroundColor: colorHex(item.color) }} aria-hidden="true" />{item.color}</span>
          <strong>已穿 {item.wears} 次</strong>
        </div>
      </div>
    </article>
  );
}

function WardrobeSidebar({ onOpenItem }: { onOpenItem: (id: string) => void }) {
  const store = useStore();
  const today = useLocalDate();
  const month = reportMonth(today);
  const amount = sumAmount(monthExpenses(store.expenses, '衣', month));
  const budget = store.budgets.衣;
  const { suggestion, outfits } = store;
  const itemsById = new Map(store.items.map((item) => [item.id, item]));
  const suggestedItems = suggestion.itemIds.flatMap((id) => {
    const item = itemsById.get(id);
    return item ? [item] : [];
  });
  const alreadySaved = suggestedItems.length > 0 && outfits.some(({ itemIds }) =>
    itemIds.length === suggestedItems.length && suggestedItems.every(({ id }) => itemIds.includes(id)),
  );
  const orderedOutfits = [...outfits].sort((a, b) => Number(b.favorite) - Number(a.favorite));

  return (
    <aside className="wardrobe-aside" aria-label="穿搭与衣类支出">
      <section className="card wardrobe-panel" aria-labelledby="wardrobe-today">
        <header className="wardrobe-panel-head">
          <h2 id="wardrobe-today" tabIndex={-1}>今日穿搭</h2>
          <span className="wardrobe-weather">{store.weatherOn ? store.weatherLabel : '天气未知'}</span>
        </header>
        {suggestedItems.length ? (
          <>
            <ul className="wardrobe-look-preview" aria-label="推荐穿搭中的单品">
              {suggestedItems.map((item) => (
                <li key={item.id}>
                  <button type="button" aria-haspopup="dialog" aria-label={`查看 ${item.name}`} onClick={() => onOpenItem(item.id)}>
                    <ClothingImage item={item} />
                    <span>{item.name}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="wardrobe-sr" role="status">当前建议：{suggestedItems.map(({ name }) => name).join('、')}</p>
            <div className="wardrobe-look-copy">
              {suggestion.source === 'model' && <span className="wardrobe-source">AI 推荐</span>}
              {suggestion.source === 'model' && <h3>{suggestion.title}</h3>}
              <p>{suggestion.reason}</p>
            </div>
            <div className="wardrobe-look-actions">
              <button type="button" className="btn" data-testid="adopt-outfit" disabled={store.saving || store.outfitAdopted} onClick={store.adoptOutfitSuggestion}>
                <Icon name="check" />{store.outfitAdopted ? '已采纳' : '采纳穿搭'}
              </button>
              <button type="button" className="btn-ghost" disabled={store.saving} onClick={store.refreshSuggestion}><Icon name="refresh" />换一换</button>
              <button type="button" className="btn-text wardrobe-save-look" disabled={store.saving || alreadySaved} onClick={store.saveSuggestion}>
                {alreadySaved ? '已保存到穿搭集' : '保存到穿搭集'}
              </button>
            </div>
          </>
        ) : <p className="wardrobe-panel-empty">{store.source === 'loading' ? '正在读取穿搭…' : '添加单品后，就可以在这里查看穿搭。'}</p>}
      </section>

      <section className="card wardrobe-panel" aria-labelledby="wardrobe-spend">
        <header className="wardrobe-panel-head">
          <h2 id="wardrobe-spend">{month === today.slice(0, 7) ? '本月衣类支出' : `${Number(month.slice(5))} 月衣类支出`}</h2>
          <Link className="wardrobe-link" to={`/spending?${new URLSearchParams({ tag: '衣', month })}`}>查看账单</Link>
        </header>
        <p className="wardrobe-amount"><strong>{yuan(amount)}</strong>{budget > 0 && <span> / {yuan(budget)}</span>}</p>
        {budget > 0 ? (
          <>
            <Progress value={amount} max={budget} />
            <p className="wardrobe-meta">{amount > budget ? `超出预算 ${yuan(amount - budget)}` : `预算还剩 ${yuan(budget - amount)}`}</p>
          </>
        ) : <p className="wardrobe-meta">衣类预算未设置</p>}
      </section>

      <section className="card wardrobe-panel" aria-labelledby="wardrobe-saved">
        <header className="wardrobe-panel-head">
          <h2 id="wardrobe-saved">穿搭集</h2>
          {outfits.length > 0 && <span className="wardrobe-meta">{outfits.length} 套</span>}
        </header>
        {orderedOutfits.length ? (
          <ul className="wardrobe-saved-list">
            {orderedOutfits.map((outfit) => {
              const names = outfit.itemIds.flatMap((id) => {
                const item = itemsById.get(id);
                return item ? [item.name] : [];
              });
              const missing = outfit.itemIds.length - names.length;
              return (
                <li key={outfit.id} className="wardrobe-saved-row">
                  <div>
                    <strong>{outfit.name}</strong>
                    {store.activeOutfitId === outfit.id && <span className="wardrobe-source">最近套用</span>}
                    <p className="wardrobe-meta">{names.join(' · ') || '没有可套用的单品'}</p>
                    {missing > 0 && <p className="wardrobe-meta">{missing} 件单品已移除</p>}
                  </div>
                  <button type="button" className="wardrobe-icon-button wardrobe-favorite" aria-label={`收藏 ${outfit.name}`} aria-pressed={outfit.favorite} disabled={store.saving} onClick={() => store.toggleFavorite(outfit.id)}><Icon name="star" /></button>
                  <button type="button" className="btn-ghost small" aria-label={`套用 ${outfit.name}`} disabled={store.saving || names.length === 0} onClick={() => store.applyOutfit(outfit.id)}>套用</button>
                </li>
              );
            })}
          </ul>
        ) : <p className="wardrobe-panel-empty">把喜欢的今日穿搭保存到这里，下次可以直接套用。</p>}
      </section>
    </aside>
  );
}

export function WardrobePage({ searchHost }: { searchHost: HTMLDivElement | null }) {
  const store = useStore();
  const [category, setCategory] = useState<Filter>('全部');
  const [sort, setSort] = useState<'new' | 'wears'>('new');
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [batch, setBatch] = useState<{ rows: ImportDraft[]; note?: string } | null>(null);
  const [order, setOrder] = useState<{ products?: TaobaoProduct[] } | null>(null);
  const [bookmarkError, setBookmarkError] = useState('');
  const [reading, setReading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const photoRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const activeItem = editor && 'itemId' in editor ? store.items.find(({ id }) => id === editor.itemId) : undefined;

  useEffect(() => {
    function receiveBookmark() {
      const { hash, pathname, search } = window.location;
      if (!hash.startsWith(TAOBAO_IMPORT_HASH)) return;
      const products = readBookmarkImport(hash);
      window.history.replaceState(window.history.state, '', pathname + search);
      if (products) {
        setBookmarkError('');
        setOrder({ products });
      } else {
        setBookmarkError('书签里的商品信息无法读取，请在淘宝商品页重新点击书签。');
      }
    }
    receiveBookmark();
    window.addEventListener('hashchange', receiveBookmark);
    return () => window.removeEventListener('hashchange', receiveBookmark);
  }, []);

  const visible = useMemo(() => {
    const words = query.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean);
    return store.items.filter((item) => {
      if (category !== '全部' && item.category !== category) return false;
      const labels = [item.name, item.category, item.color, item.season, item.occasion].join(' ').normalize('NFKC').toLowerCase();
      return words.every((word) => labels.includes(word));
    }).sort((a, b) => (sort === 'wears' ? b.wears - a.wears : 0) || b.createdAt.localeCompare(a.createdAt));
  }, [category, query, sort, store.items]);

  async function onPhotos(files: FileList | null) {
    if (!files?.length) return;
    setReading(true);
    setPhotoError('');
    try {
      const result = await readClothingPhotos(Array.from(files), store.recognizeClothing);
      if (result.failed) setPhotoError(`${result.failed} 张照片读取失败，请重新选择 JPG、PNG 或 WebP 图片。`);
      if (result.drafts.length === 1) setEditor({ draft: result.drafts[0] });
      else if (result.drafts.length > 1) setBatch({ rows: result.drafts });
    } finally {
      setReading(false);
      if (photoRef.current) photoRef.current.value = '';
    }
  }

  function resetFilters() {
    setQuery('');
    setCategory('全部');
  }

  function focusSearch() {
    searchRef.current?.focus();
  }

  function showNewItems() {
    resetFilters();
    setSort('new');
  }

  function photoButton(testId?: string) {
    return (
      <button type="button" className="btn-ghost" data-testid={testId} aria-describedby="photo-destination" disabled={reading} onClick={() => photoRef.current?.click()}>
        <Icon name="camera" />{reading ? '识别中…' : '拍照录入'}
      </button>
    );
  }

  return (
    <>
      {searchHost && createPortal(
        <div className="shell-search wardrobe-search">
          <Icon name="search" />
          <input ref={searchRef} aria-label="搜索衣橱" type="search" value={query} placeholder="搜索衣橱（名称、分类、颜色或场合）" onChange={(event) => setQuery(event.target.value)} />
          {query && <button type="button" className="wardrobe-icon-button" aria-label="清空搜索" onClick={() => { setQuery(''); focusSearch(); }}><Icon name="close" /></button>}
        </div>,
        searchHost,
      )}
      <div className="wardrobe-page">
        <header className="page-head wardrobe-head">
          <div>
            <h1>我的衣橱</h1>
            {store.source !== 'loading' && <p className="wardrobe-meta">{store.items.length} 件单品 · {store.outfits.length} 套穿搭</p>}
          </div>
          <div className="row-actions wardrobe-intake">
            {photoButton('photo-item')}
            <button type="button" className="btn-ghost" disabled={reading} onClick={() => { setBookmarkError(''); setOrder({}); }}><Icon name="clipboard" />粘贴订单</button>
            <button type="button" className="btn" data-testid="add-item" disabled={reading} onClick={() => setEditor({ draft: 'new' })}><Icon name="plus" />添加单品</button>
          </div>
        </header>
        <p id="photo-destination" className="wardrobe-photo-note">照片选取后立即处理。处理位置：{modelDestination(store.model.baseUrl)}。</p>
        <a className="wardrobe-jump" href="#wardrobe-today">查看今日穿搭 <span aria-hidden="true">↓</span></a>
        <input ref={photoRef} hidden type="file" accept="image/*" multiple onChange={(event) => { void onPhotos(event.target.files); }} />
        <div role="status" className="wardrobe-sr">{reading ? '正在识别衣物照片' : ''}</div>
        {photoError && <p className="note wardrobe-notice" role="alert">{photoError}</p>}
        {bookmarkError && <p className="note wardrobe-notice" role="alert">{bookmarkError}</p>}

        <div className="wardrobe-layout">
          <section aria-labelledby="wardrobe-library">
            <div className="wardrobe-toolbar">
              <h2 id="wardrobe-library">单品库</h2>
              <div className="wardrobe-facets" role="group" aria-label="单品分类">
                {filters.map((filter) => (
                  <button type="button" key={filter} aria-pressed={category === filter} onClick={() => setCategory(filter)}>{filter}</button>
                ))}
              </div>
              <label className="wardrobe-sort">
                <span>排序</span>
                <select className="select" value={sort} onChange={(event) => setSort(event.target.value as 'new' | 'wears')}>
                  <option value="new">添加时间</option>
                  <option value="wears">穿着频次</option>
                </select>
              </label>
            </div>
            <div className="wardrobe-sr" role="status">{store.source !== 'loading' && `显示 ${visible.length} 件单品`}</div>
            {store.source === 'loading' ? <p className="wardrobe-panel-empty">正在读取衣橱…</p> : store.items.length === 0 ? (
              <div className="card">
                <Empty title="衣橱还是空的" desc="选一张或多张衣物照片，核对识别结果后入库。也可以手动添加。" action={(
                  <><button type="button" className="btn" disabled={reading} onClick={() => setEditor({ draft: 'new' })}>添加单品</button>{photoButton()}</>
                )} />
              </div>
            ) : visible.length === 0 ? (
              <div className="card">
                <Empty title="没有符合条件的单品" desc="试试其他关键词或分类。" action={<button type="button" className="btn-ghost" onClick={() => { resetFilters(); focusSearch(); }}>清除筛选</button>} />
              </div>
            ) : (
              <div className="wardrobe-grid">
                {visible.map((item) => <WardrobeCard key={item.id} item={item} onOpen={() => setEditor({ itemId: item.id })} />)}
              </div>
            )}
          </section>
          <WardrobeSidebar onOpenItem={(itemId) => setEditor({ itemId })} />
        </div>
      </div>
      {activeItem && <ItemModal key={activeItem.id} initial={activeItem} onClose={() => setEditor(null)} onRemove={() => { setEditor(null); focusSearch(); }} />}
      {editor && 'draft' in editor && <ItemModal initial={editor.draft} onClose={() => setEditor(null)} onAdded={showNewItems} />}
      {batch && <BatchModal initial={batch.rows} note={batch.note} onClose={() => setBatch(null)} onAdded={showNewItems} />}
      {order && <OrderModal products={order.products} onClose={() => setOrder(null)} onDrafts={(rows, note) => { setOrder(null); setBatch({ rows, note }); }} />}
    </>
  );
}
