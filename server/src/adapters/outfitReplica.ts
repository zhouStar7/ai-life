import { readJson } from '../ids.js';
import { candidates } from './wearMatch.js';
import type { WardrobeProfile } from '@prisma/client';

export function replica(pieces: Parameters<typeof candidates>[0][], items: Parameters<typeof candidates>[1], profile: Partial<WardrobeProfile> | null) {
  const itemIds: string[] = [];
  const differences = pieces.map(piece => {
    const available = items.filter(item => !itemIds.includes(item.id) && item.category === piece.category);
    const best = candidates(piece, available)[0];
    const match = available.find(item => item.id === best?.id) ?? available[0];
    const label = [piece.category, piece.color, piece.fit, piece.name].filter(Boolean).join(' · ');
    if (!match) return label + ' → 缺件';
    itemIds.push(match.id);
    const diff = [piece.color !== match.color && '颜色改为' + match.color,
      piece.fit && piece.fit !== match.fit && '版型' + (match.fit || '待核对'),
      piece.material && piece.material !== match.material && '材质' + (match.material || '待核对')].filter(Boolean);
    return label + ' → ' + match.name + '（' + (diff.join('，') || '主要特征接近') + '）';
  });
  const context = [profile?.occupation, profile?.workEnvironment, profile?.lifestyle, readJson<string[]>(profile?.occasions ?? '[]', []).join('、')].filter(Boolean).join(' ');
  const styles = [...new Set(pieces.map(p => p.occasion))].join('、');
  const advice = pieces.some(p => context.includes(p.occasion)) ? '与常用场合相符' : '建议核对场合和着装要求';
  return { itemIds, differences, fit: styles + '风格 · ' + (context ? context + '，' + advice : '暂无个人场合资料，请试穿确认') +
    (profile?.heightCm ? '。按身高 ' + profile.heightCm + ' cm 核对衣长和腰线' : '') };
}
