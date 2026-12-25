import { permitted, useModules } from '../modules';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { useStore } from '../store';
import { Icon } from './Icon';
import { Modal } from './ui';
import './shell-controls.css';

const destinations = [
  { href: '/', title: '今日概览', icon: 'overview' },
  { href: '/wardrobe', title: '衣橱', icon: 'wardrobe' },
  { href: '/diet', title: '饮食', icon: 'diet' },
  { href: '/home', title: '家居', icon: 'home' },
  { href: '/travel', title: '出行', icon: 'travel' },
  { href: '/spending', title: '支出统计', icon: 'spending' },
  { href: '/settings', title: '设置', icon: 'settings' },
] as const;

type Entry = { id: string; title: string; meta: string; href?: string; action?: () => void };

export function CommandPalette({ onArrange, children }: { onArrange: () => void; children?: ReactNode }) {
  const m = useModules();
  const store = useStore();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filter = (entries: Entry[]) => entries.filter(entry => (entry.href ? permitted(m.mask,entry.href) : m.full) && `${entry.title} ${entry.meta}`.toLowerCase().includes(q));
    return [
      { label: '快捷操作', entries: filter([{ id: 'arrange', title: 'AI 安排', meta: '今天想安排什么？', action: onArrange }]) },
      { label: '页面', entries: filter(destinations.map(item => ({ id: item.href, title: item.title, meta: '打开页面', href: item.href }))) },
      { label: '衣橱', entries: q ? filter(store.items.map(item => ({ id: `item-${item.id}`, title: item.name, meta: `${item.category} · ${item.color}`, href: '/wardrobe' }))).slice(0, 5) : [] },
      { label: '食谱', entries: q ? filter(store.recipes.map(item => ({ id: `recipe-${item.id}`, title: item.name, meta: item.tags.join(' / '), href: '/diet' }))).slice(0, 5) : [] },
      { label: '设备', entries: q ? filter(store.devices.map(item => ({ id: `device-${item.id}`, title: item.name, meta: item.room, href: '/home' }))).slice(0, 5) : [] },
      { label: '行程', entries: q ? filter(store.trips.map(item => ({ id: `trip-${item.id}`, title: item.title, meta: item.dateLabel, href: '/travel' }))).slice(0, 5) : [] },
    ].filter(group => group.entries.length);
  }, [m.mask, m.full, query, store.items, store.recipes, store.devices, store.trips, onArrange]);
  const entries = groups.flatMap(group => group.entries);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!document.documentElement.dataset.modal && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); setOpen(true);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);
  function close() { setOpen(false); setQuery(''); setActive(0); }
  function run(entry: Entry) {
    close();
    if (entry.href) navigate(entry.href);
    else if (entry.action) window.setTimeout(entry.action, 0);
  }
  const trigger = children ?? (
    <button type="button" className="shell-search search-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Icon name="search" />搜索页面、操作或生活记录
    </button>
  );
  if (!open) return <>{trigger}</>;
  let index = -1;
  return <>
    {trigger}
    <Modal title="搜索与快速操作" onClose={close}>
      <div className="palette">
        <label className="palette-search"><input aria-label="搜索页面、操作或生活记录" ref={inputRef} id="omniInput" value={query} placeholder="搜索页面、操作或生活记录…" onChange={event => { setQuery(event.target.value); setActive(0); }} onKeyDown={event => {
          if (event.key === 'ArrowDown' && entries.length) { event.preventDefault(); setActive((active + 1) % entries.length); }
          if (event.key === 'ArrowUp' && entries.length) { event.preventDefault(); setActive((active - 1 + entries.length) % entries.length); }
          if (event.key === 'Enter' && entries[active]) { event.preventDefault(); run(entries[active]); }
        }} /></label>
        <div className="palette-announcement" role="status">{entries[active] ? `当前选择：${entries[active].title}，${entries[active].meta}` : '没有找到结果'}</div>
        <div className="palette-results">
          {groups.length ? groups.map(group => <section key={group.label} aria-label={group.label}><h3>{group.label}</h3>{group.entries.map(entry => {
            index += 1; const itemIndex = index;
            return <button type="button" key={entry.id} className={active === itemIndex ? 'palette-entry selected' : 'palette-entry'} onMouseEnter={() => setActive(itemIndex)} onFocus={() => setActive(itemIndex)} onClick={() => run(entry)}><span>{entry.title}</span><small>{entry.meta}</small></button>;
          })}</section>) : <p className="palette-empty">没有找到结果，试试其他关键词。</p>}
        </div>
        <p className="palette-hint">↑ ↓ 选择 · Enter 打开 · Esc 关闭</p>
      </div>
    </Modal>
  </>;
}

export function AccountMenu({ mobile = false }: { mobile?: boolean }) {
  const { session, offlineAccount, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === location.key;
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const name = session?.member?.name ?? (offlineAccount ? '离线账号' : '演示账号');
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) { if (!container.current?.contains(event.target as Node)) setOpenAt(null); }
    function key(event: KeyboardEvent) { if (event.key === 'Escape') { event.preventDefault(); setOpenAt(null); trigger.current?.focus(); } }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key); };
  }, [open]);
  return <div className={`account-menu${mobile ? ' account-mobile' : ''}`} ref={container}>
    <button ref={trigger} type="button" className={mobile ? 'mobile-profile account-trigger' : 'user-id account-trigger'} aria-label={`${name}，账号菜单`} aria-expanded={open} onClick={() => setOpenAt(open ? null : location.key)}>
      <span className={mobile ? undefined : 'avatar'} aria-hidden="true">{Array.from(name)[0]}</span>
    </button>
    {open && <div className="account-popover"><div className="account-summary"><strong>{name}</strong><small>{session?.member?.username ?? (offlineAccount ? '离线模式' : '演示模式')}</small></div><a href="/settings" onClick={event => { event.preventDefault(); setOpenAt(null); navigate('/settings'); }}>设置</a>{(session?.member || offlineAccount) && <button type="button" onClick={() => { setOpenAt(null); void logout(); }}>退出登录</button>}</div>}
  </div>;
}
