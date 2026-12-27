import { Select } from '../ui/select';
import { useEffect, useState } from 'react';
import { shortages } from './shortages';
import { api } from '../../api/client';

import { useStore } from '../../store';
import type { Recipe } from '../../types';
import { RecipeDetailModal } from './RecipeDetailModal';
import './discovery.css';

const filters = {
  category: ['分类','家常菜','小吃','烘焙','食疗食补','营养餐','减脂餐','增肌餐','维持餐'],
  slot: ['餐次','早餐','午餐','晚餐','加餐'],
  cuisine: ['菜系','家常','川菜','粤菜','湘菜','闽菜','东北菜','江浙菜','北方','新疆菜','陕菜','徽菜','滇菜','鲁菜','鄂菜'],
  taste: ['口味','咸鲜','甜','鲜香','清淡','奶香','酱香','辣','酸辣','酸甜','蒜香','麻辣','孜然','五香','鱼香'],
  method: ['做法','煮','炒','蒸','煎','炖','烤','炸','凉拌','红烧','焖','煲汤','熬','熬粥','卤','烩','腌'],
  goal: ['营养目标','减脂餐','增肌餐','维持餐','营养餐'],
};
type Results = { items: (Recipe & {urgent: number})[]; total: number };
export function Discovery({today,date}:{today:boolean;date:string}) {
  const store=useStore();
  const [params,setParams]=useState<Record<string,string>>({});
  const [view,setView]=useState<Recipe|null>(null);
  const [result,setResult]=useState<Results>();
  const [error,setError]=useState(false);
  const offset=Number(params.offset||0);
  const query=new URLSearchParams({...params,today:today?'1':'0'}).toString();
  useEffect(()=>{
    const abort=new AbortController();
    const timer=setTimeout(()=>{
      api<Results>('/api/recipes/discover?'+query,{signal:abort.signal}).then(data=>{
        if (!abort.signal.aborted) { setResult(data); setError(false); }
      }).catch(()=>{ if (!abort.signal.aborted) setError(true); });
    },180);
    return ()=>{clearTimeout(timer);abort.abort();};
  },[query,store.pantryItems]);
  function update(key:string,value:string) {
    setResult(undefined);
    setParams({...params,offset:'0',[key]:value});
  }
  return <>
    <article className="card stack">
      <div className="diet-section-head">
        <h2>{today?'先用临期食材':'发现食谱'}</h2>
        <span className="muted">{result && '共 '+result.total+' 道'}</span>
      </div>
      <input type="search" placeholder="搜索菜名或食材，用空格组合食材" aria-label="搜索内置食谱" value={params.q||''} onChange={e=>update('q',e.target.value)}/>
      <div className="catalog-filters">
        {Object.entries(filters).map(([key,values])=><Select key={key} label={values[0]} value={params[key] || 'all'}
          onValueChange={value => update(key, value === 'all' ? '' : value)}
          options={values.map((label, i) => ({ value: i ? label : 'all', label }))} />)}
        <button className="btn-text small" onClick={()=>setParams({})}>清空筛选</button>
      </div>
      {today&&<small>{store.pantryItems.length?'按临期食材、库存匹配度排序，过期食材不计入。':'先在「家中食材」添加库存，便可优先推荐临期食材。'}</small>}
    </article>
    {error?<p role="alert">食谱库暂不可用，请刷新重试。</p>:!result?<p role="status">正在查找…</p>:!result.total?<p>没有找到食谱，试试减少筛选条件。</p>:
      <div className="recipe-grid">{result.items.map(recipe=>{
        const diff=shortages(recipe,store.pantryItems);
        const missing=diff.filter(i=>i.status==='need_buy').length;
        const unsure=diff.filter(i=>i.status==='need_confirm').length;
        return <button key={recipe.id} className="catalog-dish card" onClick={()=>setView(recipe)}>
          {recipe.cover?<img loading="lazy" src={recipe.cover} alt=""/>:<span className="dish-icon">{recipe.name[0]}</span>}
          <span className="muted">{recipe.tags[0]} · {recipe.slot} · 约 {recipe.prepMinutes} 分钟</span>
          <strong>{recipe.name}</strong>
          <span>{recipe.kcal} kcal · 蛋白质 {recipe.protein} g</span>
          <span className="chips">{recipe.urgent>0&&<b className="meal-badge">可用 {recipe.urgent} 样临期食材</b>}
            <span className="chip">{missing?'缺 '+missing+' 样食材':unsure?'库存待核对':'食材齐全'}{unsure?' · '+unsure+' 样待确认':''}</span>
          </span>
        </button>;
      })}</div>}
    {result&&result.total>18&&<div className="chips">
      <button className="btn-ghost" disabled={!offset} onClick={()=>update('offset',String(offset-18))}>上一页</button>
      <span>{offset/18+1} / {Math.ceil(result.total/18)}</span>
      <button className="btn-ghost" disabled={offset+18>=result.total} onClick={()=>update('offset',String(offset+18))}>下一页</button>
    </div>}
    {view&&<RecipeDetailModal recipe={view} date={date} onClose={()=>setView(null)}/>}
  </>;
}

