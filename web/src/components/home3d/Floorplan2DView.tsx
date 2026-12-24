import { useRef, useState, type PointerEvent } from 'react';
import {
  kelvinToHex,
  type HomeLayoutData,
  type LayoutDevicePlacement,
  type LayoutFurniture,
  type LayoutRoom,
} from '../../../../shared/homeLayout';
import type { HomeEntityView, RoomEnvironmentSummary } from '../../types';

export type SpatialSelection =
  | { kind: 'room'; id: string }
  | { kind: 'furniture'; id: string }
  | { kind: 'device'; id: string }
  | null;

interface Floorplan2DViewProps {
  layout: HomeLayoutData;
  entitiesById: Map<string, HomeEntityView>;
  roomEnvsByName: Map<string, RoomEnvironmentSummary>;
  editMode: boolean;
  showLights: boolean;
  showLabels: boolean;
  focusedRoomId: string | null;
  selection: SpatialSelection;
  calibrating: boolean;
  onSelect: (sel: SpatialSelection) => void;
  onFocusRoom: (roomId: string | null) => void;
  onBrowseDevice: (entityId: string) => void;
  onMoveItem: (sel: NonNullable<SpatialSelection>, x: number, z: number) => void;
  onCalibrateComplete: (widthMeters: number, depthMeters: number) => void;
  onCancelCalibrate: () => void;
}

const PX_PER_METER = 48;

function boundsOf(layout: HomeLayoutData) {
  let minX = 0;
  let minZ = 0;
  let maxX = 10;
  let maxZ = 8;
  if (layout.rooms.length > 0) {
    minX = Math.min(...layout.rooms.map((r) => r.x));
    minZ = Math.min(...layout.rooms.map((r) => r.z));
    maxX = Math.max(...layout.rooms.map((r) => r.x + r.width));
    maxZ = Math.max(...layout.rooms.map((r) => r.z + r.depth));
  }
  if (layout.floorplan?.visible) {
    minX = Math.min(minX, layout.floorplan.offsetX);
    minZ = Math.min(minZ, layout.floorplan.offsetZ);
    maxX = Math.max(maxX, layout.floorplan.offsetX + layout.floorplan.widthMeters);
    maxZ = Math.max(maxZ, layout.floorplan.offsetZ + layout.floorplan.depthMeters);
  }
  const pad = 1.2;
  return {
    x: (minX - pad) * PX_PER_METER,
    y: (minZ - pad) * PX_PER_METER,
    w: Math.max(400, (maxX - minX + pad * 2) * PX_PER_METER),
    h: Math.max(300, (maxZ - minZ + pad * 2) * PX_PER_METER),
  };
}

function snap(v: number) {
  return Math.round(v * 20) / 20;
}

function lightHex(entity?: HomeEntityView): string {
  if (!entity) return '#ffd79a';
  const rgb = entity.attributes.rgb_color;
  if (Array.isArray(rgb) && rgb.length === 3) {
    return `#${rgb.map((n) => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, '0')).join('')}`;
  }
  const k = typeof entity.attributes.color_temp_kelvin === 'number' ? entity.attributes.color_temp_kelvin : 3600;
  return kelvinToHex(k);
}

