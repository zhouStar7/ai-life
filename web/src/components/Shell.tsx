import { SCENES, type SceneName } from '../types';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { permitted, useModules } from "../modules";
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { outfitTargetDate, samePieces } from '../../../shared/wardrobe';
import { isLocalDate, useLocalDate } from '../localDate';
import { pickRecipe } from '../dietPlan';
import { modelDestination } from '../../../shared/modelEndpoint';
import { useStore } from '../store';
import { Icon } from './Icon';
import { arrange, errorDetail, listArrangements, type ArrangementRecord } from '../api/client';
import { Modal, SaveStatus } from './ui';
import { AccountMenu, CommandPalette } from './ShellControls';
import { ArrangementSheet } from './ArrangementSheet';
import './shell.css';

const DietPage = lazy(() => import('../pages/Diet').then(module => ({ default: module.DietPage })));
const HomePage = lazy(() => import('../pages/Home').then(module => ({ default: module.HomePage })));
const OverviewPage = lazy(() => import('../pages/Overview').then(module => ({ default: module.OverviewPage })));
const SettingsPage = lazy(() => import('../pages/Settings').then(module => ({ default: module.SettingsPage })));
const SpendingPage = lazy(() => import('../pages/Spending').then(module => ({ default: module.SpendingPage })));
const TravelPage = lazy(() => import('../pages/Travel').then(module => ({ default: module.TravelPage })));
const WardrobePage = lazy(() => import('../pages/Wardrobe').then(module => ({ default: module.WardrobePage })));

const LIFE_NAV = [
  { to: '/wardrobe', label: '衣橱', icon: 'wardrobe', description: '穿搭与衣物' },
  { to: '/diet', label: '饮食', icon: 'diet', description: '三餐与营养' },
  { to: '/home', label: '家居', icon: 'home', description: '设备与场景' },
  { to: '/travel', label: '出行', icon: 'travel', description: '行程与行李' },
] as const;

const SETTINGS_NAV = { to: '/settings', label: '设置', icon: 'settings' } as const;
const MAIN_NAV = [
  { to: '/', label: '今日概览', icon: 'overview' },
  ...LIFE_NAV,
  { to: '/spending', label: '支出统计', icon: 'spending' },
] as const;
const NAV = [...MAIN_NAV, SETTINGS_NAV] as const;

const RAIL_ICONS = {
  overview: 'dashboard',
  wardrobe: 'hanger',
  diet: 'cup',
  home: 'house',
  travel: 'compass',
  spending: 'currency',
  settings: 'gear',
} as const;

const headerDate = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });

function HeaderContext({ weather }: { weather: string }) {
  const today = useLocalDate();
  return (
    <div className="header-context">
      <time dateTime={today}>{headerDate.format(new Date(`${today}T12:00:00`))}</time>
      {weather && weather !== '天气未知' && <strong>{weather}</strong>}
    </div>
  );
}

