import { useState, type MouseEvent } from 'react';
import type { HomeEntityView } from '../../types';

interface DeviceCardProps {
  entity: HomeEntityView;
  companions?: HomeEntityView[];
  onControl: (action: string, params?: Record<string, unknown>) => Promise<unknown>;
  onOpenDetail: () => void;
  onToggleAutomation?: (on: boolean) => Promise<unknown>;
  onTriggerScript?: () => Promise<unknown>;
  onTriggerAutomation?: () => Promise<unknown>;
}

export function DeviceCard({
  entity,
  companions = [],
  onControl,
  onOpenDetail,
  onToggleAutomation,
  onTriggerScript,
  onTriggerAutomation,
}: DeviceCardProps) {
  const [pendingLabel, setPendingLabel] = useState<string | null>(null);

  const runQuick = async (event: MouseEvent, label: string, fn: () => Promise<unknown>) => {
    event.stopPropagation();
    if (entity.offline || pendingLabel) return;
    setPendingLabel(label);
    try {
      await fn();
    } finally {
      setPendingLabel(null);
    }
  };

  const stop = (event: MouseEvent) => event.stopPropagation();

  const isSwitchable = [
    'light', 'climate', 'switch', 'input_boolean', 'fan', 'humidifier', 'media_player', 'water_heater', 'remote',
  ].includes(entity.domain);

  const currentTemp = typeof entity.attributes.temperature === 'number'
    ? entity.attributes.temperature
    : typeof entity.attributes.current_temperature === 'number'
      ? entity.attributes.current_temperature
      : 24;

  // Pick up to 3 useful companion readings (power, pm25, filter, battery, temperature, humidity)
  const companionChips = companions
    .filter((c) => !c.offline && !c.unknown && c.paramValue)
    .slice(0, 3);

  return (
    <article
      className={`home-dev-card${entity.on && !entity.offline ? ' on' : ''}${entity.offline ? ' offline' : ''}`}
      onClick={onOpenDetail}
      data-testid={`home-card-${entity.id}`}
    >
      <div className="home-dev-top">
        <div className="home-dev-title">
          <h3 title={entity.name}>{entity.name}</h3>
          <div className="home-dev-sub">
            <span>{entity.room}</span>
            <span className="home-badge">{entity.kind}</span>
            {entity.pinned ? <span className="home-badge pin">常用</span> : null}
            {entity.effectiveSafety === 'L3' ? <span className="home-badge l3">防误触</span> : null}
            {pendingLabel ? <span className="home-badge pending">{pendingLabel}</span> : null}
          </div>
        </div>

        {isSwitchable ? (
          <button
            type="button"
            role="switch"
            aria-checked={entity.on}
            aria-label={entity.name}
            disabled={entity.offline || Boolean(pendingLabel)}
            className={entity.on ? 'switch on' : 'switch'}
            onClick={(e) => void runQuick(e, entity.on ? '关闭中…' : '开启中…', () => onControl(entity.on ? 'turn_off' : 'turn_on'))}
          >
            <i />
          </button>
        ) : entity.domain === 'automation' && onToggleAutomation ? (
          <button
            type="button"
            role="switch"
            aria-checked={entity.on}
            aria-label={entity.name}
            disabled={entity.offline || Boolean(pendingLabel)}
            className={entity.on ? 'switch on' : 'switch'}
            onClick={(e) => void runQuick(e, '切换中…', () => onToggleAutomation(!entity.on))}
          >
            <i />
          </button>
        ) : null}
      </div>

      <div className={`home-dev-state${entity.offline ? ' bad' : entity.unknown ? ' muted' : ''}`}>
        {entity.offline ? '离线 · 保留最后状态' : entity.displayState}
      </div>

      {(entity.domain === 'automation' || entity.domain === 'script') && typeof entity.attributes.last_triggered === 'string' && entity.attributes.last_triggered ? (
        <div className="muted" style={{ fontSize: 11 }}>
          上次触发：{new Date(entity.attributes.last_triggered).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </div>
      ) : null}

      {/* Domain-specific L1 quick inline controls */}
      {!entity.offline && entity.domain === 'climate' ? (
        <div className="home-quick-row" onClick={stop}>
          <button
            type="button"
            className="home-quick-btn"
            disabled={Boolean(pendingLabel)}
            onClick={(e) => void runQuick(e, `拟设 ${currentTemp - 1}°C`, () => onControl('set_temperature', { temperature: Math.max(entity.capabilities.minTemp ?? 16, currentTemp - 1) }))}
          >
            − 1°C
          </button>
          <span className="muted" style={{ fontSize: 12 }}>目标 {currentTemp}°C</span>
          <button
            type="button"
            className="home-quick-btn"
            disabled={Boolean(pendingLabel)}
            onClick={(e) => void runQuick(e, `拟设 ${currentTemp + 1}°C`, () => onControl('set_temperature', { temperature: Math.min(entity.capabilities.maxTemp ?? 30, currentTemp + 1) }))}
          >
            + 1°C
          </button>
        </div>
      ) : null}

      {!entity.offline && entity.domain === 'cover' ? (
        <div className="home-quick-row" onClick={stop}>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '打开中…', () => onControl('open_cover'))}>开</button>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '停止中…', () => onControl('stop_cover'))}>停</button>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '闭合中…', () => onControl('close_cover'))}>合</button>
        </div>
      ) : null}

      {!entity.offline && entity.domain === 'vacuum' ? (
        <div className="home-quick-row" onClick={stop}>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '启动中…', () => onControl('start'))}>清扫</button>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '暂停中…', () => onControl('pause'))}>暂停</button>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '回充中…', () => onControl('return_to_base'))}>回充</button>
        </div>
      ) : null}

      {!entity.offline && entity.domain === 'lock' ? (
        <div className="home-quick-row" onClick={stop}>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '上锁中…', () => onControl('lock'))}>上锁</button>
          <button type="button" className="home-quick-btn danger" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '等待确认…', () => onControl('unlock'))}>解锁 (L3)</button>
        </div>
      ) : null}

      {!entity.offline && entity.domain === 'valve' ? (
        <div className="home-quick-row" onClick={stop}>
          <button type="button" className="home-quick-btn danger" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '等待确认…', () => onControl('open_valve'))}>开启 (L3)</button>
          <button type="button" className="home-quick-btn danger" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '等待确认…', () => onControl('close_valve'))}>关闭 (L3)</button>
        </div>
      ) : null}

      {!entity.offline && entity.domain === 'media_player' && entity.capabilities.mediaPlayPause ? (
        <div className="home-quick-row" onClick={stop}>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '切换播放…', () => onControl('media_play_pause'))}>
            {entity.state === 'playing' ? '暂停' : '播放'}
          </button>
        </div>
      ) : null}

      {!entity.offline && (entity.domain === 'button' || entity.domain === 'input_button') ? (
        <div className="home-quick-row" onClick={stop}>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '触发中…', () => onControl('press'))}>触发</button>
        </div>
      ) : null}

      {!entity.offline && entity.domain === 'scene' ? (
        <div className="home-quick-row" onClick={stop}>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '预览中…', () => onControl('turn_on'))}>激活场景</button>
        </div>
      ) : null}

      {!entity.offline && entity.domain === 'script' && onTriggerScript ? (
        <div className="home-quick-row" onClick={stop}>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '预览中…', onTriggerScript)}>运行脚本</button>
        </div>
      ) : null}

      {!entity.offline && entity.domain === 'automation' && onTriggerAutomation ? (
        <div className="home-quick-row" onClick={stop}>
          <button type="button" className="home-quick-btn" disabled={Boolean(pendingLabel)} onClick={(e) => void runQuick(e, '预览中…', onTriggerAutomation)}>手动触发</button>
        </div>
      ) : null}

      {companionChips.length > 0 ? (
        <div className="home-companion-row">
          {companionChips.map((chip) => (
            <span className="home-env-chip" key={chip.id} title={chip.name}>
              {chip.paramLabel ?? chip.name} {chip.paramValue}
            </span>
          ))}
        </div>
      ) : null}
    </article>
  );
}
