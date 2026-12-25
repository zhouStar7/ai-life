import { useEffect, useState } from 'react';
import { api, errorDetail } from '../api/client';

type Status = {result?:string; current:string; available?:string; notes?:string; phase:string; busy:boolean; configured:boolean};
export function Updates({owner}:{owner:boolean}) {
  const [status,setStatus] = useState<Status>();
  const [error,setError] = useState('');
  const [sending,setSending] = useState(false);
  useEffect(()=>{
    const controller = new AbortController();
    async function read() {
      try {
        const state = await api<Status>('/api/update',{signal:controller.signal},6000);
        setStatus(state); setError('');
      } catch(e) { if(!controller.signal.aborted) setError(errorDetail(e)); }
    }
    void read();
    const timer = window.setInterval(read, status?.busy ? 3000 : 30000);
    return ()=>{clearInterval(timer);controller.abort();};
  },[status?.busy]);
  async function install() {
    if(!owner || !status?.available || !window.confirm('确认备份并安装 '+status.available+'？服务将短暂中断。')) return;
    setSending(true);
    try {
      setStatus(await api<Status>('/api/update',{method:'POST',body:JSON.stringify({version:status.available})}));
      setError('');
    } catch(e) { setError(errorDetail(e)); }
    finally {setSending(false);}
  }
  return <section className="card"><h2>系统更新</h2>
    <p>当前版本 · {status?.current ?? '正在读取…'}</p>
    <p role="status">{error || status?.phase}</p>
    {status?.result && status.phase !== status.result && <p>上次更新 · {status.result}</p>}
    {status?.available && <><h3>可用版本 · {status.available}</h3><p style={{whiteSpace:'pre-wrap'}}>{status.notes}</p></>}
    {!owner ? <p className="muted">仅家庭管理员可以安装更新。</p> :
      <button className="btn" disabled={!status?.available || status.busy || sending || !!error} onClick={install}>备份并安装更新</button>}
  </section>;
}