export function Shell() {
  const m = useModules();
  const enabled = MAIN_NAV.filter(item => item.to !== '/' && permitted(m.mask,item.to));
  const life = LIFE_NAV.filter(item => permitted(m.mask,item.to));
  const guide = <section className="card"><h2>{enabled.length ? '这个模块已关闭' : '选择你想使用的模块'}</h2>
    <p className="muted">历史记录仍然保留，可以随时重新启用。</p>
    <NavLink className="btn" to="/settings?category=modules">设置功能模块</NavLink>
    {enabled.length > 0 && <NavLink className="btn-ghost" to="/">返回首页</NavLink>}</section>;
  const landing = enabled.length === 0 ? guide : enabled.length === 1 ? <Navigate replace to={enabled[0].to}/> : <OverviewPage onArrange={openArrange}/>;
  const location = useLocation();
  const navigate = useNavigate();
  const store = useStore();
  const [navAt, setNavAt] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [wardrobeSearchHost, setWardrobeSearchHost] = useState<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLElement>(null);
  const navOpen = navAt === location.key;
  const activePage = NAV.find((item) => item.to === location.pathname) ?? NAV[0];
  const wardrobeActive = activePage.to === '/wardrobe';
  const lifeActive = LIFE_NAV.some((item) => item.to === location.pathname);

  function navLink(item: (typeof NAV)[number]) {
    return (
      <NavLink key={item.to} to={item.to} end={item.to === '/'} className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'}>
        <span className="left"><Icon name={RAIL_ICONS[item.icon]} />{item.label}</span>
        <span className="nav-indicator" aria-hidden="true" />
      </NavLink>
    );
  }

  useEffect(() => {
    document.title = `${activePage.label} · AI Life`;
    viewportRef.current?.scrollTo({ top: 0 });
  }, [activePage, location.pathname]);

  function openArrange() {
    setAiOpen(true);
  }

  return (
    <div className="app">
      <aside className="side">
        <div className="side-navigation">
          <div className="brand">
            <span className="seal-mark" aria-hidden="true">AI</span>
            <div className="brand-name">管家</div>
          </div>
          <nav className="nav-block" aria-label="主导航">{MAIN_NAV.filter(item => permitted(m.mask,item.to)).map(navLink)}</nav>
        </div>
        <div className="user">
          {navLink(SETTINGS_NAV)}
          <AccountMenu />
        </div>
      </aside>
      <div className="workspace">
        <header className="top">
          <div className="mobile-brand">
            <span className="mobile-wordmark">
              <span className="seal-mark" aria-hidden="true">AI</span>
              <strong>生活管家</strong>
            </span>
            <AccountMenu mobile />
          </div>
          <div className="shell-header">
            <div className="header-search">
              <CommandPalette onArrange={openArrange}>
                {wardrobeActive ? <div ref={setWardrobeSearchHost} /> : undefined}
              </CommandPalette>
            </div>
            <div className="header-actions">
              {m.full && <button type="button" className="header-arrange" aria-haspopup="dialog" onClick={openArrange}>今天想安排什么？</button>}
              <HeaderContext weather={store.weatherOn ? store.weatherLabel : ''} />
            </div>
          </div>
        </header>
        <main className="viewport" ref={viewportRef}>
          <SaveStatus />
          <Suspense fallback={<p role="status" className="page-loading">正在打开页面…</p>}>
            {!permitted(m.mask,location.pathname.toLowerCase()) ? guide : <Routes>
              <Route path="/" element={landing} />
              <Route path="/wardrobe" element={<WardrobePage searchHost={wardrobeSearchHost} />} />
              <Route path="/diet" element={<DietPage />} />
              <Route path="/home" element={<HomePage />} />
              <Route path="/travel" element={<TravelPage />} />
              <Route path="/spending" element={<SpendingPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={landing} />
            </Routes>}
          </Suspense>
        </main>
      </div>
      <div className="toasts" aria-live="polite">
        {store.toasts.map((item) => <div className="toast" key={item.id}>{item.message}</div>)}
      </div>
      <nav className="tabbar" aria-label="主导航">
        <NavLink to="/" end className={({ isActive }) => isActive ? 'tab active' : 'tab'}><Icon name="overview" /><span>今日</span></NavLink>
        {life.length > 0 && <button type="button" className={lifeActive || navOpen ? 'tab active' : 'tab'} aria-haspopup="dialog" aria-expanded={navOpen} onClick={() => setNavAt(location.key)}><Icon name="menu" /><span>生活</span></button>}
        {m.full && <button type="button" className="tab tab-ai" aria-haspopup="dialog" onClick={openArrange}><span className="ai-orb"><Icon name="spark" /></span><span>AI 安排</span></button>}
        {m.spending && <NavLink to="/spending" className={({ isActive }) => isActive ? 'tab active' : 'tab'}><Icon name="spending" /><span>账本</span></NavLink>}
        <NavLink to="/settings" className={({ isActive }) => isActive ? 'tab active' : 'tab'}><Icon name="settings" /><span>我的</span></NavLink>
      </nav>
      {life.length > 0 && navOpen && (
        <Modal title="我的生活" onClose={() => setNavAt(null)}>
          <nav className="life-grid" aria-label="生活模块">
            {life.map(({ to, icon, label, description }) => (
              <NavLink key={to} to={to} className={`life-entry life-${icon}`} onClick={() => setNavAt(null)}>
                <span className="module-icon"><Icon name={icon} /></span>
                <strong>{label}</strong>
                <small>{description}</small>
              </NavLink>
            ))}
          </nav>
        </Modal>
      )}
      {m.full && aiOpen && <AiModal onClose={() => setAiOpen(false)} onOpen={(href) => { setAiOpen(false); navigate(href); }} />}
    </div>
  );
}

function AiModal({ onClose, onOpen }: { onClose: () => void; onOpen: (href: string) => void }) {
  const store = useStore();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const [planError, setPlanError] = useState('');
  const [plan, setPlan] = useState<{ id?: string; title: string; lines: string[]; href: string; label: string; actions?: unknown[]; key?: string; outfitDate?: string } | null>(null);
  const [history, setHistory] = useState<ArrangementRecord[]>([]);
  const today = useLocalDate();
  useEffect(() => {
    const controller = new AbortController();
    listArrangements(controller.signal)
      .then(({ items }) => { if (!controller.signal.aborted) setHistory(items); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  const todayMeals = store.meals.filter((meal) => meal.date === today);
  const proteinGap = Math.max(0, store.targets.protein - todayMeals.reduce((sum, meal) => sum + meal.protein, 0));
  const kcalGap = Math.max(0, store.targets.kcal - todayMeals.reduce((sum, meal) => sum + meal.kcal, 0));
  const mealPick = pickRecipe(store.recipes, todayMeals, store.targets);

  async function submit(raw: string) {
    const value = raw.trim();
    if (!value || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setText(raw);
    setPlan(null);
    setPlanError('');
    try {
      const result = await arrange(value, controller.signal);
      if (controller.signal.aborted) return;
      setPlan({
        id: result.id,
        title: result.title,
        lines: result.lines,
        href: result.href,
        actions: result.actions,
        key: result.key,
        label: result.adopted ? '已采纳' : result.actions.length > 0 ? '采纳' : '打开',
      });
      setHistory((current) => [
        { ...result, date: today, request: value, at: new Date().toISOString() },
        ...current.filter((item) => item.id !== result.id),
      ].slice(0, 8));
      return;
    } catch (error) {
      if (controller.signal.aborted) return;
      if (store.demoMode) localPlan(value);
      else setPlanError(`无法生成安排：${errorDetail(error)}。可以修改内容或重试。`);
    } finally {
      request.current = null;
      setBusy(false);
    }
  }

  function localPlan(value: string) {
    const date = outfitTargetDate(value, today);
    const plans = store.outfitPlans.filter(plan => plan.date === date);
    const names = new Map([...store.items, ...store.archivedItems].map(item => [item.id, item.name]));
    const planLines = plans.map((plan, index) => `计划 ${index + 1} · ${plan.itemIds.map(id => names.get(id)).join('、')}`);
    const liveAlerts = store.alerts.filter((alert) => !alert.handled && alert.id.startsWith('ha-'));
    const filterTitle = store.home.connected
      ? (liveAlerts.length > 0 ? liveAlerts.map((alert) => alert.title).slice(0, 3).join('、') : '家里没有待处理的提醒')
      : (store.alerts.find((alert) => alert.id === 'a-filter')?.title ?? '净水器滤芯该换了');
    if (/穿|衣|搭配/.test(value) && !/下雨|降温|交流会|出差/.test(value)) {
      if (!isLocalDate(date)) return setPlanError('请确认穿搭计划的日期。');
      setPlan({
        title: `${date === today ? '今日' : date}穿搭计划`, lines: [...planLines, `推荐 · ${store.suggestion.title}`, '采纳只加入计划，实穿请在衣橱确认。'],
        href: '/wardrobe', key: 'outfit', label: plans.some(plan => samePieces(plan.itemIds, store.suggestion.itemIds)) || !store.suggestion.itemIds.length ? '查看衣橱' : '采纳',
        actions: [{ type: 'adopt_outfit', itemIds: store.suggestion.itemIds, date, title: store.suggestion.title }],
      });
      return;
    }
    if (/吃|餐|食|热量|蛋白/.test(value)) {
      setPlan({ title: '饮食补上这一口', lines: [mealPick ? `热量还剩 ${kcalGap} kcal，蛋白质还差 ${proteinGap} g，可以加一份${mealPick.name}。` : '今天热量和蛋白质已经够了。', '外卖偏多的时候，优先从食谱里选自炊。'], href: '/diet', label: '去饮食' });
      return;
    }
    if (/家|灯|空调|滤芯|场景/.test(value)) {
      setPlan({ title: '家里先处理这些', lines: [filterTitle, '出门前可以切到「离家」。'], href: '/home', label: '去家居' });
      return;
    }
    if (/下雨|降温|交流会|出差|北京|哈尔滨|燕京/.test(value)) {
      setPlan({
        title: '衣食住行支已经串在一起',
        lines: [
          '衣：米色风衣、白衬衫、牛仔裤，适合下雨降温。',
          '食：午餐换成鸡胸温蔬藜麦，把蛋白质补上。',
          '住：出发前切换离家，灯和空调关掉。',
          '行：北京差旅的行李加上防风风衣和保暖内胆。',
          '支：记一笔差旅 ¥2,400，归到「行」。',
        ],
        href: '/',
        outfitDate: date,
        label: store.adoptedTips.includes('cross') && plans.some(plan => samePieces(plan.itemIds, ['w1', 'w2', 'w3'])) ? '已采纳' : '一键采纳',
      });
      return;
    }
    if (/出行|行程|行李|飞机/.test(value)) {
      setPlan({ title: '出行准备包', lines: ['穿搭沿用今日通勤建议。', '出发前一晚切换离家。', '北京差旅还有行李没勾完。'], href: '/travel', label: '去出行' });
      return;
    }
    if (/花|钱|预算|支出|账/.test(value)) {
      setPlan({ title: '先看这个月的账', lines: ['支出按衣食住行分开。', '餐饮和出行是目前的大头。'], href: '/spending', label: '去支出统计' });
      return;
    }
    setPlan({
      title: '今天可以这样安排',
      lines: [...(planLines.length ? planLines : [`穿搭：${store.suggestion.title}`]), mealPick ? `饮食：热量还剩 ${kcalGap} kcal，蛋白质还差 ${proteinGap} g，可以加一份${mealPick.name}。` : '饮食：热量和蛋白质已达标', `家居：${store.home.connected ? filterTitle : '滤芯该换了'}`, '出行：北京差旅行李还没勾完'],
      href: '/',
      label: '回到概览',
    });
  }

  return (
    <ArrangementSheet title="今天想安排什么？" onClose={onClose}>
      <p className="muted">生成安排或选择示例时，会处理输入文字及衣食住行支摘要，并保存在本机「最近安排」里。处理位置：{modelDestination(store.model.baseUrl)}。</p>
      <form onSubmit={(event) => { event.preventDefault(); submit(text); }}>
        <textarea rows={3} autoFocus aria-label="安排内容" placeholder="比如：出差前帮我准备一下" value={text} onChange={(event) => setText(event.target.value)} />
        <div className="pills" style={{ marginTop: 10 }}>
          {['今天上海降温下雨，我要去参加一个技术交流会', '今天穿什么', '补一餐蛋白质', '看看这个月花了多少'].map((item) => (
            <button type="button" className="pill" key={item} disabled={busy} onClick={() => submit(item)}>{item}</button>
          ))}
        </div>
        <div className="modal-actions">
          <button type="submit" className="btn" disabled={busy || !text.trim()}>{busy ? '正在安排…' : '生成安排'}</button>
          {busy && <button type="button" className="btn-ghost" onClick={() => request.current?.abort()}>取消安排</button>}
        </div>
      </form>
      {planError && <p className="note" role="alert">{planError}</p>}
      {plan ? (
        <div className="plan">
          <strong>{plan.title}</strong>
          <ul>{plan.lines.map((line) => <li key={line}>{line}</li>)}</ul>
          <button
            type="button"
            className="btn"
            style={{ marginTop: 10 }}
            disabled={store.saving || plan.label === '已采纳'}
            onClick={async () => {
              if (plan.actions && plan.actions.length > 0 && plan.label === '采纳') {
                if (!await store.adoptActions(plan.actions, plan.key, plan.id)) return;
                setPlan((current) => current ? { ...current, label: '已采纳' } : current);
                setHistory((current) => current.map((item) => item.id === plan.id ? { ...item, adopted: true } : item));
              } else if (plan.label === '一键采纳' && !await store.executeCrossPlan(plan.outfitDate)) return;
              const scene = plan.actions?.find((action): action is { type: 'apply_scene'; name: SceneName } => !!action && typeof action === 'object' && 'type' in action && action.type === 'apply_scene' && 'name' in action && SCENES.includes(action.name as SceneName));
              onOpen(plan.href);
              if (scene || plan.label === '一键采纳') await store.applyScene(scene?.name ?? '离家');
            }}
          >{plan.label}</button>
        </div>
      ) : null}
      {history.length > 0 && (
        <div className="plan-history">
          <p className="plan-history-title">最近安排</p>
          <ul>
            {history.map((item) => (
              <li key={item.id}>
                <button type="button" className="plan-history-item" onClick={() => openRecord(item)}>
                  <span>{item.title}</span>
                  <small>{item.adopted ? '已采纳 · ' : ''}{planTime(item.at)}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </ArrangementSheet>
  );

  function openRecord(record: ArrangementRecord) {
    setPlanError('');
    setPlan({
      id: record.id,
      title: record.title,
      lines: record.lines,
      href: record.href,
      actions: record.actions,
      key: record.key,
      label: record.adopted ? '已采纳' : record.actions.length > 0 ? '采纳' : '打开',
    });
  }
}

function planTime(at: string) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
