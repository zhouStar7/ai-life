import type { Prisma, PrismaClient } from '@prisma/client';
import type { Hono } from 'hono';
import { defaultOccasion, planOutfits } from '../../shared/wardrobe.js';
import { readWeather, weatherCredentials, weatherSettings } from './adapters/weather.js';
import { readJson, uid } from './ids.js';
import { localDate } from './localDate.js';
import { currentMemberId } from './requestContext.js';

type Tx = Prisma.TransactionClient;
type Signal = { occasion: string; kind: string; itemIds: string };
export async function scene(tx: Tx, date: string) {
  const memberId = currentMemberId();
  const entry = await tx.calendarEntry.findFirst({ where: { memberId, date, occasion: { not: '' } } });
  if (entry?.occasion) return entry.occasion;
  const profile = await tx.wardrobeProfile.findUnique({ where: { memberId } });
  const choices = readJson<string[]>(profile?.occasions ?? '[]', []);
  const fallback = defaultOccasion(date);
  return choices.includes(fallback) ? fallback : choices[0] || fallback;
}

export async function learn(tx: Tx, kind: string, ids: string[], date: string, occasion?: string) {
  if (!ids.length) return;
  await tx.styleSignal.create({ data: { id: uid('style'), memberId: currentMemberId(), kind,
    occasion: occasion?.trim().slice(0,40) || await scene(tx,date), itemIds: JSON.stringify(ids) } });
}

export function rank<T extends { itemIds: string[] }>(options: T[], signals: Signal[], occasion: string) {
  const weights = new Map<string, number>();
  for (const row of signals) {
    if (row.occasion !== occasion) continue;
    const weight = row.kind === '实穿' ? 3 : row.kind === '采纳' ? 1 : 2;
    for (const id of readJson<string[]>(row.itemIds, [])) weights.set(id,(weights.get(id) ?? 0) + weight);
  }
  const score = (look: T) => look.itemIds.reduce((sum,id) => sum + (weights.get(id) ?? 0),0);
  return [...options].sort((a,b) => score(b) - score(a));
}

