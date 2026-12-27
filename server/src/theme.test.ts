import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseTheme, defaults, migrateTheme, resolveTheme } from '../../shared/theme.js';

test('automatic appearance remembers the light preset and explicit choices lock the current scheme', () => {
  const warm = chooseTheme(defaults, 'warm', false);
  assert.equal(resolveTheme(warm, false), 'warm');
  assert.equal(resolveTheme(warm, true), 'obsidian');
  const locked = chooseTheme(warm, 'obsidian', true);
  assert.equal(locked.lightTheme, 'warm');
  assert.equal(resolveTheme(locked, false), 'obsidian');
  const light = chooseTheme(warm, 'forest', true);
  assert.equal(light.followSystem, false);
  assert.equal(resolveTheme(light, true), 'forest');
  assert.equal(chooseTheme(light, 'swiss', false).followSystem, false);
});

test('switching light presets under system light keeps followSystem unchanged', () => {
  const auto = chooseTheme(defaults, 'warm', false);
  assert.equal(auto.followSystem, true);
  assert.equal(auto.darkLocked, false);
  assert.equal(chooseTheme(auto, 'swiss', false).followSystem, true);
  assert.equal(chooseTheme(auto, 'forest', false).followSystem, true);

  const manual = { lightTheme: 'warm' as const, followSystem: false, darkLocked: false };
  const switched = chooseTheme(manual, 'swiss', false);
  assert.equal(switched.lightTheme, 'swiss');
  assert.equal(switched.followSystem, false);
  assert.equal(switched.darkLocked, false);
  assert.equal(chooseTheme(switched, 'apple', false).followSystem, false);
});

test('legacy appearance migration handles unknown values and retains explicit dark mode', () => {
  for (const key of [null, 'invalid', 'chinese-ink', 'mono-minimal', 'warm-nordic'])
    assert.deepEqual(migrateTheme(key), defaults);
  for (const key of ['chinese-zen', 'slate-teal'])
    assert.deepEqual(migrateTheme(key), { lightTheme: 'apple', followSystem: false, darkLocked: true });
});
