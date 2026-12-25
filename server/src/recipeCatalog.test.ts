import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { builtIn, catalogCover, discover, type Dish } from './recipeCatalog.js';

test('public edition is attributed, complete and internally consistent', () => {
  const raw = readFileSync(new URL('./recipes.ndjson', import.meta.url), 'utf8');
  assert.doesNotMatch(raw, /美食天下|下厨房|老乡鸡|meishichina|xiachufang|\blxj/i);
  const dishes: Dish[] = raw.trim().split('\n').map(line => JSON.parse(line));
  assert.ok(dishes.length >= 1400 && dishes.length <= 1500);
  assert.equal(new Set(dishes.map(d => d.id)).size, dishes.length);
  assert.equal(discover({}, []).total, dishes.length);
  for (const dish of dishes) {
    assert.ok(dish.steps.length && dish.ingredients.length && dish.tags.length && dish.name);
    assert.match(dish.notes, /^(EveryDay_Food · MIT|HowToCook · Unlicense)/);
    assert.ok(dish.ingredients.every(i => i.name && i.category && typeof i.unit === 'string'));
    assert.equal(dish.kcal, Math.round((dish.protein+ dish.carb)*4 + dish.fat*9));
    assert.ok(dish.kcal > 0 && dish.protein >= 0 && dish.carb >= 0 && dish.fat >= 0);
    if (dish.cover) assert.equal(catalogCover(dish.id)?.readUInt16BE(), 0xffd8);
  }
  assert.ok(dishes.some(d => d.cover));
  assert.equal(builtIn('missing'), undefined);
  assert.equal(catalogCover('../missing'), undefined);
});

test('FTS aliases, combined filters and request-local expiry ranking', () => {
  const q = '西红柿 鸡蛋';
  const result = discover({q}, []);
  assert.deepEqual(result, discover({q:'番茄、鸡蛋'}, []));
  assert.ok(result.items.some(d=>d.name==='番茄炒蛋'));
  const selected=discover({category:'家常菜',method:'炒',slot:'午餐'}, []);
  assert.ok(selected.total>0 && selected.items.every(d=>d.tags.includes('炒')&&d.slot==='午餐'));
  const stock = {id:'one',name:'鸡蛋',quantity:4,unit:'个',stockStatus:'plenty',trackingMode:'quantity',expiresAt:'2000-01-01'};
  assert.deepEqual(discover({today:'1'}, [stock]),discover({today:'1'}, []));
  assert.equal(discover({q:'无匹配词 OR * "'},[]).total,0);
});