export function registerStyle(app: Hono, db: PrismaClient) {
  const cache = new Map<string,{ key: string; title: string; itemIds:string[] }>();
  app.get('/api/wardrobe/profile', async c => {
    const memberId = currentMemberId();
    const profile = await db.wardrobeProfile.findUnique({ where: { memberId } });
    const items = await db.wardrobeItem.findMany({ where: { memberId }, select: { id:true,name:true,color:true,style:true } });
    const names = new Map(items.map(i => [i.id, [i.style,i.color,i.name].filter(Boolean).join(' ')]));
    const rows = await db.styleSignal.findMany({ where: { memberId }, orderBy: { createdAt:'desc' } });
    c.header('Cache-Control','private, no-store');
    const totals = new Map<string,number>();
    for (const row of rows) {
      for (const id of readJson<string[]>(row.itemIds,[])) {
        const label = names.get(id);
        if (!label) continue;
        const key = row.occasion+' · '+label;
        totals.set(key,(totals.get(key) ?? 0)+1);
      }
    }
    const summary = [...totals].sort((a,b)=>b[1]-a[1]).slice(0,5)
      .map(([label,count])=>label+'（'+count+' 次）');
    return c.json({ summary, ...profile, occasions: readJson<string[]>(profile?.occasions ?? '[]', []).join('、'),
      ...readJson(profile?.preferencesJson ?? '{}', {}), signals: rows.map(({id,occasion,kind,itemIds}) =>
        ({id,occasion,kind,label:readJson<string[]>(itemIds,[]).map(key => names.get(key) ?? '已移除单品').join(' · ')})) });
  });
  app.put('/api/wardrobe/profile', async c => {
    const body = await c.req.json();
    const memberId = currentMemberId();
    const fields = ['gender','occupation','workEnvironment','lifestyle','occasions'];
    const numeric = ['age','heightCm','weightKg'];
    if (!body || fields.some(k => typeof body[k] !== 'string' || body[k].length > 200)
      || numeric.some(k => body[k] != null && (!Number.isFinite(body[k]) || body[k] <= 0 || body[k] > 999))
      || (body.age != null && !Number.isInteger(body.age))
      || ['today','tomorrow'].some(k => typeof body[k] !== 'boolean')) return c.json({error:'invalid'},400);
    const data = { gender:body.gender, occupation:body.occupation, workEnvironment:body.workEnvironment,
      lifestyle:body.lifestyle, age:body.age ?? null,heightCm:body.heightCm ?? null,weightKg:body.weightKg ?? null,
      occasions:JSON.stringify(body.occasions.split(/[、,，]/).map((s:string)=>s.trim()).filter(Boolean)),
      preferencesJson:JSON.stringify({ today:body.today,tomorrow:body.tomorrow }) };
    await db.wardrobeProfile.upsert({ where:{memberId},create:{memberId,...data},update:data });
    return c.json({ok:true});
  });
  app.delete('/api/wardrobe/preferences/:id', async c => {
    const id = c.req.param('id');
    await db.styleSignal.deleteMany({ where:{memberId:currentMemberId(), ...(id === 'all' ? {} : {id})} });
    return c.json({ok:true});
  });
  app.get('/api/wardrobe/home', async c => {
    c.header('Cache-Control','private, no-store');
    const memberId = currentMemberId();
    const profile = await db.wardrobeProfile.findUnique({where:{memberId}});
    const prefs = readJson<{today?:boolean;tomorrow?:boolean}>(profile?.preferencesJson ?? '{}',{});
    const next = new Date();
    next.setDate(next.getDate()+1);
    const dates = [localDate(),localDate(next)].filter((_,i) => (i ? prefs.tomorrow : prefs.today) !== false);
    if (!dates.length) return c.json([]);
    const items = await db.wardrobeItem.findMany({where:{memberId,status:{not:'archived'}},
      select:{id:true,name:true,category:true,season:true,color:true,occasion:true,wears:true,status:true}});
    const signals = await db.styleSignal.findMany({where:{memberId}});
    const session = await db.sessionState.findUniqueOrThrow({where:{id:'local'}});
    const plans = await db.outfitPlan.findMany({where:{memberId,date:{in:dates}},orderBy:{createdAt:'desc'}});
    const config = await db.profile.findUniqueOrThrow({where:{id:'local'}});
    const forecast = session.weatherOn && session.weatherCity && dates.some(date => !plans.some(p=>p.date===date))
      ? await readWeather(weatherSettings(config).provider === 'custom' ? process.env.WEATHER_URL : undefined,
        session.weatherCity,weatherCredentials(config)).catch(()=>null) : null;
    return c.json(await Promise.all(dates.map(async date => {
      const plan = plans.find(p=>p.date===date);
      const occasion = plan?.occasion || await scene(db,date);
      const day = forecast?.daily.find(d=>d.date===date);
      const weather = day ? day.low+'–'+day.high+'°C '+day.condition : date===localDate() && session.weatherOn ? session.weatherLabel : '';
      const names = (ids:string[]) => ids.map(id=>items.find(i=>i.id===id)?.name).filter(Boolean).join(' · ');
      if (plan) return {date,occasion,weather,title:names(readJson(plan.itemIds,[])) || plan.title || '查看计划',planned:true};
      const id = JSON.stringify([memberId,date]);
      const key = JSON.stringify([items,signals,occasion,weather]);
      let cached = cache.get(id);
      if (cached?.key !== key) {
        const result = planOutfits(items,{occasion,weatherLabel:weather,weatherOn:!!weather,count:6});
        const best = rank(result.options,signals,occasion)[0];
        cached = {key,itemIds:best?.itemIds ?? [],title:best ? names(best.itemIds) : '去衣橱补充单品'};
        if (cache.size >= 128) cache.delete(cache.keys().next().value!);
        cache.set(id,cached);
      }
      return {date,occasion,weather,itemIds:cached.itemIds,title:cached.title};
    })));
  });
}
