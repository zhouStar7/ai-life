import type { PrismaClient, VoiceSpeaker } from '@prisma/client';
import {
  computeRoomEnvironments,
  isControllableDomain,
  resolveSafetyLevel,
  type HomeEntityView,
  type PreferenceSafety,
} from '../../../shared/home.js';
import { inferIngredientCategory, normalizeIngredientName, normalizeUnit, pantryExpiryInfo } from '../../../shared/diet.js';
import { complete } from '../adapters/model.js';
import { isInEchoWindow, speakViaXiaoAi, type XiaoAiSpeakResult } from '../adapters/xiaoai.js';
import { adopt } from '../agent/adopt.js';
import { recordArrangement } from '../agent/arrangements.js';
import { buildContext } from '../agent/context.js';
import { planFromModel, planIsUsable } from '../agent/planner.js';
import { buildArrangeMessages } from '../agent/prompt.js';
import { routeIntent } from '../agent/router.js';
import { estimateMeal, pickRecipe } from '../dietPlan.js';
import { homeActions, homeControlEngine } from '../homeActions.js';
import type { HomeBridge } from '../homeBridge.js';
import { readJson, uid } from '../ids.js';
import { outfitTargetDate } from '../../../shared/wardrobe.js';
import { isLocalDate, localDate } from '../localDate.js';
import { centsToYuan, yuanToCents } from '../money.js';
import { contextualDb, requestContext } from '../requestContext.js';
import { readSnapshot } from '../snapshot.js';
import { planOutfit } from '../wardrobePlan.js';

export interface VoiceIngressInput {
  utterance: string;
  source?: 'homemate' | 'ha_xiaoai' | 'webhook' | 'simulator';
  speakerId?: string;
  areaId?: string;
  memberId?: string;
  sessionId?: string;
  dispatchTts?: boolean;
  dryRunTts?: boolean;
}

export interface VoiceIngressResult {
  replyText: string;
  route: 'confirm_l2' | 'home_fast_path' | 'life_rule' | 'life_agent' | 'echo_ignored';
  executedActions: { type: string; label: string; status: string }[];
  pendingConfirmationId?: string;
  safetyBlocked?: 'L3';
  cardHref: string;
  tts?: XiaoAiSpeakResult;
}

type PendingVoiceConfirm = {
  id: string;
  kind: 'control' | 'batch' | 'scene';
  token: string;
  summary: string;
  entityId?: string;
  action?: string;
  params?: Record<string, unknown>;
  items?: { entityId: string; action: string; params?: Record<string, unknown> }[];
  sceneName?: string;
  expiresAt: number;
};

const CONFIRM_TTL_MS = 15_000;
const CONFIRM_YES = /^(确认|确定|好的|好|是的|执行|可以|没问题|确认执行|同意|嗯|行)[。！!，, ]*$/;
const CONFIRM_NO = /^(取消|算了|不要|不用了|停止|不了|放弃)[。！!，, ]*$/;

