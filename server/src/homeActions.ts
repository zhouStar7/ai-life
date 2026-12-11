import { randomUUID } from 'node:crypto';
import type { Device, PrismaClient } from '@prisma/client';
import {
  buildHaServiceCall,
  domainOf,
  extractCompactAttributes,
  formatEntityReading,
  isEntityOffline,
  isEntityOn,
  parseEntityCapabilities,
  resolveSafetyLevel,
  type CommandOutcome,
  type PreferenceSafety,
  type SafetyLevel,
} from '../../shared/home.js';
import {
  callService,
  DEFAULT_HA_BASE,
  fetchEntityState,
  homeError,
  serviceFor,
  type HaEntity,
} from './adapters/home-assistant.js';
import { toHomeEntityView, type HomeBridge } from './homeBridge.js';
import { readSceneBook } from './homeLink.js';
import { readJson, uid } from './ids.js';
import { currentMemberId } from './requestContext.js';
import { nextDevice, serviceCalls, type ServiceCall } from './scenes.js';

export type HomeTarget = { scene: string } | { device: string };
type Step = {
  id: string;
  label: string;
  safetyLevel?: SafetyLevel;
  safetyReason?: string;
  call?: ServiceCall & { data?: Record<string, unknown> };
  change?: { on: boolean; paramValue: string | null };
  blocked?: string;
};

async function plan(db: PrismaClient, target: HomeTarget) {
  const [profile, session] = await Promise.all([
    db.profile.findUniqueOrThrow({ where: { id: 'local' } }),
    db.sessionState.findUniqueOrThrow({ where: { id: 'local' } }),
  ]);
  const live = Boolean(profile.haToken);
  const via = live ? 'home-assistant' : 'local';
  const steps: Step[] = [];
  const book = readSceneBook(session.haScenes);
  const binding = 'scene' in target ? book.bindings[target.scene as keyof typeof book.bindings] : undefined;
  if ((binding?.startsWith('scene.') || binding?.startsWith('script.')) && live) {
    const domain = binding.startsWith('script.') ? 'script' : 'scene';
    const label = [...book.catalog, ...book.scripts].find((s) => s.id === binding)?.name ?? binding;
    steps.push({ id: binding, label, call: { domain, service: 'turn_on' } });
  } else {
    const devices = await db.device.findMany({
      where: { source: live ? 'ha' : 'demo', ...('device' in target ? { id: target.device } : {}) },
      orderBy: { id: 'asc' },
    });
    for (const device of devices) {
      const before = { ...device, offline: false };
      const next = 'scene' in target ? nextDevice(before, target.scene) : { ...before, on: !before.on };
      if (device.offline && ('device' in target || device.on !== next.on || device.paramValue !== next.paramValue || (target.scene === '离家' && ['灯', '空调', '电视'].includes(device.kind)))) {
        steps.push({ id: device.id, label: device.name, blocked: '设备离线' });
        continue;
      }
      if (next.on === before.on && next.paramValue === before.paramValue) continue;
      const change = { on: next.on, paramValue: next.paramValue };
      if (!live) { steps.push({ id: device.id, label: device.name, change }); continue; }
      const domain = device.id.split('.')[0];
      const calls = 'device' in target ? [{ domain, service: serviceFor(domain, next.on) }] : serviceCalls(before, next);
      for (const call of calls) {
        const partial = call.service === 'turn_on' && domain === 'climate' ? { on: true, paramValue: before.paramValue } : change;
        steps.push({ id: device.id, label: device.name, call, change: partial });
      }
    }
    if ('device' in target && !devices.length) steps.push({ id: target.device, label: target.device, blocked: '设备未同步或已解绑' });
  }
  if (live && !session.haConnected) steps.forEach((step) => { step.blocked = '家居未连接，请重新同步'; });
  const blocked = live && !session.haConnected ? '家居未连接，请重新同步' : undefined;
  return { via, target, steps, blocked, base: profile.haBase || DEFAULT_HA_BASE, token: profile.haToken };
}

