import { useEffect, useRef, useState, type FormEvent } from 'react';
import { localOllamaBase, modelEndpoint } from '../../../shared/modelEndpoint';
import { api, errorDetail } from '../api/client';
import { useAuth } from '../auth';
import { useStore } from '../store';
import { Field } from './ui';
import './model-connection.css';

type Capability = 'text' | 'image';
type Connection = { baseUrl: string; apiKey: string; model: string };
type ModelEntry = { id: string; label?: string; provider?: string; inputs?: Capability[] };
type Catalogue = { models?: string[]; entries?: ModelEntry[] };
type ModelDraft = { baseUrl?: string; model?: string; apiKey: string };
type Result = { message: string; tone?: 'success' | 'error' };

function checkModel<T>(connection: Connection, capability: 'list' | Capability, signal: AbortSignal) {
  return api<T>('/api/model/check', { method: 'POST', body: JSON.stringify({ ...connection, capability }), signal });
}

function resolveAddress(value: string) {
  try { return modelEndpoint(value); }
  catch { return null; }
}

function imageStatus(entry: ModelEntry) {
  if (entry.inputs === undefined) return '图片能力未知';
  return entry.inputs.includes('image') ? '标注支持图片' : '未标注图片输入';
}

export function ModelSettings() {
  const { session } = useAuth();
  const store = useStore();
  const [draft, setDraft] = useState<ModelDraft>({ apiKey: '' });
  const [credentialRevision, setCredentialRevision] = useState(0);
  const [addressVisited, setAddressVisited] = useState(false);
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>();
  const saved = store.model;
  const address = draft.baseUrl ?? saved.baseUrl;
  const modelId = draft.model ?? saved.model;
  const connection = { baseUrl: address.trim(), model: modelId.trim(), apiKey: draft.apiKey };
  const endpoint = resolveAddress(connection.baseUrl);
  const addressReady = endpoint !== null;
  const addressError = !!connection.baseUrl && !addressReady;
  const dirty = connection.baseUrl !== saved.baseUrl || connection.model !== saved.model || !!connection.apiKey;
  const canEdit = Boolean(session.member?.isOwner || session.demo);
  const available = store.source === 'api';
  const saving = saveState === 'saving';
  const canSave = available && dirty && !addressError && !store.saving && !saving;
  // Keep credentials out of component keys and reuse the catalogue when only the model changes.
  const listScope = JSON.stringify([connection.baseUrl, credentialRevision]);
  const probeScope = JSON.stringify([listScope, connection.model]);
  const keepingCredential = saved.configured && endpoint && endpoint.apiBase === resolveAddress(saved.baseUrl)?.apiBase;
  const destination = endpoint ? `${endpoint.loopback ? '本机地址' : '远程地址'}（${endpoint.origin}）` : '';
  const addressHint = addressError && addressVisited ? '请输入有效的 HTTP(S) 地址，地址中不能包含凭据、查询参数或片段。' : '';

  function updateModel(model: string) {
    setSaveState(undefined);
    setDraft(current => ({ ...current, model }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || !canSave) return;
    setSaveState('saving');
    try {
      if (await store.setModel(connection)) {
        setDraft({ apiKey: '' });
        setSaveState('saved');
      } else {
        setSaveState('error');
      }
    } catch {
      setSaveState('error');
    }
  }

  const savedDetails = saved.configured && (
    <dl className="model-saved-details">
      <div><dt>已保存的地址</dt><dd>{saved.baseUrl}</dd></div>
      <div><dt>已保存的模型 ID</dt><dd>{saved.model || '未指定'}</dd></div>
    </dl>
  );

  return (
    <article className="card model-connection" aria-labelledby="model-connection-heading">
      <header className="model-header">
        <div>
          <h2 id="model-connection-heading">模型连接</h2>
          <p className="model-detail">用于家庭共用的 AI 功能。API Key 由本机服务保存，保存后不再显示。</p>
        </div>
        <span className="model-tag" data-tone={saved.configured ? 'success' : undefined}>{saved.configured ? '连接已保存' : '尚未配置'}</span>
      </header>
      {!canEdit ? (
        <div className="model-read-only">
          <p>仅家庭所有者可以更改连接和运行测试。</p>
          {savedDetails}
        </div>
      ) : (
        <form onSubmit={save}>
          <fieldset className="model-form" disabled={saving}>
            <div className="model-service-fields">
              <div>
                <Field label="接口地址">
                  <input
                    inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false}
                    placeholder={localOllamaBase} value={address} aria-describedby="model-address-hint"
                    aria-invalid={addressHint ? true : undefined}
                    onBlur={() => setAddressVisited(true)}
                    onChange={event => {
                      const baseUrl = event.target.value;
                      setSaveState(undefined);
                      setCredentialRevision(current => current + 1);
                      setDraft(current => ({ ...current, baseUrl, apiKey: '' }));
                    }}
                  />
                </Field>
                <p id="model-address-hint" className="model-detail" data-tone={addressHint ? 'error' : undefined}>
                  {addressHint || (saved.configured && !connection.baseUrl ? '保存空白地址将停用当前连接。' : '可填写网关地址或服务商提供的 API 地址。')}
                </p>
              </div>
              <div>
                <Field label="API Key（选填）">
                  <input
                    type="password" autoComplete="off" value={draft.apiKey} aria-describedby="model-key-hint"
                    onChange={event => {
                      const apiKey = event.target.value;
                      setSaveState(undefined);
                      setCredentialRevision(current => current + 1);
                      setDraft(current => ({ ...current, apiKey }));
                    }}
                  />
                </Field>
                <p id="model-key-hint" className="model-detail">{keepingCredential ? '留空会沿用此地址已保存的凭据（如有）。' : '服务要求鉴权时，请填写此地址对应的密钥。'}</p>
              </div>
            </div>
            <ModelPicker key={listScope} connection={connection} enabled={available && addressReady} modelId={modelId} onModel={updateModel} />
            <section className="model-checks" aria-labelledby="model-checks-heading">
              <div>
                <h3 id="model-checks-heading">能力测试</h3>
                <p className="model-detail">
                  {destination ? `测试发送到${destination}，由该服务处理。` : '填写接口地址和模型 ID 后可以测试。'}
                  测试内容为固定短句或生成的色块。
                </p>
              </div>
              <div className="model-probes" key={probeScope}>
                <Probe connection={connection} enabled={available && addressReady && !!connection.model} capability="text" />
                <Probe connection={connection} enabled={available && addressReady && !!connection.model} capability="image" />
              </div>
            </section>
            <div className="model-footer">
              <div>
                <p className="model-result" role="status" data-tone={saveState === 'saved' ? 'success' : saveState === 'error' ? 'error' : undefined}>
                  {saving ? '正在保存连接…'
                    : saveState === 'saved' && !dirty ? '连接已保存。'
                    : saveState === 'error' ? '保存未确认，请查看页面上方的保存状态。'
                    : !available ? '连接本地服务后可获取模型、测试和保存。'
                    : dirty ? '当前修改尚未保存。'
                    : '此处的能力测试使用当前填写的配置。'}
                </p>
                {dirty && savedDetails}
              </div>
              <button type="submit" className="btn" disabled={!canSave}>{saving ? '正在保存…' : '保存连接'}</button>
            </div>
          </fieldset>
        </form>
      )}
    </article>
  );
}

