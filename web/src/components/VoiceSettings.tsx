import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorDetail } from '../api/client';
import { useAuth } from '../auth';
import { useStore } from '../store';
import { Field } from './ui';

interface SpeakerItem {
  id: string;
  name: string;
  mode: string;
  haEntityId: string;
  areaId: string;
  defaultMemberId: string;
  allowL1Voice: boolean;
  allowL2Confirm: boolean;
  enabled: boolean;
}

interface VoiceConfigResponse {
  voiceApiKeyConfigured: boolean;
  voiceApiKeyPreview: string;
  speakers: SpeakerItem[];
  areas: { id: string; name: string }[];
  members: { id: string; name: string; username: string }[];
}

interface SimTurn {
  id: string;
  utterance: string;
  replyText: string;
  route: string;
  executedActions: { type: string; label: string; status: string }[];
  pendingConfirmationId?: string;
  safetyBlocked?: 'L3';
  cardHref: string;
}

const SAMPLE_UTTERANCES = [
  '客厅现在多少度',
  '家里有哪些设备开着',
  '开离家模式',
  '确认执行',
  '解锁入户门锁',
  '今天穿什么',
  '午饭吃了鸡胸肉沙拉',
  '记一笔打车 45 块',
  '帮我安排一下今天衣食住行',
];

const ROUTE_LABELS: Record<string, string> = {
  home_fast_path: '家居快路径',
  confirm_l2: 'L2 口头确认',
  life_rule: '衣食住行规则',
  life_agent: 'AI 管家编排',
  echo_ignored: '回声去重',
};

