import type { WardrobeItem, WearLog, WishlistItem } from '@prisma/client';
import { readJson } from './ids.js';
import { isLocalDate, localDate } from './localDate.js';
import { planOutfits, similarItems } from './wardrobePlan.js';

export function purchaseAudit(wish: WishlistItem, items: WardrobeItem[]) {
  const peers = items.filter(i => i.category === wish.category);
  const similar = similarItems(items, wish);
  const attrs = readJson<{ fit?: string; material?: string; style?: string }>(wish.attributesJson, {});
  for (const peer of peers) {
    const matches = [peer.fit && peer.fit === attrs.fit, peer.material && peer.material === attrs.material,
      peer.style && peer.style === attrs.style].filter(Boolean).length;
    if (matches >= 2 && !similar.includes(peer)) similar.push(peer);
  }
  const anchor = similar[0] ?? peers[0];
  const look = anchor && planOutfits(items, { anchorItemId: anchor.id, weatherOn: false }).options[0];
  return {
    similar: similar.map(i => i.name).join('、') || '未发现同类同色或近名款',
    risk: similar.length ? '功能可能重复，建议先试穿已有款' : '合身度与使用频率未知，建议先试穿',
    gap: peers.length ? '已有同类 ' + peers.length + ' 件，核对使用场合是否重叠' : '未登记同类，可能有缺口，不能仅凭库存判断需求',
    alternative: look?.itemIds.map(id => items.find(i => i.id === id)?.name).join(' + ') || '现有资料不足以组成替代搭配',
  };
}

export function idleAudit(items: WardrobeItem[], logs: WearLog[], season: string, today = localDate()) {
  const start = new Date(today + 'T12:00:00');
  start.setFullYear(start.getFullYear() - 1);
  const since = localDate(start);
  const days = new Map<string, Set<string>>();
  for (const log of logs) {
    if (!log.confirmed || !isLocalDate(log.date) || log.date <= since || log.date > today ||
      '冬冬春春春夏夏夏秋秋秋冬'[Number(log.date.slice(5, 7)) - 1] !== season) continue;
    const ids = readJson<string[]>(log.itemIds, []);
    if (!Array.isArray(ids) || !ids.some(id => items.some(i => i.id === id))) continue;
    days.set(log.date, new Set([...(days.get(log.date) ?? []), ...ids]));
  }
  return items.filter(i => /四季|全年/.test(i.season) || i.season.includes(season)).flatMap(i => {
    const dates = [...days].filter(([date]) => date >= i.createdAt);
    if (dates.some(([, ids]) => ids.has(i.id))) return [];
    const similar = similarItems(items, i, i.id);
    const advice = dates.length < 10 ? '缺少记录，暂不判断'
      : i.liking != null && i.liking >= 4 ? '喜欢但未见实穿，先安排一次搭配'
      : i.fitFeeling || i.liking != null && i.liking <= 2 ? '未见实穿，结合试穿感受复核去留'
      : similar.length ? '未见实穿，建议与相似款对照试穿' : '适穿季未见实穿，建议复试后决定是否收起';
    return [{
      id: i.id, name: i.name, days: dates.length,
      advice,
      fit: i.fitFeeling || '未填', liking: i.liking ?? '未评',
      similar: similar.map(p => p.name).join('、') || '暂无',
    }];
  });
}
