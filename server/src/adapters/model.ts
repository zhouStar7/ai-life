import { modelEndpoint } from '../../../shared/modelEndpoint.js';

export type ModelConfig = { baseUrl: string; apiKey: string; model: string };

export type ChatContent =
  | string
  | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;

type ModelEntry = { id: string; label?: string; provider?: string; inputs?: ('text' | 'image')[] };

const modelErrors = {
  timeout: '连接超时，请检查服务后重试',
  unreachable: '无法连接模型接口，请确认服务正在运行且地址正确',
  unauthorized: '模型服务拒绝了凭据，请核对 API Key',
  forbidden: '当前凭据无权访问模型服务，请检查权限',
  quota_exhausted: '上游模型额度已用完，请切换模型来源或等额度恢复',
  rate_limited: '模型服务请求过于频繁，请稍后再试',
  model_not_found: '该模型不可用，请刷新列表并选择完整的模型 ID',
  endpoint_not_found: '接口没有提供所需的 OpenAI 兼容路由，请核对接口地址',
  unsupported_input: '该模型或接口拒绝了图片输入，请选择支持图片的模型',
  upstream_unavailable: '模型服务暂时不可用，请稍后再试',
  upstream_rejected: '模型服务拒绝了这次请求，请核对模型和接口地址',
  invalid_response: '接口返回的内容不符合 OpenAI 兼容格式，请核对接口地址',
  empty_response: '模型没有返回可用的文字，请重试或更换模型',
  unexpected_probe_answer: '模型返回了文字，但未识别出测试色块，请确认模型支持图片输入',
};

export class ModelError extends Error {
  constructor(readonly code: keyof typeof modelErrors, readonly upstreamStatus?: number) {
    super(modelErrors[code]);
  }
}

async function requestModel(url: string, apiKey: string, signal: AbortSignal, body?: string | FormData) {
  const headers = new Headers();
  try {
    if (apiKey) headers.set('authorization', `Bearer ${apiKey}`);
  } catch {
    throw new ModelError('unauthorized');
  }
  if (typeof body === 'string') headers.set('content-type', 'application/json');
  try {
    return await fetch(url, { redirect: 'error', signal, headers, ...(body ? { method: 'POST', body } : {}) });
  } catch (error) {
    throw new ModelError(signal.aborted || (error instanceof Error && error.name === 'TimeoutError') ? 'timeout' : 'unreachable');
  }
}

async function modelResponseError(response: Response, image = false) {
  const status = response.status;
  // Read upstream diagnostics only to classify the error. Never return them to the UI.
  const raw = await response.text().catch(() => '');
  let diagnostic = raw;
  try {
    const body = JSON.parse(raw);
    const error = body?.error ?? body;
    if (error && typeof error === 'object') {
      diagnostic = [error.code, error.type, error.message].filter(value => typeof value === 'string').join(' ');
    }
  } catch { /* Some proxies return plain-text errors. */ }
  diagnostic = diagnostic.toLowerCase();
  if (status === 401) return new ModelError('unauthorized', status);
  if (status === 403) return new ModelError('forbidden', status);
  if (status === 402 || (status === 429 && /insufficient_quota|exhausted quota|quota (?:has been )?(?:exceeded|exhausted)|billing_hard_limit/.test(diagnostic))) {
    return new ModelError('quota_exhausted', status);
  }
  if (status === 429) return new ModelError('rate_limited', status);
  if (/model_not_found|model.{0,100}(?:not found|does not exist|unknown|not available)|unknown model/.test(diagnostic)) {
    return new ModelError('model_not_found', status);
  }
  if (image && (status === 400 || status === 415 || status === 422)
    && /image|vision|multimodal/.test(diagnostic)) return new ModelError('unsupported_input', status);
  if (status === 404 || status === 405) return new ModelError('endpoint_not_found', status);
  return new ModelError(status >= 500 ? 'upstream_unavailable' : 'upstream_rejected', status);
}

export async function compatibleRequest(config: ModelConfig, path: string, signal: AbortSignal, body?: string | FormData, image = false) {
  const { apiBase, fallbackBase } = modelEndpoint(config.baseUrl);
  const response = await requestModel(`${apiBase}${path}`, config.apiKey, signal, body);
  if (response.ok) return response;
  const failure = await modelResponseError(response, image);
  if (failure.code !== 'endpoint_not_found' || !fallbackBase) throw failure;
  const fallback = await requestModel(`${fallbackBase}${path}`, config.apiKey, signal, body);
  if (!fallback.ok) throw await modelResponseError(fallback, image);
  return fallback;
}