function toSpoken(text: string): string {
  return text
    .replace(/[*#`>_[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

function inferExpenseTag(text: string): '衣' | '食' | '住' | '行' {
  if (/打车|地铁|高铁|机票|加油|停车|车费|滴滴|火车|出行|酒店|民宿/.test(text)) return '行';
  if (/衣服|外套|裤|鞋|包|裙|衬衫|穿搭|洗衣|干洗/.test(text)) return '衣';
  if (/水电|电费|水费|燃气|物业|房租|滤芯|宽带|家电|家具|维修|插座|灯泡/.test(text)) return '住';
  return '食';
}

function matchEntity(
  text: string,
  entities: HomeEntityView[],
  speakerAreaId: string,
): HomeEntityView | null {
  const normalized = text.replace(/\s+/g, '').toLowerCase();
  const controllable = entities.filter((e) => isControllableDomain(e.domain) && e.visibility !== 'hide' && !e.haDisabled);
  if (controllable.length === 0) return null;

  let best: { entity: HomeEntityView; score: number } | null = null;
  for (const entity of controllable) {
    let score = 0;
    const names = [entity.name, entity.originalName, ...entity.voiceAliases]
      .map((n) => n.replace(/\s+/g, '').toLowerCase())
      .filter(Boolean);
    for (const candidate of names) {
      if (normalized.includes(candidate)) {
        score = Math.max(score, 100 + candidate.length * 4);
      }
    }
    const roomMatch = entity.room && entity.room !== '未分区' && normalized.includes(entity.room.toLowerCase());
    const domainKeywords: Record<string, RegExp> = {
      light: /灯|照明|吸顶|台灯|射灯/,
      climate: /空调|暖气|冷气|温度/,
      cover: /窗帘|纱帘|百叶/,
      fan: /净化器|空气净化|风扇|电扇|新风/,
      vacuum: /扫地|机器人|拖地/,
      lock: /门锁|入户锁|大门锁|锁/,
      media_player: /电视|音箱|投影|音响/,
      humidifier: /加湿/,
      water_heater: /热水器/,
      valve: /水阀|阀门/,
      switch: /插座|开关|电源/,
    };
    const domainRe = domainKeywords[entity.domain];
    const domainHit = Boolean(domainRe && domainRe.test(normalized));
    if (roomMatch && domainHit) score = Math.max(score, 80);
    else if (domainHit && speakerAreaId && entity.areaId === speakerAreaId) score = Math.max(score, 72);
    else if (domainHit && controllable.filter((e) => e.domain === entity.domain).length === 1) score = Math.max(score, 65);

    if (score > 0 && speakerAreaId && entity.areaId === speakerAreaId) score += 8;
    if (score > 0 && entity.isPrimary) score += 4;

    if (score > 0 && (!best || score > best.score)) {
      best = { entity, score };
    }
  }
  return best?.entity ?? null;
}

function parseDeviceAction(
  text: string,
  entity: HomeEntityView,
): { action: string; params: Record<string, unknown> } | null {
  const tempMatch = text.match(/(\d{2}(?:\.5)?)\s*度/);
  const pctMatch = text.match(/(\d{1,3})\s*%/);
  const brightMatch = text.match(/亮度\D*(\d{1,3})/);

  if (entity.domain === 'climate') {
    if (/关掉|关闭|关了|^关/.test(text) && !tempMatch) return { action: 'turn_off', params: {} };
    if (tempMatch) {
      const temperature = Number(tempMatch[1]);
      const hvac_mode = /制冷/.test(text) ? 'cool' : /制热|暖风/.test(text) ? 'heat' : /除湿/.test(text) ? 'dry' : undefined;
      return { action: 'set_temperature', params: { temperature, ...(hvac_mode ? { hvac_mode } : {}) } };
    }
    if (/制冷/.test(text)) return { action: 'set_hvac_mode', params: { hvac_mode: 'cool' } };
    if (/制热/.test(text)) return { action: 'set_hvac_mode', params: { hvac_mode: 'heat' } };
    if (/除湿/.test(text)) return { action: 'set_hvac_mode', params: { hvac_mode: 'dry' } };
    if (/自动/.test(text)) return { action: 'set_hvac_mode', params: { hvac_mode: 'auto' } };
    if (/打开|开启|^开/.test(text)) return { action: 'turn_on', params: {} };
    return null;
  }

  if (entity.domain === 'light') {
    if (/关掉|关闭|关了|^关/.test(text)) return { action: 'turn_off', params: {} };
    if (brightMatch || pctMatch) {
      const pct = Math.min(100, Math.max(1, Number((brightMatch ?? pctMatch)![1])));
      return { action: 'set_brightness', params: { brightness_pct: pct } };
    }
    if (/暖光|暖白/.test(text)) return { action: 'set_color_temp', params: { color_temp_kelvin: 3000 } };
    if (/白光|冷白|日光/.test(text)) return { action: 'set_color_temp', params: { color_temp_kelvin: 5500 } };
    if (/打开|开启|^开/.test(text)) return { action: 'turn_on', params: {} };
    return null;
  }

  if (entity.domain === 'cover') {
    if (/停|暂停/.test(text)) return { action: 'stop_cover', params: {} };
    if (pctMatch) return { action: 'set_cover_position', params: { position: Math.min(100, Math.max(0, Number(pctMatch[1]))) } };
    if (/半开|一半/.test(text)) return { action: 'set_cover_position', params: { position: 50 } };
    if (/拉上|合上|关闭|关掉|关/.test(text)) return { action: 'close_cover', params: {} };
    if (/拉开|打开|开启|开/.test(text)) return { action: 'open_cover', params: {} };
    return null;
  }

  if (entity.domain === 'lock') {
    if (/解锁|开门|打开/.test(text)) return { action: 'unlock', params: {} };
    if (/上锁|锁门|关锁|关闭/.test(text)) return { action: 'lock', params: {} };
    return null;
  }

  if (entity.domain === 'valve') {
    if (/关闭|关掉|关/.test(text)) return { action: 'close_valve', params: {} };
    if (/打开|开启|开/.test(text)) return { action: 'open_valve', params: {} };
    return null;
  }

  if (entity.domain === 'vacuum') {
    if (/回充|回家|充电/.test(text)) return { action: 'return_to_base', params: {} };
    if (/暂停/.test(text)) return { action: 'pause', params: {} };
    if (/停止|关/.test(text)) return { action: 'stop', params: {} };
    if (/在哪|找|定位/.test(text)) return { action: 'locate', params: {} };
    if (/扫地|清扫|打开|开始|启动/.test(text)) return { action: 'start', params: {} };
    return null;
  }

  if (entity.domain === 'fan') {
    if (/关掉|关闭|关/.test(text)) return { action: 'turn_off', params: {} };
    if (pctMatch) return { action: 'set_percentage', params: { percentage: Math.min(100, Math.max(0, Number(pctMatch[1]))) } };
    if (/打开|开启|开/.test(text)) return { action: 'turn_on', params: {} };
    return null;
  }

  if (entity.domain === 'humidifier') {
    if (/关掉|关闭|关/.test(text)) return { action: 'turn_off', params: {} };
    if (pctMatch) return { action: 'set_humidity', params: { humidity: Math.min(90, Math.max(20, Number(pctMatch[1]))) } };
    if (/打开|开启|开/.test(text)) return { action: 'turn_on', params: {} };
    return null;
  }

  if (entity.domain === 'media_player') {
    if (/关机|关掉|关闭/.test(text)) return { action: 'turn_off', params: {} };
    if (/暂停/.test(text)) return { action: 'media_pause', params: {} };
    if (/播放|继续/.test(text)) return { action: 'media_play', params: {} };
    if (/静音/.test(text)) return { action: 'volume_mute', params: { is_volume_muted: !/取消/.test(text) } };
    if (pctMatch) return { action: 'volume_set', params: { volume_level: Number((Math.min(100, Math.max(0, Number(pctMatch[1]))) / 100).toFixed(2)) } };
    if (/开机|打开|开启/.test(text)) return { action: 'turn_on', params: {} };
    return null;
  }

  if (/关掉|关闭|关了|^关/.test(text)) return { action: 'turn_off', params: {} };
  if (/打开|开启|^开/.test(text)) return { action: 'turn_on', params: {} };
  return null;
}

export function createVoiceGateway(rawDb: PrismaClient, bridge?: HomeBridge, demo = false) {
  const pendingConfirms = new Map<string, PendingVoiceConfirm>();
  const legacyHomeRunner = homeActions(rawDb);
  const controlEngine = homeControlEngine(rawDb, bridge);

  const prune = () => {
    const now = Date.now();
    for (const [k, v] of pendingConfirms) if (now >= v.expiresAt) pendingConfirms.delete(k);
  };

  async function resolveSpeaker(input: VoiceIngressInput): Promise<VoiceSpeaker | null> {
    if (input.speakerId) {
      const found = await rawDb.voiceSpeaker.findUnique({ where: { id: input.speakerId } });
      if (found) return found;
    }
    return null;
  }

  async function finalize(
    result: VoiceIngressResult,
    speaker: VoiceSpeaker | null,
    input: VoiceIngressInput,
  ): Promise<VoiceIngressResult> {
    if (input.dispatchTts && speaker?.haEntityId) {
      const profile = await rawDb.profile.findUnique({ where: { id: 'local' } });
      result.tts = await speakViaXiaoAi({
        base: profile?.haBase,
        token: profile?.haToken,
        haEntityId: speaker.haEntityId,
        text: result.replyText,
        dryRun: input.dryRunTts,
      });
    }
    return result;
  }

  async function handle(input: VoiceIngressInput): Promise<VoiceIngressResult> {
    prune();
    const utterance = input.utterance.trim();
    if (!utterance) {
      return { replyText: '我没听清，你可以再说一遍。', route: 'life_rule', executedActions: [], cardHref: '/' };
    }

    const speaker = await resolveSpeaker(input);
    if (input.source === 'ha_xiaoai' && speaker?.haEntityId && isInEchoWindow(speaker.haEntityId)) {
      return { replyText: '', route: 'echo_ignored', executedActions: [], cardHref: '/home' };
    }

    const memberId = input.memberId || speaker?.defaultMemberId || 'local';
    const areaId = input.areaId || speaker?.areaId || '';
    const speakerKey = `${memberId}:${input.speakerId || input.sessionId || 'default'}`;
    const allowL1 = speaker ? speaker.allowL1Voice : true;
    const allowL2Confirm = speaker ? speaker.allowL2Confirm : true;
    const scopedDb = contextualDb(rawDb);

    const result = await requestContext.run({ memberId }, async (): Promise<VoiceIngressResult> => {
      // Step 0: 15s short-session L2 verbal confirmation
      const pending = pendingConfirms.get(speakerKey);
      if (pending && Date.now() < pending.expiresAt) {
        if (CONFIRM_YES.test(utterance)) {
          pendingConfirms.delete(speakerKey);
          if (pending.kind === 'scene' && pending.sceneName) {
            const res = await legacyHomeRunner({ scene: pending.sceneName }, pending.token);
            if ('error' in res && res.error) {
              return { replyText: `刚才的确认已失效：${res.error}`, route: 'confirm_l2', executedActions: [], cardHref: '/home' };
            }
            return {
              replyText: `已执行「${pending.sceneName}」场景。`,
              route: 'confirm_l2',
              executedActions: [{ type: 'apply_scene', label: pending.sceneName, status: 'done' }],
              cardHref: '/home',
            };
          }
          if (pending.kind === 'batch' && pending.items) {
            const res = await controlEngine.controlBatch({ items: pending.items, confirmation: pending.token, source: 'voice' });
            if (res.status !== 200 || 'error' in res.body) {
              return { replyText: '刚才的批量确认已失效，请重新发起。', route: 'confirm_l2', executedActions: [], cardHref: '/home' };
            }
            return {
              replyText: `已执行：${pending.summary}。`,
              route: 'confirm_l2',
              executedActions: [{ type: 'batch_control', label: pending.summary, status: 'done' }],
              cardHref: '/home',
            };
          }
          if (pending.kind === 'control' && pending.entityId && pending.action) {
            const res = await controlEngine.controlEntity({
              entityId: pending.entityId,
              action: pending.action,
              params: pending.params,
              confirmation: pending.token,
              source: 'voice',
            });
            if (res.status !== 200 || 'error' in res.body) {
              return { replyText: '刚才的确认已失效，请重新说一遍。', route: 'confirm_l2', executedActions: [], cardHref: '/home' };
            }
            return {
              replyText: `已执行：${pending.summary}。`,
              route: 'confirm_l2',
              executedActions: [{ type: 'control_home', label: pending.summary, status: 'done' }],
              cardHref: '/home',
            };
          }
        }
        if (CONFIRM_NO.test(utterance)) {
          pendingConfirms.delete(speakerKey);
          return { replyText: '好的，已取消刚才的家居操作。', route: 'confirm_l2', executedActions: [], cardHref: '/home' };
        }
      }

      const snap = await readSnapshot(scopedDb);
      const entities = snap.home.entities ?? [];
      const areas = snap.home.areas ?? [];
      const roomEnvs = computeRoomEnvironments(entities, areas);
      const isCrossLife = /衣食住行|出差|降温|安排一下|帮我安排/.test(utterance);

      // Step 1: Home Fast Path (skip when user clearly asks for cross-module life planning)
      if (!isCrossLife) {
        // 1a. Query indoor environment
        if (/(几度|多少度|温度|湿度|空气|PM2\.?5|有人吗|有人没)/.test(utterance) && !/(调到|设为|设定|开到)/.test(utterance)) {
          const targetRoom = roomEnvs.find((r) => utterance.includes(r.room))
            ?? (areaId ? roomEnvs.find((r) => r.areaId === areaId) : undefined);
          if (targetRoom) {
            const parts = [
              targetRoom.temperature !== undefined ? `温度 ${targetRoom.temperature} 度` : '',
              targetRoom.humidity !== undefined ? `湿度 ${targetRoom.humidity}%` : '',
              targetRoom.pm25 !== undefined ? `PM2.5 为 ${targetRoom.pm25}` : '',
              targetRoom.occupied === true ? '当前有人' : targetRoom.occupied === false ? '当前无人' : '',
            ].filter(Boolean);
            return {
              replyText: parts.length > 0 ? `${targetRoom.room}${parts.join('，')}。` : `${targetRoom.room}目前没有可用的环境传感器读数，状态未知。`,
              route: 'home_fast_path',
              executedActions: [{ type: 'query_env', label: targetRoom.room, status: 'done' }],
              cardHref: '/home',
            };
          }
          const withReadings = roomEnvs.filter((r) => r.temperature !== undefined || r.humidity !== undefined);
          if (withReadings.length > 0) {
            const text = withReadings.slice(0, 3).map((r) => `${r.room}${r.temperature !== undefined ? `${r.temperature}度` : ''}${r.humidity !== undefined ? `湿度${r.humidity}%` : ''}`).join('，');
            return {
              replyText: `当前室内环境：${text}。`,
              route: 'home_fast_path',
              executedActions: [{ type: 'query_env', label: '全屋环境', status: 'done' }],
              cardHref: '/home',
            };
          }
          return { replyText: '当前没有同步到可用的室内温湿度传感器，环境读数未知。', route: 'home_fast_path', executedActions: [], cardHref: '/home' };
        }

        // 1b. Query currently open devices / pre-departure check
        if (/(哪些灯没关|哪些设备开着|什么设备没关|出发前检查家里|家里有没有没关|检查家里)/.test(utterance)) {
          const onList = entities.filter((e) => isControllableDomain(e.domain) && e.isPrimary && e.visibility !== 'hide' && !e.offline && e.on);
          const openDoors = entities.filter((e) => e.domain === 'binary_sensor' && ['door', 'window', 'opening'].includes(e.deviceClass) && e.state === 'on' && !e.offline);
          const unlocked = entities.filter((e) => e.domain === 'lock' && e.state === 'unlocked' && !e.offline);
          const parts: string[] = [];
          if (onList.length > 0) parts.push(`有 ${onList.length} 台设备开着：${onList.slice(0, 5).map((e) => e.name).join('、')}`);
          else parts.push('目前没有开启中的受控设备');
          if (openDoors.length > 0) parts.push(`未关门窗：${openDoors.map((e) => e.name).join('、')}`);
          if (unlocked.length > 0) parts.push(`门锁未上锁：${unlocked.map((e) => e.name).join('、')}`);
          return {
            replyText: `${parts.join('；')}。`,
            route: 'home_fast_path',
            executedActions: [{ type: 'query_home', label: '全屋状态检查', status: 'done' }],
            cardHref: '/home',
          };
        }

        // 1c. Batch turn off all lights
        if (/(关掉全屋灯|关闭全屋灯|关掉所有灯|关闭所有灯|全屋关灯)/.test(utterance)) {
          const onLights = entities.filter((e) => e.domain === 'light' && e.isPrimary && e.visibility !== 'hide' && !e.offline && e.on);
          if (onLights.length === 0) {
            return { replyText: '家里现在没有开着的灯。', route: 'home_fast_path', executedActions: [], cardHref: '/home' };
          }
          const items = onLights.map((l) => ({ entityId: l.id, action: 'turn_off' }));
          const prev = await controlEngine.controlBatch({ items, source: 'voice' });
          if ('preview' in prev.body && prev.body.preview) {
            const confirmId = uid('vc');
            if (allowL2Confirm) {
              pendingConfirms.set(speakerKey, {
                id: confirmId,
                kind: 'batch',
                token: prev.body.preview.token,
                summary: `关闭 ${onLights.length} 盏灯`,
                items,
                expiresAt: Date.now() + CONFIRM_TTL_MS,
              });
            }
            return {
              replyText: allowL2Confirm
                ? `将关闭全屋 ${onLights.length} 盏灯，确认请说「确认执行」。`
                : `将关闭全屋 ${onLights.length} 盏灯，当前音箱未开启语音确认，请在手机端确认。`,
              route: 'home_fast_path',
              executedActions: [],
              pendingConfirmationId: confirmId,
              cardHref: '/home',
            };
          }
        }

        // 1d. 4 main life scenes (L2 confirmation)
        const sceneMatch = utterance.match(/(回家|离家|睡眠|影院)(?:模式|场景)?/);
        if (sceneMatch && /(开|切|启|模式|场景|出门|睡觉|回家)/.test(utterance)) {
          const sceneName = sceneMatch[1];
          const prev = await legacyHomeRunner({ scene: sceneName });
          if ('preview' in prev && prev.preview) {
            const confirmId = uid('vc');
            if (allowL2Confirm) {
              pendingConfirms.set(speakerKey, {
                id: confirmId,
                kind: 'scene',
                token: prev.preview.token,
                summary: `切换「${sceneName}」场景`,
                sceneName,
                expiresAt: Date.now() + CONFIRM_TTL_MS,
              });
            }
            return {
              replyText: allowL2Confirm
                ? `即将切换「${sceneName}」场景，共涉及 ${prev.preview.steps.length} 项动作，确认请说「确认执行」。`
                : `即将切换「${sceneName}」场景，请在手机端确认执行。`,
              route: 'home_fast_path',
              executedActions: [],
              pendingConfirmationId: confirmId,
              cardHref: '/home',
            };
          }
        }

        // 1e. Single controllable device match
        const matched = matchEntity(utterance, entities, areaId);
        if (matched) {
          const parsed = parseDeviceAction(utterance, matched);
          if (parsed) {
            const safety = resolveSafetyLevel({
              domain: matched.domain,
              action: parsed.action,
              prefSafety: matched.safetyLevel as PreferenceSafety,
              source: 'voice',
            });
            // L3 is permanently blocked for direct voice execution
            if (safety.level === 'L3') {
              return {
                replyText: `「${matched.name}」属于高危或防误触保护操作，语音不支持直接执行，请到 ai-life 手机端确认。`,
                route: 'home_fast_path',
                executedActions: [],
                safetyBlocked: 'L3',
                cardHref: '/home',
              };
            }
            if (safety.level === 'L1' && !allowL1) {
              return {
                replyText: `当前音箱已关闭语音直控权限，请到手机端操作「${matched.name}」。`,
                route: 'home_fast_path',
                executedActions: [],
                cardHref: '/home',
              };
            }
            const res = await controlEngine.controlEntity({
              entityId: matched.id,
              action: parsed.action,
              params: parsed.params,
              source: 'voice',
            });
            if ('preview' in res.body && res.body.preview) {
              const confirmId = uid('vc');
              if (allowL2Confirm) {
                pendingConfirms.set(speakerKey, {
                  id: confirmId,
                  kind: 'control',
                  token: res.body.preview.token,
                  summary: `${matched.name} ${parsed.action}`,
                  entityId: matched.id,
                  action: parsed.action,
                  params: parsed.params,
                  expiresAt: Date.now() + CONFIRM_TTL_MS,
                });
              }
              return {
                replyText: allowL2Confirm
                  ? `即将操作「${matched.name}」，确认请说「确认执行」。`
                  : `「${matched.name}」需要确认，请在手机端操作。`,
                route: 'home_fast_path',
                executedActions: [],
                pendingConfirmationId: confirmId,
                cardHref: '/home',
              };
            }
            if ('error' in res.body && res.body.error) {
              return {
                replyText: `操作「${matched.name}」失败：${res.body.error}。`,
                route: 'home_fast_path',
                executedActions: [{ type: 'control_home', label: matched.name, status: 'failed' }],
                cardHref: '/home',
              };
            }
            const ctrl = 'control' in res.body ? res.body.control : undefined;
            const updatedEntity = 'entity' in res.body ? res.body.entity : undefined;
            if (ctrl?.status === 'failed') {
              return {
                replyText: `「${matched.name}」控制失败：${ctrl.error || '请检查设备连接'}。`,
                route: 'home_fast_path',
                executedActions: [{ type: 'control_home', label: matched.name, status: 'failed' }],
                cardHref: '/home',
              };
            }
            const suffix = updatedEntity ? `，当前${updatedEntity.displayState}` : '';
            return {
              replyText: `已${ctrl?.label || '执行'}「${matched.name}」${suffix}。`,
              route: 'home_fast_path',
              executedActions: [{ type: 'control_home', label: `${matched.name} ${ctrl?.label || parsed.action}`, status: 'done' }],
              cardHref: '/home',
            };
          }
        }
      }

      // Step 2: 衣 / 食 / 住 / 行 / 支 Slow Path (Deterministic rules first + LLM Agent for open requests)
      // 2a. 支：记一笔支出
      const expenseMatch = utterance.match(/(?:记一笔|记账|花了|消费|买了|打车|午饭|晚饭|早饭|咖啡).*?(\d+(?:\.\d{1,2})?)\s*(?:元|块|rmb|¥)?/i);
      if (expenseMatch && /(记一笔|记账|花了|消费)/.test(utterance)) {
        if (!snap.budgets) return { replyText: '请先启用账本模块。', route: 'life_rule', executedActions: [], cardHref: '/settings?category=modules' };
        const amount = Number(expenseMatch[1]);
        const cents = yuanToCents(amount);
        if (cents && cents > 0) {
          const tag = inferExpenseTag(utterance);
          const merchant = utterance.replace(/(?:帮我|请|记一笔|记账|花了|消费|\d+(?:\.\d{1,2})?\s*(?:元|块|rmb|¥)?)/gi, '').trim().slice(0, 24) || '语音记账';
          await scopedDb.expense.create({
            data: { id: uid('e'), tag, amountCents: cents, date: localDate(), merchant, note: `语音：${utterance.slice(0, 40)}` },
          });
          const left = snap.budgets.total - snap.spending.monthTotal - centsToYuan(cents);
          return {
            replyText: `已记一笔${tag}类支出 ${centsToYuan(cents)} 元（${merchant}），本月总预算还剩 ${Math.max(0, Math.round(left))} 元。`,
            route: 'life_rule',
            executedActions: [{ type: 'add_expense', label: `${tag} ¥${centsToYuan(cents)}`, status: 'done' }],
            cardHref: '/spending',
          };
        }
      }

      // 2b. 支：查预算/支出
      if (/(本月|这个月).*(花了|支出|预算)|预算还剩|还剩多少预算/.test(utterance)) {
        if (!snap.budgets) return { replyText: '请先启用账本模块。', route: 'life_rule', executedActions: [], cardHref: '/settings?category=modules' };
        const left = Math.max(0, Math.round(snap.budgets.total - snap.spending.monthTotal));
        return {
          replyText: `本月已支出 ${Math.round(snap.spending.monthTotal)} 元，总预算 ${Math.round(snap.budgets.total)} 元，还剩 ${left} 元。其中食 ${Math.round(snap.spending.byTag.食)} 元，行 ${Math.round(snap.spending.byTag.行)} 元。`,
          route: 'life_rule',
          executedActions: [{ type: 'query_budget', label: '本月预算', status: 'done' }],
          cardHref: '/spending',
        };
      }

      // 2c. 衣：穿搭建议或采纳
      if (/(今天穿什么|穿什么合适|推荐穿搭|搭配建议|穿搭|就穿这套|按这套穿)/.test(utterance) && !isCrossLife) {
        const outfit = planOutfit(
          snap.items.map((i) => ({ ...i, memberId, cover: '', priceCents: null })),
          snap.suggestionIndex,
          snap.weatherOn,
          snap.weatherLabel,
        );
        if (/(采纳|就穿这套|按这套穿)/.test(utterance) && outfit.itemIds.length > 0) {
          const date = outfitTargetDate(utterance, localDate());
          if (!isLocalDate(date)) return { replyText: '请确认穿搭计划的日期。', route: 'life_rule', executedActions: [], cardHref: '/wardrobe' };
          const { results } = await adopt(scopedDb, 'voice', [{ type: 'adopt_outfit', itemIds: outfit.itemIds, title: outfit.title, date }], demo);
          if (results[0]?.error) return { replyText: '衣橱已变化，请重新选择穿搭。', route: 'life_rule', executedActions: [], cardHref: '/wardrobe' };
          return {
            replyText: `已将「${outfit.title}」加入${date === localDate() ? '今日' : date}穿搭计划。`,
            route: 'life_rule',
            executedActions: [{ type: 'adopt_outfit', label: outfit.title, status: results[0].status }],
            cardHref: '/wardrobe',
          };
        }
        return {
          replyText: `今天推荐「${outfit.title}」。${outfit.reason}`,
          route: 'life_rule',
          executedActions: [{ type: 'query_outfit', label: outfit.title, status: 'done' }],
          cardHref: '/wardrobe',
        };
      }

      // 2d. 食：加购物清单
      if (/(购物清单|买菜清单)/.test(utterance) && /(加|添|买)/.test(utterance)) {
        const beforeVerb = utterance.match(/把\s*([^，。！？\s]{1,16}?)\s*(?:加入|加到|放到|添到|添加到)/);
        const afterVerb = utterance.match(/(?:加上|加入|添一个|添加|加个)\s*([^，。！？\s]{1,16})/);
        const rawName = (beforeVerb?.[1] ?? afterVerb?.[1] ?? '').replace(/(买菜清单|购物清单|里|中|上)/g, '').trim();
        if (rawName) {
          const normalized = normalizeIngredientName(rawName) || rawName.toLowerCase();
          await scopedDb.shoppingItem.create({
            data: {
              id: uid('si'),
              name: rawName,
              normalizedName: normalized,
              category: inferIngredientCategory(rawName),
              quantity: 1,
              unit: normalizeUnit('份'),
              rawAmount: '1份',
              status: 'need_buy',
            },
          });
          return {
            replyText: `已把「${rawName}」加入购买清单。`,
            route: 'life_rule',
            executedActions: [{ type: 'add_shopping_item', label: rawName, status: 'done' }],
            cardHref: '/diet',
          };
        }
      }

      // 2e. 食：查冰箱/快过期
      if (/(冰箱|食材|快过期|到期)/.test(utterance)) {
        const today = localDate();
        const expiring = snap.pantryItems
          .filter((p) => p.stockStatus !== 'out')
          .map((p) => ({ item: p, info: pantryExpiryInfo(p.expiresAt, today, p.remindDaysBefore) }))
          .filter(({ info }) => info.status === 'expired' || info.status === 'expiring_soon');
        if (expiring.length > 0) {
          const list = expiring.slice(0, 4).map(({ item, info }) => `${item.name}${info.label}`).join('、');
          return {
            replyText: `冰箱里有 ${expiring.length} 项食材临期或已过期：${list}，建议尽快安排吃掉。`,
            route: 'life_rule',
            executedActions: [{ type: 'query_pantry', label: '冰箱临期检查', status: 'done' }],
            cardHref: '/diet',
          };
        }
        const inStock = snap.pantryItems.filter((p) => p.stockStatus !== 'out').slice(0, 5);
        return {
          replyText: inStock.length > 0
            ? `冰箱目前有 ${inStock.map((p) => p.name).join('、')} 等，暂时没有快过期的食材。`
            : '冰箱库存目前是空的，可以在饮食页扫码或录入食材。',
          route: 'life_rule',
          executedActions: [{ type: 'query_pantry', label: '冰箱库存', status: 'done' }],
          cardHref: '/diet',
        };
      }

      // 2f. 食：记一顿饭
      if (/(吃了|喝了|刚吃|记餐|记录.*餐)/.test(utterance) && !/(差多少|热量够吗|缺口)/.test(utterance)) {
        if (!snap.targets) return { replyText: '请先启用饮食模块。', route: 'life_rule', executedActions: [], cardHref: '/settings?category=modules' };
        const draft = estimateMeal(utterance, snap.recipes, localDate());
        await scopedDb.meal.create({
          data: {
            id: uid('m'),
            slot: draft.slot,
            name: draft.name,
            time: draft.time,
            date: draft.date,
            kcal: draft.kcal,
            protein: draft.protein,
            carb: draft.carb,
            fat: draft.fat,
            source: 'manual',
            note: `语音记录：${utterance.slice(0, 40)}`,
          },
        });
        const todayMeals = [...snap.meals.filter((m) => m.date === localDate()), draft];
        const proteinSum = todayMeals.reduce((s, m) => s + m.protein, 0);
        const gap = Math.max(0, snap.targets.protein - proteinSum);
        return {
          replyText: `已记录${draft.slot}「${draft.name}」，约 ${draft.kcal} 千卡、蛋白质 ${draft.protein} 克。今天蛋白质${gap > 0 ? `还差 ${gap} 克` : '已达标'}。`,
          route: 'life_rule',
          executedActions: [{ type: 'add_meal', label: `${draft.slot} ${draft.name}`, status: 'done' }],
          cardHref: '/diet',
        };
      }

      // 2g. 食：查蛋白质/热量缺口
      if (/(蛋白质|热量|卡路里|吃什么|缺口)/.test(utterance) && !isCrossLife) {
        if (!snap.targets) return { replyText: '请先启用饮食模块。', route: 'life_rule', executedActions: [], cardHref: '/settings?category=modules' };
        const todayMeals = snap.meals.filter((m) => m.date === localDate());
        const kcal = todayMeals.reduce((s, m) => s + m.kcal, 0);
        const protein = todayMeals.reduce((s, m) => s + m.protein, 0);
        const proteinGap = Math.max(0, snap.targets.protein - protein);
        const pick = pickRecipe(snap.recipes, todayMeals, snap.targets);
        return {
          replyText: `今天已摄入 ${kcal} 千卡、蛋白质 ${protein} 克，蛋白质${proteinGap > 0 ? `还差 ${proteinGap} 克` : '已达标'}${pick ? `，推荐补一份${pick.name}` : ''}。`,
          route: 'life_rule',
          executedActions: [{ type: 'query_diet', label: '今日营养摘要', status: 'done' }],
          cardHref: '/diet',
        };
      }

      // 2h. 行：加行李 / 查行程
      if (/(行李|行程|出差|航班|高铁)/.test(utterance) && !isCrossLife) {
        const upcoming = snap.trips.find((t) => t.status === '即将开始' || t.status === '进行中') ?? snap.trips[0];
        if (!upcoming) {
          return { replyText: '目前还没有即将开始的行程，可以在出行页新建或粘贴短信导入。', route: 'life_rule', executedActions: [], cardHref: '/travel' };
        }
        const addPack = utterance.match(/(?:行李(?:清单)?|加上|添上|带上|加个|增加)\s*([^，。！？]+)/);
        if (addPack && /(加上|添上|加个|增加|加入)/.test(utterance)) {
          const items = addPack[1].replace(/(到行李|进清单|清单)/g, '').split(/[和、,，]/).map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 20);
          if (items.length > 0) {
            await adopt(scopedDb, undefined, [{ type: 'append_packing', tripId: upcoming.id, items }], demo);
            return {
              replyText: `已把「${items.join('、')}」加入「${upcoming.title}」的行李清单。`,
              route: 'life_rule',
              executedActions: [{ type: 'append_packing', label: items.join('、'), status: 'done' }],
              cardHref: '/travel',
            };
          }
        }
        const missing = upcoming.packing.filter((p) => !p.done).map((p) => p.text);
        return {
          replyText: `最近行程是「${upcoming.title}」（${upcoming.dateLabel}），行李还有 ${missing.length} 项未勾${missing.length > 0 ? `：${missing.slice(0, 4).join('、')}` : ''}。`,
          route: 'life_rule',
          executedActions: [{ type: 'query_trip', label: upcoming.title, status: 'done' }],
          cardHref: '/travel',
        };
      }

      // 2i. Full Cross-Module / Open AI Agent Orchestration
      const profile = await rawDb.profile.findUniqueOrThrow({ where: { id: 'local' } });
      const state = await scopedDb.memberState.findUniqueOrThrow({ where: { memberId } });
      const tips = readJson<string[]>(state.adoptedTips, []);
      const summary = await buildContext(scopedDb);

      if (profile.modelBase) {
        try {
          const intent = routeIntent(utterance);
          const messages = buildArrangeMessages(summary, utterance, intent, localDate());
          const content = await complete({ baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName }, messages);
          if (planIsUsable(content)) {
            const plan = planFromModel(utterance, content, tips, demo);
            const arrId = await recordArrangement(scopedDb, memberId, utterance, plan);
            const nonPhysical = plan.actions.filter((a) => a.type !== 'apply_scene' && a.type !== 'control_home' && a.type !== 'trigger_script');
            const executedActions: VoiceIngressResult['executedActions'] = [];
            if (nonPhysical.length > 0) {
              const adopted = await adopt(scopedDb, plan.key, nonPhysical, demo);
              for (const r of adopted.results) executedActions.push({ type: r.type, label: r.type, status: r.status });
            }
            const spoken = toSpoken(`${plan.title}。${plan.lines.slice(0, 3).join(' ')}`);
            return {
              replyText: `${spoken} 完整安排已同步到 ai-life 首页。`,
              route: 'life_agent',
              executedActions: [...executedActions, { type: 'arrangement', label: arrId, status: 'done' }],
              cardHref: plan.href,
            };
          }
        } catch {
          // Fall through cleanly to local real-data summary
        }
      }

      // Deterministic live cross-module summary when no external LLM is configured
      const outfit = planOutfit(
        snap.items.map((i) => ({ ...i, memberId, cover: '', priceCents: null })),
        snap.suggestionIndex,
        snap.weatherOn,
        snap.weatherLabel,
      );
      const onCount = summary.activeDevices.length;
      const tripLine = summary.trip ? `行：${summary.trip.title}还有 ${summary.trip.missing.length} 项行李未勾。` : '行：当前无待出发行程。';
      const lines = [
        `衣：${outfit.title}（${summary.weatherOn ? summary.weatherLabel : '通勤场合'}）。`,
        `食：今日已摄入 ${summary.kcal} 千卡，蛋白质还差 ${summary.proteinGap} 克。`,
        `住：当前有 ${onCount} 台设备开启中${summary.alerts.length > 0 ? `，${summary.alerts.length} 条提醒待看` : ''}。`,
        tripLine,
        `支：本月预算还剩 ${Math.max(0, Math.round(summary.budgetLeft))} 元。`,
      ];
      await recordArrangement(scopedDb, memberId, utterance, {
        key: 'cross',
        title: '语音衣食住行安排',
        lines,
        href: '/',
        actions: [],
        adopted: false,
      });
      return {
        replyText: toSpoken(lines.join(' ')),
        route: 'life_rule',
        executedActions: [{ type: 'cross_summary', label: '衣食住行摘要', status: 'done' }],
        cardHref: '/',
      };
    });

    return finalize(result, speaker, input);
  }

  return { handle };
}