async function writeControlLog(
  db: PrismaClient,
  input: {
    entityId: string;
    entityName: string;
    action: string;
    params?: Record<string, unknown>;
    via: string;
    outcome: CommandOutcome;
    status: 'done' | 'failed';
    error?: string;
  },
) {
  const memberId = currentMemberId();
  const member = await db.member.findUnique({ where: { id: memberId }, select: { name: true } }).catch(() => null);
  await db.homeControlLog.create({
    data: {
      id: uid('hcl'),
      memberId,
      memberName: member?.name ?? (memberId === 'local' ? '本机成员' : memberId),
      entityId: input.entityId,
      entityName: input.entityName,
      action: input.action,
      paramsJson: JSON.stringify(input.params ?? {}),
      via: input.via,
      outcome: input.outcome,
      status: input.status,
      error: input.error ?? '',
    },
  });
  // Keep latest 200 logs
  const old = await db.homeControlLog.findMany({
    orderBy: { createdAt: 'desc' },
    skip: 200,
    select: { id: true },
  });
  if (old.length > 0) {
    await db.homeControlLog.deleteMany({ where: { id: { in: old.map((r) => r.id) } } });
  }
}

export function homeActions(db: PrismaClient) {
  const pending = new Map<string, { fingerprint: string; expires: number }>();
  let executing = false;
  return async (target: HomeTarget, confirmation?: unknown) => {
    const now = Date.now();
    for (const [key, item] of pending) if (now >= item.expires) pending.delete(key);
    const current = await plan(db, target);
    const fingerprint = JSON.stringify(current);
    const { steps, via, blocked } = current;
    if (confirmation === undefined) {
      const token = randomUUID();
      if (pending.size >= 256) pending.delete(pending.keys().next().value!);
      pending.set(token, { fingerprint, expires: now + 120_000 });
      return { preview: { token, via, safetyLevel: 'L2' as SafetyLevel, steps, blocked } };
    }
    const key = typeof confirmation === 'string' ? confirmation : '';
    const saved = pending.get(key);
    pending.delete(key);
    if (executing || !saved || saved.fingerprint !== fingerprint) return { error: '动作预览已失效，请重新预览' };
    executing = true;
    try {
      const results: { id: string; label: string; action: string; error?: string }[] = [];
      const failures = new Set<string>();
      for (const step of steps) {
        const row = { id: step.id, label: step.label, action: step.call?.service ?? (step.change?.on ? '开启' : '关闭') };
        try {
          if (step.blocked || failures.has(step.id)) {
            results.push({ ...row, error: step.blocked ?? '前一步执行失败，已跳过' });
            continue;
          }
          if (step.call) await callService(current.base, current.token, step.call.domain, step.call.service, step.id, step.call.data);
          if (step.change) await db.device.update({ where: { id: step.id }, data: step.change });
          await writeControlLog(db, {
            entityId: step.id,
            entityName: step.label,
            action: row.action,
            params: step.call?.data,
            via,
            outcome: 'confirmed',
            status: 'done',
          });
          results.push(row);
        } catch (error) {
          failures.add(step.id);
          const msg = homeError(error);
          await writeControlLog(db, {
            entityId: step.id,
            entityName: step.label,
            action: row.action,
            params: step.call?.data,
            via,
            outcome: 'rejected',
            status: 'failed',
            error: msg,
          });
          results.push({ ...row, error: msg });
        }
      }
      const failed = results.filter((row) => row.error).length;
      const status = blocked || (failed && failed === results.length) ? 'failed' : failed ? 'partial' : 'done';
      if ('scene' in target && status === 'done') await db.sessionState.update({ where: { id: 'local' }, data: { activeScene: target.scene } });
      return { scene: { name: 'scene' in target ? target.scene : target.device, via, status, results, blocked } };
    } finally { executing = false; }
  };
}

export interface ControlRequest {
  entityId: string;
  action: string;
  params?: Record<string, unknown>;
  confirmation?: unknown;
  source?: 'web' | 'voice' | 'agent';
}

