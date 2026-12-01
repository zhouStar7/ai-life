import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { Hono } from 'hono';
import { registerSettings } from './routes/settings.js';
import { localOllamaBase, modelDestination } from '../../shared/modelEndpoint.js';

const app = new Hono();
registerSettings(app, { profile: { findUniqueOrThrow: async () => ({ modelBase: localOllamaBase, modelName: 'fake-model', modelKey: 'test-only' }) } } as unknown as PrismaClient);
const check = (body?: unknown) => app.request('/api/model/check', { method: 'POST', body: JSON.stringify(body) });

test('discover Ollama and compatible models from the configured destination only', async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    if (url === 'http://127.0.0.1:11434/api/tags') {
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer test-only');
      return Response.json({ models: [{ name: 'fake-b' }, { name: 'fake-a' }, { name: 'fake-a' }] });
    }
    assert.equal(url, 'https://provider.invalid/v1/models');
    assert.equal(new Headers(options.headers).get('authorization'), null);
    return Response.json({ data: [
      { id: 'demo/vision', display_name: 'Demo Vision', owned_by: 'demo', modalities: { input: ['text', 'IMAGE', 'audio'] } },
      { id: 'demo/text', name: 'Demo Text', architecture: { input_modalities: ['text'] } },
      { id: 'demo/vision' },
      { name: 'missing-id' },
    ] });
  });
  for (const baseUrl of [undefined, 'http://127.0.0.1:11434/api/tags']) {
    assert.deepEqual(await (await check({ capability: 'list', baseUrl })).json(), {
      models: ['fake-a', 'fake-b'], entries: [{ id: 'fake-a' }, { id: 'fake-b' }],
    });
  }
  assert.deepEqual(await (await check({ capability: 'list', baseUrl: 'https://provider.invalid/v1/chat/completions' })).json(), {
    models: ['demo/text', 'demo/vision'],
    entries: [
      { id: 'demo/text', label: 'Demo Text', inputs: ['text'] },
      { id: 'demo/vision', label: 'Demo Vision', provider: 'demo', inputs: ['text', 'image'] },
    ],
  });
  assert.equal(calls.length, 3);
});

test('support text and image separately and ignore client-provided probe content', async t => {
  let imageReply = 'OK';
  const contents: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'http://127.0.0.1:11434/v1/chat/completions');
    const { model, messages } = JSON.parse(String(options.body));
    assert.equal(model, 'fake-model');
    assert.equal(messages.length, 1);
    const content = messages[0].content;
    contents.push(content);
    if (Array.isArray(content)) {
      assert.match(content[1].image_url.url, /^data:image\/png;base64,iVBOR/);
      assert.doesNotMatch(content[0].text, /red/i);
    } else { assert.equal(content, 'Reply with the single word OK.'); }
    assert.doesNotMatch(JSON.stringify(content), /private-input/);
    return Response.json({ choices: [{ message: { content: Array.isArray(content) ? imageReply : [{ type: 'text', text: 'OK, ready.' }] } }] });
  });
  assert.equal((await check()).status, 200);
  assert.equal((await check({ capability: 'image', image: 'private-input' })).status, 502);
  imageReply = '**The image is red.**';
  assert.deepEqual(await (await check({ capability: 'image' })).json(), { model: 'fake-model', capability: 'image' });
  assert.equal(contents.length, 3);
});

test('handle unavailable endpoints and malformed lists without exposing provider output', async t => {
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url);
    if (url.endsWith('/api/tags')) return new Response(null, { status: 404 });
    return Response.json({ error: 'provider-private-detail' });
  });
  const failed = await check({ capability: 'list' });
  assert.equal(failed.status, 502);
  assert.doesNotMatch(await failed.text(), /provider-private-detail/);
  assert.equal((await check({ capability: 'other' })).status, 400);
  assert.equal((await check({ capability: 'list', baseUrl: 'file:///tmp/test' })).status, 400);
  assert.deepEqual(urls, ['http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:11434/v1/models']);
});

test('surface a timeout without retrying the probe or disclosing provider data', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.ok(options.signal instanceof AbortSignal);
    throw new DOMException('private provider diagnostic', 'TimeoutError');
  });
  const response = await check({ capability: 'image' });
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: '连接超时，请检查服务后重试', code: 'timeout' });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('try /v1 for bare endpoints only when the compatible route is missing', async t => {
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    urls.push(url);
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer gateway-key');
    if (url === 'https://gateway.invalid/models') return new Response('Not found', { status: 404 });
    if (url === 'https://gateway.invalid/v1/models') return Response.json({ data: [{ id: 'provider/model' }] });
    if (url === 'https://gateway.invalid/chat/completions') return new Response(null, { status: 405 });
    assert.equal(url, 'https://gateway.invalid/v1/chat/completions');
    assert.equal(JSON.parse(String(options.body)).model, 'provider/model');
    return Response.json({ choices: [{ message: { content: 'OK' } }] });
  });
  const config = { baseUrl: 'https://gateway.invalid', model: 'provider/model', apiKey: 'gateway-key' };
  assert.deepEqual(await (await check({ ...config, capability: 'list' })).json(), {
    models: ['provider/model'], entries: [{ id: 'provider/model' }],
  });
  assert.equal((await check(config)).status, 200);
  assert.deepEqual(urls, [
    'https://gateway.invalid/models', 'https://gateway.invalid/v1/models',
    'https://gateway.invalid/chat/completions', 'https://gateway.invalid/v1/chat/completions',
  ]);
});

test('classify provider failures without forwarding raw output or retrying the model', async t => {
  let upstream: Response;
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => upstream);
  for (const { status, error, code } of [
    { status: 429, error: { type: 'rate_limit_error', message: 'Antigravity reported exhausted quota' }, code: 'quota_exhausted' },
    { status: 429, error: { code: 'rate_limit_exceeded' }, code: 'rate_limited' },
    { status: 404, error: { code: 'model_not_found' }, code: 'model_not_found' },
    { status: 400, error: { message: 'This model does not support image inputs' }, code: 'unsupported_input' },
    { status: 401, error: { code: 'invalid_api_key' }, code: 'unauthorized' },
  ]) {
    upstream = Response.json({ error: { ...error, private: 'mock-provider-secret' } }, { status });
    const response = await check({ baseUrl: 'https://gateway.invalid', capability: 'image' });
    assert.equal(response.status, 502);
    const result = await response.json();
    assert.equal(result.code, code);
    assert.equal(result.upstreamStatus, status);
    assert.doesNotMatch(JSON.stringify(result), /mock-provider-secret|Antigravity reported/);
  }
  assert.equal(fetchMock.mock.callCount(), 5);
});

test('destination labels distinguish loopback, remote and disabled endpoints without leaking URL secrets', () => {
  assert.match(modelDestination('http://[::1]:11434/v1'), /本机模型.*\[::1\]/);
  assert.match(modelDestination('https://provider.invalid/v1'), /远程模型.*provider.invalid/);
  assert.match(modelDestination(''), /未配置/);
  assert.doesNotMatch(modelDestination('https://provider.invalid/?secret=test-only'), /test-only/);
});
