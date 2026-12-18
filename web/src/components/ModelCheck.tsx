import { useEffect, useRef, useState, type FormEvent } from 'react';
import { localOllamaBase, modelEndpoint } from '../../../shared/modelEndpoint';
import { api, errorDetail } from '../api/client';
import { useStore, type ModelConnection, type ModelSettingsDraft } from '../store';
import { Field } from './ui';
import './model-connection.css';

type Capability = 'text' | 'image' | 'image_gen' | 'image_edit';
type Connection = ModelConnection & { imageModel?: ModelSettingsDraft['imageModel'] };
type ModelEntry = { id: string; label?: string; provider?: string; inputs?: Capability[] };
type Catalogue = { models?: string[]; entries?: ModelEntry[] };
type ModelDraft = { baseUrl?: string; model?: string; apiKey: string };
type Result = { message: string; tone?: 'success' | 'error' };

function checkModel<T>(connection: Connection, capability: 'list' | Capability, signal: AbortSignal) {
  return api<T>('/api/model/check', { method: 'POST', body: JSON.stringify({ ...connection, capability }), signal }, capability === 'image_gen' || capability === 'image_edit' ? 95_000 : 35_000);
}

function resolveAddress(value: string) {
  try { return modelEndpoint(value); }
  catch { return null; }
}

function imageStatus(entry: ModelEntry) {
  if (entry.inputs === undefined) return '图片能力未知';
  return entry.inputs.includes('image') ? '标注支持图片' : '未标注图片输入';
}

function useConnection(saved: Omit<ModelConnection, 'apiKey'>) {
  const [draft, setDraft] = useState<ModelDraft>({ apiKey: '' });
  const [revision, setRevision] = useState(0);
  const address = draft.baseUrl ?? saved.baseUrl;
  const modelId = draft.model ?? saved.model;
  const value = { baseUrl: address.trim(), model: modelId.trim(), apiKey: draft.apiKey.trim() };
  const dirty = value.baseUrl !== saved.baseUrl || value.model !== saved.model || !!value.apiKey;
  function update(change: Partial<ModelDraft>) {
    if ('apiKey' in change) setRevision(n => n + 1);
    setDraft(current => ({ ...current, ...change }));
  }
  return { address, modelId, value, dirty, update, apiKey: draft.apiKey, revision, reset: () => setDraft({ apiKey: '' }) };
}

