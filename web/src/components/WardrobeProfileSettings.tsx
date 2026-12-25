import { useEffect, useState } from 'react';
import { api, errorDetail } from '../api/client';
import { Field } from './ui';

const fields = { gender:'性别',age:'年龄',heightCm:'身高（厘米）',weightKg:'体重（公斤）',occupation:'职业',
  workEnvironment:'工作环境',lifestyle:'生活习惯',occasions:'常见场合（用顿号分隔）' };
const numeric = ['age','heightCm','weightKg'];
type Signal = {id:string;occasion:string;kind:string;label:string};
type Profile = Record<keyof typeof fields,string | number | null> & {today:boolean;tomorrow:boolean;signals:Signal[];summary:string[]};
const path = '/api/wardrobe/profile';

export function WardrobeProfileSettings({enabled = true}: {enabled?: boolean}) {
  const [draft,setDraft] = useState<Profile>();
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  useEffect(()=>{
    if (!enabled || draft) return;
    let active = true;
    api<Profile>(path).then(data=>{
      if (active) setDraft({...data,today:data.today ?? true,tomorrow:data.tomorrow ?? true});
    }).catch(e=>setMessage(errorDetail(e)));
    return ()=>{active=false};
  },[enabled,draft]);
  if (!enabled) return null;
  async function change(id?:string) {
    if (!draft || busy || (id==='all' && !confirm('重置全部审美偏好？已保存的计划和实穿记录会保留。'))) return;
    setBusy(true);
    try {
      if (id) {
        await api('/api/wardrobe/preferences/'+encodeURIComponent(id),{method:'DELETE'});
        const { signals, summary } = await api<Profile>(path);
        setDraft(current => current && { ...current, signals, summary });
      } else {
        const body:Record<string,unknown> = {today:draft.today,tomorrow:draft.tomorrow};
        for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
          const value = draft[key] ?? '';
          body[key] = numeric.includes(key) ? value==='' ? null : Number(value) : value;
        }
        await api(path,{method:'PUT',body:JSON.stringify(body)});
      }
      setMessage(id ? '偏好已更新' : '穿搭档案已保存');
    } catch(e) { setMessage(errorDetail(e)); }
    finally { setBusy(false); }
  }
  return <article className="card">
    <h2>个人穿搭档案</h2>
    <p className="muted">资料均可选填。优先按日历安排推荐，没有日程时参考常见场合。</p>
    {draft && <form style={{display:"grid",gap:12,justifyItems:"start"}} onSubmit={e=>{e.preventDefault();void change()}}>
      <fieldset style={{border:0,padding:0,width:"100%",minWidth:0}} disabled={busy} className="form-grid member-fields">
        {(Object.keys(fields) as (keyof typeof fields)[]).map(key=><Field key={key} label={fields[key]}>
          <input type={numeric.includes(key)?'number':'text'} min={key==='age'?1:0.1} max="999" step={key==='age'?1:0.1}
            maxLength={200} value={draft[key] ?? ''} onChange={e=>setDraft({...draft,[key]:e.target.value})}/>
        </Field>)}
        {(['today','tomorrow'] as const).map(key=><label key={key}>
          <input type="checkbox" checked={draft[key]} onChange={e=>setDraft({...draft,[key]:e.target.checked})}/>
          首页显示{key==='today'?'今日':'明日'}穿搭</label>)}
      </fieldset>
      <button className="btn" disabled={busy}>保存穿搭档案</button>
      <h3>AI 审美偏好</h3>
      <p className="muted">仅影响同场合的推荐排序。替换只记录换入的单品。</p>
      {draft.summary.length > 0 && <p>常选单品 · {draft.summary.join("、")}</p>}
      {draft.signals.map(row=><p key={row.id}>{row.occasion} · {row.kind} · {row.label}
        <button className="btn-text" type="button" disabled={busy} onClick={()=>change(row.id)}>删除</button></p>)}
      {draft.signals.length ? <button className="btn-text" type="button" disabled={busy} onClick={()=>change('all')}>重置全部偏好</button> : <p>暂无偏好记录</p>}
    </form>}
    <span role="status">{message}</span>
  </article>;
}
