import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Modal } from './ui';

type Row = { id: string; name: string; days: number; advice: string; fit: string; liking: string | number; similar: string };

export function IdleAuditModal({ onClose }: { onClose: () => void }) {
  const [season, choose] = useState('冬冬春春春夏夏夏秋秋秋冬'[new Date().getMonth()]);
  const [rows, setRows] = useState<Row[] | null>();
  useEffect(() => {
    let active = true;
    api<Row[]>('/api/wardrobe/idle?season=' + season).then(data => { if (active) setRows(data); })
      .catch(() => { if (active) setRows(null); });
    return () => { active = false; };
  }, [season]);
  return <Modal title="闲置整理" onClose={onClose}>
    <div className="row-actions">{Array.from('春夏秋冬').map(s =>
      <button key={s} className={s === season ? 'btn' : 'btn-ghost'} onClick={() => {
        if (s !== season) { setRows(undefined); choose(s); }
      }}>{s}季</button>)}</div>
    <p className="muted">近一年入库后的适穿季，少于 10 天确认实穿时不判断闲置。仅供复核，不自动处理。</p>
    {rows === null ? '读取失败，请重新打开' : !rows ? '整理中…' : !rows.length ? '暂无待复核单品' : rows.map(row =>
      <article key={row.id} className="card"><strong>{row.name} · {row.advice}</strong>
        <p>衣橱有记录 {row.days} 天 · 试穿 {row.fit} · 喜欢 {row.liking}</p>相似款 · {row.similar}</article>)}
  </Modal>;
}
