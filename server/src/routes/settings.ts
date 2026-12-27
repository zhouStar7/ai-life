import { validAppearance } from '../../../shared/theme.js';
import type { PrismaClient, Profile } from '@prisma/client';
import type { Hono } from 'hono';
import { DEFAULT_HA_BASE } from '../adapters/home-assistant.js';
import type { HomeBridge } from '../homeBridge.js';
import { checkCapability, discoverModels, ModelError } from '../adapters/model.js';
import { modelEndpoint } from '../../../shared/modelEndpoint.js';
import { checkImageModel } from '../adapters/imageModel.js';
import { readWeather, weatherHost, weatherCredentials, weatherSettings } from '../adapters/weather.js';
import { readSnapshot } from '../snapshot.js';
import { currentMemberId } from '../requestContext.js';

function sameModelEndpoint(left: string, right: string) {
  if (left === right) return true;
  try { return modelEndpoint(left).apiBase === modelEndpoint(right).apiBase; } catch { return false; }
}

type ConnectionDraft = { baseUrl?: string; apiKey?: string; model?: string };
function connection(input: ConnectionDraft, base: string, name: string, key: string) {
  const baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl.trim() : base;
  const model = typeof input.model === 'string' ? input.model.trim() : name;
  const supplied = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  return { baseUrl, model, apiKey: baseUrl ? supplied || (sameModelEndpoint(baseUrl, base) ? key : '') : '' };
}

function modelDraft(profile: Profile, body: ConnectionDraft & { imageModel?: ConnectionDraft & { useSameEndpoint?: boolean } }) {
  const chat = connection(body, profile.modelBase, profile.modelName, profile.modelKey);
  const input = body.imageModel ?? {};
  const shared = input.useSameEndpoint ?? profile.imageModelUseSameEndpoint ?? true;
  const image = connection(input, profile.imageModelBase, profile.imageModelName, profile.imageModelKey);
  if (shared) return { chat, shared, image: { ...chat, model: image.model } };
  return { chat, shared, image };
}

function weatherDraft(profile: Profile, body: { apiHost?: string; apiKey?: string; clear?: boolean }) {
  if (body.clear === true) return { weatherProvider: 'open-meteo-only', weatherApiHost: '', weatherApiKey: '' };
  const previous = weatherCredentials(profile);
  const raw = typeof body.apiHost === 'string' ? body.apiHost.trim() : previous?.host;
  const key = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  if (!raw && !key && !previous) return {};
  const host = weatherHost(raw ?? '');
  if (!host || (!key && host !== previous?.host)) return null;
  if (!key) return {};
  return { weatherProvider: 'qweather', weatherApiHost: host, weatherApiKey: key };
}

const weatherInputError = '请填写和风天气专属 API Host 和密钥，更换地址时需重新填写密钥';
function validCity(city: unknown): city is string {
  return typeof city === 'string' && city.trim().length > 0 && city.length <= 100;
}

