import { useState } from 'react';
import { translateHvacMode } from '../../../../shared/home';
import type { HomeEntityView } from '../../types';

interface SpatialDevicePopoverProps {
  entity: HomeEntityView;
  onClose: () => void;
  onOpenDetail: () => void;
  onControl: (action: string, params?: Record<string, unknown>) => Promise<{ ok: boolean; outcome?: string }>;
}

export function SpatialDevicePopover({
  entity,
  onClose,
  onOpenDetail,
  onControl,
}: SpatialDevicePopoverProps) {
  const [busy, setBusy] = useState(false);
  const [sliderDraft, setSliderDraft] = useState<{ base: number | null; value: number } | null>(null);
  const attrs = entity.attributes;
  const caps = entity.capabilities;

  const exec = async (action: string, params?: Record<string, unknown>) => {
    if (entity.offline || busy) return;
    setBusy(true);
    try {
      await onControl(action, params);
    } finally {
      setBusy(false);
    }
  };

  const brightnessPct = typeof attrs.brightness === 'number' ? Math.round((attrs.brightness / 255) * 100) : null;
  const coverPos = typeof attrs.current_position === 'number' ? Math.round(attrs.current_position) : null;
  const targetTemp = typeof attrs.temperature === 'number'
    ? attrs.temperature
    : typeof attrs.current_temperature === 'number'
      ? attrs.current_temperature
      : 24;
  const fanPct = typeof attrs.percentage === 'number' ? Math.round(attrs.percentage) : null;

  const activeDraft = (base: number | null) => (sliderDraft && sliderDraft.base === base ? sliderDraft.value : null);

  return (
    <div className="spatial-popover" role="dialog" aria-label={`${entity.name}就地控制`}>
      <div className="spatial-popover-head">
        <div>
          <h3>{entity.name}</h3>
          <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
            {entity.room} · {entity.kind} · {entity.offline ? '离线' : entity.displayState}
          </p>
        </div>
        <button type="button" className="btn-ghost small" onClick={onClose}>×</button>
      </div>

      {entity.offline ? (
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>设备当前离线，保留最后状态，恢复在线后可控制。</p>
      ) : null}

      {/* Light in-place control */}
      {!entity.offline && entity.domain === 'light' ? (
        <>
          <div className="home-pill-group">
            <button type="button" className={entity.on ? 'pill active' : 'pill'} disabled={busy} onClick={() => void exec('turn_on')}>开启</button>
            <button type="button" className={!entity.on ? 'pill active' : 'pill'} disabled={busy} onClick={() => void exec('turn_off')}>关闭</button>
          </div>
          {caps.brightness ? (
            <div>
              <div className="home-slider-head" style={{ fontSize: 12 }}>
                <span>亮度</span>
                <span className="home-slider-values">
                  <span className="home-val-readback">回读 {brightnessPct !== null ? `${brightnessPct}%` : '未知'}</span>
                  {activeDraft(brightnessPct) !== null ? (
                    <span className="home-val-target">拟设 {activeDraft(brightnessPct)}%</span>
                  ) : null}
                </span>
              </div>
              <input
                type="range"
                className="home-range"
                min={1}
                max={100}
                value={activeDraft(brightnessPct) ?? brightnessPct ?? 70}
                disabled={busy}
                onChange={(e) => setSliderDraft({ base: brightnessPct, value: Number(e.target.value) })}
                onMouseUp={() => {
                  const v = activeDraft(brightnessPct);
                  if (v !== null) void exec('set_brightness', { brightness_pct: v }).then(() => setSliderDraft(null));
                }}
                onTouchEnd={() => {
                  const v = activeDraft(brightnessPct);
                  if (v !== null) void exec('set_brightness', { brightness_pct: v }).then(() => setSliderDraft(null));
                }}
              />
            </div>
          ) : null}
          {caps.colorTemp ? (
            <div className="home-pill-group">
              {[
                { label: '暖白', k: 3000 },
                { label: '自然', k: 4200 },
                { label: '日光', k: 5800 },
              ].map((preset) => (
                <button key={preset.k} type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('set_color_temp', { color_temp_kelvin: preset.k })}>
                  {preset.label}
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {/* Cover in-place control */}
      {!entity.offline && entity.domain === 'cover' ? (
        <>
          <div className="home-pill-group">
            <button type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('open_cover')}>开</button>
            <button type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('stop_cover')}>停</button>
            <button type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('close_cover')}>合</button>
          </div>
          {caps.coverPosition ? (
            <div className="home-pill-group">
              {[25, 50, 75].map((pos) => (
                <button key={pos} type="button" className={coverPos === pos ? 'pill active' : 'home-quick-btn'} disabled={busy} onClick={() => void exec('set_cover_position', { position: pos })}>
                  {pos}%
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {/* Climate in-place control */}
      {!entity.offline && entity.domain === 'climate' ? (
        <>
          <div className="home-quick-row">
            <button type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('set_temperature', { temperature: Math.max(caps.minTemp ?? 16, targetTemp - 1) })}>− 1°C</button>
            <strong style={{ fontSize: 14 }}>{targetTemp}°C</strong>
            <button type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('set_temperature', { temperature: Math.min(caps.maxTemp ?? 30, targetTemp + 1) })}>+ 1°C</button>
          </div>
          {caps.hvacModes?.length ? (
            <div className="home-pill-group">
              {caps.hvacModes.slice(0, 5).map((m) => (
                <button key={m} type="button" className={entity.state === m ? 'pill active' : 'home-quick-btn'} disabled={busy} onClick={() => void exec('set_hvac_mode', { hvac_mode: m })}>
                  {translateHvacMode(m)}
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {/* Fan / Purifier */}
      {!entity.offline && entity.domain === 'fan' ? (
        <>
          <div className="home-pill-group">
            <button type="button" className={entity.on ? 'pill active' : 'pill'} disabled={busy} onClick={() => void exec('turn_on')}>开启</button>
            <button type="button" className={!entity.on ? 'pill active' : 'pill'} disabled={busy} onClick={() => void exec('turn_off')}>关闭</button>
          </div>
          {caps.percentage ? (
            <div className="home-pill-group">
              {[25, 50, 75, 100].map((pct) => (
                <button key={pct} type="button" className={fanPct === pct ? 'pill active' : 'home-quick-btn'} disabled={busy} onClick={() => void exec('set_percentage', { percentage: pct })}>
                  {pct}%
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {/* Vacuum */}
      {!entity.offline && entity.domain === 'vacuum' ? (
        <div className="home-pill-group">
          <button type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('start')}>清扫</button>
          <button type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('pause')}>暂停</button>
          <button type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('return_to_base')}>回充</button>
        </div>
      ) : null}

      {/* Lock */}
      {!entity.offline && entity.domain === 'lock' ? (
        <div className="home-pill-group">
          <button type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('lock')}>上锁</button>
          <button type="button" className="home-quick-btn danger" disabled={busy} onClick={() => void exec('unlock')}>解锁 (L3)</button>
        </div>
      ) : null}

      {/* Switch / Media / Generic on-off */}
      {!entity.offline && ['switch', 'input_boolean', 'media_player', 'humidifier', 'water_heater', 'remote'].includes(entity.domain) ? (
        <div className="home-pill-group">
          <button type="button" className={entity.on ? 'pill active' : 'pill'} disabled={busy} onClick={() => void exec(entity.on ? 'turn_off' : 'turn_on')}>
            {entity.on ? '关闭' : '开启'}
          </button>
          {entity.domain === 'media_player' ? (
            <button type="button" className="home-quick-btn" disabled={busy} onClick={() => void exec('media_play_pause')}>
              {entity.state === 'playing' ? '暂停' : '播放'}
            </button>
          ) : null}
        </div>
      ) : null}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
        <span className="muted" style={{ fontSize: 11 }}>
          {busy ? '发送中…' : entity.lastConfirmedAt ? `已确认 ${new Date(entity.lastConfirmedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}` : '待回读确认'}
        </span>
        <button type="button" className="btn-text" style={{ fontSize: 12 }} onClick={onOpenDetail}>
          更多参数与传感器 →
        </button>
      </div>
    </div>
  );
}