export function VoiceSettings() {
  const store = useStore();
  const auth = useAuth();
  const navigate = useNavigate();
  const isOwner = auth.session.demo || auth.session.member?.isOwner !== false;

  const [config, setConfig] = useState<VoiceConfigResponse | null>(null);
  const [freshKey, setFreshKey] = useState('');
  const [busyKey, setBusyKey] = useState(false);

  // Speaker creation form
  const [spkName, setSpkName] = useState('');
  const [spkMode, setSpkMode] = useState<'homemate' | 'ha_xiaoai' | 'webhook'>('homemate');
  const [spkAreaId, setSpkAreaId] = useState('');
  const [spkHaEntity, setSpkHaEntity] = useState('');

  // Simulator state (works even without physical Xiaomi speaker!)
  const [simInput, setSimInput] = useState('');
  const [simSpeakerId, setSimSpeakerId] = useState('');
  const [browserSpeak, setBrowserSpeak] = useState(false);
  const [simLoading, setSimLoading] = useState(false);
  const [turns, setTurns] = useState<SimTurn[]>([]);
  const [statusMsg, setStatusMsg] = useState('');

  const loadConfig = async () => {
    if (store.source !== 'api' || !isOwner) return;
    try {
      const data = await api<VoiceConfigResponse>('/api/voice/config');
      setConfig(data);
    } catch {
      // ignore in demo/offline
    }
  };

  useEffect(() => {
    void loadConfig();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [store.source, isOwner]);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8787';
  const openAiBase = `${origin}/api/voice/v1`;
  const webhookUrl = `${origin}/api/voice/ingress`;

  const rotateKey = async () => {
    setBusyKey(true);
    setStatusMsg('');
    try {
      const res = await api<{ voiceApiKey: string }>('/api/voice/key/rotate', { method: 'POST' });
      setFreshKey(res.voiceApiKey);
      await loadConfig();
      setStatusMsg('已生成新的 Voice API Key，请妥善复制保存。');
    } catch (error) {
      setStatusMsg(`生成密钥失败：${errorDetail(error)}`);
    } finally {
      setBusyKey(false);
    }
  };

  const addSpeaker = async () => {
    if (!spkName.trim()) return;
    setStatusMsg('');
    try {
      await api('/api/voice/speakers', {
        method: 'POST',
        body: JSON.stringify({
          name: spkName.trim(),
          mode: spkMode,
          areaId: spkAreaId,
          haEntityId: spkHaEntity.trim(),
        }),
      });
      setSpkName('');
      setSpkHaEntity('');
      await loadConfig();
      setStatusMsg('音箱节点已保存。');
    } catch (error) {
      setStatusMsg(`保存音箱失败：${errorDetail(error)}`);
    }
  };

  const removeSpeaker = async (id: string) => {
    try {
      await api(`/api/voice/speakers/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadConfig();
    } catch (error) {
      setStatusMsg(`删除失败：${errorDetail(error)}`);
    }
  };

  const runSimulation = async (utteranceText: string) => {
    const clean = utteranceText.trim();
    if (!clean || simLoading) return;
    if (store.source !== 'api') {
      setStatusMsg('请连接本地后端服务后使用语音调试台。');
      return;
    }
    setSimLoading(true);
    setStatusMsg('');
    try {
      const res = await api<Omit<SimTurn, 'id' | 'utterance'>>('/api/voice/ingress', {
        method: 'POST',
        body: JSON.stringify({
          utterance: clean,
          source: 'simulator',
          speakerId: simSpeakerId || undefined,
          sessionId: 'web-simulator',
          dryRunTts: true,
        }),
      });
      setTurns((prev) => [{ id: `${Date.now()}`, utterance: clean, ...res }, ...prev].slice(0, 12));
      setSimInput('');
      if (browserSpeak && typeof window !== 'undefined' && 'speechSynthesis' in window && res.replyText) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(res.replyText);
        utter.lang = 'zh-CN';
        window.speechSynthesis.speak(utter);
      }
      if (res.executedActions.some((a) => a.status === 'done')) {
        void store.reconnect();
      }
    } catch (error) {
      setStatusMsg(`语音调试失败：${errorDetail(error)}`);
    } finally {
      setSimLoading(false);
    }
  };

  return (
    <article className="card">
      <h2>语音助手与小米音箱接入</h2>
      <p className="muted" style={{ marginTop: 4 }}>
        支持 <strong>yes999zc/home-mate（OpenAI 兼容）</strong> 与 <strong>免拆机 XiaoAI Bridge / HA Webhook</strong> 双模式；当前没有实体音箱也可直接用下方「无硬件语音模拟器」验证全链路。
      </p>

      {isOwner && store.source === 'api' ? (
        <>
          <div className="note" style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
              <div><strong>home-mate 对接地址（base_url）：</strong><code>{openAiBase}</code>（模型填 <code>ai-life-butler</code>）</div>
              <div><strong>小爱桥 / HA Webhook 地址：</strong><code>{webhookUrl}</code></div>
              <div>
                <strong>Voice API Key：</strong>
                {freshKey ? <code>{freshKey}</code> : config?.voiceApiKeyConfigured ? <code>{config.voiceApiKeyPreview}</code> : <span className="muted">尚未生成</span>}
              </div>
            </div>
            <div className="row-actions" style={{ marginTop: 10 }}>
              <button type="button" className="btn-ghost small" disabled={busyKey} onClick={() => void rotateKey()}>
                {busyKey ? '生成中…' : config?.voiceApiKeyConfigured ? '轮换 Voice Key' : '生成 Voice Key'}
              </button>
              {freshKey ? (
                <button
                  type="button"
                  className="btn-ghost small"
                  onClick={() => {
                    void navigator.clipboard?.writeText(freshKey);
                    setStatusMsg('已复制 Voice API Key。');
                  }}
                >
                  复制新密钥
                </button>
              ) : null}
            </div>
          </div>

          {/* Speaker Registry */}
          <div style={{ marginTop: 14 }}>
            <h3 style={{ fontSize: 14, margin: '0 0 8px' }}>音箱节点与房间绑定（用于就近控灯与 TTS 播报）</h3>
            {config?.speakers.length ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
                {config.speakers.map((spk) => (
                  <div
                    key={spk.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 12px',
                      borderRadius: 10,
                      background: 'var(--bg-inner)',
                      fontSize: 13,
                    }}
                  >
                    <div>
                      <strong>{spk.name}</strong>
                      <span className="muted" style={{ marginLeft: 8 }}>
                        {spk.mode} · ID: {spk.id}{spk.areaId ? ` · 房间: ${spk.areaId}` : ''}{spk.haEntityId ? ` · HA: ${spk.haEntityId}` : ''}
                      </span>
                    </div>
                    <button type="button" className="btn-text" onClick={() => void removeSpeaker(spk.id)}>删除</button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>暂未添加实体音箱，未来接入小爱 Pro (LX06) 或 HA 小爱实体时可在此登记。</p>
            )}
            <div className="form-grid">
              <Field label="音箱名称">
                <input placeholder="如：客厅小爱 Pro" value={spkName} onChange={(e) => setSpkName(e.target.value)} />
              </Field>
              <Field label="接入模式">
                <select value={spkMode} onChange={(e) => setSpkMode(e.target.value as 'homemate' | 'ha_xiaoai' | 'webhook')}>
                  <option value="homemate">home-mate (LX06 / 安卓 / ESP32)</option>
                  <option value="ha_xiaoai">HA 小爱集成 (免拆机)</option>
                  <option value="webhook">通用 Webhook / 快捷指令</option>
                </select>
              </Field>
              <Field label="所在房间（可选）">
                <select value={spkAreaId} onChange={(e) => setSpkAreaId(e.target.value)}>
                  <option value="">不限定</option>
                  {(config?.areas ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
              <Field label="HA 播报实体（可选）">
                <input placeholder="notify.xiaomi_... 或 text.xiaomi_..." value={spkHaEntity} onChange={(e) => setSpkHaEntity(e.target.value)} />
              </Field>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" disabled={!spkName.trim()} onClick={() => void addSpeaker()}>添加音箱节点</button>
            </div>
          </div>
        </>
      ) : null}

      {/* Zero-hardware Voice Simulator */}
      <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border-subtle)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          <h3 style={{ fontSize: 14, margin: 0 }}>无硬件语音模拟器（模拟对小米音箱说话）</h3>
          <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={browserSpeak} onChange={(e) => setBrowserSpeak(e.target.checked)} />
            使用浏览器语音朗读回复
          </label>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {SAMPLE_UTTERANCES.map((sample) => (
            <button
              key={sample}
              type="button"
              className="pill"
              disabled={simLoading}
              onClick={() => void runSimulation(sample)}
            >
              “{sample}”
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSimulation(simInput);
          }}
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
        >
          {config?.speakers.length ? (
            <select
              className="select"
              aria-label="模拟音箱"
              value={simSpeakerId}
              onChange={(e) => setSimSpeakerId(e.target.value)}
            >
              <option value="">默认虚拟音箱</option>
              {config.speakers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          ) : null}
          <input
            type="text"
            style={{ flex: '1 1 220px' }}
            placeholder="输入想对音箱说的话，例如：把客厅空调调到 25 度 / 记一笔午餐 35 元…"
            value={simInput}
            onChange={(e) => setSimInput(e.target.value)}
          />
          <button type="submit" className="btn" disabled={simLoading || !simInput.trim()}>
            {simLoading ? '处理中…' : '发送模拟语音'}
          </button>
        </form>

        {statusMsg ? <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>{statusMsg}</p> : null}

        {turns.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
            {turns.map((turn) => (
              <div
                key={turn.id}
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-inner)',
                  border: turn.safetyBlocked === 'L3' ? '1px solid var(--danger)' : '1px solid var(--border-subtle)',
                  fontSize: 13,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <strong>你说：“{turn.utterance}”</strong>
                  <span className="chip">{ROUTE_LABELS[turn.route] ?? turn.route}</span>
                </div>
                <p style={{ margin: '6px 0' }}>音箱播报：{turn.replyText}</p>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
                  {turn.safetyBlocked === 'L3' ? <span style={{ color: 'var(--danger)' }}>已触发 L3 语音拦截</span> : null}
                  {turn.pendingConfirmationId ? (
                    <button type="button" className="btn-ghost small" onClick={() => void runSimulation('确认执行')}>
                      口头说「确认执行」
                    </button>
                  ) : null}
                  {turn.executedActions.map((a, idx) => (
                    <span key={idx} className="muted">✓ {a.label}</span>
                  ))}
                  <button type="button" className="btn-text" onClick={() => navigate(turn.cardHref)}>前往对应页面 →</button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </article>
  );
}
