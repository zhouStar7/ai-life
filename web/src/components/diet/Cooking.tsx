import { Select } from '../ui/select';
import { useEffect, useState } from 'react';
import { round2 } from '../../../../shared/diet';
import type { Recipe } from '../../types';
import { useStore } from '../../store';
import { Modal } from '../ui';

type Timer = { end?: number; seconds: number };
export function Cooking({recipe,date,onClose}:{recipe:Recipe;date:string;onClose:()=>void}) {
  const store=useStore();
  const steps=recipe.steps||[];
  const [people,setPeople]=useState(Math.min(6,Math.max(1,Math.round(recipe.servings||1))));
  const [index,setIndex]=useState(0);
  const [deduct,setDeduct]=useState(false);
  const [awake,setAwake]=useState(false);
  const [timers,setTimers]=useState<Record<number,Timer>>({});
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    let disposed=false;
    let lock:WakeLockSentinel|undefined;
    async function acquire(){
      if(document.hidden||!navigator.wakeLock||lock&&!lock.released)return;
      try {
        const next=await navigator.wakeLock.request('screen');
        if(disposed){await next.release();return;}
        lock=next;
        setAwake(true);
        lock.addEventListener('release',()=>{if(!disposed&&lock===next)setAwake(false);});
      } catch { if(!disposed)setAwake(false); }
    }
    void acquire();
    document.addEventListener('visibilitychange',acquire);
    const interval=setInterval(()=>setNow(Date.now()),500);
    return ()=>{disposed=true;clearInterval(interval);document.removeEventListener('visibilitychange',acquire);void lock?.release();};
  },[]);
  const timer=timers[index]||{seconds:60*Number(steps[index]?.match(/(\d+)\s*分钟/)?.[1]||3)};
  const remaining=(t:Timer)=>t.end?Math.max(0,Math.ceil((t.end-now)/1000)):t.seconds;
  const seconds=remaining(timer);
  function update(value:Timer){setTimers({...timers,[index]:value});}
  const finished=Object.entries(timers).filter(([,t])=>t.end&&!remaining(t));
  return <Modal title={recipe.name} onClose={onClose}>
    <div className="cook-view stack">
      <div className="diet-section-head">
        <label className="field">用餐人数
          <Select label="用餐人数" value={String(people)} onValueChange={value => setPeople(Number(value))}
            options={[1, 2, 3, 4, 5, 6].map(n => ({ value: String(n), label: `${n} 人` }))} />
        </label>
        <small>{awake?'屏幕常亮中':'未启用常亮，请留意锁屏'}</small>
      </div>
      <details open><summary>本次用量 · {people} 人</summary>
        <div className="chips">{recipe.ingredients?.map((i,k)=><span key={k}>{i.name} {i.quantity?round2(i.quantity*people/(recipe.servings||1))+i.unit:i.note||'适量'}</span>)}</div>
      </details>
      <b>第 {index+1} 步 / 共 {steps.length} 步</b>
      <p aria-live="polite">{steps[index]}</p>
      <div className="chips">
        <button className="btn-ghost" disabled={!index} onClick={()=>setIndex(index-1)}>上一步</button>
        <button className="btn" disabled={index===steps.length-1} onClick={()=>setIndex(index+1)}>下一步</button>
      </div>
      <div className="chips">
        <strong>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</strong>
        <button className="btn-ghost" disabled={!!timer.end} onClick={()=>update({seconds:Math.max(10,seconds-30)})}>−30 秒</button>
        <button className="btn-ghost" disabled={!!timer.end} onClick={()=>update({seconds:seconds+30})}>+30 秒</button>
        <button className="btn" onClick={()=>timer.end?update({seconds:seconds||timer.seconds}):update({seconds,end:Date.now()+seconds*1000})}>{timer.end?seconds?'暂停':'重置':'开始计时'}</button>
      </div>
      {finished.length>0&&<div role="alert">第 {finished.map(([key])=>Number(key)+1).join('、')} 步时间到</div>}
      <label><input type="checkbox" checked={deduct} onChange={e=>setDeduct(e.target.checked)}/> 扣减库存（仅同单位、未过期的定量食材）</label>
      <button className="btn" disabled={store.saving} onClick={async()=>{if(await store.kitchen(recipe.id,'finish',date,people,deduct))onClose();}}>做完记餐 · {date} · {people} 份</button>
    </div>
  </Modal>;
}