export function Floorplan2DView({
  layout,
  entitiesById,
  roomEnvsByName,
  editMode,
  showLights,
  showLabels,
  focusedRoomId,
  selection,
  calibrating,
  onSelect,
  onFocusRoom,
  onBrowseDevice,
  onMoveItem,
  onCalibrateComplete,
  onCancelCalibrate,
}: Floorplan2DViewProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState<{
    sel: NonNullable<SpatialSelection>;
    offsetX: number;
    offsetZ: number;
  } | null>(null);
  const [calibPts, setCalibPts] = useState<{ x: number; z: number }[]>([]);
  const [calibMeters, setCalibMeters] = useState('4.0');

  const box = focusedRoomId && !editMode
    ? (() => {
      const r = layout.rooms.find((room) => room.id === focusedRoomId);
      if (!r) return boundsOf(layout);
      const pad = 0.8;
      return {
        x: (r.x - pad) * PX_PER_METER,
        y: (r.z - pad) * PX_PER_METER,
        w: (r.width + pad * 2) * PX_PER_METER,
        h: (r.depth + pad * 2) * PX_PER_METER,
      };
    })()
    : boundsOf(layout);

  const clientToMeters = (e: PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, z: 0 };
    const rect = svg.getBoundingClientRect();
    const scale = Math.min(rect.width / box.w, rect.height / box.h);
    const renderedW = box.w * scale;
    const renderedH = box.h * scale;
    const padX = (rect.width - renderedW) / 2;
    const padY = (rect.height - renderedH) / 2;
    const svgX = (e.clientX - rect.left - padX) / scale + box.x;
    const svgY = (e.clientY - rect.top - padY) / scale + box.y;
    return { x: svgX / PX_PER_METER, z: svgY / PX_PER_METER };
  };

  const handleSvgPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (calibrating) {
      const pt = clientToMeters(e);
      setCalibPts((prev) => (prev.length >= 2 ? [pt] : [...prev, pt]));
      return;
    }
    if (e.target === svgRef.current) {
      onSelect(null);
    }
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!dragging || !editMode) return;
    const pt = clientToMeters(e);
    onMoveItem(dragging.sel, snap(pt.x - dragging.offsetX), snap(pt.z - dragging.offsetZ));
  };

  const handlePointerUp = () => {
    if (dragging) setDragging(null);
  };

  const startDrag = (e: PointerEvent, sel: NonNullable<SpatialSelection>, itemX: number, itemZ: number) => {
    if (!editMode || calibrating) return;
    e.stopPropagation();
    onSelect(sel);
    const pt = clientToMeters(e as unknown as PointerEvent<SVGSVGElement>);
    setDragging({ sel, offsetX: pt.x - itemX, offsetZ: pt.z - itemZ });
  };

  const applyCalibration = () => {
    if (calibPts.length < 2 || !layout.floorplan) return;
    const distMeters = Math.hypot(calibPts[1].x - calibPts[0].x, calibPts[1].z - calibPts[0].z);
    const realMeters = Number(calibMeters);
    if (!Number.isFinite(realMeters) || realMeters <= 0.2 || distMeters <= 0.05) return;
    const ratio = realMeters / distMeters;
    onCalibrateComplete(
      Number((layout.floorplan.widthMeters * ratio).toFixed(2)),
      Number((layout.floorplan.depthMeters * ratio).toFixed(2)),
    );
    setCalibPts([]);
  };

  const renderOpenings = (room: LayoutRoom) => room.openings.map((op) => {
    const stroke = op.kind === 'window' ? '#4aa3df' : op.kind === 'archway' ? '#68b88f' : '#8d5b2d';
    const strokeWidth = op.kind === 'archway' ? 5 : 6;
    if (op.wall === 'north' || op.wall === 'south') {
      const y = (op.wall === 'north' ? room.z : room.z + room.depth) * PX_PER_METER;
      const x1 = (room.x + op.offset) * PX_PER_METER;
      const x2 = (room.x + op.offset + op.width) * PX_PER_METER;
      return <line key={op.id} x1={x1} y1={y} x2={x2} y2={y} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" />;
    }
    const x = (op.wall === 'west' ? room.x : room.x + room.width) * PX_PER_METER;
    const y1 = (room.z + op.offset) * PX_PER_METER;
    const y2 = (room.z + op.offset + op.width) * PX_PER_METER;
    return <line key={op.id} x1={x} y1={y1} x2={x} y2={y2} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" />;
  });

  const renderFurniture = (item: LayoutFurniture) => {
    const isSel = selection?.kind === 'furniture' && selection.id === item.id;
    const cx = item.x * PX_PER_METER;
    const cz = item.z * PX_PER_METER;
    const w = item.width * PX_PER_METER;
    const d = item.depth * PX_PER_METER;
    return (
      <g
        key={item.id}
        transform={`translate(${cx}, ${cz}) rotate(${item.rotation})`}
        style={{ cursor: editMode ? 'grab' : item.kind === 'wardrobe' ? 'pointer' : 'default' }}
        onClick={() => {
          if (!editMode && item.kind === 'wardrobe') onSelect({ kind: 'furniture', id: item.id });
        }}
        onPointerDown={(e) => startDrag(e, { kind: 'furniture', id: item.id }, item.x, item.z)}
      >
        <rect
          x={-w / 2}
          y={-d / 2}
          width={w}
          height={d}
          rx={item.kind === 'plant' ? w / 2 : 5}
          fill={item.color}
          fillOpacity={0.85}
          stroke={isSel ? '#08757b' : '#3f4542'}
          strokeWidth={isSel ? 2.5 : 1}
        />
        {showLabels ? (
          <text x={0} y={3} textAnchor="middle" fontSize={9} fill="#1f2421" pointerEvents="none">
            {item.label}
          </text>
        ) : null}
      </g>
    );
  };

  const renderDevice = (dev: LayoutDevicePlacement) => {
    const entity = entitiesById.get(dev.entityId);
    const isSel = selection?.kind === 'device' && selection.id === dev.id;
    const cx = dev.x * PX_PER_METER;
    const cz = dev.z * PX_PER_METER;
    const isOn = Boolean(entity?.on && !entity.offline);
    const isOffline = Boolean(entity?.offline);
    const isLight = entity?.domain === 'light';
    const brightness = typeof entity?.attributes.brightness === 'number' ? entity.attributes.brightness / 255 : 0.8;
    const glowR = dev.lightRadius * PX_PER_METER * 0.55;

    return (
      <g key={dev.id}>
        {showLights && isLight && isOn ? (
          <circle
            cx={cx}
            cy={cz}
            r={glowR}
            fill={lightHex(entity)}
            fillOpacity={Math.min(0.45, 0.14 + brightness * 0.28 * dev.lightIntensity)}
            pointerEvents="none"
          />
        ) : null}
        <g
          transform={`translate(${cx}, ${cz})`}
          style={{ cursor: editMode ? 'grab' : 'pointer' }}
          onPointerDown={(e) => {
            if (editMode) {
              startDrag(e, { kind: 'device', id: dev.id }, dev.x, dev.z);
            } else {
              e.stopPropagation();
              onSelect({ kind: 'device', id: dev.id });
              onBrowseDevice(dev.entityId);
            }
          }}
        >
          <circle
            r={13}
            fill={isOffline ? '#a52140' : isOn ? 'var(--primary)' : '#525b56'}
            stroke={isSel ? '#f59e0b' : '#ffffff'}
            strokeWidth={isSel ? 3 : 2}
          />
          <text x={0} y={4} textAnchor="middle" fontSize={10} fontWeight={700} fill="#ffffff" pointerEvents="none">
            {entity?.kind?.slice(0, 1) ?? '设'}
          </text>
          {showLabels ? (
            <text
              x={0}
              y={25}
              textAnchor="middle"
              fontSize={10}
              fontWeight={600}
              fill="var(--text-main)"
              pointerEvents="none"
            >
              {entity?.name ?? dev.label}
            </text>
          ) : null}
        </g>
      </g>
    );
  };

  return (
    <>
      {calibrating ? (
        <div className="spatial-calib-bar">
          <span>
            <strong>米制标尺校准：</strong>
            {calibPts.length === 0 && '请在户型图上点击第 1 个参考点'}
            {calibPts.length === 1 && '请点击第 2 个参考点（已知墙体长度的另一端）'}
            {calibPts.length === 2 && '请输入这两点之间的真实米数并应用：'}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {calibPts.length === 2 ? (
              <>
                <input
                  type="number"
                  step="0.1"
                  min="0.3"
                  style={{ width: 68, padding: '3px 6px', borderRadius: 6, border: '1px solid var(--border-subtle)' }}
                  value={calibMeters}
                  onChange={(e) => setCalibMeters(e.target.value)}
                />
                <span>米</span>
                <button type="button" className="btn small" onClick={applyCalibration}>应用标尺</button>
              </>
            ) : null}
            <button type="button" className="btn-ghost small" onClick={() => { setCalibPts([]); onCancelCalibrate(); }}>退出校准</button>
          </div>
        </div>
      ) : null}

      <svg
        ref={svgRef}
        className="spatial-2d-svg"
        viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        {/* Subtle 1m grid */}
        <defs>
          <pattern id="home2d-grid" width={PX_PER_METER} height={PX_PER_METER} patternUnits="userSpaceOnUse">
            <path d={`M ${PX_PER_METER} 0 L 0 0 0 ${PX_PER_METER}`} fill="none" stroke="var(--border-subtle)" strokeWidth="0.7" />
          </pattern>
        </defs>
        <rect x={box.x} y={box.y} width={box.w} height={box.h} fill="url(#home2d-grid)" />

        {/* Floorplan image underlay */}
        {layout.floorplan?.visible && layout.floorplan.imageId ? (
          <image
            href={`/api/home/layouts/floorplan/${encodeURIComponent(layout.floorplan.imageId)}`}
            x={layout.floorplan.offsetX * PX_PER_METER}
            y={layout.floorplan.offsetZ * PX_PER_METER}
            width={layout.floorplan.widthMeters * PX_PER_METER}
            height={layout.floorplan.depthMeters * PX_PER_METER}
            opacity={layout.floorplan.opacity}
            preserveAspectRatio="none"
            pointerEvents="none"
          />
        ) : null}

        {/* Rooms */}
        {layout.rooms.map((room) => {
          const isSel = selection?.kind === 'room' && selection.id === room.id;
          const env = roomEnvsByName.get(room.name);
          const x = room.x * PX_PER_METER;
          const y = room.z * PX_PER_METER;
          const w = room.width * PX_PER_METER;
          const h = room.depth * PX_PER_METER;
          return (
            <g
              key={room.id}
              style={{ cursor: editMode ? 'move' : 'pointer' }}
              onPointerDown={(e) => {
                if (editMode) {
                  startDrag(e, { kind: 'room', id: room.id }, room.x, room.z);
                } else {
                  e.stopPropagation();
                  onFocusRoom(focusedRoomId === room.id ? null : room.id);
                }
              }}
            >
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                fill={room.floorColor}
                fillOpacity={layout.floorplan?.visible ? 0.52 : 0.78}
                stroke={isSel ? 'var(--primary)' : '#444b47'}
                strokeWidth={isSel ? 3.5 : 2.5}
              />
              {renderOpenings(room)}
              {showLabels ? (
                <text x={x + 10} y={y + 20} fontSize={12} fontWeight={700} fill="#1f2421" pointerEvents="none">
                  {room.name}
                  {env?.temperature !== undefined ? ` · ${env.temperature}°C` : ''}
                  {env?.humidity !== undefined ? ` ${env.humidity}%` : ''}
                </text>
              ) : null}
              <text x={x + w - 8} y={y + h - 8} textAnchor="end" fontSize={10} fill="#4a524d" pointerEvents="none">
                {room.width.toFixed(1)}×{room.depth.toFixed(1)}m
              </text>
            </g>
          );
        })}

        {/* Furniture */}
        {layout.furniture.map(renderFurniture)}

        {/* Devices + real-time light pools */}
        {layout.devices.map(renderDevice)}

        {/* Calibration line overlay */}
        {calibPts.length > 0 ? (
          <g pointerEvents="none">
            {calibPts.map((pt, i) => (
              <circle key={i} cx={pt.x * PX_PER_METER} cy={pt.z * PX_PER_METER} r={6} fill="#e11d48" stroke="#fff" strokeWidth={2} />
            ))}
            {calibPts.length === 2 ? (
              <line
                x1={calibPts[0].x * PX_PER_METER}
                y1={calibPts[0].z * PX_PER_METER}
                x2={calibPts[1].x * PX_PER_METER}
                y2={calibPts[1].z * PX_PER_METER}
                stroke="#e11d48"
                strokeWidth={2.5}
                strokeDasharray="6 4"
              />
            ) : null}
          </g>
        ) : null}
      </svg>
    </>
  );
}
