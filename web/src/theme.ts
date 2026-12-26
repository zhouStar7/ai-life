import { useSyncExternalStore } from 'react';
import { chooseTheme, defaults, migrateTheme, resolveTheme, validAppearance, type Appearance, type ThemeId } from '../../shared/theme';
import { api } from './api/client';
import { demoMode, readSessionHint } from './api/snapshot';

const media = window.matchMedia('(prefers-color-scheme: dark)');
const endpoint = '/api/settings/appearance';
const prefix = 'ai_life_appearance';
const activeAccountKey = 'ai-life-active-account';
const listeners = new Set<() => void>();
let member = '';
let offline = false;
let generation = 0;
let queue = Promise.resolve();
let snapshot = { value: defaults, selected: resolveTheme(defaults, media.matches) };

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function cache(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Session-only preference. */ }
}

function load(key: string): Appearance {
  const raw = read(key);
  if (!raw) return key === prefix ? migrateTheme(read('ai_life_theme')) : defaults;
  try {
    const parsed = JSON.parse(raw);
    if (validAppearance(parsed)) return parsed;
  } catch { /* Ignore broken caches. */ }
  return defaults;
}

function apply(value: Appearance) {
  const selected = resolveTheme(value, media.matches);
  snapshot = { value, selected };
  const root = document.documentElement;
  root.dataset.theme = selected;
  root.style.backgroundColor = 'var(--background)';
  root.classList.toggle('dark', selected === 'obsidian');
  root.style.colorScheme = selected === 'obsidian' ? 'dark' : 'light';
  const background = getComputedStyle(root).getPropertyValue('--background').trim();
  if (background) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
  listeners.forEach(listener => listener());
}

function initialKey(): string {
  if (demoMode) return prefix;
  try {
    const account = JSON.parse(read(activeAccountKey) ?? 'null');
    const hint = readSessionHint();
    if (typeof account?.memberId === 'string' && account.memberId && typeof account.hint === 'string' && account.hint === hint) {
      return prefix + ':' + account.memberId;
    }
  } catch { /* Ignore broken account caches. */ }
  return prefix;
}

export function restoreTheme() {
  apply(load(initialKey()));
  media.addEventListener('change', () => {
    if (snapshot.value.followSystem) apply(snapshot.value);
  });
}

function save(value: Appearance) {
  apply(value);
  const key = member ? prefix + ':' + member : prefix;
  const body = JSON.stringify(value);
  cache(key, body);
  if (!member) return;
  const version = ++generation;
  cache(key + ':pending', '1');
  if (offline) return;
  queue = queue.then(async () => {
    if (version !== generation) return;
    await api(endpoint, { method: 'PUT', body });
    if (version === generation) cache(key + ':pending', '');
  }).catch(() => { /* Retry the member's pending local choice on next login. */ });
}

export function connectAppearance(id: string, isOffline = false) {
  member = id;
  offline = isOffline;
  const version = ++generation;
  const key = id ? prefix + ':' + id : prefix;
  const first = !read(prefix + '_active');
  const local = id && first && !read(key) ? load(prefix) : load(key);
  if (!demoMode) cache(prefix + '_active', key);
  cache(key, JSON.stringify(local));
  apply(local);
  if (id && !isOffline) {
    if (read(key + ':pending')) save(local);
    else void api<Appearance & { configured: boolean }>(endpoint).then(({ configured, ...value }) => {
      if (version !== generation) return;
      if (!configured && local.darkLocked) save(local);
      else if (configured && validAppearance(value)) {
        cache(key, JSON.stringify(value));
        apply(value);
      }
    }).catch(() => { /* Keep the local preference offline. */ });
  }
  return () => { generation++; member = ''; offline = false; };
}

export function selectTheme(id: ThemeId) {
  save(chooseTheme(snapshot.value, id, media.matches));
}

export function followBrowser(followSystem: boolean) {
  save({ ...snapshot.value, followSystem, darkLocked: !followSystem && snapshot.selected === 'obsidian' });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAppearance() {
  return useSyncExternalStore(subscribe, () => snapshot);
}
