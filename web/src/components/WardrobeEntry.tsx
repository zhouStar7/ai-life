import { useModules } from '../modules';
import { Link } from 'react-router-dom';
import type { HomeLayoutSchemeView } from '../../../shared/homeLayout';
import { useEffect, useId, useRef, useState } from 'react';
import { modelDestination } from '../../../shared/modelEndpoint';
import { MAX_TAOBAO_ROWS, MAX_TAOBAO_TEXT, type TaobaoProduct } from '../../../shared/taobaoImport';
import { uid, yuan } from '../format';
import { taobaoBookmark } from '../taobaoBookmark';
import type { ImportDraft } from '../wardrobeImport';
import { useStore } from '../store';
import { CATEGORIES, type ClothingDraft, type WardrobeCategory, type WardrobeItem } from '../types';
import { api } from '../api/client';
import { previewClothing, type Replica, itemPhotosFromFile, standardPhoto } from '../wardrobePhotos';
import { blankDraft, similarItems } from '../wardrobePlan';
import { Icon } from './Icon';
import { Field, Modal } from './ui';

type EntryDraft = Omit<ClothingDraft, 'price'> & { price: string };

function entryDraft(draft: ClothingDraft): EntryDraft {
  return { ...draft, price: draft.price == null ? '' : String(draft.price) };
}

function validPrice(price: string) {
  return price === '' || (/^\d{1,14}(\.\d{1,2})?$/.test(price) && Number(price) < 2 ** 46);
}

function itemPayload(draft: EntryDraft): ClothingDraft {
  return {
    ...draft,
    name: draft.name.trim(),
    color: draft.color.trim(),
    season: draft.season.trim() || '四季',
    occasion: draft.occasion.trim() || '通勤',
    price: draft.price === '' ? null : Number(draft.price),
  };
}

