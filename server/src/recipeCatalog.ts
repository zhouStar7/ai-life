import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { normalizeIngredientName, pantryExpiryInfo, type DiffPantryInput, type RecipeIngredient } from '../../shared/diet.js';
import { localDate } from './localDate.js';

export type Dish = {
  id: string; name: string; ingredients: RecipeIngredient[]; steps: string[]; tags: string[];
  slot: string; kcal: number; protein: number; carb: number; fat: number; servings: number;
  notes: string; prepMinutes: number; cover?: string;
};
let catalog: DatabaseSync | undefined;
const tokenize = (text: string) => Array.from(text.toLowerCase()).filter(c => /[\p{L}\p{N}]/u.test(c)).join(' ');

// Only public data lives in this index. A restart atomically replaces the whole edition.
function library() {
  if (catalog) return catalog;
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE dish(id INTEGER PRIMARY KEY, key TEXT UNIQUE, body TEXT, slot TEXT, tags TEXT, ingredients INTEGER);
    CREATE VIRTUAL TABLE words USING fts5(content,content='');
    CREATE TABLE ingredient(name TEXT, dish INTEGER, PRIMARY KEY(name,dish)) WITHOUT ROWID;
    BEGIN`);
  const dish = db.prepare('INSERT INTO dish VALUES(?,?,?,?,?,?)');
  const fts = db.prepare('INSERT INTO words(rowid,content) VALUES(?,?)');
  const ingredient = db.prepare('INSERT OR IGNORE INTO ingredient VALUES(?,?)');
  const lines = readFileSync(new URL('./recipes.ndjson', import.meta.url),'utf8').trim().split('\n');
  for (const [index, line] of lines.entries()) {
    const item: Dish = JSON.parse(line);
    const names = item.ingredients.map(i => normalizeIngredientName(i.name));
    dish.run(index+1,item.id,line,item.slot,'|'+item.tags.join('|')+'|',new Set(names).size);
    fts.run(index+1,[item.name,...names,...item.ingredients.map(i=>i.name)].map(tokenize).join(' separator '));
    for (const name of names) ingredient.run(name,index+1);
  }
  db.exec('COMMIT; PRAGMA query_only=ON');
  catalog = db;
  return db;
}

export function builtIn(id: string): Dish | undefined {
  const row = library().prepare('SELECT body FROM dish WHERE key=?').get(id);
  return row ? JSON.parse(String(row.body)) : undefined;
}

export function discover(params: Record<string,string>, pantry: DiffPantryInput[]) {
  const terms = (params.q || '').slice(0,100).split(/[\s,，、]+/).map(normalizeIngredientName).map(tokenize).filter(Boolean).slice(0,8);
  const where: string[] = [], args: string[] = [];
  if (terms.length) {
    where.push('d.id IN (SELECT rowid FROM words WHERE words MATCH ?)');
    args.push(terms.map(term=>'"'+term+'"').join(' AND '));
  }
  for (const key of ['category','cuisine','method','taste','goal']) {
    if (params[key]) { where.push('instr(d.tags,?)>0'); args.push('|'+params[key].slice(0,24)+'|'); }
  }
  if (params.slot) { where.push('d.slot=?'); args.push(params.slot); }
  const today = localDate();
  const stock = new Map<string,number>();
  for (const p of pantry) {
    const status = pantryExpiryInfo(p.expiresAt,today,p.remindDaysBefore??3).status;
    if (status==='expired'||p.stockStatus==='out'||(p.trackingMode==='quantity'&&!(Number(p.quantity)>0))) continue;
    const name=normalizeIngredientName(p.name);
    stock.set(name,Math.max(stock.get(name)??0, status==='expiring_soon'?2:1));
  }
  const sql = `WITH hits AS (
    SELECT i.dish, count(*) AS matched, sum(s.value-1) AS urgent
    FROM json_each(?) s JOIN ingredient i ON i.name=s.key GROUP BY i.dish
  ) SELECT d.body, h.urgent, count(*) OVER() AS total FROM dish d
    LEFT JOIN hits h ON h.dish=d.id ${where.length?'WHERE '+where.join(' AND '):''}
    ORDER BY ${params.today==='1'?'h.urgent DESC, h.matched*1.0/d.ingredients DESC,':''} d.id
    LIMIT 18 OFFSET ?`;
  const rows=library().prepare(sql).all(JSON.stringify(Object.fromEntries(stock)),...args,Math.max(0,Math.min(1500,parseInt(params.offset)||0)));
  return {total:Number(rows[0]?.total||0),items:rows.map(row=>({...JSON.parse(String(row.body)),urgent:Number(row.urgent||0)}))};
}

let covers: Record<string,string> | undefined;
export function catalogCover(id: string) {
  if (!/^builtin-[0-9a-f]{20}$/.test(id)) return;
  covers ??= JSON.parse(readFileSync(new URL('./recipeCovers.json',import.meta.url),'utf8'));
  const jpeg=covers?.[id];
  if (jpeg) return Buffer.from(jpeg,'base64');
}
