import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  DEVICE_STYLE_LABELS,
  FLOOR_MATERIAL_PRESETS,
  FURNITURE_CATALOG,
  generateStarterLayout,
  LAYOUT_FORMAT_VERSION,
  OPENING_LABELS,
  validateTransferFile,
  type DeviceAppearanceStyle,
  type FloorMaterial,
  type FurnitureKind,
  type HomeLayoutData,
  type HomeLayoutSchemeView,
  type HomeLayoutTransferFile,
  type OpeningKind,
  type WallSide,
} from '../../../../shared/homeLayout';
import { api, errorDetail } from '../../api/client';
import { uid } from '../../format';
import type { WardrobeItem, HomeAreaView, HomeEntityView, RoomEnvironmentSummary } from '../../types';
import { Modal } from '../ui';
import { Floorplan2DView, type SpatialSelection } from './Floorplan2DView';
import { Scene3DView } from './Scene3DView';
import { SpatialDevicePopover } from './SpatialDevicePopover';
import './home3d.css';

interface HomeSpatialWorkspaceProps {
  focus: URLSearchParams;
  items: WardrobeItem[];
  mode: '3d' | '2d';
  onChangeMode: (next: '3d' | '2d') => void;
  entities: HomeEntityView[];
  areas: HomeAreaView[];
  roomEnvs: RoomEnvironmentSummary[];
  isOwner: boolean;
  apiOnline: boolean;
  onControl: (entityId: string, action: string, params?: Record<string, unknown>, label?: string) => Promise<{ ok: boolean; outcome?: string }>;
  onOpenDetail: (entityId: string) => void;
}

