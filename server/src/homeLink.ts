import type { PrismaClient } from '@prisma/client';
import {
  DEFAULT_HA_BASE,
  deriveEnhancedAlerts,
  fetchAreas,
  fetchStates,
  homeError,
  listSceneCatalog,
  listScriptCatalog,
  mapAllEntities,
  mapScenes,
} from './adapters/home-assistant.js';
import type { HaRegistries } from './adapters/ha-ws.js';
import { persistHomeSync, type HomeBridge } from './homeBridge.js';
import { readJson } from './ids.js';

const SCENE_NAMES = ['回家', '离家', '睡眠', '影院'] as const;
const EXAMPLE_ALERTS = ['a-filter', 'a-offline', 'a-battery'];

export type SceneCatalogItem = { id: string; name: string };
export type SceneBook = {
  bindings: Partial<Record<(typeof SCENE_NAMES)[number], string>>;
  catalog: SceneCatalogItem[];
  scripts: SceneCatalogItem[];
};

export function readSceneBook(raw: string): SceneBook {
  const parsed = readJson<Record<string, unknown>>(raw, {});
  const bindings: SceneBook['bindings'] = {};
  for (const name of SCENE_NAMES) {
    const value = parsed[name];
    if (value === 'devices' || (typeof value === 'string' && (value.startsWith('scene.') || value.startsWith('script.')))) {
      bindings[name] = value;
    }
  }
  const parseList = (list: unknown, prefix: 'scene.' | 'script.') => (
    Array.isArray(list)
      ? list.flatMap((item) => {
        if (!item || typeof item !== 'object') return [];
        const row = item as { id?: unknown; name?: unknown };
        if (typeof row.id !== 'string' || !row.id.startsWith(prefix)) return [];
        return [{ id: row.id, name: typeof row.name === 'string' && row.name.trim() ? row.name.trim() : row.id }];
      })
      : []
  );
  return {
    bindings,
    catalog: parseList(parsed._catalog, 'scene.'),
    scripts: parseList(parsed._scripts, 'script.'),
  };
}

function writeSceneBook(book: SceneBook) {
  return JSON.stringify({ ...book.bindings, _catalog: book.catalog, _scripts: book.scripts });
}

export async function syncHome(db: PrismaClient, bridge?: HomeBridge) {
  const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
  if (!profile.haToken) {
    await db.sessionState.update({
      where: { id: 'local' },
      data: { haConnected: false, haRealtimeConnected: false, haLastError: '' },
    });
    return 'home_unconfigured' as const;
  }
  const session = await db.sessionState.findUniqueOrThrow({ where: { id: 'local' } });
  try {
    const base = profile.haBase || DEFAULT_HA_BASE;
    const confirmedAt = new Date().toISOString();
    const wsSnap = await bridge?.fetchViaLiveWs();
    let states;
    let areas: Record<string, string> | null = null;
    let registries: HaRegistries | null = null;
    if (wsSnap) {
      states = wsSnap.states;
      registries = wsSnap.registries;
    } else {
      states = await fetchStates(base, profile.haToken);
      areas = await fetchAreas(base, profile.haToken);
    }

    const { entities, areas: mappedAreas } = mapAllEntities(states, { areas, registries, confirmedAt });
    const catalog = listSceneCatalog(states);
    const scripts = listScriptCatalog(states);
    const book = mergeBook(readSceneBook(session.haScenes), mapScenes(states), catalog, scripts);
    const alerts = deriveEnhancedAlerts(states, entities);
    const prior = await db.alert.findMany();
    const handled = new Map(prior.map((alert) => [alert.id, alert.handled]));

    await persistHomeSync(db, entities, mappedAreas);
    await db.alert.deleteMany({
      where: { OR: [{ id: { in: EXAMPLE_ALERTS } }, { id: { startsWith: 'ha-' } }] },
    });
    if (alerts.length > 0) {
      await db.alert.createMany({
        data: alerts.map((alert) => ({ ...alert, handled: handled.get(alert.id) ?? false })),
      });
    }
    await db.sessionState.update({
      where: { id: 'local' },
      data: {
        haConnected: true,
        haRealtimeConnected: Boolean(bridge?.wsConnected),
        haSyncedAt: confirmedAt,
        haLastError: '',
        haScenes: writeSceneBook(book),
      },
    });
    bridge?.broadcast('home_resynced', { syncedAt: confirmedAt, count: entities.length });
    return null;
  } catch (error) {
    const message = homeError(error);
    await db.sessionState.update({
      where: { id: 'local' },
      data: { haConnected: false, haRealtimeConnected: false, haLastError: message },
    });
    bridge?.broadcast('connection', { connected: false, realtimeConnected: false, lastError: message });
    return message;
  }
}

export async function bindScene(db: PrismaClient, name: string, target: string) {
  if (!SCENE_NAMES.includes(name as (typeof SCENE_NAMES)[number])) return 'invalid' as const;
  const session = await db.sessionState.findUniqueOrThrow({ where: { id: 'local' } });
  const book = readSceneBook(session.haScenes);
  const validTargets = new Set([...book.catalog.map((i) => i.id), ...book.scripts.map((i) => i.id)]);
  if (target !== 'devices' && !validTargets.has(target)) return 'invalid' as const;
  book.bindings[name as (typeof SCENE_NAMES)[number]] = target;
  await db.sessionState.update({ where: { id: 'local' }, data: { haScenes: writeSceneBook(book) } });
  return null;
}

function mergeBook(
  previous: SceneBook,
  auto: Record<string, string>,
  catalog: SceneCatalogItem[],
  scripts: SceneCatalogItem[],
): SceneBook {
  const bindings = { ...previous.bindings };
  const ids = new Set([...catalog.map((item) => item.id), ...scripts.map((item) => item.id)]);
  for (const name of SCENE_NAMES) {
    const chosen = previous.bindings[name];
    if (chosen === 'devices') continue;
    if ((chosen?.startsWith('scene.') || chosen?.startsWith('script.')) && ids.has(chosen)) continue;
    if (auto[name]) bindings[name] = auto[name];
    else delete bindings[name];
  }
  return { bindings, catalog, scripts };
}