export function ModelSettings({ canEdit }: { canEdit: boolean }) {
  const store = useStore();
  const chat = useConnection(store.model);
  const image = useConnection(store.imageModel);
  const [reuse, setReuse] = useState<boolean>();
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>();
  const shared = reuse ?? store.imageModel.useSameEndpoint;
  const imageModel = { ...image.value, useSameEndpoint: shared, ...(shared && { baseUrl: '', apiKey: '' }) };
  const input = { ...chat.value, imageModel };
  const dirty = chat.dirty || shared !== store.imageModel.useSameEndpoint ||
    (shared ? image.value.model !== store.imageModel.model : image.dirty);
  const available = store.source === 'api';
  const saving = saveState === 'saving';
  const invalid = [chat.value, ...(shared ? [] : [image.value])].some(value =>
    value.baseUrl ? !resolveAddress(value.baseUrl) : !!value.apiKey);
  const missingImageBase = !!imageModel.model && !(shared ? chat : image).value.baseUrl;
  const canSave = available && dirty && !invalid && !missingImageBase && !store.saving && !saving;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || !canSave) return;
    setSaveState('saving');
    if (await store.setModel(input)) {
      chat.reset();
      image.reset();
      setReuse(undefined);
      setSaveState('saved');
    } else setSaveState('error');
  }

  function group(picture: boolean) {
    const saved = picture ? store.imageModel : store.model;
    const draft = picture ? image : chat;
    const service = picture && shared ? chat : draft;
    const endpoint = resolveAddress(service.value.baseUrl);
    const keeping = !!endpoint && endpoint.apiBase === resolveAddress(saved.baseUrl)?.apiBase;
    // Scope probe results to a specific endpoint and credential revision without putting secrets in keys.
    const scope = JSON.stringify([service.value.baseUrl, service.revision, picture && shared]);
    const connection = picture ? input : chat.value;
    const enabled = available && !!endpoint;
    const heading = picture ? '图片生成模型' : '文本与识图模型';
    return <section className="model-group" aria-label={heading}>
      <header className="model-header">
        <h3>{heading}</h3>
        <span className="model-tag" data-tone={saved.configured ? 'success' : undefined}>{saved.configured ? '已配置' : '尚未配置'}</span>
      </header>
      {!canEdit ? <p className="model-detail">{saved.model || '未指定模型'} · {service.value.baseUrl || '未指定地址'}</p> : <>
        {picture && <label className="model-filter">
          <input type="checkbox" checked={shared} onChange={event => { setReuse(event.target.checked); setSaveState(undefined); }} />
          复用文本模型的地址与密钥
        </label>}
        {picture && shared ? <p className="model-detail model-reuse-hint">{endpoint ? '当前地址 · ' + endpoint.apiBase : '请先填写文本模型的接口地址，或取消复用后独立配置。'}</p> :
          <div className="model-service-fields">
            <div>
              <Field label={picture ? '生图接口地址' : '接口地址'}>
                <input inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false}
                  placeholder={picture ? 'https://…/v1' : localOllamaBase} value={draft.address}
                  aria-invalid={!!draft.value.baseUrl && !endpoint}
                  onChange={event => { setSaveState(undefined); draft.update({ baseUrl: event.target.value, apiKey: '' }); }} />
              </Field>
              <p className="model-detail" data-tone={draft.value.baseUrl && !endpoint ? 'error' : undefined}>
                {draft.value.baseUrl && !endpoint ? '请输入不含凭据和查询参数的 HTTP(S) 地址。' :
                  saved.baseUrl && !draft.value.baseUrl ? '保存空白地址将停用原连接。' : '填写 OpenAI 兼容接口地址。'}
              </p>
            </div>
            <div>
              <Field label={picture ? '生图 API Key（选填）' : 'API Key（选填）'}>
                <input type="password" autoComplete="off" value={draft.apiKey}
                  onChange={event => { setSaveState(undefined); draft.update({ apiKey: event.target.value }); }} />
              </Field>
              <p className="model-detail">{keeping ? '留空会沿用此地址已保存的凭据（如有）。' : '需要鉴权时填写，换地址后请重新输入。'}</p>
            </div>
          </div>}
        <ModelPicker key={scope} connection={connection} enabled={enabled} modelId={draft.modelId}
          onModel={model => { setSaveState(undefined); draft.update({ model }); }} />
        <div className="model-checks">
          <p className="model-detail">{picture ? '生图和编辑测试会分别请求一张图片，可能产生费用。' : '文本测试发送固定短句，识图测试发送纯色色块。'}
            {endpoint && ` 发送至 ${endpoint.origin}`}</p>
          <div className="model-probes" key={JSON.stringify([scope, draft.value.model])}>
            {(picture ? ['image_gen', 'image_edit'] as const : ['text', 'image'] as const).map(capability =>
              <Probe key={capability} connection={connection} enabled={enabled && !!draft.value.model} capability={capability} />)}
          </div>
        </div>
      </>}
    </section>;
  }

  return <article className="card model-connection" aria-labelledby="model-connection-heading">
    <header>
      <h2 id="model-connection-heading">模型连接</h2>
      <p className="model-detail">{canEdit ? '家庭共用配置。密钥仅由本机服务保存，测试使用当前填写的内容。' : '仅家庭所有者可以更改连接和运行测试。'}</p>
    </header>
    <form onSubmit={save}>
      <fieldset className="model-form" disabled={saving}>
        <div className="model-groups">{group(false)}{group(true)}</div>
        {canEdit && <div className="model-footer">
          <p className="model-result" role="status" data-tone={saveState === 'error' || missingImageBase ? 'error' : undefined}>
            {saving ? '正在保存连接…' : saveState === 'error' ? '保存未确认，请查看页面上方的保存状态。'
              : !available ? '连接本地服务后可获取模型、测试和保存。'
              : missingImageBase ? '请填写图片生成模型使用的接口地址。'
              : dirty ? '当前修改尚未保存。' : saveState === 'saved' ? '连接已保存。' : '两组模型配置一并保存。'}
          </p>
          <button type="submit" className="btn" disabled={!canSave}>{saving ? '正在保存…' : '保存连接'}</button>
        </div>}
      </fieldset>
    </form>
  </article>;
}

