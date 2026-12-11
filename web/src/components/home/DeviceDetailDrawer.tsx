import { useState } from 'react';
import { translateHvacMode } from '../../../../shared/home';
import type { HomeEntityView, PreferenceSafety } from '../../types';

interface DeviceDetailDrawerProps {
  entity: HomeEntityView;
  siblings: HomeEntityView[];
  onClose: () => void;
  onControl: (entityId: string, action: string, params?: Record<string, unknown>, label?: string) => Promise<{ ok: boolean; outcome?: string }>;
  onUpdatePreference: (
    entityId: string,
    patch: Partial<{ pinned: boolean; safetyLevel: PreferenceSafety }>,
  ) => Promise<boolean>;
}

const RGB_PRESETS: { label: string; rgb: [number, number, number]; hex: string }[] = [
  { label: '暖白', rgb: [255, 224, 178], hex: '#ffe0b2' },
  { label: '日光', rgb: [255, 250, 240], hex: '#fffaf0' },
  { label: '柔粉', rgb: [255, 168, 198], hex: '#ffa8c6' },
  { label: '琥珀', rgb: [255, 179, 71], hex: '#ffb347' },
  { label: '薄荷', rgb: [128, 226, 189], hex: '#80e2bd' },
  { label: '冰蓝', rgb: [120, 188, 255], hex: '#78bcff' },
];

