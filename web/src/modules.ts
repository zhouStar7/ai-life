import { createContext, useContext } from 'react';
export const modules = ['wardrobe','diet','home','travel','spending'] as const;
export const labels = ['衣 · 衣橱','食 · 饮食','住 · 家居','行 · 出行','记 · 账本'];
export const all = 31;
export function permitted(mask: number, path: string) {
  const index = modules.findIndex(name => name === decodePath(path));
  return index < 0 || Boolean(mask & (1 << index));
}
type Preferences = { mask: number; busy: boolean; error: string; save: (value: number) => Promise<void> };
export const Context = createContext<Preferences>({mask: all, busy:false, error:'', save:async()=>{}});
export function useModules() {
  const prefs = useContext(Context);
  return {...prefs, wardrobe: !!(prefs.mask & 1), diet: !!(prefs.mask & 2), home: !!(prefs.mask & 4),
    travel: !!(prefs.mask & 8), spending: !!(prefs.mask & 16), full: prefs.mask === all};
}

function decodePath(path:string) {
  try { return decodeURIComponent(path.split(/[?#]/)[0]).toLowerCase().split('/').filter(Boolean)[0]; }
  catch { return ''; }
}