function ModelPicker({ connection, enabled, modelId, onModel }: {
  connection: Connection; enabled: boolean; modelId: string; onModel: (model: string) => void;
}) {
  const [entries, setEntries] = useState<ModelEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>();
  const [query, setQuery] = useState('');
  const [imageOnly, setImageOnly] = useState(false);
  const [manual, setManual] = useState(false);
  const pending = useRef<AbortController>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function discover() {
    if (busy || !enabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setResult({ message: '正在获取模型列表…' });
    try {
      const result = await checkModel<Catalogue>(connection, 'list', controller.signal);
      if (controller.signal.aborted) return;
      const byId = new Map<string, ModelEntry>((result.models ?? []).map(id => [id, { id }]));
      for (const entry of result.entries ?? []) byId.set(entry.id, entry);
      const discovered = [...byId.values()];
      setEntries(discovered);
      setResult({ message: discovered.length ? `找到 ${discovered.length} 个模型。` : '模型列表为空，可以手动填写模型 ID。' });
    } catch (error) {
      if (!controller.signal.aborted) setResult({ message: `获取模型失败 · ${errorDetail(error)}`, tone: 'error' });
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  const listed = entries.length > 0 && !manual;
  const search = query.trim().toLowerCase();
  const visible = entries.filter(entry => (!imageOnly || entry.inputs?.includes('image')) &&
    [entry.id, entry.label, entry.provider].some(value => value?.toLowerCase().includes(search)));
  const selected = entries.find(entry => entry.id === connection.model);
  const labelOf = (entry: ModelEntry) => [entry.label === entry.id ? undefined : entry.label, entry.id, entry.provider, imageStatus(entry)].filter(Boolean).join(' · ');

  return (
    <section className="model-picker" aria-labelledby="model-picker-heading">
      <header className="model-picker-head">
        <div>
          <h3 id="model-picker-heading">模型选择</h3>
          <p className="model-detail model-discovery-status" role="status" data-tone={result?.tone}>
            {result?.message ?? '从接口获取模型列表，或直接填写模型 ID。'}
          </p>
        </div>
        <button type="button" className="btn-ghost" disabled={!enabled || busy} onClick={discover}>
          {busy ? '正在获取…' : entries.length ? '刷新模型列表' : '获取模型列表'}
        </button>
      </header>
      {listed ? (
        <div className="model-catalogue">
          <div className="model-search-row">
            <Field label="搜索模型">
              <input
                type="search" placeholder="名称、提供方或 ID" value={query}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
              />
            </Field>
            <label className="model-filter">
              <input type="checkbox" checked={imageOnly} onChange={event => setImageOnly(event.target.checked)} />
              仅标注支持图片
            </label>
          </div>
          <Field label="可用模型">
            <select
              value={visible.some(entry => entry.id === connection.model) ? connection.model : ''}
              onChange={event => onModel(event.target.value)} disabled={!visible.length} aria-describedby="model-match-count"
            >
              <option value="" disabled>选择模型</option>
              {visible.map(entry => <option key={entry.id} value={entry.id}>{labelOf(entry)}</option>)}
            </select>
          </Field>
          <p id="model-match-count" className="model-detail" role="status">
            {visible.length ? `${visible.length} 个匹配模型` : '没有匹配的模型。试试其他关键词、取消筛选，或手动输入 ID。'}
          </p>
        </div>
      ) : (
        <Field label="模型 ID">
          <input value={modelId} placeholder="例如 llama3.1" autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={event => onModel(event.target.value)} />
        </Field>
      )}
      <div className="model-picker-footer">
        {listed && connection.model && (
          <p className="model-detail model-selection" role="status">
            <strong>当前模型</strong> <span>{selected?.label && selected.label !== selected.id ? `${selected.label} · ` : ''}{connection.model}</span>
            {selected?.provider && <> · {selected.provider}</>}
            {' · '}{selected ? imageStatus(selected) : '图片能力未知'}
          </p>
        )}
        {entries.length > 0 && <button type="button" className="btn-text" onClick={() => setManual(value => !value)}>{listed ? '手动输入模型 ID' : '从列表选择'}</button>}
      </div>
    </section>
  );
}

function Probe({ connection, enabled, capability }: { connection: Connection; enabled: boolean; capability: Capability }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>();
  const pending = useRef<AbortController>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const label = capability === 'text' ? '文字' : '图片';

  async function run() {
    if (busy || !enabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setResult({ message: `正在测试${label}能力…` });
    try {
      await checkModel(connection, capability, controller.signal);
      if (!controller.signal.aborted) setResult({ message: `${label}测试通过`, tone: 'success' });
    } catch (error) {
      if (!controller.signal.aborted) setResult({ message: `${label}测试失败 · ${errorDetail(error)}`, tone: 'error' });
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <div className="model-probe">
      <button type="button" className="btn-ghost" disabled={!enabled || busy} onClick={run}>{busy ? `测试${label}中…` : `测试${label}能力`}</button>
      <p className="model-result" role="status" data-tone={result?.tone}>{result?.message ?? `${label}未测试`}</p>
    </div>
  );
}
