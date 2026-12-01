import { useState } from 'react';
import { useStore } from '../store';
import { SCENES, type SceneName } from '../types';
import { Empty, SpendCard } from '../components/ui';

export function HomePage() {
  const store = useStore();
  const [room, setRoom] = useState('全部');
  const roomOptions = [...new Set(store.devices.map((device) => device.room).filter((item) => item && item !== '未分区')), '未分区'];
  const visible = store.devices.filter((device) => room === '全部' || device.room === room);
  const online = store.devices.filter((device) => !device.offline).length;
  const openAlerts = store.alerts.filter((alert) => !alert.handled);
  const abnormal = openAlerts.some((alert) => alert.level === '高') || store.devices.some((device) => device.offline);

  const source = store.source === 'cached' ? '本机缓存 · 等待连接' : store.home.configured ? (store.home.connected ? 'Home Assistant 已连接' : 'Home Assistant 未连接 · 上次同步状态') : store.devices.length || store.demoMode ? '演示设备' : '尚未配置 Home Assistant';
  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="display" style={{ fontSize: 32 }}>家居</h1>
          <p className="muted">{source} · {online} 台在线 · {store.devices.length - online} 台离线{store.activeScene ? ` · 当前场景 ${store.activeScene}` : ''}</p>
        </div>
        <div className="row-actions">
          <button type="button" className="btn-ghost" onClick={() => { void store.syncHome(); }}>同步设备</button>
          <span className="muted"><i className={abnormal ? 'dot warn' : 'dot'} />{abnormal ? '有设备需要看一眼' : (store.devices.length ? '没有设备提醒' : '暂无设备')}</span>
        </div>
      </header>
      {store.devices.length === 0 && !store.home.sceneCatalog.length ? (
        <div className="stack">
          <div className="card">
            <Empty title="还没有绑定设备" desc={store.home.connected ? 'Home Assistant 里没有可显示的灯、空调、窗帘或电视。' : '请在设置中保存家居连接并同步设备。'} action={store.home.configured || !store.demoMode ? undefined : <button type="button" className="btn" onClick={store.bindSampleDevices}>绑定演示设备</button>} />
          </div>
          <SpendCard tag="住" label="本月住家支出" />
        </div>
      ) : (
        <>
          <section className="card" style={{ marginBottom: 14 }}>
            <h2>场景</h2>
            <div className="scene-row" style={{ marginTop: 10 }}>
              {SCENES.map((scene) => (
                <div key={scene} className="scene-bind">
                  <button type="button" data-testid={`scene-${scene}`} className={store.activeScene === scene ? 'pill active' : 'pill'} onClick={() => store.applyScene(scene as SceneName)}>{scene}</button>
                  {store.home.connected ? (
                    <select
                      className="select"
                      aria-label={`${scene}的绑定`}
                      value={store.home.sceneBindings[scene] ?? 'devices'}
                      onChange={(event) => store.bindScene(scene, event.target.value)}
                    >
                      <option value="devices">按设备动作</option>
                      {store.home.sceneCatalog.map((item) => (
                        <option key={item.id} value={item.id}>{item.name}</option>
                      ))}
                    </select>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
          <div className="pills">
            <button type="button" className={room === '全部' ? 'pill active' : 'pill'} onClick={() => setRoom('全部')}>全部</button>
            {roomOptions.map((item) => (
              <button type="button" key={item} data-testid={`room-${item}`} className={room === item ? 'pill active' : 'pill'} onClick={() => setRoom(item)}>{item}</button>
            ))}
          </div>
          {visible.length === 0 ? (
            <div className="card"><Empty title="这个房间没有设备" desc="换一个房间，或者绑定演示设备。" /></div>
          ) : (
            <div className="device-grid" style={{ marginBottom: 14 }}>
              {visible.map((device) => (
                <article className={`card device${device.on ? '' : ' off'}${device.offline ? ' offline' : ''}`} key={device.id}>
                  <header>
                    <div>
                      <h3>{device.name}</h3>
                      <p className="muted">{device.room}</p>
                    </div>
                    <button type="button" role="switch" aria-checked={device.on} className={device.on ? 'switch on' : 'switch'} disabled={device.offline} aria-label={device.name} onClick={() => store.toggleDevice(device.id)}>
                      <i />
                    </button>
                  </header>
                  <p className={device.offline ? 'status bad' : 'status'}>{device.offline ? '离线 · 保留最后状态' : device.on ? '开启' : '关闭'}</p>
                  {device.paramLabel ? <p>{device.paramLabel} {device.paramValue}</p> : <p className="muted">没有额外参数</p>}
                </article>
              ))}
            </div>
          )}
          <div className="layout-2">
            <article className="card">
              <h2>异常与提醒</h2>
              {openAlerts.length === 0 ? <p className="muted" style={{ marginTop: 8 }}>现在没有待处理的提醒。</p> : openAlerts.map((alert) => (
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
    </>
  );
}
