import { useSearchParams } from 'react-router-dom';
import { lazy, Suspense, useMemo, useState } from 'react';
import { computeRoomEnvironments, isControllableDomain } from '../../../shared/home';
import { useAuth } from '../auth';
import { ControlLogModal } from '../components/home/ControlLogModal';
import { DeviceCard } from '../components/home/DeviceCard';
import { DeviceDetailDrawer } from '../components/home/DeviceDetailDrawer';
import { EntityManagerModal } from '../components/home/EntityManagerModal';
import { Empty, SpendCard } from '../components/ui';
import { useStore } from '../store';
import { HOME_CATEGORY_TABS, SCENES, type HomeCategoryTab, type HomeEntityView, type SceneName } from '../types';
import './home.css';

const HomeSpatialWorkspace = lazy(() =>
  import('../components/home3d/HomeSpatialWorkspace').then((m) => ({ default: m.HomeSpatialWorkspace })),
);

function fallbackEntityFromDevice(device: ReturnType<typeof useStore>['devices'][number]): HomeEntityView {
  const kindToDomain: Record<string, { domain: string; category: HomeCategoryTab }> = {
    灯: { domain: 'light', category: '灯光' },
    空调: { domain: 'climate', category: '气候' },
    窗帘: { domain: 'cover', category: '窗帘' },
    电视: { domain: 'media_player', category: '影音' },
    门锁: { domain: 'lock', category: '门锁安防' },
    传感器: { domain: 'sensor', category: '传感器' },
  };
  const info = kindToDomain[device.kind] ?? { domain: 'switch', category: '插座开关' as HomeCategoryTab };
  return {
    id: device.id,
    name: device.name,
    originalName: device.name,
    room: device.room || '未分区',
    areaId: '',
    floorName: '',
    kind: device.kind,
    category: info.category,
    domain: info.domain,
    state: device.offline ? 'unavailable' : device.on ? 'on' : 'off',
    displayState: device.offline ? '离线' : device.on ? (device.paramValue ? `开启 · ${device.paramValue}` : '开启') : '关闭',
    on: device.on,
    unknown: false,
    offline: Boolean(device.offline),
    paramLabel: device.paramLabel,
    paramValue: device.paramValue,
    haDeviceId: '',
    haDeviceName: '',
    manufacturer: '',
    model: '',
    deviceClass: '',
    unit: '',
    entityCategory: '',
    haDisabled: false,
    haHidden: false,
    isPrimary: true,
    pinned: false,
    visibility: 'auto',
    safetyLevel: 'auto',
    effectiveSafety: info.domain === 'lock' ? 'L3' : 'L1',
    voiceAliases: [],
    attributes: {},
    capabilities: { supportsOnOff: true },
    lastChanged: '',
    lastConfirmedAt: '',
    source: 'demo',
  };
}

