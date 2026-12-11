import { useMemo, useState } from 'react';
import { addLocalDays, PANTRY_EXPIRY_PRESETS, PANTRY_STORAGES } from '../../../../shared/diet';
import { useStore } from '../../store';
import type { PantryStorage, PantryTrackingMode, ShoppingItem } from '../../types';
import { Empty, Field, Modal } from '../ui';

export function ShoppingPanel({
  today,
  onQuickLogExpense,
  onOpenPlan,
}: {
  today: string;
  onQuickLogExpense?: (boughtItems: ShoppingItem[]) => void;
  onOpenPlan?: () => void;
}) {
  const store = useStore();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(() => addLocalDays(today, 2));
  const [showInStock, setShowInStock] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualAmount, setManualAmount] = useState('');
  const [restockOpen, setRestockOpen] = useState(false);

  const needBuy = useMemo(
    () => store.shoppingItems.filter((item) => item.status === 'need_buy' || item.status === 'bought'),
    [store.shoppingItems],
  );
  const needConfirm = useMemo(
    () => store.shoppingItems.filter((item) => item.status === 'need_confirm'),
    [store.shoppingItems],
  );
  const inStock = useMemo(
    () => store.shoppingItems.filter((item) => item.status === 'in_stock'),
    [store.shoppingItems],
  );

  const checkedItems = useMemo(
    () => store.shoppingItems.filter((item) => item.checked || item.status === 'bought'),
    [store.shoppingItems],
  );
  const unsyncedChecked = useMemo(
    () => checkedItems.filter((item) => !item.pantrySynced),
    [checkedItems],
  );

  const plansInRange = useMemo(
    () => store.mealPlans.filter((plan) => plan.status === 'planned' && plan.date >= from && plan.date <= to),
    [store.mealPlans, from, to],
  );

  async function addManual() {
    if (!manualName.trim()) return;
    const ok = await store.addShoppingItem({ name: manualName.trim(), rawAmount: manualAmount.trim() || '1份' });
    if (ok) {
      setManualName('');
      setManualAmount('');
    }
  }

  return (
    <div className="stack">
      <article className="card">
        <div className="diet-section-head">
          <div>
            <h2>按餐单生成购买清单</h2>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 13 }}>
              自动比对选定区间内「计划中」餐单与家中有效食材（自动排除已过期与缺货库存）。
            </p>
          </div>
          <div className="chips">
            <button type="button" className="btn-ghost small" onClick={() => { setFrom(today); setTo(today); }}>今天</button>
            <button type="button" className="btn-ghost small" onClick={() => { setFrom(today); setTo(addLocalDays(today, 2)); }}>近 3 天</button>
            <button type="button" className="btn-ghost small" onClick={() => { setFrom(today); setTo(addLocalDays(today, 6)); }}>未来一周</button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            开始日期
            <input className="select" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            结束日期
            <input className="select" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button
            type="button"
            className="btn"
            data-testid="generate-shopping-btn"
            onClick={() => void store.generateShoppingList({ from, to })}
          >
            按餐单生成购买清单（{plansInRange.length} 顿）
          </button>
        </div>
      </article>

      <article className="card">
        <div className="diet-section-head">
          <h2>需购买（{needBuy.length}）</h2>
          {checkedItems.length > 0 && (
            <button type="button" className="btn-text small" onClick={() => void store.clearBoughtShopping()}>
              清理已勾选项
            </button>
          )}
        </div>

        <form
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}
          onSubmit={(e) => { e.preventDefault(); void addManual(); }}
        >
          <input
            className="select"
            style={{ flex: 2, minWidth: 140 }}
            placeholder="临时补加要买的食材（如：葱花、牛奶）"
            value={manualName}
            onChange={(e) => setManualName(e.target.value)}
          />
          <input
            className="select"
            style={{ flex: 1, minWidth: 90 }}
            placeholder="数量（如 1 盒）"
            value={manualAmount}
            onChange={(e) => setManualAmount(e.target.value)}
          />
          <button type="submit" className="btn-ghost small">+ 补加</button>
        </form>

        {needBuy.length === 0 ? (
          <Empty
            title="当前没有待买食材"
            desc="先在「餐单」排好计划餐单，再点上方「按餐单生成购买清单」。"
            action={onOpenPlan ? <button type="button" className="btn small" onClick={onOpenPlan}>去排餐单</button> : undefined}
          />
        ) : (
          needBuy.map((item) => (
            <div className="shopping-row" key={item.id}>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', flex: 1 }}>
                <input
                  type="checkbox"
                  checked={item.checked || item.status === 'bought'}
                  onChange={(e) => void store.updateShoppingItem(item.id, {
                    checked: e.target.checked,
                    status: e.target.checked ? 'bought' : 'need_buy',
                  })}
                />
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ textDecoration: item.checked ? 'line-through' : undefined, opacity: item.checked ? 0.55 : 1 }}>
                      {item.name}
                    </strong>
                    <span className="chip">{item.rawAmount || (item.quantity != null ? `${item.quantity}${item.unit}` : '适量')}</span>
                    <span className="chip">{item.category}</span>
                    {item.pantrySynced && <span className="meal-badge success">已入库</span>}
                  </div>
                  {item.pantrySummary && (
                    <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>{item.pantrySummary}</p>
                  )}
                </div>
              </label>
              <button type="button" className="btn-text small" onClick={() => void store.removeShoppingItem(item.id)}>删除</button>
            </div>
          ))
        )}
      </article>

      {needConfirm.length > 0 && (
        <article className="card" style={{ borderColor: 'color-mix(in srgb, var(--warning) 40%, var(--border-subtle))' }}>
          <h2>需确认（{needConfirm.length}）</h2>
          <p className="muted" style={{ margin: '2px 0 10px', fontSize: 13 }}>
            家里已有该食材，但单位不同或库存偏少，请核对是否加入购买：
          </p>
          {needConfirm.map((item) => (
            <div className="shopping-row" key={item.id}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong>{item.name}</strong>
                  <span className="chip">需要 {item.rawAmount || '适量'}</span>
                  <span className="meal-badge unknown">{item.pantrySummary || '请核对家中余量'}</span>
                </div>
              </div>
              <div className="chips">
                <button
                  type="button"
                  className="btn small"
                  onClick={() => void store.updateShoppingItem(item.id, { status: 'need_buy' })}
                >
                  加入购买
                </button>
                <button
                  type="button"
                  className="btn-ghost small"
                  onClick={() => void store.updateShoppingItem(item.id, { status: 'in_stock' })}
                >
                  够用跳过
                </button>
              </div>
            </div>
          ))}
        </article>
      )}

      {inStock.length > 0 && (
        <article className="card">
          <div className="diet-section-head" style={{ marginBottom: showInStock ? 10 : 0 }}>
            <h2>家里已有（{inStock.length}）</h2>
            <button type="button" className="btn-text small" onClick={() => setShowInStock((v) => !v)}>
              {showInStock ? '收起' : '展开核对'}
            </button>
          </div>
          {showInStock && inStock.map((item) => (
            <div className="shopping-row" key={item.id}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong>{item.name}</strong>
                  <span className="chip">需要 {item.rawAmount || '适量'}</span>
                  <span className="meal-badge success">{item.pantrySummary || '家中充足'}</span>
                </div>
              </div>
              <button
                type="button"
                className="btn-text small"
                onClick={() => void store.updateShoppingItem(item.id, { status: 'need_buy' })}
              >
                改回需买
              </button>
            </div>
          ))}
        </article>
      )}

      {checkedItems.length > 0 && (
        <div className="shopping-sticky-bar">
          <span>
            已勾选 <strong>{checkedItems.length}</strong> 项已买食材
            {unsyncedChecked.length < checkedItems.length ? `（其中 ${unsyncedChecked.length} 项待入库）` : ''}
          </span>
          <div className="chips">
            {unsyncedChecked.length > 0 && (
              <button
                type="button"
                className="btn"
                data-testid="restock-shopping-btn"
                onClick={() => setRestockOpen(true)}
              >
                已买食材一键入库（{unsyncedChecked.length} 项）
              </button>
            )}
            {onQuickLogExpense && (
              <button
                type="button"
                className="btn-ghost"
                data-testid="shopping-log-expense-btn"
                onClick={() => onQuickLogExpense(checkedItems)}
              >
                顺手记买菜账
              </button>
            )}
          </div>
        </div>
      )}

      {restockOpen && (
        <RestockModal
          items={unsyncedChecked}
          today={today}
          onClose={() => setRestockOpen(false)}
        />
      )}
    </div>
  );
}

