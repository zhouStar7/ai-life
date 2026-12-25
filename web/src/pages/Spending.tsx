import { permitted, useModules } from '../modules';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { reportMonth, share, yuan } from '../format';
import {
  isMonth,
  shiftWeek,
  shiftYear,
  spendingSettlement,
  type SettlementGranularity,
  type SpendingSettlementResult,
} from '../../../shared/spending';
import { FOOD_SUBCATEGORIES } from '../../../shared/diet';
import { localDate, useLocalDate } from '../localDate';
import { modelDestination } from '../../../shared/modelEndpoint';
import { useStore } from '../store';
import { SPEND_TAGS, type BillDraft, type BillImportReceipt, type Expense, type SpendTag } from '../types';
import { Empty, Field, Modal, Progress } from '../components/ui';

const TAG_COLOR: Record<SpendTag, string> = {
  衣: 'var(--tag-cloth)',
  食: 'var(--tag-food)',
  住: 'var(--tag-home)',
  行: 'var(--tag-travel)',
};

const GRANULARITY_LABELS: Record<SettlementGranularity, string> = {
  week: '周结算',
  month: '月结算',
  year: '年结算',
};

function isYmd(value: string | null): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function SpendingPage() {
  const m = useModules();
  const store = useStore();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const today = useLocalDate();

  const tagParam = params.get('tag');
  const tag = SPEND_TAGS.includes(tagParam as SpendTag) ? (tagParam as SpendTag) : '全部';

  const granParam = params.get('granularity');
  const granularity: SettlementGranularity =
    granParam === 'week' || granParam === 'month' || granParam === 'year' ? granParam : 'month';

  const requestedDate = params.get('date');
  const requestedMonth = params.get('month');
  const defaultAnchor = store.demoMode ? '2026-09-20' : today;
  const anchorDate = isYmd(requestedDate)
    ? requestedDate
    : (isMonth(requestedMonth) ? `${requestedMonth}-01` : (granularity === 'month' ? `${reportMonth(today)}-01` : defaultAnchor));
  const periodMonth = anchorDate.slice(0, 7);

  const [adding, setAdding] = useState(false);
  const [billRows, setBillRows] = useState<BillDraft[] | null>(null);
  const [readingBill, setReadingBill] = useState(false);
  const [remoteSettlement, setRemoteSettlement] = useState<{ key: string; data: SpendingSettlementResult } | null>(null);
  const csvRef = useRef<HTMLInputElement>(null);
  const shotRef = useRef<HTMLInputElement>(null);

  const localSettlement = useMemo(
    () => spendingSettlement(
      store.expenses,
      { granularity, anchorDate, tag: tag === '全部' ? null : tag },
      (row) => BigInt(Math.round(row.amount * 100)),
    ),
    [store.expenses, granularity, anchorDate, tag],
  );

  const settlementQuery = useMemo(() => {
    const q = new URLSearchParams({ granularity, date: anchorDate });
    if (tag !== '全部') q.set('tag', tag);
    return q.toString();
  }, [granularity, anchorDate, tag]);

  const settlementVersionKey = `${settlementQuery}:${store.expenses.length}:${store.expenses[0]?.id ?? ''}`;

  useEffect(() => {
    if (!store.online) return;
    const controller = new AbortController();
    void api<SpendingSettlementResult>(`/api/spending/settlement?${settlementQuery}`, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setRemoteSettlement({ key: settlementVersionKey, data });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [store.online, settlementQuery, settlementVersionKey]);

  const settlement = remoteSettlement?.key === settlementVersionKey ? remoteSettlement.data : localSettlement;
  const { total, prevTotal, changePercent: change, average, averageLabel, buckets, byTag, bySubCategory, topMerchants, peakBucket, range } = settlement;

  const allTagTotal = SPEND_TAGS.reduce((sum, t) => sum + byTag[t], 0);
  const remain = store.budgets.total - allTagTotal;
  const parts = SPEND_TAGS.map((t) => ({ tag: t, amount: byTag[t] }));
  const gradient = donut(parts.map((part) => ({ color: TAG_COLOR[part.tag], value: part.amount })));
  const peak = Math.max(...buckets.map((item) => item.amount), 1);

  const ledgerParams = new URLSearchParams({
    from: range.start,
    to: range.end,
    limit: String(LEDGER_PAGE_SIZE),
  });
  if (granularity === 'month') ledgerParams.set('month', periodMonth);
  if (tag !== '全部') ledgerParams.set('tag', tag);

  function updateSearch(patch: { granularity?: SettlementGranularity; date?: string; month?: string; tag?: string }) {
    const next = new URLSearchParams(params);
    const nextGran = patch.granularity ?? granularity;
    if (nextGran === 'month') next.delete('granularity');
    else next.set('granularity', nextGran);

    if (patch.month !== undefined) {
      next.set('month', patch.month);
      next.set('date', `${patch.month}-01`);
    } else if (patch.date !== undefined) {
      next.set('date', patch.date);
      if (nextGran === 'month') next.set('month', patch.date.slice(0, 7));
      else next.delete('month');
    }

    if (patch.tag !== undefined) {
      if (patch.tag === '全部') next.delete('tag');
      else next.set('tag', patch.tag);
    }
    setParams(next);
  }

  async function onBillFile(file: File | undefined, kind: 'csv' | 'image') {
    if (!file) return;
    setReadingBill(true);
    const payload = kind === 'csv'
      ? { csv: await readBill(file, 'text') }
      : { image: await readBill(file, 'data') };
    const rows = await store.previewBills(payload);
    setReadingBill(false);
    if (csvRef.current) csvRef.current.value = '';
    if (shotRef.current) shotRef.current.value = '';
    if (rows) setBillRows(rows);
  }

  const showFilter = !store.home.connected && store.alerts.some((alert) => alert.id === 'a-filter' && !alert.handled);
  const tips = [
    { id: 'save-food', text: '餐饮里外卖偏多，本周可以换成两顿自炊。', href: '/diet', action: '去饮食' },
    { id: 'save-trip', text: '北京差旅的酒店已经确认，出发前把行李勾完。', href: '/travel', action: '去出行' },
    ...(showFilter ? [{ id: 'save-filter', text: '净水器滤芯剩余 8%，更换前可以先比价。', href: '/home', action: '去家居' }] : []),
  ].filter(tip => permitted(m.mask, tip.href));

  const periodNoun = granularity === 'week' ? '本周' : granularity === 'month' ? '本月' : '本年';
  const compareLabel = granularity === 'week' ? '环比上周' : granularity === 'month' ? '环比上月' : '同比上年';
  const trendTitle = granularity === 'week' ? '本周每日趋势' : granularity === 'month' ? '近 6 个月趋势' : `${anchorDate.slice(0, 4)} 年 1–12 月趋势`;
  const subCatTotal = bySubCategory.reduce((sum, item) => sum + item.amount, 0);

  return (
    <>
      <header className="page-head">
        <div className="stack" style={{ gap: 10 }}>
          <h1 className="display" style={{ fontSize: 32 }}>支出统计</h1>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="pills" role="tablist" aria-label="结算周期">
              {(['week', 'month', 'year'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  role="tab"
                  aria-selected={granularity === g}
                  data-testid={`settlement-${g}`}
                  className={granularity === g ? 'pill active' : 'pill'}
                  onClick={() => updateSearch({ granularity: g, date: anchorDate })}
                >
                  {GRANULARITY_LABELS[g]}
                </button>
              ))}
            </div>

            {granularity === 'week' && (
              <div className="chips">
                <button type="button" className="btn-ghost small" onClick={() => updateSearch({ date: shiftWeek(anchorDate, -1) })}>‹ 上一周</button>
                <span className="chip" data-testid="week-range-label">{range.label}</span>
                <button type="button" className="btn-ghost small" onClick={() => updateSearch({ date: shiftWeek(anchorDate, 1) })}>下一周 ›</button>
                <button type="button" className="btn-text small" onClick={() => updateSearch({ date: defaultAnchor })}>本周</button>
              </div>
            )}

            {granularity === 'month' && (
              <Field label="统计月份">
                <input
                  type="month"
                  value={periodMonth}
                  onChange={(event) => {
                    if (isMonth(event.target.value)) updateSearch({ month: event.target.value });
                  }}
                />
              </Field>
            )}

            {granularity === 'year' && (
              <div className="chips">
                <button type="button" className="btn-ghost small" onClick={() => updateSearch({ date: shiftYear(anchorDate, -1) })}>‹ 上一年</button>
                <span className="chip" data-testid="year-range-label">{anchorDate.slice(0, 4)} 年</span>
                <button type="button" className="btn-ghost small" onClick={() => updateSearch({ date: shiftYear(anchorDate, 1) })}>下一年 ›</button>
              </div>
            )}
          </div>
        </div>
        <div className="row-actions">
          <button type="button" className="btn-ghost" data-testid="import-bills" disabled={readingBill} onClick={() => { setBillRows([]); }}>
            {readingBill ? '读取中…' : '导入账单'}
          </button>
          <button type="button" className="btn" data-testid="add-expense" onClick={() => setAdding(true)}>记一笔</button>
        </div>
      </header>

      {tag !== '全部' && (
        <div className="chips" style={{ marginBottom: 12 }}>
          <span className="chip">当前聚焦模块：{tag}（{range.label}）</span>
          <button type="button" className="btn-text small" onClick={() => updateSearch({ tag: '全部' })}>查看全口径消费</button>
        </div>
      )}

      <section className="grid-4">
        <article className="card kpi">
          <span>{periodNoun}{tag !== '全部' ? `「${tag}」` : ''}总支出</span>
          <strong data-testid="settlement-total">{yuan(total)}</strong>
        </article>
        <article className="card kpi">
          <span>{compareLabel}</span>
          <strong className={change ? (change > 0 ? 'up' : 'down') : undefined}>
            {change === null
              ? (prevTotal === 0 ? '上期无支出' : '—')
              : `${change > 0 ? '↑ ' : change < 0 ? '↓ ' : ''}${Math.abs(change)}%`}
          </strong>
          {prevTotal > 0 && <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>上期 {yuan(prevTotal)}</p>}
        </article>
        <article className="card kpi">
          <span>{averageLabel}</span>
          <strong>{yuan(average)}</strong>
        </article>
        <article className="card kpi">
          {granularity === 'month' && tag === '全部' ? (
            <>
              <span>{store.budgets.total > 0 ? '预算剩余 / 总预算' : '月预算'}</span>
              <strong>{store.budgets.total > 0 ? `${yuan(Math.max(0, remain))} / ${yuan(store.budgets.total)}` : '未设置'}</strong>
              {store.budgets.total > 0 ? <Progress value={allTagTotal} max={store.budgets.total} /> : <p className="muted">先在设置里写下月预算。</p>}
            </>
          ) : (
            <>
              <span>{granularity === 'year' ? '最高消费月份' : '单日峰值'}</span>
              <strong>{peakBucket ? `${peakBucket.label} · ${yuan(peakBucket.amount)}` : '暂无消费'}</strong>
            </>
          )}
        </article>
      </section>

      {granularity === 'month' && store.budgets.total <= 0 ? (
        <p className="note" style={{ marginBottom: 14 }}>还没有月预算。下面先按实际支出展示，预算可以去设置里补。</p>
      ) : null}

      <section className="grid-4">
        {parts.map((part) => (
          <button
            type="button"
            key={part.tag}
            className="card stat link-card"
            style={tag === part.tag ? { borderColor: 'var(--primary)' } : undefined}
            onClick={() => updateSearch({ tag: tag === part.tag ? '全部' : part.tag })}
          >
            <span className={`tag tag-${part.tag}`}>{part.tag}</span>
            <strong>{yuan(part.amount)}</strong>
            <span>占 {share(part.amount, allTagTotal)}%</span>
          </button>
        ))}
      </section>

      <section className="grid-2">
        <article className="card">
          <h2>{periodNoun}分类占比</h2>
          {allTagTotal === 0 ? <Empty title={`${periodNoun}还没有流水`} desc="记一笔之后，环图会按衣食住行分开。" /> : (
            <>
              <div className="donut" style={{ background: gradient }}>
                <div className="donut-hole"><strong>{yuan(allTagTotal)}</strong><span>{periodNoun}</span></div>
              </div>
              <div className="legend">
                {parts.map((part) => (
                  <span key={part.tag}><i style={{ background: TAG_COLOR[part.tag] }} />{part.tag} {share(part.amount, allTagTotal)}%</span>
                ))}
              </div>
            </>
          )}
        </article>
        <article className="card">
          <h2>{trendTitle}{tag !== '全部' ? `（${tag}）` : ''}</h2>
          <div className="trend">
            {buckets.map((item) => (
              <div className={item.current ? 'trend-col now' : 'trend-col'} key={item.key} title={`${item.key} · ${yuan(item.amount)}`}>
                <b aria-hidden="true" style={{ height: `${(item.amount / peak) * 100}%`, minHeight: 0 }} />
                <span>{item.label}</span>
              </div>
            ))}
          </div>
          <details>
            <summary>查看各期金额明细</summary>
            <dl>{buckets.map((item) => <div className="macro-label" key={item.key}><dt>{item.key}</dt><dd>{yuan(item.amount)}</dd></div>)}</dl>
          </details>
        </article>
      </section>

      {(bySubCategory.length > 0 || tag === '食') && (
        <article className="card" style={{ marginBottom: 14 }}>
          <h2>{periodNoun}{tag === '食' ? '餐饮' : '细分'}子分类拆解</h2>
          {bySubCategory.length === 0 ? (
            <p className="muted" style={{ margin: '6px 0 0' }}>
              本期暂无带二级分类的账单。在记一笔或饮食页快捷记账时选「买菜食材 / 外卖 / 堂食 / 零食饮品」，这里会自动拆出结构占比。
            </p>
          ) : (
            <div style={{ marginTop: 8 }}>
              {bySubCategory.map((item) => (
                <div className="subcat-bar-row" key={item.name}>
                  <span style={{ fontSize: 13, fontWeight: 500 }}>{item.name}</span>
                  <div className="subcat-bar-track">
                    <div className="subcat-bar-fill" style={{ width: `${Math.max(4, share(item.amount, subCatTotal))}%` }} />
                  </div>
                  <span style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                    <strong>{yuan(item.amount)}</strong> · {share(item.amount, subCatTotal)}%（{item.count} 笔）
                  </span>
                </div>
              ))}
            </div>
          )}
        </article>
      )}

      {granularity === 'year' && topMerchants.length > 0 && (
        <article className="card" style={{ marginBottom: 14 }}>
          <h2>年度消费 Top 5 商户</h2>
          {topMerchants.map((item, idx) => (
            <div className="macro-label" key={item.merchant} style={{ padding: '8px 0', borderTop: idx === 0 ? 0 : '1px solid var(--border-subtle)' }}>
              <span>{idx + 1}. {item.merchant} <small className="muted">({item.count} 笔)</small></span>
              <strong>{yuan(item.amount)}</strong>
            </div>
          ))}
        </article>
      )}

      {granularity === 'month' && (
        <article className="card" style={{ marginBottom: 14 }}>
          <h2>分模块预算</h2>
          {SPEND_TAGS.map((item) => {
            const spent = byTag[item];
            const budget = store.budgets[item];
            return (
              <div className="macro" key={item}>
                <div className="macro-label"><span>{item}</span><span>{yuan(spent)} / {budget > 0 ? yuan(budget) : '未设'}</span></div>
                <Progress value={spent} max={budget || spent || 1} />
              </div>
            );
          })}
        </article>
      )}

      <article className="card" style={{ marginBottom: 14 }}>
        <div className="page-head">
          <h2>流水（{range.label}）</h2>
        </div>
        <div className="pills">
          <button type="button" className={tag === '全部' ? 'pill active' : 'pill'} onClick={() => updateSearch({ tag: '全部' })}>全部</button>
          {SPEND_TAGS.map((item) => (
            <button type="button" key={item} data-testid={`filter-${item}`} className={tag === item ? 'pill active' : 'pill'} onClick={() => updateSearch({ tag: item })}>{item}</button>
          ))}
        </div>
        <ExpenseLedger key={ledgerParams.toString()} query={ledgerParams.toString()} from={range.start} to={range.end} tag={tag} onAdd={() => setAdding(true)} />
      </article>

      {tips.length > 0 && <article className="card">
        <h2>省钱建议</h2>
        {tips.map((tip) => {
          const done = store.adoptedTips.includes(tip.id);
          return (
            <div className="alert" key={tip.id}>
              <p>{tip.text}</p>
              <button
                type="button"
                className="btn small"
                disabled={done || store.saving}
                onClick={async () => { if (await store.markTip(tip.id)) navigate(tip.href); }}
              >{done ? '已采纳' : tip.action}</button>
            </div>
          );
        })}
      </article>}

      {adding ? (
        <ExpenseModal
          defaultTag={tag === '全部' ? '食' : tag}
          onClose={() => setAdding(false)}
          onSaved={(savedDate) => {
            updateSearch({ date: savedDate, ...(granularity === 'month' ? { month: savedDate.slice(0, 7) } : {}) });
            setAdding(false);
          }}
        />
      ) : null}
      {billRows ? (
        <ImportModal
          rows={billRows}
          reading={readingBill}
          onChange={setBillRows}
          onCsv={() => csvRef.current?.click()}
          onShot={() => shotRef.current?.click()}
          onClose={() => setBillRows(null)}
        />
      ) : null}
      <input ref={csvRef} hidden type="file" accept=".csv,text/csv" onChange={(event) => { void onBillFile(event.target.files?.[0], 'csv'); }} />
      <input ref={shotRef} hidden type="file" accept="image/*" onChange={(event) => { void onBillFile(event.target.files?.[0], 'image'); }} />
    </>
  );
}

const LEDGER_PAGE_SIZE = 30;
type LedgerPage = { rows: Expense[]; nextCursor: string | null; total: number };

function ExpenseLedger({ query, from, to, tag, onAdd }: { query: string; from: string; to: string; tag: SpendTag | '全部'; onAdd: () => void }) {
  const { expenses, online, removeExpense } = useStore();
  const requests = useRef<AbortController | null>(null);
  const [result, setResult] = useState<{ version: Expense[]; page: LedgerPage } | null>(null);
  const [visible, setVisible] = useState(LEDGER_PAGE_SIZE);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const page = online && result?.version === expenses ? result.page : null;
  const local = expenses
    .filter((row) => row.date >= from && row.date <= to && (tag === '全部' || row.tag === tag))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.id > a.id ? 1 : -1));
  const rows = page?.rows ?? local.slice(0, visible);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    requests.current = controller;
    void api<LedgerPage>(`/api/expenses?${query}`, { signal: controller.signal }).then((nextPage) => {
      if (!controller.signal.aborted) { setResult({ version: expenses, page: nextPage }); setError(''); }
    }).catch(() => undefined).finally(() => {
      if (!controller.signal.aborted) setPending(false);
    });
    return () => controller.abort();
  }, [expenses, online, query]);

  async function more() {
    if (!page) { setVisible((count) => count + LEDGER_PAGE_SIZE); return; }
    const signal = requests.current?.signal;
    if (!page.nextCursor || pending || !signal || signal.aborted) return;
    setPending(true);
    setError('');
    try {
      const next = await api<LedgerPage>(`/api/expenses?${query}&cursor=${encodeURIComponent(page.nextCursor)}`, { signal });
      if (!signal.aborted) setResult({ version: expenses, page: { ...next, rows: [...page.rows, ...next.rows] } });
    } catch {
      if (!signal.aborted) setError('加载更多流水失败，请重试。');
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  if (!rows.length) {
    return (
      <Empty
        title={tag === '全部' ? '该周期还没有流水' : `「${tag}」在该周期还没有流水`}
        desc="记一笔就能出现在这里。"
        action={<button type="button" className="btn" onClick={onAdd}>记一笔</button>}
      />
    );
  }
  return (
    <>
      {rows.map((item) => (
        <div className="txn" key={item.id}>
          <span className={`tag tag-${item.tag}`}>{item.tag}</span>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <strong>{item.merchant}</strong>
              {item.subCategory ? <span className="chip">{item.subCategory}</span> : null}
            </div>
            <p className="muted">{item.date.slice(5)} · {item.note}</p>
          </div>
          <strong>{yuan(item.amount)}</strong>
          <button type="button" className="btn-text small" onClick={() => removeExpense(item.id)}>删除</button>
        </div>
      ))}
      {error && <p role="status">{error}</p>}
      {(page ? page.nextCursor : local.length > visible) && (
        <button type="button" className="btn-ghost small" disabled={pending && !!page} onClick={() => void more()}>加载更多流水</button>
      )}
    </>
  );
}

function readBill(file: File, kind: 'data' | 'text') {
  if (kind === 'text') return file.arrayBuffer().then((buffer) => {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch { return new TextDecoder('gb18030').decode(buffer); }
  });
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function ImportModal({
  rows,
  reading,
  onChange,
  onCsv,
  onShot,
  onClose,
}: {
  rows: BillDraft[];
  reading: boolean;
  onChange: (rows: BillDraft[]) => void;
  onCsv: () => void;
  onShot: () => void;
  onClose: () => void;
}) {
  const store = useStore();
  const [receipt, setReceipt] = useState<BillImportReceipt | null>(null);
  const ready = rows.length > 0 && rows.every((row) => row.status === 'duplicate' || (row.tag && row.date && (row.status !== 'review' || row.decision)));

  if (receipt) return (
    <Modal title="导入回执" onClose={onClose}>
      <p role="status">新增 {receipt.imported} 笔，合计 {yuan(receipt.amount)}</p>
      <p>重复 {receipt.duplicates} 笔 · 已跳过 {receipt.skipped} 笔 · 待补全 {receipt.incomplete} 笔</p>
      <button type="button" className="btn" onClick={onClose}>完成</button>
    </Modal>
  );

  function setTag(index: number, tag: string) {
    onChange(rows.map((row, item) => (item === index ? { ...row, tag: tag ? tag as SpendTag : null } : row)));
  }

  return (
    <Modal title="导入账单" onClose={onClose}>
      <p className="muted">CSV 在本机按衣食住行归类。选取截图后立即识别，处理位置：{modelDestination(store.model.baseUrl)}。请核对日期和分类，确认后按每笔交易的日期入账。</p>
      <div className="row-actions" style={{ marginTop: 12 }}>
        <button type="button" className="btn-ghost" disabled={reading || store.saving} onClick={onCsv}>选择 CSV</button>
        <button type="button" className="btn-ghost" disabled={reading || store.saving} onClick={onShot}>选择截图</button>
      </div>
      {rows.length === 0 ? <p className="note" style={{ marginTop: 12 }}>{reading ? '正在读取…' : '还没有读到支出。收入行会跳过。'}</p> : rows.map((row, index) => (
        <div className="txn" key={`${row.merchant}-${index}`}>
          <select disabled={row.status === 'duplicate'} aria-label={`${row.merchant}的分类`} value={row.tag ?? ''} onChange={(event) => setTag(index, event.target.value)}>
            <option value="">选择</option>
            {SPEND_TAGS.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <div>
            <strong>{row.merchant}</strong>
            <label className="field"><span>交易日期</span><input aria-label={`${row.merchant}的交易日期`} disabled={row.status === 'duplicate'} required type="date" value={row.date} onChange={(event) => onChange(rows.map((item, i) => i === index ? { ...item, date: event.target.value } : item))} /></label>
            <p className="muted">{row.note}{row.transactionId && ` · 流水号 ${row.transactionId}`}</p>
            <span>{row.status === 'duplicate' ? '重复 · 自动跳过' : row.status === 'review' ? '疑似重复 · 同日商户和金额相同' : !row.date || !row.tag ? '待补全' : '新增'}</span>
            {row.status === 'review' && <label className="field"><span>确认这笔交易</span>
              <select aria-label={`${row.merchant}的重复交易处理`} value={row.decision ?? ''} onChange={(event) => onChange(rows.map((item, i) => i === index ? { ...item, decision: event.target.value as BillDraft['decision'] } : item))}>
                <option value="">请选择</option><option value="skip">跳过</option><option value="import">作为另一笔导入</option>
              </select></label>}
          </div>
          <strong>{yuan(row.amount)}</strong>
        </div>
      ))}
      <div className="modal-actions">
        <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
        <button
          type="button"
          className="btn"
          data-testid="confirm-import"
          disabled={!ready || reading || store.saving}
          onClick={async () => {
            const result = await store.importExpenses(rows);
            if (result && 'reviewRows' in result) onChange(result.reviewRows);
            else setReceipt(result);
          }}
        >确认导入</button>
      </div>
    </Modal>
  );
}

function donut(parts: { color: string; value: number }[]) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (total <= 0) return 'var(--bg-inner)';
  let cursor = 0;
  const stops = parts.map((part) => {
    const start = cursor;
    cursor += (part.value / total) * 100;
    return `${part.color} ${start}% ${cursor}%`;
  });
  return `conic-gradient(${stops.join(',')})`;
}

function ExpenseModal({ defaultTag, onClose, onSaved }: { defaultTag: SpendTag; onClose: () => void; onSaved: (date: string) => void }) {
  const store = useStore();
  const [draft, setDraft] = useState({ tag: defaultTag, subCategory: '', amount: '', date: localDate(), merchant: '', note: '' });

  async function save() {
    const amount = Number(draft.amount);
    if (!draft.merchant.trim() || !Number.isFinite(amount) || amount <= 0) return;
    const saved = await store.addExpense({
      tag: draft.tag,
      ...(draft.tag === '食' && draft.subCategory ? { subCategory: draft.subCategory } : {}),
      amount,
      date: draft.date,
      merchant: draft.merchant.trim(),
      note: draft.note.trim() || '手动记账',
    });
    if (saved) onSaved(draft.date);
  }

  return (
    <Modal title="记一笔" onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }} style={{ marginTop: 12 }}>
        <div className="form-grid">
          <Field label="模块">
            <select value={draft.tag} onChange={(event) => setDraft({ ...draft, tag: event.target.value as SpendTag, subCategory: '' })}>
              {SPEND_TAGS.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </Field>
          {draft.tag === '食' && (
            <Field label="餐饮子分类（可选）">
              <select value={draft.subCategory} onChange={(event) => setDraft({ ...draft, subCategory: event.target.value })}>
                <option value="">不细分</option>
                {FOOD_SUBCATEGORIES.map((sub) => <option key={sub} value={sub}>{sub}</option>)}
              </select>
            </Field>
          )}
          <Field label="金额"><input autoFocus required type="number" min="0.01" step="0.01" value={draft.amount} onChange={(event) => setDraft({ ...draft, amount: event.target.value })} /></Field>
          <Field label="日期"><input required type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></Field>
          <Field label="商户"><input required value={draft.merchant} onChange={(event) => setDraft({ ...draft, merchant: event.target.value })} /></Field>
          <Field label="备注" wide><input value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></Field>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn" disabled={store.saving}>保存</button>
        </div>
      </form>
    </Modal>
  );
}