export interface BatchControlRequest {
  items: { entityId: string; action: string; params?: Record<string, unknown> }[];
  confirmation?: unknown;
  source?: 'web' | 'voice' | 'agent';
}

function applyOptimisticLocalUpdate(device: Device, domain: string, service: string, data?: Record<string, unknown>) {
  const attrs = readJson<Record<string, unknown>>(device.attributesJson, {});
  let nextState = device.state || (device.on ? 'on' : 'off');
  const nextAttrs = { ...attrs };

  if (domain === 'light') {
    if (service === 'turn_off') nextState = 'off';
    else if (service === 'toggle') nextState = device.on ? 'off' : 'on';
    else if (service === 'turn_on') {
      nextState = 'on';
      if (typeof data?.brightness_pct === 'number') nextAttrs.brightness = Math.round((data.brightness_pct / 100) * 255);
      if (typeof data?.color_temp_kelvin === 'number') nextAttrs.color_temp_kelvin = data.color_temp_kelvin;
      if (Array.isArray(data?.rgb_color)) nextAttrs.rgb_color = data.rgb_color;
      if (typeof data?.effect === 'string') nextAttrs.effect = data.effect;
    }
  } else if (domain === 'climate') {
    if (service === 'turn_off') nextState = 'off';
    else if (service === 'turn_on') nextState = nextState === 'off' ? 'auto' : nextState;
    else if (service === 'set_hvac_mode' && typeof data?.hvac_mode === 'string') nextState = data.hvac_mode;
    else if (service === 'set_temperature' && typeof data?.temperature === 'number') {
      nextAttrs.temperature = data.temperature;
      if (typeof data.hvac_mode === 'string') nextState = data.hvac_mode;
      else if (nextState === 'off') nextState = 'auto';
    } else if (service === 'set_fan_mode' && typeof data?.fan_mode === 'string') nextAttrs.fan_mode = data.fan_mode;
    else if (service === 'set_swing_mode' && typeof data?.swing_mode === 'string') nextAttrs.swing_mode = data.swing_mode;
    else if (service === 'set_preset_mode' && typeof data?.preset_mode === 'string') nextAttrs.preset_mode = data.preset_mode;
  } else if (domain === 'cover') {
    if (service === 'open_cover') { nextState = 'open'; nextAttrs.current_position = 100; }
    else if (service === 'close_cover') { nextState = 'closed'; nextAttrs.current_position = 0; }
    else if (service === 'set_cover_position' && typeof data?.position === 'number') {
      nextAttrs.current_position = data.position;
      nextState = data.position > 0 ? 'open' : 'closed';
    } else if (service === 'set_cover_tilt_position' && typeof data?.tilt_position === 'number') {
      nextAttrs.current_tilt_position = data.tilt_position;
    }
  } else if (domain === 'fan') {
    if (service === 'turn_off') nextState = 'off';
    else if (service === 'turn_on') nextState = 'on';
    else if (service === 'set_percentage' && typeof data?.percentage === 'number') {
      nextAttrs.percentage = data.percentage;
      nextState = data.percentage > 0 ? 'on' : 'off';
    } else if (service === 'set_preset_mode' && typeof data?.preset_mode === 'string') {
      nextAttrs.preset_mode = data.preset_mode;
      nextState = 'on';
    } else if (service === 'oscillate' && typeof data?.oscillating === 'boolean') nextAttrs.oscillating = data.oscillating;
    else if (service === 'set_direction' && typeof data?.direction === 'string') nextAttrs.direction = data.direction;
  } else if (domain === 'humidifier') {
    if (service === 'turn_off') nextState = 'off';
    else if (service === 'turn_on') nextState = 'on';
    else if (service === 'set_humidity' && typeof data?.humidity === 'number') nextAttrs.humidity = data.humidity;
    else if (service === 'set_mode' && typeof data?.mode === 'string') nextAttrs.mode = data.mode;
  } else if (domain === 'vacuum') {
    if (service === 'start') nextState = 'cleaning';
    else if (service === 'pause') nextState = 'paused';
    else if (service === 'stop') nextState = 'idle';
    else if (service === 'return_to_base') nextState = 'returning';
    else if (service === 'set_fan_speed' && typeof data?.fan_speed === 'string') nextAttrs.fan_speed = data.fan_speed;
  } else if (domain === 'lock') {
    if (service === 'lock') nextState = 'locked';
    else if (service === 'unlock') nextState = 'unlocked';
  } else if (domain === 'media_player') {
    if (service === 'turn_off') nextState = 'off';
    else if (service === 'turn_on') nextState = 'on';
    else if (service === 'media_play') nextState = 'playing';
    else if (service === 'media_pause') nextState = 'paused';
    else if (service === 'media_play_pause') nextState = nextState === 'playing' ? 'paused' : 'playing';
    else if (service === 'volume_set' && typeof data?.volume_level === 'number') nextAttrs.volume_level = data.volume_level;
    else if (service === 'volume_mute' && typeof data?.is_volume_muted === 'boolean') nextAttrs.is_volume_muted = data.is_volume_muted;
    else if (service === 'select_source' && typeof data?.source === 'string') nextAttrs.source = data.source;
  } else if (domain === 'water_heater') {
    if (service === 'turn_off') nextState = 'off';
    else if (service === 'turn_on') nextState = 'eco';
    else if (service === 'set_temperature' && typeof data?.temperature === 'number') nextAttrs.temperature = data.temperature;
    else if (service === 'set_operation_mode' && typeof data?.operation_mode === 'string') nextState = data.operation_mode;
  } else if (domain === 'valve') {
    if (service === 'open_valve') { nextState = 'open'; nextAttrs.current_position = 100; }
    else if (service === 'close_valve') { nextState = 'closed'; nextAttrs.current_position = 0; }
    else if (service === 'set_valve_position' && typeof data?.position === 'number') {
      nextAttrs.current_position = data.position;
      nextState = data.position > 0 ? 'open' : 'closed';
    }
  } else if (domain === 'select' || domain === 'input_select') {
    if (service === 'select_option' && typeof data?.option === 'string') nextState = data.option;
  } else if (domain === 'number' || domain === 'input_number') {
    if (service === 'set_value' && typeof data?.value === 'number') nextState = String(data.value);
  } else if (domain === 'switch' || domain === 'input_boolean' || domain === 'automation' || domain === 'remote') {
    if (service === 'turn_on') nextState = 'on';
    else if (service === 'turn_off') nextState = 'off';
    else if (service === 'toggle') nextState = device.on ? 'off' : 'on';
  }

  const reading = formatEntityReading(domain, nextState, nextAttrs);
  return {
    state: nextState,
    on: isEntityOn(domain, nextState),
    offline: isEntityOffline(nextState),
    paramLabel: reading.paramLabel,
    paramValue: reading.paramValue,
    attributesJson: JSON.stringify(extractCompactAttributes(domain, nextAttrs)),
    capabilitiesJson: JSON.stringify(parseEntityCapabilities(domain, nextAttrs)),
  };
}

