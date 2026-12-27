import { Select } from '../ui/select';
import { DatePicker } from '../ui/date-picker';
import { useMemo, useState } from 'react';
import {
  addLocalDays,
  inferIngredientCategory,
  PANTRY_CATEGORIES,
  PANTRY_EXPIRY_PRESETS,
  PANTRY_STORAGES,
  pantryExpiryInfo,
  sortPantryItems,
} from '../../../../shared/diet';
import { useStore } from '../../store';
import type { PantryCategory, PantryItem, PantryStockStatus, PantryStorage, PantryTrackingMode } from '../../types';
import { Empty, Field, Modal } from '../ui';

const STATUS_LABELS: Record<PantryStockStatus, string> = {
  plenty: '充足',
  low: '偏少',
  out: '缺货',
};

const NEXT_STATUS: Record<PantryStockStatus, PantryStockStatus> = {
  plenty: 'low',
  low: 'out',
  out: 'plenty',
};

export function PantryPanel({
  today,
  onFindRecipes,
}: {
  today: string;
  onFindRecipes: (ingredientName: string) => void;
}) {
  const store = useStore();
  const [group, setGroup] = useState<'全部' | PantryStorage | '调料粮油'>('全部');
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<PantryItem | null>(null);

  // Quick-add form state
  const [name, setName] = useState('');
  const [category, setCategory] = useState<PantryCategory>('蔬菜');
  const [storage, setStorage] = useState<PantryStorage>('冷藏');
  const [trackingMode, setTrackingMode] = useState<PantryTrackingMode>('quantity');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('个');
  const [stockStatus, setStockStatus] = useState<PantryStockStatus>('plenty');
  const [expiresAt, setExpiresAt] = useState('');
  const [remindDaysBefore, setRemindDaysBefore] = useState(3);

  function handleNameChange(value: string) {
    setName(value);
    const inferred = inferIngredientCategory(value);
    setCategory(inferred);
    if (inferred === '调料粮油') {
      setStorage('常温');
      setTrackingMode('status');
    } else if (trackingMode === 'status' && !value.trim()) {
      setTrackingMode('quantity');
    }
  }

  async function quickAdd() {
    const cleanName = name.trim();
    if (!cleanName) return;
    const ok = await store.addPantryItem({
      name: cleanName,
      category,
      storage,
      trackingMode,
      quantity: trackingMode === 'quantity' ? (Number(quantity) || 1) : null,
      unit: trackingMode === 'quantity' ? unit.trim() : '',
      stockStatus: trackingMode === 'status' ? stockStatus : 'plenty',
      purchasedAt: today,
      expiresAt: expiresAt || null,
      remindDaysBefore,
    });
    if (ok) {
      setName('');
      setExpiresAt('');
      setQuantity('1');
    }
  }

  const sorted = useMemo(() => sortPantryItems(store.pantryItems, today), [store.pantryItems, today]);

  const expiringList = useMemo(
    () => sorted.filter((item) => {
      if (item.stockStatus === 'out') return false;
      const info = pantryExpiryInfo(item.expiresAt, today, item.remindDaysBefore);
      return info.status === 'expired' || info.status === 'expiring_soon';
    }),
    [sorted, today],
  );

  const expiredCount = expiringList.filter((i) => pantryExpiryInfo(i.expiresAt, today, i.remindDaysBefore).status === 'expired').length;
  const soonCount = expiringList.length - expiredCount;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sorted.filter((item) => {
      if (group === '调料粮油') {
        if (item.category !== '调料粮油' && item.trackingMode !== 'status') return false;
      } else if (group !== '全部' && item.storage !== group) {
        return false;
      }
      if (q && !item.name.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) {
        return false;
      }
      if (onlyAttention) {
        const info = pantryExpiryInfo(item.expiresAt, today, item.remindDaysBefore);
        const attention = item.stockStatus !== 'plenty' || info.status === 'expired' || info.status === 'expiring_soon';
        if (!attention) return false;
      }
      return true;
    });
  }, [sorted, group, query, onlyAttention, today]);

  return (
    <div className="stack">
      {expiringList.length > 0 && (
        <div className={`diet-alert-banner ${expiredCount > 0 ? 'has-expired' : ''}`} data-testid="pantry-expiry-banner">
          <div style={{ flex: 1, minWidth: 220 }}>
            <strong>
              食材保质期提醒：
              {expiredCount > 0 ? `已过期 ${expiredCount} 项` : ''}
              {expiredCount > 0 && soonCount > 0 ? ' · ' : ''}
              {soonCount > 0 ? `临期 ${soonCount} 项` : ''}
            </strong>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
              {expiringList.slice(0, 6).map((item) => {
                const info = pantryExpiryInfo(item.expiresAt, today, item.remindDaysBefore);
                return (
                  <div key={item.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 13 }}>
                      <strong>{item.name}</strong>
                      {' '}
                      <span className={`meal-badge ${info.status === 'expired' ? 'danger' : 'unknown'}`}>{info.label}</span>
                      <span className="muted"> · {item.storage}</span>
                    </span>
                    <div className="chips">
                      <button type="button" className="btn-ghost small" onClick={() => onFindRecipes(item.name)}>
                        找能做的菜
                      </button>
                      <button
                        type="button"
                        className="btn-text small"
                        onClick={() => void store.consumePantryItem(item.id, { delta: item.quantity ?? 1, nextStatus: 'out' })}
                      >
                        已用完
                      </button>
                      <button type="button" className="btn-text small" onClick={() => void store.removePantryItem(item.id)}>
                        丢弃
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <article className="card">
        <h2>快速入库家中食材</h2>
        <p className="muted" style={{ margin: '2px 0 10px', fontSize: 13 }}>
          生鲜主料按数量管理，常备调料粮油按「充足 / 偏少 / 缺货」状态管理，减少日常维护负担。
        </p>
        <form onSubmit={(e) => { e.preventDefault(); void quickAdd(); }}>
          <div className="form-grid">
            <Field label="食材名称">
              <input
                required
                data-testid="pantry-name-input"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="如：番茄、鸡胸肉、生抽"
              />
            </Field>
            <Field label="存放区">
              <Select label="存放区" value={storage} onValueChange={value => setStorage(value as PantryStorage)}
                options={PANTRY_STORAGES.map(value => ({ value, label: value }))} />
            </Field>
            <Field label="分类">
              <Select label="分类" value={category} onValueChange={value => setCategory(value as PantryCategory)}
                options={PANTRY_CATEGORIES.map(value => ({ value, label: value }))} />
            </Field>
            <Field label="记量方式">
              <Select label="记量方式" value={trackingMode} onValueChange={value => setTrackingMode(value as PantryTrackingMode)}
                options={[
                  { value: 'quantity', label: '生鲜/主料（按数量）' },
                  { value: 'status', label: '调料/粮油（按状态）' },
                ]} />
            </Field>
            {trackingMode === 'quantity' ? (
              <>
                <Field label="数量">
                  <input type="number" min={0} step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
                </Field>
                <Field label="单位">
                  <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="个 / g / 盒 / ml" />
                </Field>
              </>
            ) : (
              <Field label="当前余量状态" wide>
                <Select label="当前余量状态" value={stockStatus} onValueChange={value => setStockStatus(value as PantryStockStatus)}
                  options={[
                    { value: 'plenty', label: '充足' },
                    { value: 'low', label: '偏少' },
                    { value: 'out', label: '缺货' },
                  ]} />
              </Field>
            )}
            <Field label="保质期（可选）">
              <DatePicker label="保质期（可选）" value={expiresAt} onValueChange={setExpiresAt} />
            </Field>
            <Field label="提前提醒天数">
              <input type="number" min={0} max={60} value={remindDaysBefore} onChange={(e) => setRemindDaysBefore(Number(e.target.value) || 0)} />
            </Field>
          </div>
          <div className="chips" style={{ marginTop: 8 }}>
            <span className="muted" style={{ fontSize: 12 }}>快捷保质期：</span>
            {PANTRY_EXPIRY_PRESETS.map((preset) => (
              <button
                key={preset.days}
                type="button"
                className="btn-ghost small"
                onClick={() => setExpiresAt(addLocalDays(today, preset.days))}
              >
                {preset.label}
              </button>
            ))}
            {expiresAt && (
              <button type="button" className="btn-text small" onClick={() => setExpiresAt('')}>清空日期</button>
            )}
          </div>
          <div style={{ marginTop: 12 }}>
            <button type="submit" className="btn" data-testid="pantry-add-submit">加入家中食材</button>
          </div>
        </form>
      </article>

      <article className="card">
        <div className="diet-section-head">
          <h2>家中现有食材（{store.pantryItems.length}）</h2>
          <div className="chips">
            {(['全部', ...PANTRY_STORAGES, '调料粮油'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                className={group === tab ? 'btn small' : 'btn-ghost small'}
                onClick={() => setGroup(tab)}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <input
            className="select"
            style={{ flex: 1, minWidth: 160 }}
            placeholder="搜索食材名称…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <label className="chip" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={onlyAttention} onChange={(e) => setOnlyAttention(e.target.checked)} />
            仅看临期 / 偏少 / 缺货
          </label>
        </div>

        {filtered.length === 0 ? (
          <Empty title="暂无匹配的食材" desc="录入家里的生鲜和常备调料后，备菜清单就能自动算缺口。" />
        ) : (
          filtered.map((item) => {
            const expiry = pantryExpiryInfo(item.expiresAt, today, item.remindDaysBefore);
            const badgeClass = expiry.status === 'expired'
              ? 'danger'
              : expiry.status === 'expiring_soon'
                ? 'unknown'
                : expiry.status === 'fresh'
                  ? 'success'
                  : '';
            return (
              <div className="pantry-row" key={item.id}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ opacity: item.stockStatus === 'out' ? 0.55 : 1 }}>{item.name}</strong>
                    <span className="chip">{item.storage}</span>
                    <span className="chip">{item.category}</span>
                    {item.expiresAt && (
                      <span className={`meal-badge ${badgeClass}`} title={`到期日 ${item.expiresAt}`}>
                        {expiry.label}
                      </span>
                    )}
                    {item.stockStatus === 'out' && <span className="meal-badge danger">已缺货</span>}
                    {item.stockStatus === 'low' && <span className="meal-badge unknown">偏少</span>}
                  </div>
                  <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
                    {item.trackingMode === 'quantity'
                      ? `库存：${item.quantity ?? 0} ${item.unit || '份'}`
                      : `常备状态：${STATUS_LABELS[item.stockStatus]}`}
                    {item.expiresAt ? ` · 到期 ${item.expiresAt}` : ''}
                    {item.note ? ` · ${item.note}` : ''}
                  </p>
                </div>

                <div className="chips">
                  {item.trackingMode === 'quantity' ? (
                    <>
                      <button
                        type="button"
                        className="btn-ghost small"
                        onClick={() => void store.consumePantryItem(item.id, { delta: 1 })}
                        title="减 1"
                      >
                        -1
                      </button>
                      <button
                        type="button"
                        className="btn-ghost small"
                        onClick={() => void store.updatePantryItem(item.id, { quantity: (item.quantity ?? 0) + 1, stockStatus: 'plenty' })}
                        title="加 1"
                      >
                        +1
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-ghost small"
                      onClick={() => void store.updatePantryItem(item.id, { stockStatus: NEXT_STATUS[item.stockStatus] })}
                    >
                      {STATUS_LABELS[item.stockStatus]} ↻
                    </button>
                  )}
                  <button type="button" className="btn-text small" onClick={() => setEditing(item)}>编辑</button>
                  <button type="button" className="btn-text small" onClick={() => void store.removePantryItem(item.id)}>删除</button>
                </div>
              </div>
            );
          })
        )}
      </article>

      {editing && <PantryEditModal item={editing} today={today} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PantryEditModal({ item, today, onClose }: { item: PantryItem; today: string; onClose: () => void }) {
  const store = useStore();
  const [name, setName] = useState(item.name);
  const [storage, setStorage] = useState<PantryStorage>(item.storage);
  const [category, setCategory] = useState<PantryCategory>(item.category);
  const [trackingMode, setTrackingMode] = useState<PantryTrackingMode>(item.trackingMode);
  const [quantity, setQuantity] = useState(String(item.quantity ?? 0));
  const [unit, setUnit] = useState(item.unit);
  const [stockStatus, setStockStatus] = useState<PantryStockStatus>(item.stockStatus);
  const [expiresAt, setExpiresAt] = useState(item.expiresAt ?? '');
  const [remindDaysBefore, setRemindDaysBefore] = useState(item.remindDaysBefore);
  const [note, setNote] = useState(item.note);

  async function save() {
    if (!name.trim()) return;
    const ok = await store.updatePantryItem(item.id, {
      name: name.trim(),
      storage,
      category,
      trackingMode,
      quantity: trackingMode === 'quantity' ? Math.max(0, Number(quantity) || 0) : null,
      unit: trackingMode === 'quantity' ? unit.trim() : '',
      stockStatus: trackingMode === 'status' ? stockStatus : ((Number(quantity) || 0) <= 0 ? 'out' : 'plenty'),
      expiresAt: expiresAt || null,
      remindDaysBefore,
      note: note.trim(),
    });
    if (ok) onClose();
  }

  return (
    <Modal title={`编辑食材 · ${item.name}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="form-grid">
          <Field label="名称"><input required value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="存放区">
            <Select label="存放区" value={storage} onValueChange={value => setStorage(value as PantryStorage)}
              options={PANTRY_STORAGES.map(value => ({ value, label: value }))} />
          </Field>
          <Field label="分类">
            <Select label="分类" value={category} onValueChange={value => setCategory(value as PantryCategory)}
              options={PANTRY_CATEGORIES.map(value => ({ value, label: value }))} />
          </Field>
          <Field label="记量方式">
            <Select label="记量方式" value={trackingMode} onValueChange={value => setTrackingMode(value as PantryTrackingMode)}
              options={[
                { value: 'quantity', label: '按数量' },
                { value: 'status', label: '按状态' },
              ]} />
          </Field>
          {trackingMode === 'quantity' ? (
            <>
              <Field label="数量"><input type="number" min={0} step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
              <Field label="单位"><input value={unit} onChange={(e) => setUnit(e.target.value)} /></Field>
            </>
          ) : (
            <Field label="状态" wide>
              <Select label="状态" value={stockStatus} onValueChange={value => setStockStatus(value as PantryStockStatus)}
                options={[
                  { value: 'plenty', label: '充足' },
                  { value: 'low', label: '偏少' },
                  { value: 'out', label: '缺货' },
                ]} />
            </Field>
          )}
          <Field label="保质期">
            <DatePicker label="保质期" value={expiresAt} onValueChange={setExpiresAt} />
          </Field>
          <Field label="提前提醒天数">
            <input type="number" min={0} max={60} value={remindDaysBefore} onChange={(e) => setRemindDaysBefore(Number(e.target.value) || 0)} />
          </Field>
          <Field label="备注" wide>
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        <div className="chips" style={{ marginTop: 8 }}>
          {PANTRY_EXPIRY_PRESETS.map((preset) => (
            <button key={preset.days} type="button" className="btn-ghost small" onClick={() => setExpiresAt(addLocalDays(today, preset.days))}>
              {preset.label}
            </button>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn">保存</button>
        </div>
      </form>
    </Modal>
  );
}