export function registerSettings(app: Hono, db: PrismaClient, bridge?: HomeBridge) {
  app.get('/api/settings/appearance', async (c) => {
    const state = await db.memberState.findUniqueOrThrow({ where: { memberId: currentMemberId() } });
    return c.json({
      configured: state.themeConfigured,
      lightTheme: state.themeLight,
      followSystem: state.themeFollowSystem,
      darkLocked: state.themeDarkLocked,
    });
  });

  app.put('/api/settings/appearance', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    if (!validAppearance(body)) return c.json({ error: 'invalid' }, 400);
    await db.memberState.update({
      where: { memberId: currentMemberId() },
      data: {
        themeLight: body.lightTheme, themeFollowSystem: body.followSystem,
        themeDarkLocked: body.darkLocked, themeConfigured: true,
      },
    });
    return c.json(body);
  });

  app.put('/api/notices', async (c) => {
    const body = await c.req.json();
    const where = { memberId: currentMemberId() };
    const current = await db.notice.findUniqueOrThrow({ where });
    await db.notice.update({
      where,
      data: {
        outfit: typeof body.outfit === 'boolean' ? body.outfit : current.outfit,
        budget: typeof body.budget === 'boolean' ? body.budget : current.budget,
        device: typeof body.device === 'boolean' ? body.device : current.device,
      },
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.put('/api/model', async (c) => {
    const body = await c.req.json();
    const current = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    const { chat, shared, image } = modelDraft(current, body);
    try {
      if (chat.baseUrl) modelEndpoint(chat.baseUrl);
      if (image.baseUrl) modelEndpoint(image.baseUrl);
    } catch { return c.json({ error: '请输入不含凭据和查询参数的 HTTP(S) 接口地址' }, 400); }
    if (typeof shared !== 'boolean' || (body.imageModel && image.model && !image.baseUrl)) {
      return c.json({ error: '请填写图片生成模型的接口地址' }, 400);
    }
    await db.profile.update({
      where: { id: 'local' },
      data: {
        modelBase: chat.baseUrl, modelName: chat.model, modelKey: chat.apiKey,
        imageModelUseSameEndpoint: shared, imageModelName: image.model,
        imageModelBase: shared ? '' : image.baseUrl, imageModelKey: shared ? '' : image.apiKey,
      },
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/model/check', async (c) => {
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    const raw = await c.req.text();
    let body;
    try { body = raw ? JSON.parse(raw) : {}; } catch { return c.json({ error: 'invalid' }, 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid' }, 400);
    const capability = body.capability ?? 'text';
    if (!['list', 'text', 'image', 'image_gen', 'image_edit'].includes(capability)) return c.json({ error: 'invalid' }, 400);
    const { chat, image } = modelDraft(profile, body);
    const picture = capability === 'image_gen' || capability === 'image_edit';
    const config = picture || (capability === 'list' && body.imageModel) ? image : chat;
    const { baseUrl, model } = config;
    try { modelEndpoint(baseUrl); } catch { return c.json({ error: '请填写有效的模型接口地址' }, 400); }
    try {
      if (capability === 'list') {
        const entries = (await discoverModels(config)).filter(entry =>
          !config.apiKey || ![entry.id, entry.label, entry.provider].some(value => value?.includes(config.apiKey)));
        return c.json({ models: entries.map(entry => entry.id), entries });
      }
      if (!model) return c.json({ error: '请选择或填写模型名称' }, 400);
      if (picture) await checkImageModel(config, capability === 'image_edit');
      else await checkCapability(config, capability);
      return c.json({ model, capability });
    } catch (error) {
      if (error instanceof ModelError) return c.json({ error: error.message, code: error.code, upstreamStatus: error.upstreamStatus }, 502);
      throw error;
    }
  });

  app.put('/api/home', async (c) => {
    const body = await c.req.json();
    const current = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    const haBase = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : current.haBase;
    const haToken = typeof body.token === 'string' && body.token ? body.token : current.haToken;
    await db.profile.update({ where: { id: 'local' }, data: { haBase: haBase || DEFAULT_HA_BASE, haToken } });
    if (haBase !== current.haBase || (typeof body.token === 'string' && body.token)) {
      await db.sessionState.update({
        where: { id: 'local' },
        data: { haConnected: false, haRealtimeConnected: false, haLastError: '', haScenes: '{}' },
      });
      void bridge?.restart();
    }
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.put('/api/weather', async (c) => {
    const body = await c.req.json();
    const where = { id: 'local' };
    const profile = await db.profile.findUniqueOrThrow({ where });
    const data = weatherDraft(profile, body);
    if (!data) return c.json({ error: weatherInputError }, 400);
    if (body.city !== undefined && !validCity(body.city) && body.city !== '') return c.json({ error: '请输入城市名称' }, 400);
    const session = await db.sessionState.findUniqueOrThrow({ where });
    const city = body.city?.trim() ?? session.weatherCity;
    if (Object.keys(data).length) await db.profile.update({ where, data });
    if (city !== session.weatherCity || Object.keys(data).length) {
      await db.sessionState.update({ where, data: {
        weatherCity: city, weatherOn: false, weatherLabel: '天气未知', weatherSource: '', weatherUpdatedAt: '',
      } });
    }
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/weather/check', async (c) => {
    const body = await c.req.json();
    if (!validCity(body.city)) return c.json({ error: '请输入城市名称' }, 400);
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    const draft = weatherDraft(profile, body);
    if (!draft) return c.json({ error: weatherInputError }, 400);
    const config = { ...profile, ...draft };
    const custom = weatherSettings(config).provider === 'custom' ? process.env.WEATHER_URL : undefined;
    const report = await readWeather(custom, body.city.trim(), weatherCredentials(config));
    return c.json(report);
  });

  app.post('/api/weather/refresh', async (c) => {
    const where = { id: 'local' };
    const previous = await db.sessionState.findUniqueOrThrow({ where });
    const profile = await db.profile.findUniqueOrThrow({ where });
    const body = await c.req.json().catch(() => ({}));
    const city = body.city ?? previous.weatherCity;
    const custom = weatherSettings(profile).provider === 'custom' ? process.env.WEATHER_URL : undefined;
    if (!validCity(city) && !(city === '' && custom)) return c.json({ error: '请输入城市名称' }, 400);
    const report = await readWeather(custom, city.trim(), weatherCredentials(profile), true);
    const { weatherOn, weatherSource, weatherLabel, weatherUpdatedAt } = report;
    const sameCity = previous.weatherCity === city.trim() && previous.weatherSource === weatherSource;
    await db.sessionState.update({
      where,
      data: { weatherOn, weatherSource, weatherLabel, weatherCity: city.trim(),
        weatherUpdatedAt: weatherUpdatedAt || (sameCity ? previous.weatherUpdatedAt : '') },
    });
    return c.json({ snapshot: await readSnapshot(db), report });
  });
}