function fromHaReadback(existing: Device, haEntity: HaEntity, confirmedAt: string) {
  const domain = existing.domain || domainOf(existing.id);
  const attrs = haEntity.attributes ?? {};
  const reading = formatEntityReading(domain, haEntity.state, attrs);
  return {
    state: haEntity.state,
    on: isEntityOn(domain, haEntity.state),
    offline: isEntityOffline(haEntity.state),
    paramLabel: reading.paramLabel,
    paramValue: reading.paramValue,
    attributesJson: JSON.stringify(extractCompactAttributes(domain, attrs)),
    capabilitiesJson: JSON.stringify(parseEntityCapabilities(domain, attrs)),
    lastChanged: haEntity.last_changed || haEntity.last_updated || existing.lastChanged,
    lastConfirmedAt: confirmedAt,
  };
}

function inferDemoDomain(device: Device): string {
  if (device.domain) return device.domain;
  const d = domainOf(device.id);
  if (d) return d;
  const map: Record<string, string> = { 灯: 'light', 空调: 'climate', 窗帘: 'cover', 电视: 'media_player', 门锁: 'lock' };
  return map[device.kind] ?? 'switch';
}

export function homeControlEngine(db: PrismaClient, bridge?: HomeBridge) {
  const pending = new Map<string, { fingerprint: string; expires: number }>();

  const prune = () => {
    const now = Date.now();
    for (const [k, v] of pending) if (now >= v.expires) pending.delete(k);
  };

  async function dispatchOne(
    device: Device,
    domain: string,
    service: string,
    data: Record<string, unknown> | undefined,
    live: boolean,
    base: string,
    token: string,
  ): Promise<{ updated: Device; outcome: CommandOutcome }> {
    const nowIso = new Date().toISOString();
    if (!live) {
      const patch = applyOptimisticLocalUpdate(device, domain, service, data);
      const updated = await db.device.update({
        where: { id: device.id },
        data: { ...patch, lastConfirmedAt: nowIso },
      });
      return { updated, outcome: 'confirmed' };
    }

    const readbackPromise = bridge?.wsConnected ? bridge.waitForReadback(device.id, 1_000) : null;
    if (bridge?.wsConnected && bridge.wsClient) {
      await bridge.wsClient.callService(domain, service, device.id, data);
    } else {
      await callService(base, token, domain, service, device.id, data);
    }

    // Attempt real readback (WS event or quick REST state check)
    let readback: HaEntity | null = readbackPromise ? await readbackPromise : null;
    if (!readback && domain !== 'scene' && domain !== 'script' && domain !== 'button' && domain !== 'input_button') {
      readback = await fetchEntityState(base, token, device.id);
    }

    if (readback) {
      const patch = fromHaReadback(device, readback, new Date().toISOString());
      const updated = await db.device.update({ where: { id: device.id }, data: patch });
      return { updated, outcome: 'confirmed' };
    }

    // Command accepted by HA, readback not immediately returned
    const patch = applyOptimisticLocalUpdate(device, domain, service, data);
    const updated = await db.device.update({ where: { id: device.id }, data: patch });
    return { updated, outcome: domain === 'scene' || domain === 'script' || domain === 'button' || domain === 'input_button' ? 'confirmed' : 'accepted' };
  }

  async function controlEntity(req: ControlRequest) {
    prune();
    const [profile, session, device, pref] = await Promise.all([
      db.profile.findUniqueOrThrow({ where: { id: 'local' } }),
      db.sessionState.findUniqueOrThrow({ where: { id: 'local' } }),
      db.device.findUnique({ where: { id: req.entityId } }),
      db.homeEntityPreference.findUnique({ where: { entityId: req.entityId } }),
    ]);

    if (!device) {
      return { status: 404 as const, body: { error: '设备未同步或不存在' } };
    }
    const live = Boolean(profile.haToken) && device.source === 'ha';
    const via = live ? 'home-assistant' : 'local';
    const domain = inferDemoDomain(device);
    const built = buildHaServiceCall(domain, req.action, req.params ?? {});
    if (!built.ok) {
      return { status: 400 as const, body: { error: built.error } };
    }

    const safety = resolveSafetyLevel({
      domain,
      action: built.call.service,
      prefSafety: (pref?.safetyLevel as PreferenceSafety) || 'auto',
      source: req.source ?? 'web',
    });

    const displayName = pref?.customName?.trim() || device.name;
    const blocked = live && !session.haConnected
      ? '家居未连接，请重新同步'
      : device.offline
        ? '设备离线，保留最后状态'
        : undefined;

    if (safety.level === 'L2' || safety.level === 'L3') {
      const step: Step = {
        id: device.id,
        label: displayName,
        safetyLevel: safety.level,
        safetyReason: safety.reason,
        call: { domain: built.call.domain, service: built.call.service, data: built.call.data },
        blocked,
      };
      const fingerprint = JSON.stringify({ entityId: device.id, call: built.call, safety: safety.level, blocked });
      if (req.confirmation === undefined) {
        const token = randomUUID();
        if (pending.size >= 256) pending.delete(pending.keys().next().value!);
        pending.set(token, { fingerprint, expires: Date.now() + 120_000 });
        return {
          status: 200 as const,
          body: {
            preview: {
              token,
              via,
              safetyLevel: safety.level,
              safetyReason: safety.reason,
              steps: [step],
              blocked,
            },
          },
        };
      }
      const key = typeof req.confirmation === 'string' ? req.confirmation : '';
      const saved = pending.get(key);
      pending.delete(key);
      if (!saved || saved.fingerprint !== fingerprint) {
        return { status: 409 as const, body: { error: '动作预览已失效，请重新预览' } };
      }
    }

    if (blocked) {
      await writeControlLog(db, {
        entityId: device.id,
        entityName: displayName,
        action: built.call.service,
        params: built.call.data,
        via,
        outcome: 'rejected',
        status: 'failed',
        error: blocked,
      });
      return { status: 409 as const, body: { error: blocked } };
    }

    try {
      const { updated, outcome } = await dispatchOne(
        device,
        built.call.domain,
        built.call.service,
        built.call.data,
        live,
        profile.haBase || DEFAULT_HA_BASE,
        profile.haToken,
      );
      await writeControlLog(db, {
        entityId: device.id,
        entityName: displayName,
        action: built.call.service,
        params: built.call.data,
        via,
        outcome,
        status: 'done',
      });
      const view = toHomeEntityView(updated, pref);
      bridge?.broadcast('entity_updated', { entity: view, syncedAt: new Date().toISOString() });
      return {
        status: 200 as const,
        body: {
          control: {
            entityId: device.id,
            entityName: displayName,
            action: built.call.service,
            label: built.call.label,
            safetyLevel: safety.level,
            outcome,
            status: 'done' as const,
            via,
          },
          scene: {
            name: displayName,
            via,
            status: 'done' as const,
            results: [{ id: device.id, label: displayName, action: built.call.service }],
          },
          entity: view,
        },
      };
    } catch (error) {
      const msg = homeError(error);
      await writeControlLog(db, {
        entityId: device.id,
        entityName: displayName,
        action: built.call.service,
        params: built.call.data,
        via,
        outcome: 'rejected',
        status: 'failed',
        error: msg,
      });
      return {
        status: 200 as const,
        body: {
          control: {
            entityId: device.id,
            entityName: displayName,
            action: built.call.service,
            label: built.call.label,
            safetyLevel: safety.level,
            outcome: 'rejected' as CommandOutcome,
            status: 'failed' as const,
            via,
            error: msg,
          },
          scene: {
            name: displayName,
            via,
            status: 'failed' as const,
            results: [{ id: device.id, label: displayName, action: built.call.service, error: msg }],
          },
        },
      };
    }
  }

  async function controlBatch(req: BatchControlRequest) {
    prune();
    if (!Array.isArray(req.items) || req.items.length === 0) {
      return { status: 400 as const, body: { error: '批量控制列表不能为空' } };
    }
    const [profile, session] = await Promise.all([
      db.profile.findUniqueOrThrow({ where: { id: 'local' } }),
      db.sessionState.findUniqueOrThrow({ where: { id: 'local' } }),
    ]);
    const live = Boolean(profile.haToken);
    const via = live ? 'home-assistant' : 'local';
    const ids = [...new Set(req.items.map((i) => i.entityId))];
    const [devices, prefs] = await Promise.all([
      db.device.findMany({ where: { id: { in: ids } } }),
      db.homeEntityPreference.findMany({ where: { entityId: { in: ids } } }),
    ]);
    const devMap = new Map(devices.map((d) => [d.id, d]));
    const prefMap = new Map(prefs.map((p) => [p.entityId, p]));

    const steps: Step[] = [];
    let maxLevel: SafetyLevel = 'L2';
    let safetyReason = '批量设备控制将同时影响多台设备，请预览确认';

    for (const item of req.items) {
      const device = devMap.get(item.entityId);
      if (!device) {
        steps.push({ id: item.entityId, label: item.entityId, blocked: '设备未同步或不存在' });
        continue;
      }
      const pref = prefMap.get(device.id);
      const displayName = pref?.customName?.trim() || device.name;
      const domain = inferDemoDomain(device);
      const built = buildHaServiceCall(domain, item.action, item.params ?? {});
      if (!built.ok) {
        steps.push({ id: device.id, label: displayName, blocked: built.error });
        continue;
      }
      const safety = resolveSafetyLevel({
        domain,
        action: built.call.service,
        prefSafety: (pref?.safetyLevel as PreferenceSafety) || 'auto',
        isBatch: true,
        source: req.source ?? 'web',
      });
      if (safety.level === 'L3') {
        maxLevel = 'L3';
        safetyReason = safety.reason;
      }
      const blocked = live && !session.haConnected
        ? '家居未连接，请重新同步'
        : device.offline
          ? '设备离线'
          : undefined;
      steps.push({
        id: device.id,
        label: displayName,
        safetyLevel: safety.level,
        safetyReason: safety.reason,
        call: { domain: built.call.domain, service: built.call.service, data: built.call.data },
        blocked,
      });
    }

    const blocked = live && !session.haConnected ? '家居未连接，请重新同步' : undefined;
    const fingerprint = JSON.stringify({ via, steps, blocked });
    if (req.confirmation === undefined) {
      const token = randomUUID();
      if (pending.size >= 256) pending.delete(pending.keys().next().value!);
      pending.set(token, { fingerprint, expires: Date.now() + 120_000 });
      return {
        status: 200 as const,
        body: { preview: { token, via, safetyLevel: maxLevel, safetyReason, steps, blocked } },
      };
    }

    const key = typeof req.confirmation === 'string' ? req.confirmation : '';
    const saved = pending.get(key);
    pending.delete(key);
    if (!saved || saved.fingerprint !== fingerprint) {
      return { status: 409 as const, body: { error: '动作预览已失效，请重新预览' } };
    }

    const results: { id: string; label: string; action: string; outcome?: CommandOutcome; error?: string }[] = [];
    for (const step of steps) {
      const action = step.call?.service ?? 'control';
      if (step.blocked || !step.call) {
        results.push({ id: step.id, label: step.label, action, outcome: 'rejected', error: step.blocked ?? '无效动作' });
        continue;
      }
      const device = devMap.get(step.id)!;
      const pref = prefMap.get(step.id);
      try {
        const { updated, outcome } = await dispatchOne(
          device,
          step.call.domain,
          step.call.service,
          step.call.data,
          live && device.source === 'ha',
          profile.haBase || DEFAULT_HA_BASE,
          profile.haToken,
        );
        await writeControlLog(db, {
          entityId: device.id,
          entityName: step.label,
          action,
          params: step.call.data,
          via,
          outcome,
          status: 'done',
        });
        bridge?.broadcast('entity_updated', { entity: toHomeEntityView(updated, pref), syncedAt: new Date().toISOString() });
        results.push({ id: step.id, label: step.label, action, outcome });
      } catch (error) {
        const msg = homeError(error);
        await writeControlLog(db, {
          entityId: device.id,
          entityName: step.label,
          action,
          params: step.call.data,
          via,
          outcome: 'rejected',
          status: 'failed',
          error: msg,
        });
        results.push({ id: step.id, label: step.label, action, outcome: 'rejected', error: msg });
      }
    }
    const failed = results.filter((r) => r.error).length;
    const status = blocked || (failed && failed === results.length) ? 'failed' : failed ? 'partial' : 'done';
    return { status: 200 as const, body: { scene: { name: '批量家居控制', via, status, results, blocked } } };
  }

  return { controlEntity, controlBatch };
}
