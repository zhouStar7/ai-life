import type { SafetyLevel } from '../types';
import { Modal } from './ui';

export interface HomePreview {
  token: string;
  via: string;
  safetyLevel?: SafetyLevel;
  safetyReason?: string;
  blocked?: string;
  steps: {
    id: string;
    label: string;
    safetyLevel?: SafetyLevel;
    safetyReason?: string;
    blocked?: string;
    change?: { on: boolean; paramValue?: string | null };
    call?: { domain?: string; service: string; data?: Record<string, unknown> };
  }[];
}

export interface HomeResult {
  status: 'done' | 'partial' | 'failed';
  results: { id: string; label: string; action: string; outcome?: string; error?: string }[];
  blocked?: string;
}

const verbs: Record<string, string> = {
  turn_on: '开启',
  turn_off: '关闭',
  toggle: '切换',
  open_cover: '打开窗帘',
  close_cover: '关闭窗帘',
  stop_cover: '停止窗帘',
  set_cover_position: '调节窗帘开合',
  set_cover_tilt_position: '调节百叶倾角',
  set_temperature: '设定温度',
  set_hvac_mode: '切换空调模式',
  set_fan_mode: '设定风速',
  set_swing_mode: '设定扫风',
  set_preset_mode: '切换预设模式',
  set_percentage: '调节风速',
  oscillate: '调节摇头',
  set_direction: '调节风向',
  set_humidity: '设定湿度',
  set_mode: '切换模式',
  start: '开始清扫',
  pause: '暂停',
  stop: '停止',
  return_to_base: '返回充电',
  locate: '定位响铃',
  set_fan_speed: '调节吸力',
  media_play: '播放',
  media_pause: '暂停',
  media_play_pause: '播放/暂停',
  media_next_track: '下一首',
  media_previous_track: '上一首',
  volume_set: '调节音量',
  volume_mute: '静音切换',
  select_source: '切换输入源',
  lock: '上锁',
  unlock: '解锁门锁',
  open_valve: '打开水阀',
  close_valve: '关闭水阀',
  stop_valve: '停止水阀',
  set_valve_position: '调节水阀开度',
  select_option: '切换选项',
  set_value: '设定数值',
  press: '触发按键',
  trigger: '触发执行',
};

function formatCallParams(data?: Record<string, unknown>) {
  if (!data) return '';
  const parts: string[] = [];
  if (data.temperature != null) parts.push(`${data.temperature}°C`);
  if (data.brightness_pct != null) parts.push(`亮度 ${data.brightness_pct}%`);
  if (data.color_temp_kelvin != null) parts.push(`${data.color_temp_kelvin}K`);
  if (data.position != null) parts.push(`开度 ${data.position}%`);
  if (data.percentage != null) parts.push(`风速 ${data.percentage}%`);
  if (data.humidity != null) parts.push(`湿度 ${data.humidity}%`);
  if (data.hvac_mode != null) parts.push(String(data.hvac_mode));
  if (data.option != null) parts.push(String(data.option));
  if (data.value != null) parts.push(String(data.value));
  return parts.join(' · ');
}

export function HomeConfirmation({
  title,
  preview,
  result,
  saving,
  message,
  onConfirm,
  onClose,
}: {
  title: string;
  preview: HomePreview;
  result?: HomeResult;
  saving: boolean;
  message: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const isL3 = preview.safetyLevel === 'L3' || preview.steps.some((s) => s.safetyLevel === 'L3');
  const modalTitle = result
    ? '家居执行结果'
    : isL3
      ? '高危操作强确认（L3）'
      : '确认家居动作（L2）';

  return (
    <Modal title={modalTitle} onClose={() => { if (!saving) onClose(); }}>
      <p style={{ marginBottom: 8 }}>
        {title} · {preview.via === 'local' ? '演示设备' : 'Home Assistant'}
      </p>
      {!result && isL3 ? (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 10,
            background: 'rgba(165, 33, 64, 0.1)',
            border: '1px solid var(--danger)',
            color: 'var(--danger)',
            fontSize: 13,
            marginBottom: 12,
          }}
        >
          <strong>防误触 / 高危提示：</strong>
          {preview.safetyReason || '该动作涉及门锁、水阀或受保护的关键设备，请再次核实后再执行。'}
        </div>
      ) : !result && preview.safetyReason ? (
        <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>{preview.safetyReason}</p>
      ) : null}

      {result ? (
        <section aria-live="polite">
          <strong>{{ done: '已完成', partial: '部分完成', failed: '执行失败' }[result.status]}</strong>
          <ul style={{ marginTop: 8, paddingLeft: 18 }}>
            {result.results.map((r, i) => (
              <li key={i}>
                {r.label}（{r.id}）· {verbs[r.action] ?? r.action} · {r.error ?? (r.outcome === 'accepted' ? '已发送（等待设备回读）' : '已确认成功')}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <ul style={{ marginTop: 6, paddingLeft: 18 }}>
          {preview.steps.map((s, i) => (
            <li key={i} style={{ marginBottom: 4 }}>
              <strong>{s.label}</strong>（{s.id}）·{' '}
              {s.call ? (verbs[s.call.service] ?? s.call.service) : s.change?.on ? '开启' : '关闭'}{' '}
              {formatCallParams(s.call?.data)}
              {s.blocked ? <span style={{ color: 'var(--danger)', marginLeft: 6 }}>[{s.blocked}]</span> : null}
            </li>
          ))}
        </ul>
      )}
      {preview.blocked || !preview.steps.length ? <p>{preview.blocked ?? '没有待执行的设备动作'}</p> : null}
      {message && <p role="status">{message}</p>}
      <div className="modal-actions">
        <button type="button" className="btn-ghost" autoFocus disabled={saving} onClick={onClose}>
          {result ? '关闭' : '取消'}
        </button>
        {!result && (
          <button
            type="button"
            className="btn"
            style={isL3 ? { background: 'var(--danger)', borderColor: 'var(--danger)', color: '#fff' } : undefined}
            disabled={saving || !!preview.blocked || !preview.steps.some((s) => !s.blocked)}
            onClick={onConfirm}
          >
            {saving ? '执行中…' : isL3 ? '确认高危执行' : '确认执行'}
          </button>
        )}
      </div>
    </Modal>
  );
}