function useCabinets() {
  const {home} = useModules();
  const [layout, setLayout] = useState<HomeLayoutSchemeView>();
  useEffect(() => {
    if (!home) return;
    let cancelled = false;
    void api<{ layouts: HomeLayoutSchemeView[] }>('/api/home/layouts').then(({ layouts }) => {
      if (!cancelled) setLayout(layouts.find(row => row.active));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [home]);
  if (!home || !layout) return [];
  return layout.data.rooms.flatMap(room => layout.data.furniture
    .filter(f => f.kind === 'wardrobe' && f.roomId === room.id)
    .map((f, index, cabinets) => ({ homeLayoutId: layout.id, homeRoomId: room.id, homeFurnitureId: f.id,
      label: room.name + ' · ' + f.label + (cabinets.length > 1 ? ' ' + (index + 1) : '') })));
}

type Cabinets = ReturnType<typeof useCabinets>;

function cabinetFor(cabinets: Cabinets, item: EntryDraft | WardrobeItem) {
  return cabinets.find(c => c.homeLayoutId === item.homeLayoutId && c.homeRoomId === item.homeRoomId
    && c.homeFurnitureId === item.homeFurnitureId);
}

function EntryFields({ cabinets, wishlist, draft, onChange, disabled, autoFocus }: {
  cabinets: Cabinets;
  wishlist?: boolean;
  draft: EntryDraft;
  onChange: (patch: Partial<EntryDraft>) => void;
  disabled: boolean;
  autoFocus?: boolean;
}) {
  const {home} = useModules();
  const selected = cabinetFor(cabinets, draft);
  const unavailable = !!draft.homeFurnitureId && !selected;
  const priceErrorId = useId();
  const invalidPrice = !validPrice(draft.price);
  return (
    <div className="form-grid">
      <Field label="名称" wide><input autoFocus={autoFocus} required disabled={disabled} value={draft.name} onChange={(event) => onChange({ name: event.target.value })} /></Field>
      <Field label="分类">
        <select required value={draft.category === '鞋包' ? '' : draft.category} disabled={disabled} onChange={(event) => onChange({ category: event.target.value as WardrobeCategory })}>
          {draft.category === '鞋包' && <option value="" disabled>鞋包（请选择分类）</option>}
          {CATEGORIES.map((item) => <option key={item}>{item}</option>)}
        </select>
      </Field>
      <Field label="颜色"><input required disabled={disabled} value={draft.color} onChange={(event) => onChange({ color: event.target.value })} /></Field>
      <Field label="季节"><input value={draft.season} disabled={disabled} onChange={(event) => onChange({ season: event.target.value })} /></Field>
      <details style={{ gridColumn: '1 / -1' }}>
        <summary>完整档案 · 购买、尺寸、洗护与感受</summary>
        <div className="form-grid" style={{ marginTop: 12 }}>
      <Field label="使用状态"><select disabled={disabled} value={draft.status ?? 'wearing'} onChange={e => onChange({ status: e.target.value as EntryDraft['status'] })}>
        <option value="wearing">在穿</option><option value="seasonal">换季收纳</option><option value="idle">闲置</option>
      </select></Field>
      {([['brand', '品牌'], ['purchaseDate', '购买日期'], ['purchaseChannel', '购买渠道'], ['sourceUrl', '商品链接'], ['sizeInfo', '尺码与衣长 / 裤长'], ['style', '风格'], ['fit', '版型'], ['material', '材质'], ['thickness', '厚薄'], ['careInfo', '洗护'], ['fitFeeling', '试穿感受']] as const).filter(([key]) => !wishlist || key !== 'sourceUrl').map(([key, label]) =>
        <Field key={key} label={label}><input disabled={disabled} type={key === 'purchaseDate' ? 'date' : key === 'sourceUrl' ? 'url' : 'text'}
          maxLength={key === 'sourceUrl' ? 4096 : 80} value={draft[key] ?? ''} onChange={e => onChange({ [key]: e.target.value })} /></Field>)}
      {([['tempMin','最低温 °C'],['tempMax','最高温 °C'],['comfort','舒适度 1–5'],['liking','喜爱度 1–5']] as const).map(([key,label]) =>
        <Field key={key} label={label}><input type="number" disabled={disabled} min={key.startsWith('temp') ? -80 : 1} max={key.startsWith('temp') ? 80 : 5}
          value={draft[key] ?? ''} onChange={e => onChange({ [key]: e.target.value === '' ? null : Number(e.target.value) })} /></Field>)}
      </div></details>
      {home && !wishlist && <Field label="家庭衣柜" wide>
        <select disabled={disabled} value={unavailable ? 'missing' : selected ? 'id:' + selected.homeFurnitureId : ''}
          onChange={event => {
            const next = cabinets.find(c => 'id:' + c.homeFurnitureId === event.target.value);
            onChange({ homeLayoutId: next?.homeLayoutId ?? null, homeRoomId: next?.homeRoomId ?? null,
              homeFurnitureId: next?.homeFurnitureId ?? null });
          }}>
          <option value="">{cabinets.length ? '不绑定 · 使用文字位置' : '暂无可选衣柜 · 请在家居保存户型'}</option>
          {unavailable && <option value="missing" disabled>原衣柜不可用</option>}
          {cabinets.map(c => <option key={c.homeFurnitureId} value={'id:' + c.homeFurnitureId}>{c.label}</option>)}
        </select>
      </Field>}
      <Field label="收纳位置"><input maxLength={160} placeholder="例如 主卧衣柜第二层" value={draft.storageLocation ?? ''} disabled={disabled} onChange={event => onChange({ storageLocation: event.target.value })} /></Field>
      <Field label="场合 / 风格"><input value={draft.occasion} disabled={disabled} onChange={(event) => onChange({ occasion: event.target.value })} /></Field>
      <Field label="购入价格（元，选填）" wide>
        <input inputMode="decimal" placeholder="例如 199.00" value={draft.price} disabled={disabled} aria-invalid={invalidPrice} aria-describedby={invalidPrice ? priceErrorId : undefined} onChange={(event) => onChange({ price: event.target.value.trim() })} />
        {invalidPrice && <span id={priceErrorId} className="entry-error">请输入非负金额，最多两位小数。</span>}
      </Field>
    </div>
  );
}

export function ItemModal({ wishlist, initial, onClose, onAdded, onRemove, onAnchor }: {
  wishlist?: boolean;
  initial: WardrobeItem | ClothingDraft | 'new';
  onClose: () => void;
  onAdded?: () => void;
  onRemove?: () => void;
  onAnchor?: (itemId: string) => void;
}) {
  const store = useStore();
  const cabinets = useCabinets();
  const editing = typeof initial === 'object' && 'id' in initial ? initial : null;
  const cabinet = editing && cabinetFor(cabinets, editing);
  const fromPhoto = initial !== 'new' && !editing;
  const [view, setView] = useState<'detail' | 'edit' | 'remove'>(editing ? 'detail' : 'edit');
  const [draft, setDraft] = useState(() => entryDraft(initial === 'new' ? blankDraft() : initial));
  const [reading, setReading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [failedCover, setFailedCover] = useState<string>();
  const photo = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const visitedDetail = useRef(false);
  const [original, setOriginal] = useState(false);
  const [retryMessage, setRetryMessage] = useState('');
  const busy = reading || store.saving;
  async function retry() {
    if (!editing || busy) return;
    setReading(true);
    setRetryMessage('');
    try {
      const cover = await standardPhoto({ itemId: editing.id });
      if (!cover || !await store.updateItem(editing, { ...editing, cover, standardized: true, originalCover: editing.originalCover ?? '' })) {
        setRetryMessage(store.imageModel.configured ? '生成失败，已保留现有照片。' : '请先在设置中配置图片模型。');
        return;
      }
      setOriginal(false);
      setFailedCover(undefined);
    } finally { setReading(false); }
  }
  const similar = !wishlist && view === 'edit' ? similarItems(store.items, draft, editing?.id) : [];
  const archived = editing?.status === 'archived';
  const inUse = editing && [...store.outfits, ...store.outfitPlans, ...store.wearLogs].some(row => row.itemIds.includes(editing.id));
  const removeLabel = archived ? '彻底删除' : '归档单品';
  const title = wishlist ? '添加想买单品' : editing
    ? { detail: '单品详情', edit: '编辑单品', remove: removeLabel }[view]
    : fromPhoto ? '确认入库' : '添加单品';

  useEffect(() => {
    if (view !== 'detail') return;
    if (visitedDetail.current) editButton.current?.focus();
    visitedDetail.current = true;
  }, [view]);

  async function importWish() {
    if (!draft.sourceUrl || busy) return;
    setReading(true);
    try {
      const { drafts, note } = await api<{ drafts: ClothingDraft[]; note: string }>('/api/wardrobe/product',
        { method: 'POST', body: JSON.stringify({ text: draft.sourceUrl }) });
      const product = drafts[0];
      if (product?.name) patch({ name: product.name, category: product.category, color: product.color || draft.color,
        price: product.price == null ? draft.price : String(product.price), purchaseChannel: product.purchaseChannel });
      setPhotoError(note);
    } catch { setPhotoError('链接读取失败，可手填商品信息。'); }
    finally { setReading(false); }
  }

  function patch(next: Partial<EntryDraft>) {
    setDraft((current) => ({ ...current, ...next }));
  }

  function startEditing(item: WardrobeItem) {
    setDraft(entryDraft(item));
    setPhotoError('');
    setView('edit');
  }

  async function selectPhoto(file?: File) {
    if (!file) return;
    setReading(true);
    setPhotoError('');
    try {
      patch(await itemPhotosFromFile(file));
    } catch {
      setPhotoError('照片读取失败，请重新选择不超过 16 MB 的 JPG、PNG 或 WebP 图片。');
    } finally {
      setReading(false);
      if (photo.current) photo.current.value = '';
    }
  }

  async function save() {
    if (busy || !draft.name.trim() || !draft.color.trim() || !validPrice(draft.price)) return;
    const payload = itemPayload(draft);
    if (editing) {
      if (await store.updateItem(editing, { ...editing, ...payload })) {
        setRetryMessage('');
        setOriginal(false);
        setView('detail');
      }
    } else if (await (wishlist ? store.saveWish(payload) : store.addItem(payload))) {
      onAdded?.();
      onClose();
    }
  }

  async function remove() {
    if (!editing || busy) return;
    if (await store.removeItem(editing.id, archived)) (onRemove ?? onClose)();
  }

  function cancel() {
    if (busy) return;
    if (editing) setView('detail');
    else onClose();
  }

  return (
    <div className="wardrobe-item-sheet">
      <Modal title={title} onClose={() => { if (!busy) onClose(); }}>
        {editing && view === 'detail' && (
          <div className="wardrobe-detail">
            <div className="wardrobe-detail-image" aria-hidden="true">
              {editing.cover && editing.cover !== failedCover ? (
                <img src={original && editing.originalCover ? editing.originalCover : editing.cover} alt="" onError={() => setFailedCover(editing.cover)} />
              ) : <Icon name="wardrobe" />}
            </div>
            <h3>{editing.name}</h3>
            {editing.cover && <div className="photo-status">
              <span role="status">{reading ? '正在生成透明标准图…' : retryMessage || (editing.standardized ? '透明标准图已生成' : '已保留原图 · 暂无透明标准图')}</span>
              {editing.originalCover && <button className="btn-text small" disabled={busy} onClick={() => setOriginal(!original)}>
                {original ? (editing.standardized ? '查看标准图' : '查看封面') : '查看原图'}
              </button>}
              <button className="btn-ghost small" disabled={busy} onClick={retry}>{editing.standardized ? '重新生成' : '重试标准化'}</button>
            </div>}
            <dl>
              <div><dt>分类</dt><dd>{editing.category === '鞋包' ? '鞋包（请编辑确认分类）' : editing.category}</dd></div>
              <div><dt>颜色</dt><dd>{editing.color}</dd></div>
              <div><dt>季节</dt><dd>{editing.season}</dd></div>
              <div><dt>收纳位置</dt><dd>{cabinet
                ? <Link className="btn-text" to={'/home?' + new URLSearchParams({ focusRoom: cabinet.homeRoomId,
                    focusFurniture: cabinet.homeFurnitureId, layout: cabinet.homeLayoutId })}>{cabinet.label} ↗</Link>
                : editing.storageLocation || '未填写'}</dd></div>
              <div><dt>场合 / 风格</dt><dd>{editing.occasion}</dd></div>
              <div><dt>确认实穿</dt><dd>{editing.wears} 次</dd></div>
              {!!editing.legacyWears && <div><dt>历史参考</dt><dd>{editing.legacyWears} 次</dd></div>}
              <div><dt>添加日期</dt><dd>{editing.createdAt.slice(0, 10)}</dd></div>
              {editing.price != null && <div><dt>购入价格</dt><dd>{yuan(editing.price)}</dd></div>}
            </dl>
            <p className="wardrobe-meta">{archived ? '已归档，历史穿搭与统计仍保留。' : '同一天穿多套，同一单品只计一次。'}{editing.legacyWears ? ' 历史参考含旧采纳次数。' : ''}</p>
            <div className="modal-actions wardrobe-detail-actions">
              {(!archived || !inUse) && <button type="button" className="btn-ghost" onClick={() => setView('remove')}>{removeLabel}</button>}
              {!archived && onAnchor && (
                <button type="button" className="btn-ghost" onClick={() => { onAnchor(editing.id); onClose(); }}>
                  <Icon name="pin" />围绕它搭配
                </button>
              )}
              {archived ? (
                <button type="button" className="btn" disabled={busy} onClick={async () => { if (await store.restoreItem(editing.id)) onClose(); }}>恢复在穿</button>
              ) : <button type="button" className="btn" ref={editButton} onClick={() => startEditing(editing)}>编辑单品</button>}
            </div>
          </div>
        )}
        {editing && view === 'remove' && (
          <>
            <p>{archived ? `彻底删除「${editing.name}」及其照片？此操作无法撤销。` : `归档「${editing.name}」后，单品库和推荐将隐藏它。历史记录会保留，随时可以恢复。`}</p>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" autoFocus onClick={cancel}>取消</button>
              <button type="button" className="btn danger" onClick={() => { void remove(); }}>{archived ? '确认删除' : '确认归档'}</button>
            </div>
          </>
        )}
        {view === 'edit' && (
          <>
            {fromPhoto && !wishlist && <p className="muted">{initial.name ? '核对识别结果后入库。' : '照片已保留，请手动填写名称和颜色。'}</p>}
            <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
              <div className="entry-cover-picker">
                <input ref={photo} hidden type="file" accept="image/*" onChange={(event) => { void selectPhoto(event.target.files?.[0]); }} />
                <button type="button" className="entry-cover-button" disabled={busy} onClick={() => photo.current?.click()} aria-label={draft.cover ? '更换单品照片' : '添加单品照片'}>
                  {draft.cover ? <img src={draft.cover} alt="单品照片" /> : <Icon name="plus" />}
                </button>
                <div>
                  <strong>{reading ? '处理照片中…' : draft.cover ? '点照片可以更换' : '单品照片（选填）'}</strong>
                  {draft.cover && <button type="button" className="btn-text small" disabled={busy} onClick={() => patch({ cover: '', originalCover: '' })}>移除照片</button>}
                  {draft.cover && draft.cover.startsWith('data:') && <p className="muted">{draft.standardized ? '已生成透明标准图' : '已保留原图，可入库后重试标准化'}</p>}
                  {photoError && <p role="alert" className="entry-error">{photoError}</p>}
                </div>
              </div>
              {wishlist && <div className="row-actions">
                <input aria-label="想买商品链接" type="url" maxLength={4096} placeholder="粘贴商品链接（选填）" value={draft.sourceUrl ?? ''}
                  disabled={busy} onChange={e => patch({ sourceUrl: e.target.value })} />
                <button className="btn-ghost" type="button" disabled={busy || !draft.sourceUrl} onClick={importWish}>读取商品</button>
              </div>}
              <EntryFields cabinets={cabinets} wishlist={wishlist} draft={draft} onChange={patch} disabled={busy} autoFocus={!fromPhoto} />
              {similar.length > 0 && <p className="note" style={{ marginTop: 12 }}>衣橱里已有相近单品：{similar.map((item) => item.name).join('、')}</p>}
              <div className="modal-actions">
                <button type="button" className="btn-ghost" onClick={cancel} disabled={busy}>取消</button>
                <button type="submit" className="btn" disabled={busy || !validPrice(draft.price)}>{store.saving ? '保存中…' : wishlist ? '加入想买清单' : fromPhoto ? '确认入库' : '保存'}</button>
              </div>
            </form>
          </>
        )}
      </Modal>
    </div>
  );
}

function batchRow({ displayPrice, ...draft }: ImportDraft) {
  return { key: uid('draft'), draft: entryDraft(draft), displayPrice };
}

export function BatchModal({ initial, note, onClose, onAdded }: {
  initial: ImportDraft[]; note?: string; onClose: () => void; onAdded?: () => void;
}) {
  const store = useStore();
  const cabinets = useCabinets();
  const [rows, setRows] = useState(() => initial.map(batchRow));
  const [reading, setReading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const busy = reading || store.saving;
  const ready = rows.length > 0 && rows.every(({ draft }) => draft.name.trim() && draft.color.trim() && validPrice(draft.price));

  function patch(key: string, next: Partial<EntryDraft>) {
    setRows((current) => current.map((row) => row.key === key ? { ...row, draft: { ...row.draft, ...next } } : row));
  }

  async function selectCover(key: string, file?: File) {
    if (busy || !file) return;
    setReading(true);
    setPhotoError('');
    try {
      patch(key, await itemPhotosFromFile(file));
    } catch {
      setPhotoError('照片读取失败，请重新选择不超过 16 MB 的 JPG、PNG 或 WebP 图片。');
    } finally {
      setReading(false);
    }
  }

  async function save() {
    if (ready && !busy && await store.addItems(rows.map(({ draft }) => itemPayload(draft)))) {
      onAdded?.();
      onClose();
    }
  }

  return (
    <Modal title="批量入库" onClose={() => { if (!busy) onClose(); }}>
      <p className="muted">逐件核对名称、颜色和价格后一起入库。</p>
      {note ? <p className="note" role="status">{note}</p> : null}
      {photoError ? <p className="entry-error" role="alert">{photoError}</p> : null}
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {rows.map(({ key, draft, displayPrice }, index) => {
          const similar = similarItems(store.items, draft);
          return (
            <fieldset className="stack wardrobe-batch-row" key={key}>
              <legend>第 {index + 1} 件单品</legend>
              <div className="row-actions">
                {draft.cover ? <img src={draft.cover} className="batch-cover" alt={`第 ${index + 1} 件单品照片`} /> : null}
                <Field label={draft.cover ? '更换照片' : '添加照片（选填）'}>
                  <input type="file" accept="image/*" disabled={busy} onChange={(event) => {
                    void selectCover(key, event.target.files?.[0]);
                    event.target.value = '';
                  }} />
                </Field>
                {draft.cover ? <button type="button" className="btn-text small" disabled={busy} onClick={() => patch(key, { cover: '', originalCover: '' })}>移除照片</button> : null}
              </div>
              {displayPrice != null ? <p className="muted">页面参考价 {yuan(displayPrice)}</p> : null}
              <EntryFields cabinets={cabinets} draft={draft} onChange={(next) => patch(key, next)} disabled={busy} />
              {similar.length > 0 ? <p className="note">衣橱里已有相近单品：{similar.map((item) => item.name).join('、')}</p> : null}
              <button type="button" className="btn-text small" disabled={busy} onClick={() => setRows((current) => current.filter((row) => row.key !== key))}>去掉这件</button>
            </fieldset>
          );
        })}
        <button type="button" className="btn-ghost small" style={{ marginTop: 12 }} disabled={busy} onClick={() => setRows((current) => [...current, batchRow(blankDraft())])}>添加一件</button>
        <div className="modal-actions">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" className="btn" disabled={!ready || busy}>{store.saving ? '入库中…' : '确认入库'}</button>
        </div>
      </form>
    </Modal>
  );
}

function BookmarkSetup() {
  const [script] = useState(() => taobaoBookmark(window.location.origin));
  const link = useRef<HTMLAnchorElement>(null);
  const code = useRef<HTMLTextAreaElement>(null);
  const manual = useRef<HTMLDetailsElement>(null);
  const [copyStatus, setCopyStatus] = useState('');

  useEffect(() => {
    link.current?.setAttribute('href', script);
  }, [script]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(script);
      setCopyStatus('已复制收藏夹书签地址。');
    } catch {
      if (manual.current) manual.current.open = true;
      code.current?.focus();
      code.current?.select();
      setCopyStatus('已选中地址，请手动复制。');
    }
  }

  return (
    <details className="modal-disclosure">
      <summary>设置淘宝收藏夹书签</summary>
      <div className="modal-disclosure-content">
        <p className="muted">把「导入到衣橱」拖到桌面浏览器的书签栏。打开淘宝或天猫商品页，或淘宝「已买到的宝贝」，再点击书签。</p>
        <div className="row-actions">
          <a ref={link} className="btn-ghost small" draggable onClick={(event) => { event.preventDefault(); setCopyStatus('请拖到书签栏，或复制地址手动新建书签。'); }}>导入到衣橱</a>
          <button type="button" className="btn-ghost small" onClick={() => { void copy(); }}>复制书签地址</button>
        </div>
        <details ref={manual} className="modal-disclosure">
          <summary>手动新建书签</summary>
          <div className="modal-disclosure-content">
            <p className="muted">新建一个书签，把下方内容完整粘贴到网址栏中。</p>
            <Field label="书签地址"><textarea ref={code} readOnly rows={2} value={script} /></Field>
          </div>
        </details>
        {copyStatus ? <p className="note" role="status">{copyStatus}</p> : null}
      </div>
    </details>
  );
}

export function OrderModal({ products, onClose, onDrafts }: {
  products?: TaobaoProduct[];
  onClose: () => void;
  onDrafts: (rows: ImportDraft[], note: string) => void;
}) {
  const store = useStore();
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<Awaited<ReturnType<typeof itemPhotosFromFile>>>();
  const cover = photos?.cover;
  const [useModel, setUseModel] = useState(false);
  const [reading, setReading] = useState(false);
  const [readingPhoto, setReadingPhoto] = useState(false);
  const [message, setMessage] = useState('');
  const photo = useRef<HTMLInputElement>(null);
  const busy = reading || readingPhoto;
  const ready = Boolean(products?.length || text.trim() || cover);

  async function selectPhoto(file?: File) {
    if (busy || !file) return;
    setReadingPhoto(true);
    setMessage('');
    try {
      setPhotos(await itemPhotosFromFile(file));
    } catch {
      setMessage('照片读取失败，请重试或选择不超过 16 MB 的 JPG、PNG 或 WebP 图片。');
    } finally {
      setReadingPhoto(false);
      if (photo.current) photo.current.value = '';
    }
  }

  async function read() {
    if (busy || !ready) return;
    setReading(true);
    setMessage('');
    try {
      const result = products || text.trim() ? await store.draftFromOrder(products ?? text, useModel) : null;
      const drafts = result?.drafts ?? [];
      const notes = [];
      if (result?.unreadLinks) notes.push(`${result.unreadLinks} 条链接未能读取，可复制淘宝分享文案或从商品页用书签导入。`);
      if (result?.missingCovers) notes.push(`${result.missingCovers} 张商品图未能下载，可在草稿里补图。`);
      if (photos) {
        if (drafts.length) drafts[0] = { ...drafts[0], ...photos };
        else drafts.push({ ...blankDraft(), ...photos });
      }
      if (drafts.length) onDrafts(drafts, notes.join(''));
      else setMessage(notes.join('') || '没有读出衣物。请补充商品名称，例如白色衬衫，或添加一张照片。');
    } finally {
      setReading(false);
    }
  }

  return (
    <Modal title={products ? '淘宝书签导入' : '粘贴订单'} onClose={() => { if (!busy) onClose(); }}>
      {products ? <p className="muted">从淘宝页面读到 {products.length} 件商品。生成草稿后逐件核对。</p> : (
        <p className="muted">可粘贴淘宝或天猫商品链接、分享文案，或每行一件订单商品（可附 ¥ 价格）。每次最多 {MAX_TAOBAO_ROWS} 件。</p>
      )}
      <form className="wardrobe-order-form" onSubmit={(event) => { event.preventDefault(); void read(); }} onPaste={(event) => {
        const image = Array.from(event.clipboardData.files).find(({ type }) => type.startsWith('image/'));
        if (image) { event.preventDefault(); void selectPhoto(image); }
      }}>
        {products ? <ul>{products.map(({ title, variant }, index) => <li key={index}>{title}{variant ? ` · ${variant}` : ''}</li>)}</ul> : (
          <Field label="订单商品">
            <textarea autoFocus disabled={busy} value={text} maxLength={MAX_TAOBAO_TEXT} onChange={(event) => { setText(event.target.value); setMessage(''); }} rows={5} placeholder={'粘贴链接、淘宝分享文案或订单商品\n白色牛津衬衫 ¥199'} />
          </Field>
        )}
        <div className="wardrobe-order-photo">
          <div className="row-actions">
            {cover ? <img src={cover} className="batch-cover" alt="待导入照片" /> : null}
            <div>
              <strong>封面照片（选填）</strong>
              <p className="muted">可直接粘贴图片，用作第一件单品的封面。</p>
            </div>
          </div>
          <div className="row-actions">
            <input ref={photo} type="file" accept="image/*" hidden onChange={(event) => { void selectPhoto(event.target.files?.[0]); }} />
            <button type="button" className="btn-ghost small" disabled={busy} onClick={() => photo.current?.click()}>{readingPhoto ? '处理照片中…' : cover ? '更换照片' : '选择照片'}</button>
            {cover ? <button type="button" className="btn-text small" disabled={busy} onClick={() => setPhotos(undefined)}>移除照片</button> : null}
          </div>
        </div>
        {!products && store.source === 'api' && store.model.baseUrl ? (
          <label className="modal-check">
            <input type="checkbox" disabled={busy} checked={useModel} onChange={(event) => setUseModel(event.target.checked)} />
            <span>
              <strong>用模型补全分类等信息</strong>
              <small className="muted">仅发送提取出的商品名称至{modelDestination(store.model.baseUrl)}</small>
            </span>
          </label>
        ) : null}
        {message ? <p className="note" role="alert">{message}</p> : null}
        {!products ? <BookmarkSetup /> : null}
        <div className="modal-actions">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" className="btn" disabled={busy || !ready}>{reading ? '读取中…' : '生成草稿'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function Inspiration({ onDrafts, onLook }: {
  onDrafts: (rows: ImportDraft[], note: string) => void;
  onLook: (look: Replica) => void;
}) {
  const [mode, setMode] = useState<'replica' | 'split'>();
  const [text, setText] = useState('');
  const [look, setLook] = useState<Replica>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function close() {
    setMode(undefined);
    setText('');
    setLook(undefined);
    setError('');
  }
  async function read(file?: File) {
    if (!mode || busy) return;
    setBusy(true);
    setLook(undefined);
    setError('');
    try {
      if (file) {
        const result = await previewClothing(mode, file);
        if ('drafts' in result) {
          onDrafts(result.drafts, 'manual' in result ? '识图不可用，已保留照片，请手动填写或添加多件。' : '逐件核对，可删除误识别项或更换单品照片。');
          close();
        } else setLook(result);
      } else {
        const result = await api<{ drafts: ImportDraft[]; note: string }>('/api/wardrobe/product',
          { method: 'POST', body: JSON.stringify({ text }) }, 34000);
        onDrafts(result.drafts, result.note);
        close();
      }
    } catch {
      setError(file ? '识图失败，请检查视觉模型配置或更换清晰照片。' : '读取失败，请重试或手动添加。');
    } finally { setBusy(false); }
  }
  return <>
    <button className="btn-ghost" onClick={() => setMode('replica')}>参考图复刻</button>
    <button className="btn-ghost" onClick={() => setMode('split')}>商品导入 · 单图多件</button>
    {mode && <Modal title={mode === 'replica' ? '参考图复刻' : '商品导入 · 单图多件'} onClose={() => { if (!busy) close(); }}>
      <div className="stack">
        {mode === 'split' ? <>
          <Field label="淘宝、天猫、京东、抖音、小红书"><textarea placeholder="粘贴分享文案或商品链接" maxLength={4096} value={text} onChange={e => setText(e.target.value)} /></Field>
          <button className="btn" disabled={!text.trim() || busy} onClick={() => void read()}>生成核对草稿</button>
        </> : <p>只匹配已有衣物，参考图不会入库。</p>}
        <Field label={mode === 'split' ? '或上传商品截图、合照，逐件识别' : '上传穿搭参考图'}>
          <input type="file" accept="image/*" disabled={busy} onChange={e => {
            const file = e.target.files?.[0];
            if (file) void read(file);
            e.target.value = '';
          }} />
        </Field>
        {busy && <p role="status">正在识别…</p>}
        {error && <p role="alert">{error}</p>}
        {look && <>
          {look.differences.map((line,i) => <p key={i}>{line}</p>)}
          <p className="muted">{look.fit}</p>
          <button className="btn" disabled={!look.itemIds.length} onClick={() => { onLook(look); close(); }}>进入工作台微调</button>
        </>}
      </div>
    </Modal>}
  </>;
}
