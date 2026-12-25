import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, errorDetail } from './api/client';

import { Context } from './modules';
export function ModuleProvider({children}: {children: ReactNode}) {
  const [mask,setMask] = useState<number>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [checking,setChecking] = useState(false);
  const writing = useRef(false);
  const generation = useRef(0);
  useEffect(()=>{
    const controller = new AbortController();
    async function refresh() {
      if (writing.current || document.hidden) return;
      const version = ++generation.current;
      try {
        const result = await api<{mask:number}>('/api/modules',{signal:controller.signal},8000);
        if (generation.current === version) {
          setMask(result.mask);
          setChecking(false);
          setError('');
        }
      } catch (e) {
        if (!controller.signal.aborted && generation.current === version) setError(errorDetail(e));
      }
    }
    function visibility() {
      if (document.hidden) {
        generation.current++;
        setChecking(true);
      } else void refresh();
    }
    document.addEventListener('visibilitychange',visibility);
    void refresh();
    const timer = window.setInterval(()=>{if (!document.hidden) void refresh();},15000);
    function focus() {
      if (!document.hidden && !writing.current) {
        setChecking(true);
        void refresh();
      }
    }
    window.addEventListener('focus',focus);
    return ()=>{document.removeEventListener('visibilitychange',visibility);controller.abort();clearInterval(timer);window.removeEventListener('focus',focus);};
  },[]);
  async function save(value:number) {
    if(writing.current) return;
    writing.current=true;
    generation.current++;
    setBusy(true); setError('');
    try {
      const result = await api<{mask:number}>('/api/modules',{method:'PUT',body:JSON.stringify({mask:value})});
      setMask(result.mask);
    } catch(e) { setError(errorDetail(e)); }
    finally {writing.current=false;setBusy(false);if (!document.hidden) setChecking(false);}
  }
  if(mask === undefined) return <main className="loading-screen">{error ? <button className="btn" onClick={()=>location.reload()}>{error} · 重试</button> : '正在读取功能偏好…'}</main>;
  return <Context.Provider value={{mask,busy,error,save}}>
    {checking && <main role="status">{error || '正在同步功能偏好…'}</main>}
    <div style={{display:checking ? 'none' : 'contents'}}>{children}</div>
  </Context.Provider>;
}
