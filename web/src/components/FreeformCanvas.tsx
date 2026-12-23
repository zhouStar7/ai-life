import { useState } from 'react';
import { layerActions, reorderLayers, type Layer } from '../../../shared/wardrobeLayout';
import type { WardrobeItem } from '../types';
import { CategorySilhouette } from './OutfitCollage';
import { Select } from './ui/select';
import './freeform.css';

export function FreeformCanvas({ items, layers, selected, select, change }: {
  items: WardrobeItem[];
  layers: Layer[];
  selected: string | null;
  select: (id: string) => void;
  change: (layers: Layer[]) => void;
}) {
  const [drag, setDrag] = useState<{ index: number; startX: number; startY: number; x: number; y: number }>();
  const index = Math.max(0, items.findIndex(item => item.id === selected));
  const current = layers[index];
  if (!current || !items.length) return null;
  function patch(values: Partial<Layer>) {
    change(layers.map((row, i) => i === index ? { ...row, ...values } : row));
  }
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return <div className="freeform">
    <div className="freeform-board" aria-label="自由画布">
      {items.map((item, i) => {
        const row = layers[i];
        const point = drag?.index === i ? drag : row;
        return <button type="button" key={item.id} aria-label={item.name} aria-pressed={index === i}
          style={{ left: point.x * 100 + '%', top: point.y * 100 + '%', zIndex: row.z,
            transform: `translate(-50%, -50%) rotate(${row.angle}deg) scale(${row.scale})`,
            cursor: row.locked ? 'default' : 'grab', touchAction: row.locked ? 'auto' : 'none' }}
          onClick={() => select(item.id)}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return;
            select(item.id);
            if (row.locked) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag({ index: i, startX: e.clientX, startY: e.clientY, x: row.x, y: row.y });
          }}
          onPointerMove={e => {
            if (drag?.index !== i || !e.isPrimary) return;
            const rect = e.currentTarget.parentElement!.getBoundingClientRect();
            setDrag({ ...drag, x: clamp(row.x + (e.clientX - drag.startX) / rect.width),
              y: clamp(row.y + (e.clientY - drag.startY) / rect.height) });
          }}
          onPointerCancel={() => setDrag(undefined)}
          onPointerUp={e => {
            if (drag?.index !== i || !e.isPrimary) return;
            if (drag.x !== row.x || drag.y !== row.y) patch({ x: drag.x, y: drag.y });
            setDrag(undefined);
          }}>
          {item.cover ? <img draggable={false} alt="" src={item.cover} /> :
            <CategorySilhouette category={item.category} color={item.color} />}
        </button>;
      })}
    </div>
    <div className="layer-tools">
      <Select label="选中图层" value={items[index].id} onValueChange={select}
        options={items.map(item => ({ value: item.id, label: item.name }))} />
      <button className="btn-ghost small" onClick={() => patch({ locked: !current.locked })}>{current.locked ? '解锁' : '锁定'}</button>
      {([['缩小', -0.1, 0], ['放大', 0.1, 0], ['左转', 0, -15], ['右转', 0, 15]] as const).map(([label, ds, da]) => {
        const scale = Math.round((current.scale + ds) * 100) / 100;
        const angle = current.angle + da;
        return <button key={label} className="btn-ghost small" disabled={current.locked || scale < 0.25 || scale > 2 || Math.abs(angle) > 180}
          onClick={() => patch({ scale, angle })}>{label}</button>;
      })}
      <small>{Math.round(current.scale * 100)}% · {current.angle}°</small>
      {layerActions.map(label => {
        const next = reorderLayers(layers, index, label);
        return <button key={label} className="btn-ghost small" disabled={!next}
          onClick={() => next && change(next)}>{label}</button>;
      })}
    </div>
  </div>;
}