export function HomeSpatialWorkspace({
  focus,
  items,
  mode,
  onChangeMode,
  entities,
  areas,
  roomEnvs,
  isOwner,
  apiOnline,
  onControl,
  onOpenDetail,
}: HomeSpatialWorkspaceProps) {
  const [cabinetId, setCabinetId] = useState<string | null>(null);
  const [schemes, setSchemes] = useState<HomeLayoutSchemeView[]>([]);
  const [activeSchemeId, setActiveSchemeId] = useState<string | null>(null);
  const [baseLayout, setBaseLayout] = useState<HomeLayoutData>(() => generateStarterLayout(areas, entities));
  const [schemeName, setSchemeName] = useState('默认户型');
  const [schemeVersion, setSchemeVersion] = useState(1);

  // Draft / Undo / Redo state for Edit Mode
  const [editMode, setEditMode] = useState(false);
  const [draft, setDraft] = useState<HomeLayoutData | null>(null);
  const [undoStack, setUndoStack] = useState<HomeLayoutData[]>([]);
  const [redoStack, setRedoStack] = useState<HomeLayoutData[]>([]);
  const [inspectorTab, setInspectorTab] = useState<'floorplan' | 'rooms' | 'furniture' | 'devices'>('rooms');
  const [selection, setSelection] = useState<SpatialSelection>(null);
  const [calibrating, setCalibrating] = useState(false);

  // Browse Mode state
  const [focusedRoomId, setFocusedRoomId] = useState<string | null>(null);
  const [showLights, setShowLights] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [topDown, setTopDown] = useState(false);
  const [browseEntityId, setBrowseEntityId] = useState<string | null>(null);

  // Transfer import confirmation & status feedback
  const [pendingImport, setPendingImport] = useState<HomeLayoutTransferFile | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [placeEntityId, setPlaceEntityId] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const floorplanInputRef = useRef<HTMLInputElement | null>(null);

  const entitiesById = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);
  const roomEnvsByName = useMemo(() => new Map(roomEnvs.map((r) => [r.room, r])), [roomEnvs]);
  const currentLayout = editMode && draft ? draft : baseLayout;
  const browseEntity = !editMode && browseEntityId ? entitiesById.get(browseEntityId) ?? null : null;

  // Load saved schemes from server
  useEffect(() => {
    if (!apiOnline) return;
    let cancelled = false;
    void api<{ layouts: HomeLayoutSchemeView[] }>('/api/home/layouts').then((res) => {
      if (cancelled) return;
      setSchemes(res.layouts);
      const active = res.layouts.find((l) => l.active) ?? res.layouts[0];
      if (active) {
        setActiveSchemeId(active.id);
        setSchemeName(active.name);
        setSchemeVersion(active.version);
        setBaseLayout(active.data);
        const room = focus.get('focusRoom');
        const target = active.data.furniture.find(f => f.id === focus.get('focusFurniture')
          && f.kind === 'wardrobe' && f.roomId === room);
        if (active.active && target && (!focus.has('layout') || focus.get('layout') === active.id)) {
          setFocusedRoomId(room);
          setSelection({ kind: 'furniture', id: target.id });
        }
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [apiOnline, focus]);

  const commitDraft = (updater: (prev: HomeLayoutData) => HomeLayoutData) => {
    setDraft((prev) => {
      const base = prev ?? baseLayout;
      const next = updater(base);
      setUndoStack((stack) => [...stack.slice(-29), base]);
      setRedoStack([]);
      return next;
    });
  };

  const enterEdit = () => {
    setBrowseEntityId(null);
    setFocusedRoomId(null);
    setDraft(baseLayout);
    setUndoStack([]);
    setRedoStack([]);
    setEditMode(true);
    setNotice('');
  };

  const exitEdit = () => {
    setEditMode(false);
    setCalibrating(false);
    setDraft(null);
    setUndoStack([]);
    setRedoStack([]);
    setSelection(null);
  };

  const undo = () => {
    if (!draft || undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, draft]);
    setUndoStack((u) => u.slice(0, -1));
    setDraft(prev);
  };

  const redo = () => {
    if (!draft || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, draft]);
    setRedoStack((r) => r.slice(0, -1));
    setDraft(next);
  };

  const saveScheme = async (asNew = false) => {
    const dataToSave = draft ?? baseLayout;
    if (!apiOnline) {
      setBaseLayout(dataToSave);
      exitEdit();
      setNotice('已在当前页面保存演示布局。');
      return;
    }
    setSaving(true);
    setNotice('');
    try {
      if (!activeSchemeId || asNew) {
        const res = await api<{ layout: HomeLayoutSchemeView; layouts: HomeLayoutSchemeView[] }>('/api/home/layouts', {
          method: 'POST',
          body: JSON.stringify({
            name: asNew ? `${schemeName} 副本` : schemeName,
            data: dataToSave,
            active: true,
          }),
        });
        setSchemes(res.layouts);
        setActiveSchemeId(res.layout.id);
        setSchemeName(res.layout.name);
        setSchemeVersion(res.layout.version);
        setBaseLayout(res.layout.data);
        exitEdit();
        setNotice(`方案「${res.layout.name}」已保存（v${res.layout.version}）。`);
      } else {
        const res = await api<{ layout: HomeLayoutSchemeView; layouts: HomeLayoutSchemeView[] }>(`/api/home/layouts/${activeSchemeId}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: schemeName,
            expectedVersion: schemeVersion,
            data: dataToSave,
          }),
        });
        setSchemes(res.layouts);
        setSchemeVersion(res.layout.version);
        setBaseLayout(res.layout.data);
        exitEdit();
        setNotice(`已保存（版本 v${res.layout.version}）。`);
      }
    } catch (error) {
      setNotice(`保存失败：${errorDetail(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const switchScheme = async (id: string) => {
    const found = schemes.find((s) => s.id === id);
    if (!found) return;
    setSelection(null);
    setActiveSchemeId(found.id);
    setSchemeName(found.name);
    setSchemeVersion(found.version);
    setBaseLayout(found.data);
    setFocusedRoomId(null);
    setBrowseEntityId(null);
    if (apiOnline && isOwner) {
      await api<{ layouts: HomeLayoutSchemeView[] }>(`/api/home/layouts/${id}/activate`, { method: 'POST' })
        .then(res => setSchemes(res.layouts)).catch(() => setNotice('方案未能生效'));
    }
  };

  const regenerateFromHa = () => {
    const generated = generateStarterLayout(areas, entities);
    if (editMode) {
      commitDraft(() => generated);
      setNotice('已根据当前 HA 房间与设备重新生成示意布局草稿，核对后可保存或另存为新方案。');
    } else {
      setDraft(generated);
      setUndoStack([baseLayout]);
      setRedoStack([]);
      setEditMode(true);
      setNotice('已生成新的初始布局草稿，核对摆位后请保存。');
    }
  };

  const exportJson = () => {
    const payload: HomeLayoutTransferFile = {
      format: LAYOUT_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      name: schemeName,
      data: currentLayout,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-life-layout-${schemeName.replace(/\s+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice('已导出户型布局 JSON（不含 HA 令牌与实时状态）。');
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      setNotice('布局文件体积超过 12 MB 限制。');
      return;
    }
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const checked = validateTransferFile(parsed);
      if (!checked.ok) {
        setNotice(`导入校验失败：${checked.error}`);
        return;
      }
      setPendingImport(checked.file);
    } catch {
      setNotice('无法解析 JSON 文件。');
    }
  };

  const confirmImport = () => {
    if (!pendingImport) return;
    setDraft(pendingImport.data);
    setSchemeName(pendingImport.name);
    setUndoStack([baseLayout]);
    setRedoStack([]);
    setEditMode(true);
    setPendingImport(null);
    setNotice('已建立可撤销导入草稿，核对设备绑定后可另存为新方案。');
  };

  const handleFloorplanUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setNotice('户型图仅支持 PNG、JPG、WebP 格式。');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result ?? '');
      if (!apiOnline) {
        setNotice('上传户型底图需要连接本地后端服务。');
        return;
      }
      try {
        const res = await api<{ imageId: string }>('/api/home/layouts/floorplan', {
          method: 'POST',
          body: JSON.stringify({ dataUrl }),
        });
        commitDraft((prev) => ({
          ...prev,
          floorplan: {
            imageId: res.imageId,
            widthMeters: prev.floorplan?.widthMeters ?? 12,
            depthMeters: prev.floorplan?.depthMeters ?? 9,
            offsetX: prev.floorplan?.offsetX ?? 0,
            offsetZ: prev.floorplan?.offsetZ ?? 0,
            opacity: prev.floorplan?.opacity ?? 0.65,
            visible: true,
          },
        }));
        onChangeMode('2d');
        setNotice('户型底图已导入，建议切换到 2D 视图使用「米制标尺校准」。');
      } catch (error) {
        setNotice(`上传失败：${errorDetail(error)}`);
      }
    };
    reader.readAsDataURL(file);
  };

  const moveItem = (sel: NonNullable<SpatialSelection>, x: number, z: number) => {
    commitDraft((prev) => {
      if (sel.kind === 'room') {
        return { ...prev, rooms: prev.rooms.map((r) => (r.id === sel.id ? { ...r, x, z } : r)) };
      }
      if (sel.kind === 'furniture') {
        return { ...prev, furniture: prev.furniture.map((f) => (f.id === sel.id ? { ...f, x, z } : f)) };
      }
      return { ...prev, devices: prev.devices.map((d) => (d.id === sel.id ? { ...d, x, z } : d)) };
    });
  };

  const selectedRoom = selection?.kind === 'room' ? currentLayout.rooms.find((r) => r.id === selection.id) ?? null : null;
  const cabinet = currentLayout.furniture.find(f => f.id === cabinetId && f.kind === 'wardrobe');
  const contents = cabinet ? items.filter(item => item.homeLayoutId === activeSchemeId
    && item.homeRoomId === cabinet.roomId && item.homeFurnitureId === cabinet.id) : [];
  const selectObject = (next: SpatialSelection) => {
    if (!editMode && next?.kind === 'furniture') {
      const f = currentLayout.furniture.find(row => row.id === next.id);
      if (f?.kind !== 'wardrobe') return;
      if (!schemes.some(row => row.active && row.id === activeSchemeId)) {
        setNotice('请先保存并启用此户型，再查看柜内单品。');
        return;
      }
      setCabinetId(f.id);
    }
    setSelection(next);
  };

  const selectedFurniture = selection?.kind === 'furniture' ? currentLayout.furniture.find((f) => f.id === selection.id) ?? null : null;
  const selectedDevice = selection?.kind === 'device' ? currentLayout.devices.find((d) => d.id === selection.id) ?? null : null;

  const addRoom = () => {
    const id = uid('room');
    const maxX = currentLayout.rooms.length ? Math.max(...currentLayout.rooms.map((r) => r.x + r.width)) : 0;
    commitDraft((prev) => ({
      ...prev,
      rooms: [
        ...prev.rooms,
        {
          id,
          name: `房间 ${prev.rooms.length + 1}`,
          areaId: '',
          x: Number(maxX.toFixed(1)),
          z: 0,
          width: 4.0,
          depth: 3.5,
          wallHeight: 2.8,
          floorMaterial: 'wood',
          floorColor: FLOOR_MATERIAL_PRESETS.wood.defaultColor,
          wallColor: '#f4f1ea',
          openings: [{ id: uid('op'), kind: 'door', wall: 'south', offset: 1.2, width: 0.9, height: 2.1 }],
        },
      ],
    }));
    setSelection({ kind: 'room', id });
  };

  const addFurniture = (kind: FurnitureKind) => {
    const cat = FURNITURE_CATALOG[kind];
    const targetRoom = selectedRoom ?? currentLayout.rooms[0];
    const id = uid('furn');
    commitDraft((prev) => ({
      ...prev,
      furniture: [
        ...prev.furniture,
        {
          id,
          kind,
          label: cat.label,
          roomId: targetRoom?.id ?? '',
          x: targetRoom ? Number((targetRoom.x + targetRoom.width / 2).toFixed(2)) : 2,
          z: targetRoom ? Number((targetRoom.z + targetRoom.depth / 2).toFixed(2)) : 2,
          width: cat.width,
          depth: cat.depth,
          height: cat.height,
          rotation: 0,
          color: cat.color,
        },
      ],
    }));
    setSelection({ kind: 'furniture', id });
  };

  const placeDevice = () => {
    const ent = entitiesById.get(placeEntityId);
    if (!ent) return;
    const targetRoom = selectedRoom
      ?? currentLayout.rooms.find((r) => r.name === ent.room || (ent.areaId && r.areaId === ent.areaId))
      ?? currentLayout.rooms[0];
    const id = uid('dev');
    commitDraft((prev) => ({
      ...prev,
      devices: [
        ...prev.devices,
        {
          id,
          entityId: ent.id,
          label: ent.name,
          roomId: targetRoom?.id ?? '',
          x: targetRoom ? Number((targetRoom.x + targetRoom.width / 2).toFixed(2)) : 2,
          y: ent.domain === 'light' ? 2.65 : ent.domain === 'climate' ? 2.0 : 0.9,
          z: targetRoom ? Number((targetRoom.z + targetRoom.depth / 2).toFixed(2)) : 2,
          rotation: 0,
          style: 'auto',
          color: '#ffffff',
          lightRadius: 4.2,
          lightIntensity: 1.0,
        },
      ],
    }));
    setSelection({ kind: 'device', id });
    setPlaceEntityId('');
  };

  return (
    <section className="spatial-shell" aria-label="2D/3D 空间智控工作区">
      <div className="spatial-toolbar">
        <div className="spatial-toolbar-group">
          <div className="home-view-switch">
            <button type="button" className={mode === '3d' ? 'home-view-btn active' : 'home-view-btn'} onClick={() => onChangeMode('3d')}>3D 户型</button>
            <button type="button" className={mode === '2d' ? 'home-view-btn active' : 'home-view-btn'} onClick={() => onChangeMode('2d')}>2D 平面</button>
          </div>
          {schemes.length > 0 ? (
            <select
              className="select"
              aria-label="选择布局方案"
              value={activeSchemeId ?? ''}
              disabled={editMode}
              onChange={(e) => void switchScheme(e.target.value)}
            >
              {schemes.map((s) => (
                <option key={s.id} value={s.id}>{s.name} (v{s.version})</option>
              ))}
            </select>
          ) : (
            <span className="muted" style={{ fontSize: 12 }}>当前为初始示意布局</span>
          )}
        </div>

        <div className="spatial-toolbar-group">
          {!editMode ? (
            <>
              <button type="button" className={showLights ? 'home-quick-btn active' : 'home-quick-btn'} onClick={() => setShowLights((v) => !v)}>
                光照 {showLights ? '开' : '关'}
              </button>
              <button type="button" className={showLabels ? 'home-quick-btn active' : 'home-quick-btn'} onClick={() => setShowLabels((v) => !v)}>
                标签 {showLabels ? '开' : '关'}
              </button>
              {mode === '3d' ? (
                <button type="button" className={topDown ? 'home-quick-btn active' : 'home-quick-btn'} onClick={() => setTopDown((v) => !v)}>
                  {topDown ? '环绕视角' : '俯视视角'}
                </button>
              ) : null}
              <button type="button" className="home-quick-btn" onClick={exportJson}>导出 JSON</button>
              {isOwner ? (
                <>
                  <button type="button" className="home-quick-btn" onClick={() => fileInputRef.current?.click()}>导入 JSON</button>
                  <button type="button" className="btn small" onClick={enterEdit}>编辑布局</button>
                </>
              ) : null}
            </>
          ) : (
            <>
              <button type="button" className="home-quick-btn" disabled={undoStack.length === 0} onClick={undo}>撤销</button>
              <button type="button" className="home-quick-btn" disabled={redoStack.length === 0} onClick={redo}>重做</button>
              <button type="button" className="home-quick-btn" onClick={regenerateFromHa}>按 HA 重生成</button>
              <button type="button" className="home-quick-btn" disabled={saving} onClick={() => void saveScheme(true)}>另存新方案</button>
              <button type="button" className="btn small" disabled={saving} onClick={() => void saveScheme(false)}>{saving ? '保存中…' : '保存方案'}</button>
              <button type="button" className="btn-ghost small" disabled={saving} onClick={exitEdit}>退出编辑</button>
            </>
          )}
          <input ref={fileInputRef} type="file" accept="application/json" style={{ display: 'none' }} onChange={(e) => void handleImportFile(e)} />
          <input ref={floorplanInputRef} type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }} onChange={(e) => void handleFloorplanUpload(e)} />
        </div>
      </div>

      {editMode ? (
        <div className="spatial-edit-banner">
          <span>
            <strong>布局编辑模式（安全隔离）：</strong>
            拖动房间、家具、设备或更换外观<strong>绝不会触发任何真实设备</strong>；切回 2D 视图可直接拖拽摆位与校准户型图。
          </span>
          <input
            type="text"
            aria-label="方案名称"
            value={schemeName}
            onChange={(e) => setSchemeName(e.target.value)}
            style={{ padding: '4px 8px', borderRadius: 8, border: '1px solid var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-main)', fontSize: 12 }}
          />
        </div>
      ) : null}

      {cabinet && <Modal title={`${currentLayout.rooms.find(r => r.id === cabinet.roomId)?.name ?? ''} · ${cabinet.label}`}
        onClose={() => setCabinetId(null)}>
        <h3>我的单品 · {contents.length} 件</h3>
        {contents.length ? contents.map(item => <p key={item.id}>{item.name} · {item.color} · {item.category}</p>)
          : <p className="muted">这个衣柜里还没有你的单品。</p>}
      </Modal>}
      {notice ? <p className="muted" style={{ margin: '0 4px', fontSize: 12 }}>{notice}</p> : null}

      <div className={`spatial-stage-wrap${editMode ? ' with-inspector' : ''}`}>
        <div className="spatial-canvas-card">
          {mode === '3d' ? (
            <Scene3DView
              layout={currentLayout}
              entitiesById={entitiesById}
              roomEnvsByName={roomEnvsByName}
              editMode={editMode}
              showLights={showLights}
              showLabels={showLabels}
              topDown={topDown}
              focusedRoomId={focusedRoomId}
              selection={selection}
              onSelect={selectObject}
              onFocusRoom={setFocusedRoomId}
              onBrowseDevice={(eid) => setBrowseEntityId(eid)}
              onWebGLUnavailable={() => {
                onChangeMode('2d');
                setNotice('当前环境不支持 WebGL2，已自动切换为 2D 兼容平面视图。');
              }}
            />
          ) : (
            <Floorplan2DView
              layout={currentLayout}
              entitiesById={entitiesById}
              roomEnvsByName={roomEnvsByName}
              editMode={editMode}
              showLights={showLights}
              showLabels={showLabels}
              focusedRoomId={focusedRoomId}
              selection={selection}
              calibrating={calibrating}
              onSelect={selectObject}
              onFocusRoom={setFocusedRoomId}
              onBrowseDevice={(eid) => setBrowseEntityId(eid)}
              onMoveItem={moveItem}
              onCalibrateComplete={(w, d) => {
                commitDraft((prev) => ({
                  ...prev,
                  floorplan: prev.floorplan ? { ...prev.floorplan, widthMeters: w, depthMeters: d } : null,
                }));
                setCalibrating(false);
                setNotice(`标尺校准完成：底图尺寸 ${w}m × ${d}m。`);
              }}
              onCancelCalibrate={() => setCalibrating(false)}
            />
          )}

          {/* Room Focus HUD in Browse Mode */}
          {!editMode ? (
            <div className="spatial-hud-bottom">
              <button
                type="button"
                className={focusedRoomId === null ? 'spatial-hud-chip active' : 'spatial-hud-chip'}
                onClick={() => setFocusedRoomId(null)}
              >
                查看全屋
              </button>
              {currentLayout.rooms.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={focusedRoomId === r.id ? 'spatial-hud-chip active' : 'spatial-hud-chip'}
                  onClick={() => setFocusedRoomId(focusedRoomId === r.id ? null : r.id)}
                >
                  {r.name}
                </button>
              ))}
            </div>
          ) : null}

          {/* In-place Browse Control Popover */}
          {browseEntity ? (
            <SpatialDevicePopover
              entity={browseEntity}
              onClose={() => setBrowseEntityId(null)}
              onOpenDetail={() => {
                const id = browseEntity.id;
                setBrowseEntityId(null);
                onOpenDetail(id);
              }}
              onControl={(action, params) => onControl(browseEntity.id, action, params, browseEntity.name)}
            />
          ) : null}
        </div>

        {/* Edit Mode Right Inspector */}
        {editMode ? (
          <aside className="spatial-inspector" aria-label="布局编辑属性面板">
            <div className="spatial-inspector-tabs">
              {([
                ['floorplan', '户型图'],
                ['rooms', '房间'],
                ['furniture', '家具'],
                ['devices', '设备'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={inspectorTab === key ? 'spatial-inspector-tab active' : 'spatial-inspector-tab'}
                  onClick={() => setInspectorTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="spatial-inspector-body">
              {inspectorTab === 'floorplan' ? (
                <>
                  <button type="button" className="btn small" onClick={() => floorplanInputRef.current?.click()}>
                    上传户型底图（PNG / JPG / WebP）
                  </button>
                  {currentLayout.floorplan ? (
                    <>
                      <div className="spatial-field-grid">
                        <label className="spatial-field">
                          宽（米）
                          <input
                            type="number"
                            step="0.2"
                            value={currentLayout.floorplan.widthMeters}
                            onChange={(e) => commitDraft((p) => ({ ...p, floorplan: p.floorplan ? { ...p.floorplan, widthMeters: Number(e.target.value) || 10 } : null }))}
                          />
                        </label>
                        <label className="spatial-field">
                          深（米）
                          <input
                            type="number"
                            step="0.2"
                            value={currentLayout.floorplan.depthMeters}
                            onChange={(e) => commitDraft((p) => ({ ...p, floorplan: p.floorplan ? { ...p.floorplan, depthMeters: Number(e.target.value) || 8 } : null }))}
                          />
                        </label>
                        <label className="spatial-field">
                          偏移 X
                          <input
                            type="number"
                            step="0.2"
                            value={currentLayout.floorplan.offsetX}
                            onChange={(e) => commitDraft((p) => ({ ...p, floorplan: p.floorplan ? { ...p.floorplan, offsetX: Number(e.target.value) || 0 } : null }))}
                          />
                        </label>
                        <label className="spatial-field">
                          偏移 Z
                          <input
                            type="number"
                            step="0.2"
                            value={currentLayout.floorplan.offsetZ}
                            onChange={(e) => commitDraft((p) => ({ ...p, floorplan: p.floorplan ? { ...p.floorplan, offsetZ: Number(e.target.value) || 0 } : null }))}
                          />
                        </label>
                        <label className="spatial-field wide">
                          底图透明度（{Math.round(currentLayout.floorplan.opacity * 100)}%）
                          <input
                            type="range"
                            min={0.1}
                            max={1}
                            step={0.05}
                            value={currentLayout.floorplan.opacity}
                            onChange={(e) => commitDraft((p) => ({ ...p, floorplan: p.floorplan ? { ...p.floorplan, opacity: Number(e.target.value) } : null }))}
                          />
                        </label>
                      </div>
                      <div className="home-pill-group">
                        <button
                          type="button"
                          className="home-quick-btn"
                          onClick={() => {
                            onChangeMode('2d');
                            setCalibrating(true);
                          }}
                        >
                          两点米制标尺校准
                        </button>
                        <button
                          type="button"
                          className="home-quick-btn"
                          onClick={() => commitDraft((p) => ({ ...p, floorplan: p.floorplan ? { ...p.floorplan, visible: !p.floorplan.visible } : null }))}
                        >
                          {currentLayout.floorplan.visible ? '隐藏底图' : '显示底图'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="muted" style={{ margin: 0 }}>导入户型图后可叠加在 2D/3D 底部做米制校准与房间描绘；无户型图也可直接用房间编辑器搭出户型。</p>
                  )}
                </>
              ) : null}

              {inspectorTab === 'rooms' ? (
                <>
                  <button type="button" className="btn small" onClick={addRoom}>+ 添加房间</button>
                  <div className="spatial-item-list">
                    {currentLayout.rooms.map((r) => (
                      <div
                        key={r.id}
                        className={`spatial-item-row${selection?.kind === 'room' && selection.id === r.id ? ' selected' : ''}`}
                        onClick={() => setSelection({ kind: 'room', id: r.id })}
                      >
                        <span><strong>{r.name}</strong> ({r.width}×{r.depth}m)</span>
                        <button
                          type="button"
                          className="btn-text"
                          style={{ fontSize: 11 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            commitDraft((p) => ({ ...p, rooms: p.rooms.filter((x) => x.id !== r.id) }));
                            if (selection?.id === r.id) setSelection(null);
                          }}
                        >
                          删
                        </button>
                      </div>
                    ))}
                  </div>
                  {selectedRoom ? (
                    <div className="spatial-field-grid" style={{ paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                      <label className="spatial-field wide">
                        房间名称
                        <input
                          value={selectedRoom.name}
                          onChange={(e) => commitDraft((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? { ...r, name: e.target.value } : r)) }))}
                        />
                      </label>
                      <label className="spatial-field wide">
                        关联 HA 区域
                        <select
                          value={selectedRoom.areaId}
                          onChange={(e) => commitDraft((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? { ...r, areaId: e.target.value } : r)) }))}
                        >
                          <option value="">不绑定</option>
                          {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                      </label>
                      <label className="spatial-field">
                        位置 X (m)
                        <input type="number" step="0.2" value={selectedRoom.x} onChange={(e) => commitDraft((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? { ...r, x: Number(e.target.value) || 0 } : r)) }))} />
                      </label>
                      <label className="spatial-field">
                        位置 Z (m)
                        <input type="number" step="0.2" value={selectedRoom.z} onChange={(e) => commitDraft((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? { ...r, z: Number(e.target.value) || 0 } : r)) }))} />
                      </label>
                      <label className="spatial-field">
                        宽度 (m)
                        <input type="number" step="0.2" min="1" value={selectedRoom.width} onChange={(e) => commitDraft((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? { ...r, width: Math.max(1, Number(e.target.value) || 3) } : r)) }))} />
                      </label>
                      <label className="spatial-field">
                        进深 (m)
                        <input type="number" step="0.2" min="1" value={selectedRoom.depth} onChange={(e) => commitDraft((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? { ...r, depth: Math.max(1, Number(e.target.value) || 3) } : r)) }))} />
                      </label>
                      <label className="spatial-field">
                        地板材质
                        <select
                          value={selectedRoom.floorMaterial}
                          onChange={(e) => {
                            const mat = e.target.value as FloorMaterial;
                            commitDraft((p) => ({
                              ...p,
                              rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? { ...r, floorMaterial: mat, floorColor: FLOOR_MATERIAL_PRESETS[mat].defaultColor } : r)),
                            }));
                          }}
                        >
                          {(Object.keys(FLOOR_MATERIAL_PRESETS) as FloorMaterial[]).map((m) => (
                            <option key={m} value={m}>{FLOOR_MATERIAL_PRESETS[m].label}</option>
                          ))}
                        </select>
                      </label>
                      <label className="spatial-field">
                        地板配色
                        <input
                          type="color"
                          value={selectedRoom.floorColor}
                          onChange={(e) => commitDraft((p) => ({ ...p, rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? { ...r, floorColor: e.target.value } : r)) }))}
                        />
                      </label>
                      <div className="spatial-field wide">
                        <span>门窗与通道（{selectedRoom.openings.length}）</span>
                        <div className="home-pill-group" style={{ marginTop: 4 }}>
                          {(['door', 'sliding_door', 'window', 'archway'] as OpeningKind[]).map((ok) => (
                            <button
                              key={ok}
                              type="button"
                              className="home-quick-btn"
                              onClick={() => commitDraft((p) => ({
                                ...p,
                                rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? {
                                  ...r,
                                  openings: [
                                    ...r.openings,
                                    { id: uid('op'), kind: ok, wall: 'south' as WallSide, offset: 0.5, width: OPENING_LABELS[ok].width, height: OPENING_LABELS[ok].height },
                                  ],
                                } : r)),
                              }))}
                            >
                              +{OPENING_LABELS[ok].label}
                            </button>
                          ))}
                        </div>
                        {selectedRoom.openings.map((op) => (
                          <div key={op.id} style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 6 }}>
                            <select
                              value={op.wall}
                              onChange={(e) => commitDraft((p) => ({
                                ...p,
                                rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? {
                                  ...r,
                                  openings: r.openings.map((x) => (x.id === op.id ? { ...x, wall: e.target.value as WallSide } : x)),
                                } : r)),
                              }))}
                            >
                              <option value="north">北墙</option>
                              <option value="south">南墙</option>
                              <option value="west">西墙</option>
                              <option value="east">东墙</option>
                            </select>
                            <span style={{ fontSize: 11 }}>{OPENING_LABELS[op.kind].label}</span>
                            <input
                              type="number"
                              step="0.2"
                              style={{ width: 52 }}
                              title="偏移(m)"
                              value={op.offset}
                              onChange={(e) => commitDraft((p) => ({
                                ...p,
                                rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? {
                                  ...r,
                                  openings: r.openings.map((x) => (x.id === op.id ? { ...x, offset: Math.max(0.1, Number(e.target.value) || 0.1) } : x)),
                                } : r)),
                              }))}
                            />
                            <button
                              type="button"
                              className="btn-text"
                              style={{ fontSize: 11 }}
                              onClick={() => commitDraft((p) => ({
                                ...p,
                                rooms: p.rooms.map((r) => (r.id === selectedRoom.id ? { ...r, openings: r.openings.filter((x) => x.id !== op.id) } : r)),
                              }))}
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}

              {inspectorTab === 'furniture' ? (
                <>
                  <div className="home-pill-group">
                    {(Object.keys(FURNITURE_CATALOG) as FurnitureKind[]).map((k) => (
                      <button key={k} type="button" className="home-quick-btn" onClick={() => addFurniture(k)}>
                        +{FURNITURE_CATALOG[k].label}
                      </button>
                    ))}
                  </div>
                  <div className="spatial-item-list">
                    {currentLayout.furniture.map((f) => (
                      <div
                        key={f.id}
                        className={`spatial-item-row${selection?.kind === 'furniture' && selection.id === f.id ? ' selected' : ''}`}
                        onClick={() => setSelection({ kind: 'furniture', id: f.id })}
                      >
                        <span>{f.label}</span>
                        <button
                          type="button"
                          className="btn-text"
                          style={{ fontSize: 11 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            commitDraft((p) => ({ ...p, furniture: p.furniture.filter((x) => x.id !== f.id) }));
                            if (selection?.id === f.id) setSelection(null);
                          }}
                        >
                          删
                        </button>
                      </div>
                    ))}
                  </div>
                  {selectedFurniture ? (
                    <div className="spatial-field-grid" style={{ paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                      <label className="spatial-field">
                        位置 X (m)
                        <input type="number" step="0.1" value={selectedFurniture.x} onChange={(e) => commitDraft((p) => ({ ...p, furniture: p.furniture.map((f) => (f.id === selectedFurniture.id ? { ...f, x: Number(e.target.value) || 0 } : f)) }))} />
                      </label>
                      <label className="spatial-field">
                        位置 Z (m)
                        <input type="number" step="0.1" value={selectedFurniture.z} onChange={(e) => commitDraft((p) => ({ ...p, furniture: p.furniture.map((f) => (f.id === selectedFurniture.id ? { ...f, z: Number(e.target.value) || 0 } : f)) }))} />
                      </label>
                      <label className="spatial-field">
                        宽 (m)
                        <input type="number" step="0.1" min="0.3" value={selectedFurniture.width} onChange={(e) => commitDraft((p) => ({ ...p, furniture: p.furniture.map((f) => (f.id === selectedFurniture.id ? { ...f, width: Math.max(0.3, Number(e.target.value) || 0.5) } : f)) }))} />
                      </label>
                      <label className="spatial-field">
                        深 (m)
                        <input type="number" step="0.1" min="0.3" value={selectedFurniture.depth} onChange={(e) => commitDraft((p) => ({ ...p, furniture: p.furniture.map((f) => (f.id === selectedFurniture.id ? { ...f, depth: Math.max(0.3, Number(e.target.value) || 0.5) } : f)) }))} />
                      </label>
                      <label className="spatial-field">
                        旋转 (°)
                        <input type="number" step="15" value={selectedFurniture.rotation} onChange={(e) => commitDraft((p) => ({ ...p, furniture: p.furniture.map((f) => (f.id === selectedFurniture.id ? { ...f, rotation: ((Number(e.target.value) || 0) + 360) % 360 } : f)) }))} />
                      </label>
                      <label className="spatial-field">
                        颜色
                        <input type="color" value={selectedFurniture.color} onChange={(e) => commitDraft((p) => ({ ...p, furniture: p.furniture.map((f) => (f.id === selectedFurniture.id ? { ...f, color: e.target.value } : f)) }))} />
                      </label>
                    </div>
                  ) : null}
                </>
              ) : null}

              {inspectorTab === 'devices' ? (
                <>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select
                      style={{ flex: 1, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-main)', fontSize: 12 }}
                      value={placeEntityId}
                      onChange={(e) => setPlaceEntityId(e.target.value)}
                    >
                      <option value="">选择要摆放的设备…</option>
                      {entities.filter((e) => e.visibility !== 'hide').map((e) => (
                        <option key={e.id} value={e.id}>{e.room} · {e.name} ({e.kind})</option>
                      ))}
                    </select>
                    <button type="button" className="btn small" disabled={!placeEntityId} onClick={placeDevice}>摆放</button>
                  </div>
                  <div className="spatial-item-list">
                    {currentLayout.devices.map((d) => {
                      const ent = entitiesById.get(d.entityId);
                      return (
                        <div
                          key={d.id}
                          className={`spatial-item-row${selection?.kind === 'device' && selection.id === d.id ? ' selected' : ''}`}
                          onClick={() => setSelection({ kind: 'device', id: d.id })}
                        >
                          <span>{ent?.name ?? d.label}</span>
                          <button
                            type="button"
                            className="btn-text"
                            style={{ fontSize: 11 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              commitDraft((p) => ({ ...p, devices: p.devices.filter((x) => x.id !== d.id) }));
                              if (selection?.id === d.id) setSelection(null);
                            }}
                          >
                            移出
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  {selectedDevice ? (
                    <div className="spatial-field-grid" style={{ paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                      <label className="spatial-field wide">
                        外观款式
                        <select
                          value={selectedDevice.style}
                          onChange={(e) => commitDraft((p) => ({ ...p, devices: p.devices.map((d) => (d.id === selectedDevice.id ? { ...d, style: e.target.value as DeviceAppearanceStyle } : d)) }))}
                        >
                          {(Object.keys(DEVICE_STYLE_LABELS) as DeviceAppearanceStyle[]).map((st) => (
                            <option key={st} value={st}>{DEVICE_STYLE_LABELS[st]}</option>
                          ))}
                        </select>
                      </label>
                      <label className="spatial-field">
                        X (m)
                        <input type="number" step="0.1" value={selectedDevice.x} onChange={(e) => commitDraft((p) => ({ ...p, devices: p.devices.map((d) => (d.id === selectedDevice.id ? { ...d, x: Number(e.target.value) || 0 } : d)) }))} />
                      </label>
                      <label className="spatial-field">
                        Z (m)
                        <input type="number" step="0.1" value={selectedDevice.z} onChange={(e) => commitDraft((p) => ({ ...p, devices: p.devices.map((d) => (d.id === selectedDevice.id ? { ...d, z: Number(e.target.value) || 0 } : d)) }))} />
                      </label>
                      <label className="spatial-field">
                        安装高度 Y (m)
                        <input type="number" step="0.1" min="0" max="4" value={selectedDevice.y} onChange={(e) => commitDraft((p) => ({ ...p, devices: p.devices.map((d) => (d.id === selectedDevice.id ? { ...d, y: Math.max(0, Number(e.target.value) || 0) } : d)) }))} />
                      </label>
                      <label className="spatial-field">
                        旋转 (°)
                        <input type="number" step="15" value={selectedDevice.rotation} onChange={(e) => commitDraft((p) => ({ ...p, devices: p.devices.map((d) => (d.id === selectedDevice.id ? { ...d, rotation: ((Number(e.target.value) || 0) + 360) % 360 } : d)) }))} />
                      </label>
                      <label className="spatial-field">
                        光斑半径 (m)
                        <input type="number" step="0.3" min="1" max="10" value={selectedDevice.lightRadius} onChange={(e) => commitDraft((p) => ({ ...p, devices: p.devices.map((d) => (d.id === selectedDevice.id ? { ...d, lightRadius: Math.max(1, Number(e.target.value) || 4) } : d)) }))} />
                      </label>
                      <label className="spatial-field">
                        光斑强度
                        <input type="number" step="0.1" min="0.2" max="2" value={selectedDevice.lightIntensity} onChange={(e) => commitDraft((p) => ({ ...p, devices: p.devices.map((d) => (d.id === selectedDevice.id ? { ...d, lightIntensity: Math.max(0.2, Number(e.target.value) || 1) } : d)) }))} />
                      </label>
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>

      {/* Layout JSON Import Summary Modal */}
      {pendingImport ? (
        <Modal title="确认导入户型布局" onClose={() => setPendingImport(null)}>
          <p>即将以可撤销草稿导入布局方案「<strong>{pendingImport.name}</strong>」，不会覆盖当前已保存方案，也不会触发真实设备。</p>
          <ul style={{ paddingLeft: 18 }}>
            <li>房间数：{pendingImport.data.rooms.length}</li>
            <li>家具数：{pendingImport.data.furniture.length}</li>
            <li>设备点位数：{pendingImport.data.devices.length}</li>
            <li>导出时间：{pendingImport.exportedAt}</li>
          </ul>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={() => setPendingImport(null)}>取消</button>
            <button type="button" className="btn" onClick={confirmImport}>建立导入草稿</button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
