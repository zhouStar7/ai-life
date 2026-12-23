import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useStore } from '../store';
import type { WardrobeItem } from '../types';
import { colorHex } from '../format';
import { ItemModal } from './WardrobeEntry';
import { WishlistWorkbench } from './OutfitWorkbench';
import { Modal } from './ui';

type Analysis = { summary: string; rows: {
  id: string; name: string; color: string; category: string; price: number | null;
  similar: string; gap: string; risk: string; alternative: string;
}[] };

export function WishlistTab() {
  const store = useStore();
  const [items, setItems] = useState<WardrobeItem[]>([]);
  const [version, reload] = useState(0);
  const [adding, add] = useState(false);
  const [wish, simulate] = useState<WardrobeItem>();
  const [ids, select] = useState<string[]>([]);
  const [report, show] = useState<Analysis>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  useEffect(() => {
    let active = true;
    api<WardrobeItem[]>('/api/wishlist').then(rows => {
      if (active) { setItems(rows); select(prev => prev.filter(id => rows.some(i => i.id === id))); fail(''); }
    }).catch(() => { if (active) fail('清单读取失败，请重试'); });
    return () => { active = false; };
  }, [version]);
  async function analyze(selection: string[]) {
    wait(true);
    fail('');
    try {
      show(await api<Analysis>('/api/wishlist/compare', { method: 'POST', body: JSON.stringify({ ids: selection }) }));
    } catch { fail('分析失败，请刷新后再试'); } finally { wait(false); }
  }
  async function finish(item: WardrobeItem, buy: boolean) {
    if (!buy && !window.confirm('移除「' + item.name + '」？')) return;
    if (await store.finishWish(item.id, buy)) reload(n => n + 1);
  }
  return <section className="card" style={{ padding: 24 }}>
    <div className="row-actions">
      <h2 style={{ marginRight: 'auto' }}>想买清单 · {items.length}</h2>
      <button className="btn-ghost" disabled={busy || ids.length < 2} onClick={() => analyze(ids)}>{busy ? '分析中…' : 'AI 对比 (' + ids.length + ')'}</button>
      <button className="btn" onClick={() => add(true)}>＋ 添加想买</button>
    </div>
    <p className="muted">用商品链接、截图或照片收藏单品。勾选 2–6 件对比，购买前不会参与日常或旅行推荐。</p>
    {error && <button className="btn-text" onClick={() => reload(n => n + 1)}>{error}</button>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,300px),1fr))', gap: 16 }}>
      {items.map(item => <article className="card" key={item.id} style={{ padding: 18, overflowWrap: 'anywhere' }}>
        <label><input type="checkbox" checked={ids.includes(item.id)} disabled={!ids.includes(item.id) && ids.length >= 6}
          onChange={e => select(e.target.checked ? [...ids, item.id] : ids.filter(id => id !== item.id))} /> 想买 · <strong>{item.name}</strong></label>
        {item.cover ? <img style={{ display: 'block', width: '100%', height: 150, objectFit: 'contain' }} src={item.cover} alt={item.name} /> :
          <div style={{ background: colorHex(item.color), height: 12, borderRadius: 6, marginTop: 14 }} />}
        <p>{item.category} · {item.color} · {item.season} · {item.price == null ? '价格未填' : '¥' + item.price}</p>
        <div className="row-actions">
          <button className="btn-ghost" onClick={() => simulate(item)}>模拟搭配</button>
          <button className="btn-ghost" disabled={busy} onClick={() => analyze([item.id])}>买前分析</button>
          <button className="btn-text" disabled={store.saving} onClick={() => finish(item, false)}>移除</button>
          <button className="btn" disabled={store.saving} onClick={() => finish(item, true)}>已购入，一键转入我的衣橱</button>
        </div>
      </article>)}
    </div>
    {adding && <ItemModal wishlist initial="new" onClose={() => add(false)} onAdded={() => reload(n => n + 1)} />}
    {wish && <Modal title="搭配工作台 · 模拟搭配" onClose={() => simulate(undefined)}><WishlistWorkbench wish={wish} /></Modal>}
    {report && <Modal title={report.rows.length > 1 ? '候选对比' : '买前分析'} onClose={() => show(undefined)}>
      {report.rows.length > 1 && <p>{report.summary || 'AI 未配置或暂不可用，以下为本地对比。'}</p>}
      {report.rows.map(row => <article className="card" key={row.id}>
        <strong>想买 · {row.name} · {row.color} · {row.category} · {row.price == null ? '价格未知' : '¥' + row.price}</strong>
        <p>相似款 · {row.similar}</p><p>替代搭配 · {row.alternative}</p>
        <p>闲置风险 · {row.risk}</p><p>衣橱缺口 · {row.gap}</p>
      </article>)}
    </Modal>}
  </section>;
}