function ModelPicker({ connection, enabled, modelId, onModel }: {
  connection: Connection; enabled: boolean; modelId: string; onModel: (model: string) => void;
}) {
  const picture = !!connection.imageModel;
  const selectedId = modelId.trim();
  const heading = picture ? 'image-picker' : 'model-picker';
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
  const selected = entries.find(entry => entry.id === selectedId);
  const labelOf = (entry: ModelEntry) => [entry.label === entry.id ? undefined : entry.label, entry.id, entry.provider, !picture && imageStatus(entry)].filter(Boolean).join(' · ');

  return (
    <section className="model-picker" aria-labelledby={heading}>
      <header className="model-picker-head">
        <div>
          <h3 id={heading}>模型选择</h3>
          <p className="model-detail model-discovery-status" role="status" data-tone={result?.tone}>
            {result?.message ?? '从接口获取模型列表，或直接填写模型 ID。'}
          </p>
        </div>
        <button type="button" className="btn-ghost" disabled={!enabled || busy} onClick={discover}>
          {busy ? '正在获取…' : entries.length ? '刷新模型列表' : picture ? '获取生图列表' : '获取模型列表'}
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
            {!picture && <label className="model-filter">
              <input type="checkbox" checked={imageOnly} onChange={event => setImageOnly(event.target.checked)} />
              仅标注支持图片
            </label>}
          </div>
          <Field label="可用模型">
            <select
              value={visible.some(entry => entry.id === selectedId) ? selectedId : ''}
              onChange={event => onModel(event.target.value)} disabled={!visible.length} aria-describedby={heading + '-count'}
            >
              <option value="" disabled>选择模型</option>
              {visible.map(entry => <option key={entry.id} value={entry.id}>{labelOf(entry)}</option>)}
            </select>
          </Field>
          <p id={heading + '-count'} className="model-detail" role="status">
            {visible.length ? `${visible.length} 个匹配模型` : '没有匹配的模型。试试其他关键词、取消筛选，或手动输入 ID。'}
          </p>
        </div>
      ) : (
        <Field label={picture ? '生图模型 ID' : '模型 ID'}>
          <input value={modelId} placeholder={picture ? '例如 gpt-image-1' : '例如 llama3.1'} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={event => onModel(event.target.value)} />
        </Field>
      )}
      <div className="model-picker-footer">
        {listed && selectedId && (
          <p className="model-detail model-selection" role="status">
            <strong>当前模型</strong> <span>{selected?.label && selected.label !== selected.id ? `${selected.label} · ` : ''}{selectedId}</span>
            {selected?.provider && <> · {selected.provider}</>}
            {!picture && ' · ' + (selected ? imageStatus(selected) : '图片能力未知')}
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
  const label = { text: '文本', image: '识图', image_gen: '生图', image_edit: '编辑' }[capability];

  async function run() {
    if (busy || !enabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setResult({ message: `正在测试${label}能力…` });
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start) + ' ms';
    try {
      await checkModel(connection, capability, controller.signal);
      if (!controller.signal.aborted) setResult({ message: `${label}测试通过 · ${elapsed()}`, tone: 'success' });
    } catch (error) {
      if (!controller.signal.aborted) setResult({ message: `${label}测试失败 · ${elapsed()} · ${errorDetail(error)}`, tone: 'error' });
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
