import { useState } from 'react';
import { migrateLegacyCategory } from '../../../shared/wardrobe';
import { colorHex } from '../format';
import type { WardrobeItem } from '../types';
import { Icon } from './Icon';

export function CategorySilhouette({ category, color }: { category: string; color: string }) {
  const fill = colorHex(color);
  const paths: Record<string, string> = {
    上衣: 'M8 4 4 7l2.2 4.5L9 10.5V20h6v-9.5l2.8 1L20 7l-4-3c-.8 1.5-2.2 2.2-4 2.2S8.8 5.5 8 4Z',
    裤装: 'M7 4h10l1.5 16h-4.5l-2-9.5L10 20H5.5L7 4Z',
    半身裙: 'M8 4h8l3.5 15.5c-2.5 1-5 1.5-7.5 1.5s-5-.5-7.5-1.5L8 4Z',
    连衣裙: 'M9 3h6l1.5 5 3 11.5c-2.4 1-5 1.5-7.5 1.5s-5.1-.5-7.5-1.5L7.5 8 9 3Z',
    外套: 'M7.5 3.5 3.5 7l2 5 2.5-.8V20.5h3.5V9.5h1v11h3.5v-9.3l2.5.8 2-5-4-3.5-2.5 2h-4l-2.5-2Z',
    鞋: 'M4 15.5c0-1.5 1-2.5 2.5-3l2.2-3.5 2.3 1.5c1.2.8 2.6 1.3 4.2 1.5l3 .4c1 .2 1.8 1 1.8 2.1v2.5H4v-1.5Z',
    包袋: 'M6 9h12l1 10.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5L6 9Zm3-1.5a3 3 0 0 1 6 0V9H9V7.5Z',
    配饰: 'M12 4a6 6 0 1 0 6 6 6 6 0 0 0-6-6Zm0 3a3 3 0 1 1-3 3 3 3 0 0 1 3-3Zm-3 9.5 3 3.5 3-3.5',
  };
  const d = paths[category] ?? paths['上衣'];
  return (
    <span className="collage-silhouette" aria-hidden="true">
      <svg viewBox="0 0 24 24" className="collage-silhouette-svg">
        <path d={d} fill={fill} fillOpacity="0.22" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

function CollagePiece({
  item,
  zone,
  variant,
  selected,
  highlighted,
  highlightLabel,
  anchored,
  layerTag,
  onSelect,
}: {
  item: WardrobeItem;
  zone: string;
  variant: 'editor' | 'card' | 'compare';
  selected?: boolean;
  highlighted?: boolean;
  highlightLabel?: string;
  anchored?: boolean;
  layerTag?: string;
  onSelect?: (item: WardrobeItem) => void;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const category = migrateLegacyCategory(item.category, item.name);
  const interactive = Boolean(onSelect && variant === 'editor');
  const hasPhoto = Boolean(item.cover && item.cover !== failedSrc);
  const className = [
    'collage-piece',
    `collage-zone-${zone}`,
    selected ? 'is-selected' : '',
    highlighted ? 'is-highlighted' : '',
    anchored ? 'is-anchored' : '',
    hasPhoto ? 'has-photo' : 'is-placeholder',
  ].filter(Boolean).join(' ');

  const content = (
    <>
      <div className="collage-piece-stage">
        {hasPhoto ? (
          <img
            src={item.cover}
            alt={item.name}
            className="collage-piece-img"
            loading="lazy"
            decoding="async"
            onError={() => setFailedSrc(item.cover)}
          />
        ) : (
          <CategorySilhouette category={category} color={item.color} />
        )}
        {anchored && <span className="collage-badge is-anchor"><Icon name="pin" />围绕</span>}
        {layerTag && !anchored && <span className="collage-badge is-layer">{layerTag}</span>}
        {highlighted && highlightLabel && <span className="collage-badge is-highlight">{highlightLabel}</span>}
      </div>
      <div className="collage-piece-meta">
        <span className="collage-piece-cat">
          <i className="collage-dot" style={{ backgroundColor: colorHex(item.color) }} aria-hidden="true" />
          {category}
        </span>
        <strong className="collage-piece-name">{item.name}</strong>
        {interactive && <span className="collage-piece-hint">{selected ? '正在替换' : '点选换件'}</span>}
      </div>
    </>
  );

  if (interactive) {
    return (
      <button
        type="button"
        className={className}
        aria-pressed={selected}
        aria-label={`替换 ${category} ${item.name}`}
        onClick={() => onSelect?.(item)}
      >
        {content}
      </button>
    );
  }
  return <div className={className}>{content}</div>;
}

export function OutfitCollage({
  items,
  variant = 'editor',
  selectedItemId,
  highlightItemId,
  highlightLabel,
  anchorItemId,
  missingSlots = [],
  onSelectItem,
}: {
  items: WardrobeItem[];
  variant?: 'editor' | 'card' | 'compare';
  selectedItemId?: string | null;
  highlightItemId?: string | null;
  highlightLabel?: string;
  anchorItemId?: string | null;
  missingSlots?: string[];
  onSelectItem?: (item: WardrobeItem) => void;
}) {
  const normalized = items.map(item => ({ item, category: migrateLegacyCategory(item.category, item.name) }));
  const dress = normalized.find(e => e.category === '连衣裙')?.item;
  const tops = normalized.filter(e => e.category === '上衣').map(e => e.item);
  const bottom = normalized.find(e => e.category === '裤装' || e.category === '半身裙')?.item;
  const coat = normalized.find(e => e.category === '外套')?.item;
  const shoe = normalized.find(e => e.category === '鞋')?.item;
  const bags = normalized.filter(e => e.category === '包袋').map(e => e.item);
  const accessories = normalized.filter(e => e.category === '配饰').map(e => e.item);
  const extras = normalized.filter(e => !['连衣裙', '上衣', '裤装', '半身裙', '外套', '鞋', '包袋', '配饰'].includes(e.category)).map(e => e.item);

  const pieces: Array<{ item: WardrobeItem; zone: string; layerTag?: string }> = [];
  if (dress) {
    pieces.push({ item: dress, zone: 'dress' });
  } else {
    tops.forEach((top, idx) => {
      pieces.push({
        item: top,
        zone: tops.length >= 2 ? (idx === 0 ? 'top-inner' : 'top-outer') : 'top',
        layerTag: tops.length >= 2 ? (idx === 0 ? '内搭叠穿' : '中层叠穿') : undefined,
      });
    });
    if (bottom) pieces.push({ item: bottom, zone: 'bottom' });
  }
  if (coat) pieces.push({ item: coat, zone: 'coat', layerTag: tops.length >= 2 ? '外层防风' : '外搭' });
  if (shoe) pieces.push({ item: shoe, zone: 'shoe' });
  for (const bag of bags) pieces.push({ item: bag, zone: 'bag' });
  for (const acc of accessories) pieces.push({ item: acc, zone: 'accessory' });
  for (const extra of extras) pieces.push({ item: extra, zone: 'accessory' });

  const layoutClass = [
    'outfit-collage',
    `outfit-collage-${variant}`,
    dress ? 'is-dress-layout' : 'is-separates-layout',
    coat ? 'has-coat' : '',
    tops.length >= 2 ? 'has-layered-tops' : '',
    bags.length > 0 || accessories.length > 0 ? 'has-accents' : '',
  ].filter(Boolean).join(' ');

  return (
    <div className={layoutClass}>
      {pieces.length > 0 ? (
        <div className="collage-stage">
          {pieces.map(({ item, zone, layerTag }) => (
            <CollagePiece
              key={item.id}
              item={item}
              zone={zone}
              variant={variant}
              selected={selectedItemId === item.id}
              highlighted={highlightItemId === item.id}
              highlightLabel={highlightItemId === item.id ? highlightLabel : undefined}
              anchored={anchorItemId === item.id}
              layerTag={layerTag}
              onSelect={onSelectItem}
            />
          ))}
        </div>
      ) : (
        <div className="collage-empty">
          <Icon name="wardrobe" />
          <span>当前没有可展示的单品</span>
        </div>
      )}
      {missingSlots.length > 0 && variant !== 'compare' && (
        <div className="collage-missing" role="note">
          <span>缺件提示：</span>
          {missingSlots.map(slot => <em key={slot}>{slot}</em>)}
        </div>
      )}
    </div>
  );
}