interface RestockDraftRow {
  shoppingItemId: string;
  name: string;
  category: ShoppingItem['category'];
  storage: PantryStorage;
  trackingMode: PantryTrackingMode;
  quantity: number;
  unit: string;
  expiresAt: string;
}

function RestockModal({ items, today, onClose }: { items: ShoppingItem[]; today: string; onClose: () => void }) {
  const store = useStore();
  const [rows, setRows] = useState<RestockDraftRow[]>(() => items.map((item) => {
    const isSeasoning = item.category === '调料粮油';
    return {
      shoppingItemId: item.id,
      name: item.name,
      category: item.category,
      storage: isSeasoning ? '常温' : '冷藏',
      trackingMode: isSeasoning ? 'status' : 'quantity',
      quantity: item.quantity ?? 1,
      unit: item.unit || '份',
      expiresAt: isSeasoning ? '' : addLocalDays(today, 7),
    };
  }));

  function patchRow(idx: number, patch: Partial<RestockDraftRow>) {
    setRows((current) => current.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  }

  async function confirm() {
    const ok = await store.restockShoppingItems(
      rows.map((r) => ({
        shoppingItemId: r.shoppingItemId,
        name: r.name,
        category: r.category,
        storage: r.storage,
        trackingMode: r.trackingMode,
        quantity: r.trackingMode === 'quantity' ? Math.max(0.1, Number(r.quantity) || 1) : null,
        unit: r.trackingMode === 'quantity' ? r.unit : '',
        expiresAt: r.expiresAt || null,
      })),
    );
    if (ok) onClose();
  }

  return (
    <Modal title="买完一键入库家中食材" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
        <p className="muted" style={{ marginTop: 0 }}>
          确认每项食材的存放区和保质期，提交后会自动加入家中食材库，重复提交不会重复加库存。
        </p>
        <div className="chips" style={{ marginBottom: 10 }}>
          <span className="muted" style={{ fontSize: 12 }}>批量设置保质期：</span>
          {PANTRY_EXPIRY_PRESETS.slice(0, 4).map((p) => (
            <button
              key={p.days}
              type="button"
              className="btn-ghost small"
              onClick={() => setRows((c) => c.map((r) => ({ ...r, expiresAt: addLocalDays(today, p.days) })))}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="stack" style={{ gap: 10 }}>
          {rows.map((row, idx) => (
            <div key={row.shoppingItemId} style={{ padding: 10, borderRadius: 10, background: 'var(--bg-inner)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <strong>{row.name}</strong>
                <span className="chip">{row.category}</span>
              </div>
              <div className="form-grid">
                <Field label="存放区">
                  <select value={row.storage} onChange={(e) => patchRow(idx, { storage: e.target.value as PantryStorage })}>
                    {PANTRY_STORAGES.map((s) => <option key={s}>{s}</option>)}
                  </select>
                </Field>
                <Field label="数量">
                  <input
                    type="number"
                    min={0.1}
                    step="any"
                    disabled={row.trackingMode === 'status'}
                    value={row.quantity}
                    onChange={(e) => patchRow(idx, { quantity: Number(e.target.value) })}
                  />
                </Field>
                <Field label="单位">
                  <input
                    disabled={row.trackingMode === 'status'}
                    value={row.unit}
                    onChange={(e) => patchRow(idx, { unit: e.target.value })}
                  />
                </Field>
                <Field label="保质期">
                  <input type="date" value={row.expiresAt} onChange={(e) => patchRow(idx, { expiresAt: e.target.value })} />
                </Field>
              </div>
            </div>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn" data-testid="confirm-restock-btn">确认入库（{rows.length} 项）</button>
        </div>
      </form>
    </Modal>
  );
}
