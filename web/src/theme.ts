export const THEMES = [
  { id: 'chinese-ink', name: '宣纸水墨' },
  { id: 'chinese-zen', name: '玄墨松青' },
  { id: 'mono-minimal', name: '黑白极简' },
  { id: 'slate-teal', name: '深海青蓝' },
  { id: 'warm-nordic', name: '北欧暖白' },
] as const;

type ThemeId = (typeof THEMES)[number]['id'];

const DEFAULT_THEME = THEMES[0].id;
const STORAGE_KEY = 'ai_life_theme';

function resolveTheme(value: string | null | undefined): ThemeId {
  return THEMES.find((theme) => theme.id === value)?.id ?? DEFAULT_THEME;
}

export function currentTheme(): ThemeId {
  return resolveTheme(document.documentElement.dataset.theme);
}

function applyTheme(theme: ThemeId) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  const background = getComputedStyle(root).getPropertyValue('--bg-page').trim();
  if (background) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
}

export function restoreTheme() {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    // The default theme still works when storage is unavailable.
  }
  applyTheme(resolveTheme(saved));
}

export function selectTheme(theme: ThemeId) {
  applyTheme(theme);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // The theme still applies for the current page session.
  }
}
