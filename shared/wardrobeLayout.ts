export type Layer = { x: number; y: number; scale: number; angle: number; z: number; locked: boolean };

export function readLayers(json: string, count: number): Layer[] | null {
  if (typeof json !== 'string' || json.length > 16384) return null;
  let rows;
  try { rows = JSON.parse(json); } catch { return null; }
  if (!Array.isArray(rows) || rows.length > 64 || (rows.length && rows.length !== count)) return null;
  const range = (value: unknown, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
  if (!rows.every(row => row && Object.keys(row).length === 6 && range(row.x, 0, 1) && range(row.y, 0, 1)
    && range(row.scale, 0.25, 2) && range(row.angle, -180, 180) && typeof row.locked === 'boolean'
    && Number.isInteger(row.z) && range(row.z, 0, rows.length - 1))) return null;
  return new Set(rows.map(row => row.z)).size === rows.length ? rows : null;
}

// Layout follows slots on replacement and follows identities when removing pieces.
export function fitLayers(ids: string[], next: string[], layers: Layer[]): Layer[] {
  const columns = Math.ceil(Math.sqrt(next.length));
  const rows = next.map((id, i) => layers[ids.length === next.length ? i : ids.indexOf(id)] ?? {
    x: (i % columns + 0.5) / columns, y: (Math.floor(i / columns) + 0.5) / Math.ceil(next.length / columns),
    scale: Math.min(1, 2 / columns), angle: 0, z: layers.length + i, locked: false,
  });
  const order = [...rows].sort((a, b) => a.z - b.z);
  return rows.map(row => ({ ...row, z: order.indexOf(row) }));
}

export const layerActions = ['置底', '下移', '上移', '置顶'] as const;

export function reorderLayers(layers: Layer[], index: number, action: typeof layerActions[number]) {
  const order = layers.map((_, i) => i).filter(i => !layers[i].locked).sort((a, b) => layers[a].z - layers[b].z);
  const from = order.indexOf(index);
  const to = { 置底: 0, 下移: from - 1, 上移: from + 1, 置顶: order.length - 1 }[action];
  if (from < 0 || from === to || to < 0 || to >= order.length) return null;
  const slots = order.map(i => layers[i].z);
  order.splice(from, 1);
  order.splice(to, 0, index);
  const next = layers.slice();
  order.forEach((i, rank) => { next[i] = { ...layers[i], z: slots[rank] }; });
  return next;
}

export function stepHistory<T>(state: { past: T[]; present: T; future: T[] }, direction: 'undo' | 'redo') {
  const { past, present, future } = state;
  if (direction === 'undo') return past.length
    ? { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] } : state;
  return future.length ? { past: [...past, present], present: future[0], future: future.slice(1) } : state;
}