function TargetReadbackSlider({
  label,
  unit,
  min,
  max,
  step = 1,
  readbackValue,
  disabled,
  onCommit,
}: {
  label: string;
  unit: string;
  min: number;
  max: number;
  step?: number;
  readbackValue: number | null;
  disabled: boolean;
  onCommit: (next: number) => Promise<void>;
}) {
  const [draftState, setDraftState] = useState<{ base: number | null; value: number } | null>(null);
  const [sending, setSending] = useState(false);

  const draft = draftState && draftState.base === readbackValue ? draftState.value : null;
  const displayed = draft ?? readbackValue ?? min;
  const hasDiff = draft !== null && (readbackValue === null || Math.abs(draft - readbackValue) >= step / 2);

  const commit = async () => {
    if (draft === null || disabled || sending) return;
    setSending(true);
    try {
      await onCommit(draft);
      setDraftState(null);
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      <div className="home-slider-head">
        <span>{label}</span>
        <span className="home-slider-values">
          <span className="home-val-readback">
            HA 回读：{readbackValue !== null ? `${readbackValue}${unit}` : '未知'}
          </span>
          {hasDiff || sending ? (
            <span className="home-val-target">
              {sending ? `发送中 ${displayed}${unit}` : `拟设 ${displayed}${unit}`}
            </span>
          ) : null}
        </span>
      </div>
      <input
        type="range"
        className="home-range"
        min={min}
        max={max}
        step={step}
        value={displayed}
        disabled={disabled || sending}
        onChange={(e) => setDraftState({ base: readbackValue, value: Number(e.target.value) })}
        onMouseUp={() => void commit()}
        onTouchEnd={() => void commit()}
        onKeyUp={() => void commit()}
      />
    </div>
  );
}

export function DeviceDetailDrawer({
  entity,
  siblings,
  onClose,
  onControl,
  onUpdatePreference,
}: DeviceDetailDrawerProps) {
  const [busy, setBusy] = useState(false);
  const attrs = entity.attributes;
  const caps = entity.capabilities;

  const exec = async (action: string, params?: Record<string, unknown>) => {
    setBusy(true);
    try {
      await onControl(entity.id, action, params, entity.name);
    } finally {
      setBusy(false);
    }
  };

  const brightnessPct = typeof attrs.brightness === 'number' ? Math.round((attrs.brightness / 255) * 100) : null;
  const colorTempK = typeof attrs.color_temp_kelvin === 'number' ? Math.round(attrs.color_temp_kelvin) : null;
  const climateTargetTemp = typeof attrs.temperature === 'number' ? attrs.temperature : null;
  const coverPos = typeof attrs.current_position === 'number' ? Math.round(attrs.current_position) : null;
  const coverTilt = typeof attrs.current_tilt_position === 'number' ? Math.round(attrs.current_tilt_position) : null;
  const fanPct = typeof attrs.percentage === 'number' ? Math.round(attrs.percentage) : null;
  const humTarget = typeof attrs.humidity === 'number' ? Math.round(attrs.humidity) : null;
  const volPct = typeof attrs.volume_level === 'number' ? Math.round(attrs.volume_level * 100) : null;
  const numVal = Number.isFinite(Number(entity.state)) ? Number(entity.state) : null;
  const disabled = entity.offline || busy;

  const confirmedTime = entity.lastConfirmedAt
    ? new Date(entity.lastConfirmedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '未确认';

  return (
    <div className="home-drawer-backdrop" role="dialog" aria-modal="true" aria-label={entity.name} onClick={onClose}>
      <aside className="home-drawer" onClick={(e) => e.stopPropagation()}>
        <header className="home-drawer-head">
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>{entity.name}</h2>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
              {entity.room} · {entity.kind} · {entity.id}
            </p>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
              状态：{entity.offline ? '离线' : entity.displayState} · 最近确认 {confirmedTime}
            </p>
          </div>
          <button type="button" className="btn-ghost small" onClick={onClose}>关闭</button>
        </header>

        <div className="home-drawer-body">
          {/* Primary Power / Domain Controls */}
          {entity.domain === 'light' ? (
            <section className="home-drawer-section">
              <h4>灯光控制</h4>
              <div className="home-pill-group">
                <button type="button" className={entity.on ? 'pill active' : 'pill'} disabled={disabled} onClick={() => void exec('turn_on')}>开启</button>
                <button type="button" className={!entity.on ? 'pill active' : 'pill'} disabled={disabled} onClick={() => void exec('turn_off')}>关闭</button>
              </div>
              {caps.brightness ? (
                <TargetReadbackSlider
                  label="亮度"
                  unit="%"
                  min={1}
                  max={100}
                  readbackValue={brightnessPct}
                  disabled={disabled}
                  onCommit={(val) => exec('set_brightness', { brightness_pct: val })}
                />
              ) : null}
              {caps.colorTemp ? (
                <TargetReadbackSlider
                  label="色温"
                  unit="K"
                  min={caps.minColorTempKelvin ?? 2700}
                  max={caps.maxColorTempKelvin ?? 6500}
                  step={100}
                  readbackValue={colorTempK}
                  disabled={disabled}
                  onCommit={(val) => exec('set_color_temp', { color_temp_kelvin: val })}
                />
              ) : null}
              {caps.rgb ? (
                <div>
                  <span className="muted" style={{ fontSize: 12 }}>色彩快捷预设</span>
                  <div className="home-rgb-row" style={{ marginTop: 6 }}>
                    {RGB_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className="home-swatch"
                        style={{ background: preset.hex }}
                        title={preset.label}
                        disabled={disabled}
                        onClick={() => void exec('set_rgb', { rgb_color: preset.rgb })}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
              {caps.effects && caps.effects.length > 0 ? (
                <div className="home-pill-group">
                  {caps.effects.map((eff) => (
                    <button
                      key={eff}
                      type="button"
                      className={attrs.effect === eff ? 'pill active' : 'pill'}
                      disabled={disabled}
                      onClick={() => void exec('set_effect', { effect: eff })}
                    >
                      {eff}
                    </button>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          {entity.domain === 'climate' ? (
            <section className="home-drawer-section">
              <h4>空调 / 温控</h4>
              <TargetReadbackSlider
                label="目标温度"
                unit="°C"
                min={caps.minTemp ?? 16}
                max={caps.maxTemp ?? 30}
                step={caps.tempStep ?? 1}
                readbackValue={climateTargetTemp}
                disabled={disabled}
                onCommit={(val) => exec('set_temperature', { temperature: val })}
              />
              {caps.hvacModes && caps.hvacModes.length > 0 ? (
                <div>
                  <span className="muted" style={{ fontSize: 12 }}>运行模式</span>
                  <div className="home-pill-group" style={{ marginTop: 6 }}>
                    {caps.hvacModes.map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={entity.state === mode ? 'pill active' : 'pill'}
                        disabled={disabled}
                        onClick={() => void exec('set_hvac_mode', { hvac_mode: mode })}
                      >
                        {translateHvacMode(mode)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {caps.fanModes && caps.fanModes.length > 0 ? (
                <div>
                  <span className="muted" style={{ fontSize: 12 }}>风速</span>
                  <div className="home-pill-group" style={{ marginTop: 6 }}>
                    {caps.fanModes.map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={attrs.fan_mode === mode ? 'pill active' : 'pill'}
                        disabled={disabled}
                        onClick={() => void exec('set_fan_mode', { fan_mode: mode })}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {caps.swingModes && caps.swingModes.length > 0 ? (
                <div>
                  <span className="muted" style={{ fontSize: 12 }}>扫风</span>
                  <div className="home-pill-group" style={{ marginTop: 6 }}>
                    {caps.swingModes.map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={attrs.swing_mode === mode ? 'pill active' : 'pill'}
                        disabled={disabled}
                        onClick={() => void exec('set_swing_mode', { swing_mode: mode })}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {entity.domain === 'cover' ? (
            <section className="home-drawer-section">
              <h4>窗帘控制</h4>
              <div className="home-pill-group">
                <button type="button" className="pill" disabled={disabled} onClick={() => void exec('open_cover')}>全开</button>
                <button type="button" className="pill" disabled={disabled} onClick={() => void exec('stop_cover')}>停止</button>
                <button type="button" className="pill" disabled={disabled} onClick={() => void exec('close_cover')}>全关</button>
              </div>
              {caps.coverPosition ? (
                <>
                  <div className="home-pill-group">
                    {[25, 50, 75].map((pct) => (
                      <button key={pct} type="button" className="home-quick-btn" disabled={disabled} onClick={() => void exec('set_cover_position', { position: pct })}>
                        快捷 {pct}%
                      </button>
                    ))}
                  </div>
                  <TargetReadbackSlider
                    label="开合位置"
                    unit="%"
                    min={0}
                    max={100}
                    readbackValue={coverPos}
                    disabled={disabled}
                    onCommit={(val) => exec('set_cover_position', { position: val })}
                  />
                </>
              ) : null}
              {caps.coverTilt ? (
                <TargetReadbackSlider
                  label="百叶倾角"
                  unit="%"
                  min={0}
                  max={100}
                  readbackValue={coverTilt}
                  disabled={disabled}
                  onCommit={(val) => exec('set_cover_tilt_position', { tilt_position: val })}
                />
              ) : null}
            </section>
          ) : null}

          {entity.domain === 'fan' ? (
            <section className="home-drawer-section">
              <h4>空气净化器 / 风扇</h4>
              <div className="home-pill-group">
                <button type="button" className={entity.on ? 'pill active' : 'pill'} disabled={disabled} onClick={() => void exec('turn_on')}>开启</button>
                <button type="button" className={!entity.on ? 'pill active' : 'pill'} disabled={disabled} onClick={() => void exec('turn_off')}>关闭</button>
                {caps.oscillate ? (
                  <button
                    type="button"
                    className={attrs.oscillating ? 'pill active' : 'pill'}
                    disabled={disabled}
                    onClick={() => void exec('oscillate', { oscillating: !attrs.oscillating })}
                  >
                    摇头 {attrs.oscillating ? '开' : '关'}
                  </button>
                ) : null}
              </div>
              {caps.percentage ? (
                <TargetReadbackSlider
                  label="风速"
                  unit="%"
                  min={0}
                  max={100}
                  readbackValue={fanPct}
                  disabled={disabled}
                  onCommit={(val) => exec('set_percentage', { percentage: val })}
                />
              ) : null}
              {caps.presetModes && caps.presetModes.length > 0 ? (
                <div className="home-pill-group">
                  {caps.presetModes.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={attrs.preset_mode === mode ? 'pill active' : 'pill'}
                      disabled={disabled}
                      onClick={() => void exec('set_preset_mode', { preset_mode: mode })}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          {entity.domain === 'humidifier' ? (
            <section className="home-drawer-section">
              <h4>加湿 / 除湿控制</h4>
              <div className="home-pill-group">
                <button type="button" className={entity.on ? 'pill active' : 'pill'} disabled={disabled} onClick={() => void exec('turn_on')}>开启</button>
                <button type="button" className={!entity.on ? 'pill active' : 'pill'} disabled={disabled} onClick={() => void exec('turn_off')}>关闭</button>
              </div>
              <TargetReadbackSlider
                label="目标湿度"
                unit="%"
                min={caps.minHumidity ?? 30}
                max={caps.maxHumidity ?? 80}
                readbackValue={humTarget}
                disabled={disabled}
                onCommit={(val) => exec('set_humidity', { humidity: val })}
              />
              {caps.availableModes && caps.availableModes.length > 0 ? (
                <div className="home-pill-group">
                  {caps.availableModes.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={attrs.mode === mode ? 'pill active' : 'pill'}
                      disabled={disabled}
                      onClick={() => void exec('set_mode', { mode })}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          {entity.domain === 'vacuum' ? (
            <section className="home-drawer-section">
              <h4>扫地机器人</h4>
              <div className="home-pill-group">
                <button type="button" className="pill" disabled={disabled} onClick={() => void exec('start')}>开始清扫</button>
                <button type="button" className="pill" disabled={disabled} onClick={() => void exec('pause')}>暂停</button>
                <button type="button" className="pill" disabled={disabled} onClick={() => void exec('stop')}>停止</button>
                <button type="button" className="pill" disabled={disabled} onClick={() => void exec('return_to_base')}>回充</button>
                <button type="button" className="pill" disabled={disabled} onClick={() => void exec('locate')}>定位响铃</button>
              </div>
              {caps.vacuumFanSpeeds && caps.vacuumFanSpeeds.length > 0 ? (
                <div>
                  <span className="muted" style={{ fontSize: 12 }}>吸力档位</span>
                  <div className="home-pill-group" style={{ marginTop: 6 }}>
                    {caps.vacuumFanSpeeds.map((speed) => (
                      <button
                        key={speed}
                        type="button"
                        className={attrs.fan_speed === speed ? 'pill active' : 'pill'}
                        disabled={disabled}
                        onClick={() => void exec('set_fan_speed', { fan_speed: speed })}
                      >
                        {speed}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {entity.domain === 'media_player' ? (
            <section className="home-drawer-section">
              <h4>影音控制</h4>
              <div className="home-pill-group">
                <button type="button" className={entity.on ? 'pill active' : 'pill'} disabled={disabled} onClick={() => void exec(entity.on ? 'turn_off' : 'turn_on')}>
                  {entity.on ? '关机' : '开机'}
                </button>
                <button type="button" className="pill" disabled={disabled} onClick={() => void exec('media_play_pause')}>
                  {entity.state === 'playing' ? '暂停' : '播放'}
                </button>
                {caps.mediaNextPrev ? (
                  <>
                    <button type="button" className="pill" disabled={disabled} onClick={() => void exec('media_previous_track')}>上一首</button>
                    <button type="button" className="pill" disabled={disabled} onClick={() => void exec('media_next_track')}>下一首</button>
                  </>
                ) : null}
                {caps.mediaMute ? (
                  <button
                    type="button"
                    className={attrs.is_volume_muted ? 'pill active' : 'pill'}
                    disabled={disabled}
                    onClick={() => void exec('volume_mute', { is_volume_muted: !attrs.is_volume_muted })}
                  >
                    {attrs.is_volume_muted ? '取消静音' : '静音'}
                  </button>
                ) : null}
              </div>
              {caps.mediaVolume ? (
                <TargetReadbackSlider
                  label="音量"
                  unit="%"
                  min={0}
                  max={100}
                  readbackValue={volPct}
                  disabled={disabled}
                  onCommit={(val) => exec('volume_set', { volume_level: Number((val / 100).toFixed(2)) })}
                />
              ) : null}
              {caps.mediaSources && caps.mediaSources.length > 0 ? (
                <div>
                  <span className="muted" style={{ fontSize: 12 }}>输入源</span>
                  <div className="home-pill-group" style={{ marginTop: 6 }}>
                    {caps.mediaSources.map((src) => (
                      <button
                        key={src}
                        type="button"
                        className={attrs.source === src ? 'pill active' : 'pill'}
                        disabled={disabled}
                        onClick={() => void exec('select_source', { source: src })}
                      >
                        {src}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {entity.domain === 'lock' ? (
            <section className="home-drawer-section">
              <h4>智能门锁</h4>
              <div className="home-pill-group">
                <button type="button" className="pill" disabled={disabled} onClick={() => void exec('lock')}>立即上锁 (L1)</button>
                <button
                  type="button"
                  className="btn"
                  style={{ background: 'var(--danger)', borderColor: 'var(--danger)', color: '#fff' }}
                  disabled={disabled}
                  onClick={() => void exec('unlock')}
                >
                  解锁门锁 (L3 强确认)
                </button>
              </div>
            </section>
          ) : null}

          {entity.domain === 'valve' ? (
            <section className="home-drawer-section">
              <h4>水阀控制（L3 强确认）</h4>
              <div className="home-pill-group">
                <button type="button" className="home-quick-btn danger" disabled={disabled} onClick={() => void exec('open_valve')}>打开水阀</button>
                <button type="button" className="home-quick-btn danger" disabled={disabled} onClick={() => void exec('close_valve')}>关闭水阀</button>
              </div>
            </section>
          ) : null}

          {entity.domain === 'water_heater' ? (
            <section className="home-drawer-section">
              <h4>热水器控制</h4>
              <div className="home-pill-group">
                <button type="button" className={entity.on ? 'pill active' : 'pill'} disabled={disabled} onClick={() => void exec('turn_on')}>开启</button>
                <button type="button" className={!entity.on ? 'pill active' : 'pill'} disabled={disabled} onClick={() => void exec('turn_off')}>关闭</button>
              </div>
              <TargetReadbackSlider
                label="目标水温"
                unit="°C"
                min={caps.minTemp ?? 30}
                max={caps.maxTemp ?? 65}
                readbackValue={typeof attrs.temperature === 'number' ? attrs.temperature : null}
                disabled={disabled}
                onCommit={(val) => exec('set_temperature', { temperature: val })}
              />
            </section>
          ) : null}

          {(entity.domain === 'select' || entity.domain === 'input_select') && caps.options?.length ? (
            <section className="home-drawer-section">
              <h4>选项切换</h4>
              <div className="home-pill-group">
                {caps.options.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={entity.state === option ? 'pill active' : 'pill'}
                    disabled={disabled}
                    onClick={() => void exec('select_option', { option })}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {(entity.domain === 'number' || entity.domain === 'input_number') ? (
            <section className="home-drawer-section">
              <h4>数值调节</h4>
              <TargetReadbackSlider
                label={entity.name}
                unit={entity.unit}
                min={caps.minValue ?? 0}
                max={caps.maxValue ?? 100}
                step={caps.step ?? 1}
                readbackValue={numVal}
                disabled={disabled}
                onCommit={(val) => exec('set_value', { value: val })}
              />
            </section>
          ) : null}

          {/* Sibling entities under the same physical HA device */}
          {siblings.length > 0 ? (
            <section className="home-drawer-section">
              <h4>同一物理设备的关联读数与附加项（{siblings.length}）</h4>
              <div className="home-sibling-list">
                {siblings.map((sib) => (
                  <div className="home-sibling-row" key={sib.id}>
                    <div>
                      <strong>{sib.name}</strong>
                      <div className="muted" style={{ fontSize: 11 }}>{sib.id}</div>
                    </div>
                    <span>{sib.offline ? '离线' : sib.displayState}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {/* Quick Governance */}
          <section className="home-drawer-section">
            <h4>快捷治理与防误触保护</h4>
            <div className="home-pill-group">
              <button
                type="button"
                className={entity.pinned ? 'pill active' : 'pill'}
                onClick={() => void onUpdatePreference(entity.id, { pinned: !entity.pinned })}
              >
                {entity.pinned ? '已置顶常用' : '置顶到常用'}
              </button>
              <button
                type="button"
                className={entity.safetyLevel === 'protected' ? 'pill active' : 'pill'}
                onClick={() => void onUpdatePreference(entity.id, { safetyLevel: entity.safetyLevel === 'protected' ? 'auto' : 'protected' })}
              >
                {entity.safetyLevel === 'protected' ? '已开启防误触保护 (L3)' : '设为防误触保护 (L3)'}
              </button>
            </div>
            {entity.manufacturer || entity.model ? (
              <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                硬件信息：{[entity.manufacturer, entity.model].filter(Boolean).join(' · ')}
              </p>
            ) : null}
          </section>
        </div>
      </aside>
    </div>
  );
}
