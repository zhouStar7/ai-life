export const THEMES = [
  { id: 'apple', name: '苹果通透' },
  { id: 'warm', name: '温润纸感' },
  { id: 'swiss', name: '精致瑞士' },
  { id: 'forest', name: '森林自然' },
  { id: 'obsidian', name: '暗夜微光' },
] as const;

export type ThemeId = typeof THEMES[number]['id'];
export type Appearance = {
  lightTheme: Exclude<ThemeId, 'obsidian'>;
  followSystem: boolean;
  darkLocked: boolean;
};

export const defaults: Appearance = { lightTheme: 'apple', followSystem: true, darkLocked: false };

export function validAppearance(value: unknown): value is Appearance {
  if (!value || typeof value !== 'object') return false;
  const draft = value as Partial<Appearance>;
  return Object.keys(value).length === 3 && THEMES.some(t => t.id !== 'obsidian' && t.id === draft.lightTheme)
    && typeof draft.followSystem === 'boolean' && typeof draft.darkLocked === 'boolean'
    && !(draft.followSystem && draft.darkLocked);
}

export function migrateTheme(legacy: string | null): Appearance {
  return legacy === 'chinese-zen' || legacy === 'slate-teal'
    ? { ...defaults, followSystem: false, darkLocked: true } : defaults;
}

export function resolveTheme(value: Appearance, dark: boolean): ThemeId {
  return (value.followSystem ? dark : value.darkLocked) ? 'obsidian' : value.lightTheme;
}

export function chooseTheme(value: Appearance, id: ThemeId, dark: boolean): Appearance {
  // Under system light, switching light presets preserves followSystem (true stays true, false stays false).
  return id === 'obsidian' ? { ...value, followSystem: false, darkLocked: true }
    : { lightTheme: id, followSystem: value.followSystem && !dark, darkLocked: false };
}