export function HomePage() {
  const store = useStore();
  const [focus] = useSearchParams();
  const auth = useAuth();
  const isOwner = auth.session.demo || auth.session.member?.isOwner !== false;

  const [room, setRoom] = useState('全部');
  const [category, setCategory] = useState<HomeCategoryTab>('全部');
  const [query, setQuery] = useState('');
  const [onlyOn, setOnlyOn] = useState(false);
  const [onlyOffline, setOnlyOffline] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showManager, setShowManager] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showAllScenes, setShowAllScenes] = useState(false);
  const [viewMode, setViewMode] = useState<'cards' | '3d' | '2d'>('3d');

  const allEntities = useMemo<HomeEntityView[]>(() => {
    if (store.home.entities && store.home.entities.length > 0) return store.home.entities;
    return store.devices.map(fallbackEntityFromDevice);
  }, [store.home.entities, store.devices]);

  const haSceneAndScripts = useMemo(
    () => allEntities.filter((e) => (e.domain === 'scene' || e.domain === 'script') && e.visibility !== 'hide'),
    [allEntities],
  );
  const haAutomations = useMemo(
    () => allEntities.filter((e) => e.domain === 'automation' && e.visibility !== 'hide'),
    [allEntities],
  );

  const areas = useMemo(() => store.home.areas ?? [], [store.home.areas]);
  const roomEnvs = useMemo(() => computeRoomEnvironments(allEntities, areas), [allEntities, areas]);

  // Companion map by haDeviceId for showing power/PM2.5/filter/battery inside DeviceCard & Drawer
  const siblingsByDevice = useMemo(() => {
    const map = new Map<string, HomeEntityView[]>();
    for (const entity of allEntities) {
      if (!entity.haDeviceId) continue;
      const list = map.get(entity.haDeviceId) ?? [];
      list.push(entity);
      map.set(entity.haDeviceId, list);
    }
    return map;
  }, [allEntities]);

  const visibleCatalog = useMemo(() => {
    return allEntities.filter((e) => {
      if (e.visibility === 'hide') return false;
      if (e.visibility === 'show') return true;
      if (e.haDisabled || e.haHidden) return false;
      if (category === '传感器' || category === '场景脚本' || category === '自动化') return true;
      return e.isPrimary && isControllableDomain(e.domain);
    });
  }, [allEntities, category]);

  const pinnedEntities = useMemo(
    () => allEntities.filter((e) => e.pinned && e.visibility !== 'hide'),
    [allEntities],
  );

  const roomOptions = useMemo(() => {
    const ordered = areas.map((a) => a.name);
    const fromEntities = allEntities.map((e) => e.room).filter((r) => r && r !== '未分区');
    const merged = [...new Set([...ordered, ...fromEntities])];
    if (allEntities.some((e) => !e.room || e.room === '未分区')) merged.push('未分区');
    return merged;
  }, [areas, allEntities]);

  const filteredEntities = useMemo(() => {
    const q = query.trim().toLowerCase();
    return visibleCatalog.filter((entity) => {
      if (room !== '全部' && entity.room !== room) return false;
      if (category !== '全部' && entity.category !== category) return false;
      if (onlyOn && (!entity.on || entity.offline)) return false;
      if (onlyOffline && !entity.offline) return false;
      if (q) {
        const hit = entity.name.toLowerCase().includes(q)
          || entity.id.toLowerCase().includes(q)
          || entity.room.toLowerCase().includes(q)
          || entity.kind.toLowerCase().includes(q)
          || entity.voiceAliases.some((a) => a.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [visibleCatalog, room, category, onlyOn, onlyOffline, query]);

  const controllablePrimary = useMemo(
    () => allEntities.filter((e) => isControllableDomain(e.domain) && e.isPrimary && e.visibility !== 'hide' && !e.haDisabled && !e.haHidden),
    [allEntities],
  );
  const onlineCount = controllablePrimary.filter((d) => !d.offline).length;
  const activeCount = controllablePrimary.filter((d) => d.on && !d.offline).length;
  const onLights = controllablePrimary.filter((d) => d.domain === 'light' && d.on && !d.offline);
  const openAlerts = store.alerts.filter((alert) => !alert.handled);
  const abnormal = openAlerts.some((alert) => alert.level === '高') || controllablePrimary.some((d) => d.offline);

  const selectedEntity = selectedId ? allEntities.find((e) => e.id === selectedId) ?? null : null;
  const selectedSiblings = selectedEntity?.haDeviceId
    ? (siblingsByDevice.get(selectedEntity.haDeviceId) ?? []).filter((e) => e.id !== selectedEntity.id)
    : [];

  const connectionBadge = store.source === 'cached'
    ? { label: '本机缓存 · 等待连接', cls: 'warn' }
    : !store.home.configured
      ? { label: allEntities.length || store.demoMode ? '演示模式' : '未配置 HA', cls: '' }
      : store.home.realtimeConnected
        ? { label: 'HA 实时在线 (WS)', cls: 'live' }
        : store.home.connected
          ? { label: 'HA 已连接', cls: 'live' }
          : { label: 'HA 已断开 · 保留上次状态', cls: 'warn' };

  const syncedTimeLabel = store.home.syncedAt
    ? new Date(store.home.syncedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '';

  const bindableTargets = [
    ...store.home.sceneCatalog.map((s) => ({ id: s.id, label: `场景 · ${s.name}` })),
    ...(store.home.scriptCatalog ?? []).map((s) => ({ id: s.id, label: `脚本 · ${s.name}` })),
  ];

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="display" style={{ fontSize: 32 }}>家居</h1>
          <p className="muted">
            {onlineCount} 台在线 · {activeCount} 台开启中 · {controllablePrimary.length - onlineCount} 台离线
            {store.activeScene ? ` · 当前场景 ${store.activeScene}` : ''}
          </p>
        </div>
        <div className="row-actions">
          <div className="home-view-switch" role="tablist" aria-label="家居视图切换">
            <button type="button" role="tab" aria-selected={viewMode === '3d'} className={viewMode === '3d' ? 'home-view-btn active' : 'home-view-btn'} onClick={() => setViewMode('3d')}>3D 空间</button>
            <button type="button" role="tab" aria-selected={viewMode === '2d'} className={viewMode === '2d' ? 'home-view-btn active' : 'home-view-btn'} onClick={() => setViewMode('2d')}>2D 平面</button>
            <button type="button" role="tab" aria-selected={viewMode === 'cards'} className={viewMode === 'cards' ? 'home-view-btn active' : 'home-view-btn'} onClick={() => setViewMode('cards')}>设备卡片</button>
          </div>
          <button type="button" className="btn-ghost" onClick={() => { void store.syncHome(); }}>同步设备</button>
          {isOwner && store.source === 'api' ? (
            <button type="button" className="btn-ghost" onClick={() => setShowManager(true)}>实体管理</button>
          ) : null}
          {store.source === 'api' ? (
            <button type="button" className="btn-ghost" onClick={() => setShowLogs(true)}>操作记录</button>
          ) : null}
        </div>
      </header>

      <div className="home-status-bar">
        <div className="home-status-meta">
          <span className={`home-status-pill ${connectionBadge.cls}`}>
            <i className={abnormal ? 'dot warn' : 'dot'} />
            {connectionBadge.label}
          </span>
          {syncedTimeLabel ? <span>最近同步 {syncedTimeLabel}</span> : null}
          {store.home.lastError ? <span style={{ color: 'var(--danger)' }}>{store.home.lastError}</span> : null}
        </div>
        <div className="home-quick-row">
          {onLights.length > 0 ? (
            <button
              type="button"
              className="home-quick-btn"
              onClick={() => void store.controlBatch(
                `一键关闭 ${onLights.length} 盏已开灯具`,
                onLights.map((light) => ({ entityId: light.id, action: 'turn_off' })),
              )}
            >
              一键关灯（{onLights.length}）
            </button>
          ) : null}
          <span className="muted" style={{ fontSize: 12 }}>
            {abnormal ? '有设备或安全提醒待看' : (allEntities.length ? '全屋状态正常' : '暂无设备')}
          </span>
        </div>
      </div>

      {allEntities.length === 0 && !store.home.sceneCatalog.length ? (
        <div className="stack">
          <div className="card">
            <Empty
              title="还没有绑定设备"
              desc={store.home.connected ? 'Home Assistant 里还没有可同步的设备实体。' : '请在设置中保存 Home Assistant 地址与令牌并同步设备。'}
              action={store.home.configured || !store.demoMode ? undefined : (
                <button type="button" className="btn" onClick={store.bindSampleDevices}>绑定演示设备</button>
              )}
            />
          </div>
          <SpendCard tag="住" label="本月住家支出" />
        </div>
      ) : (
        <>
          {viewMode !== 'cards' ? (
            <Suspense fallback={<div className="card" style={{ marginBottom: 14, padding: 24 }}>正在加载 2D/3D 空间视图…</div>}>
              <HomeSpatialWorkspace
                focus={focus}
                items={store.items}
                mode={viewMode}
                onChangeMode={(next) => setViewMode(next)}
                entities={allEntities}
                areas={areas}
                roomEnvs={roomEnvs}
                isOwner={isOwner}
                apiOnline={store.source === 'api'}
                onControl={(id, action, params, label) => store.controlEntity(id, action, params, label)}
                onOpenDetail={(id) => setSelectedId(id)}
              />
            </Suspense>
          ) : null}

          {/* Room Environment Summary Bar */}
          {roomEnvs.length > 0 ? (
            <div className="home-env-strip" aria-label="房间环境摘要">
              <button
                type="button"
                className={`home-env-card${room === '全部' ? ' active' : ''}`}
                onClick={() => setRoom('全部')}
              >
                <div className="home-env-head">
                  <strong>全屋总览</strong>
                  <span className="muted" style={{ fontSize: 12 }}>{activeCount}/{controllablePrimary.length}</span>
                </div>
                <div className="home-env-metrics">
                  <span className="home-env-chip">{roomEnvs.length} 个空间</span>
                  {openAlerts.length > 0 ? <span className="home-env-chip danger">{openAlerts.length} 条提醒</span> : null}
                </div>
              </button>
              {roomEnvs.map((env) => (
                <button
                  type="button"
                  key={env.room}
                  className={`home-env-card${room === env.room ? ' active' : ''}${env.hasAlert ? ' alert' : ''}`}
                  onClick={() => setRoom(room === env.room ? '全部' : env.room)}
                >
                  <div className="home-env-head">
                    <strong>{env.room}</strong>
                    <span className="muted" style={{ fontSize: 12 }}>{env.activeDevices}/{env.totalDevices} 开</span>
                  </div>
                  <div className="home-env-metrics">
                    {env.temperature !== undefined ? <span className="home-env-chip">{env.temperature}°C</span> : null}
                    {env.humidity !== undefined ? <span className="home-env-chip">{env.humidity}%</span> : null}
                    {env.pm25 !== undefined ? <span className="home-env-chip">PM2.5 {env.pm25}</span> : null}
                    {env.occupied === true ? <span className="home-env-chip occ">有人</span> : null}
                    {env.openDoors > 0 ? <span className="home-env-chip danger">{env.openDoors} 门窗开</span> : null}
                    {env.hasAlert ? <span className="home-env-chip danger">安防告警</span> : null}
                  </div>
                </button>
              ))}
            </div>
          ) : null}

          {/* Pinned Favorites Strip */}
          {pinnedEntities.length > 0 ? (
            <section style={{ marginBottom: 14 }}>
              <div className="home-section-head">
                <h2>置顶常用（{pinnedEntities.length}）</h2>
              </div>
              <div className="home-device-grid">
                {pinnedEntities.map((entity) => (
                  <DeviceCard
                    key={`pin-${entity.id}`}
                    entity={entity}
                    companions={entity.haDeviceId ? (siblingsByDevice.get(entity.haDeviceId) ?? []).filter((s) => s.id !== entity.id) : []}
                    onControl={(action, params) => store.controlEntity(entity.id, action, params, entity.name)}
                    onOpenDetail={() => setSelectedId(entity.id)}
                    onToggleAutomation={(on) => store.toggleAutomation(entity.id, on)}
                    onTriggerScript={() => store.triggerScript(entity.id, entity.name)}
                    onTriggerAutomation={() => store.triggerAutomation(entity.id, entity.name)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {/* 4 Main Life Scenes + Synced HA Scenes/Scripts */}
          <section className="card" style={{ marginBottom: 14 }}>
            <div className="home-section-head">
              <h2>生活场景与脚本</h2>
              <div className="home-quick-row">
                {haSceneAndScripts.length > 0 ? (
                  <button type="button" className="home-quick-btn" onClick={() => setShowAllScenes((v) => !v)}>
                    {showAllScenes ? '收起 HA 场景/脚本' : `全部 HA 场景/脚本（${haSceneAndScripts.length}）`}
                  </button>
                ) : null}
                {haAutomations.length > 0 ? (
                  <button
                    type="button"
                    className={category === '自动化' ? 'pill active' : 'home-quick-btn'}
                    onClick={() => setCategory(category === '自动化' ? '全部' : '自动化')}
                  >
                    自动化（{haAutomations.filter((a) => a.on).length}/{haAutomations.length}）
                  </button>
                ) : null}
              </div>
            </div>
            <div className="scene-row" style={{ marginTop: 10 }}>
              {SCENES.map((scene) => (
                <div key={scene} className="scene-bind">
                  <button
                    type="button"
                    data-testid={`scene-${scene}`}
                    className={store.activeScene === scene ? 'pill active' : 'pill'}
                    onClick={() => store.applyScene(scene as SceneName)}
                  >
                    {scene}
                  </button>
                  {store.home.connected ? (
                    <select
                      className="select"
                      aria-label={`${scene}的绑定`}
                      value={store.home.sceneBindings[scene] ?? 'devices'}
                      onChange={(event) => store.bindScene(scene, event.target.value)}
                    >
                      <option value="devices">按设备动作</option>
                      {bindableTargets.map((item) => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  ) : null}
                </div>
              ))}
            </div>
            {showAllScenes && haSceneAndScripts.length > 0 ? (
              <div className="home-pill-group" style={{ marginTop: 12, paddingTop: 10, borderTop: '1px dashed var(--border-subtle)' }}>
                {haSceneAndScripts.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="home-quick-btn"
                    onClick={() => (
                      item.domain === 'script'
                        ? void store.triggerScript(item.id, item.name)
                        : void store.controlEntity(item.id, 'turn_on', {}, item.name)
                    )}
                  >
                    {item.domain === 'script' ? '脚本' : '场景'} · {item.name}
                  </button>
                ))}
              </div>
            ) : null}
          </section>

          {/* Room Pills */}
          <div className="pills">
            <button type="button" className={room === '全部' ? 'pill active' : 'pill'} onClick={() => setRoom('全部')}>全部</button>
            {roomOptions.map((item) => (
              <button
                type="button"
                key={item}
                data-testid={`room-${item}`}
                className={room === item ? 'pill active' : 'pill'}
                onClick={() => setRoom(item)}
              >
                {item}
              </button>
            ))}
          </div>

          {/* Category Tabs */}
          <div className="home-cat-tabs" role="tablist" aria-label="设备类型筛选">
            {HOME_CATEGORY_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={category === tab}
                className={category === tab ? 'pill active' : 'pill'}
                onClick={() => setCategory(tab)}
              >
                {tab}
              </button>
            ))}
          </div>

          {/* Search + Status Quick Filters */}
          <div className="home-toolbar">
            <div className="home-search-group">
              <input
                type="search"
                className="home-search-input"
                placeholder="搜索设备名、房间、别名…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button
                type="button"
                className={onlyOn ? 'pill active' : 'pill'}
                onClick={() => setOnlyOn((v) => !v)}
              >
                仅看开启
              </button>
              <button
                type="button"
                className={onlyOffline ? 'pill active' : 'pill'}
                onClick={() => setOnlyOffline((v) => !v)}
              >
                仅看离线
              </button>
            </div>
            <span className="muted" style={{ fontSize: 12 }}>当前显示 {filteredEntities.length} 项</span>
          </div>

          {filteredEntities.length === 0 ? (
            <div className="card" style={{ marginBottom: 14 }}>
              <Empty title="当前筛选条件下没有设备" desc="可切换房间/分类，或在「实体管理」中检查隐藏项。" />
            </div>
          ) : (
            <div className="home-device-grid">
              {filteredEntities.map((entity) => (
                <DeviceCard
                  key={entity.id}
                  entity={entity}
                  companions={entity.haDeviceId ? (siblingsByDevice.get(entity.haDeviceId) ?? []).filter((s) => s.id !== entity.id) : []}
                  onControl={(action, params) => store.controlEntity(entity.id, action, params, entity.name)}
                  onOpenDetail={() => setSelectedId(entity.id)}
                  onToggleAutomation={(on) => store.toggleAutomation(entity.id, on)}
                  onTriggerScript={() => store.triggerScript(entity.id, entity.name)}
                  onTriggerAutomation={() => store.triggerAutomation(entity.id, entity.name)}
                />
              ))}
            </div>
          )}

          <div className="layout-2">
            <article className="card">
              <h2>异常与提醒</h2>
              {openAlerts.length === 0 ? (
                <p className="muted" style={{ marginTop: 8 }}>现在没有待处理的提醒。</p>
              ) : openAlerts.map((alert) => (
                <div className="alert" key={alert.id}>
                  <div>
                    <span className={`level ${alert.level}`}>{alert.level}</span>
                    <strong>{alert.title}</strong>
                    <p className="muted">{alert.detail}</p>
                  </div>
                  <button type="button" className="btn-ghost small" onClick={() => store.handleAlert(alert.id)}>知道了</button>
                </div>
              ))}
            </article>
            <SpendCard tag="住" label="本月住家支出" />
          </div>
        </>
      )}

      {selectedEntity ? (
        <DeviceDetailDrawer
          entity={selectedEntity}
          siblings={selectedSiblings}
          onClose={() => setSelectedId(null)}
          onControl={(id, action, params, label) => store.controlEntity(id, action, params, label)}
          onUpdatePreference={(id, patch) => store.updateHomePreference(id, patch)}
        />
      ) : null}

      {showManager ? (
        <EntityManagerModal
          onClose={() => setShowManager(false)}
          fetchCatalog={store.fetchHomeCatalog}
          onSavePreference={store.updateHomePreference}
        />
      ) : null}

      {showLogs ? (
        <ControlLogModal
          onClose={() => setShowLogs(false)}
          fetchLogs={store.fetchHomeLogs}
        />
      ) : null}
    </>
  );
}