export async function readModelJson(response: Response) {
  try { return await response.json(); } catch (error) {
    if (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)) throw new ModelError('timeout');
    throw new ModelError('invalid_response', response.status);
  }
}

export async function complete(config: ModelConfig, messages: { role: string; content: ChatContent }[]) {
  const body = JSON.stringify({ model: config.model || 'local', temperature: 0.2, messages });
  const image = messages.some(message => Array.isArray(message.content) && message.content.some(part => part.type === 'image_url'));
  const response = await compatibleRequest(config, '/chat/completions', AbortSignal.timeout(30_000), body, image);
  const result = await readModelJson(response);
  if (!Array.isArray(result?.choices) || result.choices.length === 0) throw new ModelError('invalid_response', response.status);
  const content = result.choices[0]?.message?.content;
  const text = Array.isArray(content)
    ? content.filter(part => (part?.type === 'text' || part?.type === 'output_text') && typeof part.text === 'string').map(part => part.text).join('')
    : content;
  if (typeof text !== 'string' || !text.trim()) throw new ModelError('empty_response', response.status);
  return text;
}

export async function discoverModels(config: ModelConfig) {
  const { ollama, origin } = modelEndpoint(config.baseUrl);
  const signal = AbortSignal.timeout(10_000);
  if (ollama) {
    const response = await requestModel(`${origin}/api/tags`, config.apiKey, signal);
    if (response.ok) return modelEntries((await readModelJson(response))?.models, 'name');
    const failure = await modelResponseError(response);
    if (failure.code !== 'endpoint_not_found') throw failure;
  }
  const response = await compatibleRequest(config, '/models', signal);
  return modelEntries((await readModelJson(response))?.data, 'id');
}

function modelEntries(rows: unknown, key: 'name' | 'id'): ModelEntry[] {
  if (!Array.isArray(rows)) throw new ModelError('invalid_response');
  const entries = new Map<string, ModelEntry>();
  for (const row of rows) {
    const id = typeof row?.[key] === 'string' ? row[key].trim() : '';
    if (!id) continue;
    const label = typeof row.display_name === 'string' ? row.display_name.trim()
      : key === 'id' && typeof row.name === 'string' ? row.name.trim() : '';
    const provider = typeof row.owned_by === 'string' ? row.owned_by.trim() : '';
    const advertised = row.modalities?.input ?? row.architecture?.input_modalities ?? row.input_modalities;
    const inputs = Array.isArray(advertised) && advertised.every(value => typeof value === 'string')
      ? (['text', 'image'] as const).filter(input => advertised.some(value => value.toLowerCase() === input)) : undefined;
    const entry = { id, ...(label && { label }), ...(provider && { provider }), ...(inputs && { inputs }) };
    entries.set(id, { ...entries.get(id), ...entry });
  }
  if (rows.length && !entries.size) throw new ModelError('invalid_response');
  return [...entries.values()].sort((a, b) => a.id.localeCompare(b.id));
}

// A generated 64 × 64 red RGB PNG. The question deliberately omits the expected color.
export const probeImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLep8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3IPanc8OLDQitxAAAAAElFTkSuQmCC';

export async function checkCapability(config: ModelConfig, capability: 'text' | 'image') {
  const content: ChatContent = capability === 'image' ? [
    { type: 'text', text: 'What color fills this image? Answer with one English color word.' },
    { type: 'image_url', image_url: { url: probeImage } },
  ] : 'Reply with the single word OK.';
  const answer = await complete(config, [{ role: 'user', content }]);
  if (capability === 'image') {
    const normalized = answer.replace(/[^\p{L}\s]/gu, ' ').trim().replace(/\s+/g, ' ');
    if (!/^(?:(?:the )?(?:image|color|colour) is |(?:the )?color(?: of the image)? is |(?:it is|it s) )?(?:solid |bright |pure )?(?:red|红色|红)$/i.test(normalized)) {
      throw new ModelError('unexpected_probe_answer');
    }
  }
}
