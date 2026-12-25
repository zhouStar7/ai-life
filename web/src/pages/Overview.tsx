import { useModules } from '../modules';
import { api } from '../api/client';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLocalDate } from '../localDate';
import { pickRecipe } from '../dietPlan';
import { monthExpenses, share, sumAmount, todayLabel, yuan } from '../format';
import { defaultSpendingMonth, isMonth } from '../../../shared/spending';
import { pantryExpiryInfo, sortPantryItems } from '../../../shared/diet';
import { computeRoomEnvironments, isControllableDomain } from '../../../shared/home';
import { tripStatus } from '../../../shared/trips';
import { useStore } from '../store';
import { useAuth } from '../auth';
import { SPEND_TAGS } from '../types';
import { Icon } from '../components/Icon';
import { Progress } from '../components/ui';
import '../components/arrange-cat.css';

export function OverviewPage({ onArrange }: { onArrange: () => void }) {
  const m = useModules();
  const store = useStore();
  const { session } = useAuth();
  const navigate = useNavigate();
  const today = useLocalDate();
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const period = selectedMonth ?? defaultSpendingMonth(today, store.demoMode);
  const expenses = monthExpenses(store.expenses, undefined, period);
  const total = sumAmount(expenses);
  const left = store.budgets.total - total;
  const todayMeals = store.meals.filter((meal) => meal.date === today);
  const protein = todayMeals.reduce((sum, meal) => sum + meal.protein, 0);
  const kcal = todayMeals.reduce((sum, meal) => sum + meal.kcal, 0);
  const proteinGap = Math.max(0, store.targets.protein - protein);
  const kcalGap = Math.max(0, store.targets.kcal - kcal);
  const mealPick = pickRecipe(store.recipes, todayMeals, store.targets);
  const online = store.devices.filter((device) => !device.offline).length;
  const abnormal = new Set([
    ...store.devices.filter((device) => device.offline).map((device) => `ha-offline-${device.id}`),
    ...store.alerts.filter((alert) => !alert.handled && alert.level === '高').map((alert) => alert.id),
  ]).size;
  const homeEntities = store.home.entities ?? [];
  const roomEnvs = computeRoomEnvironments(homeEntities, store.home.areas ?? []);
  const firstTemp = roomEnvs.find((r) => r.temperature !== undefined);
  const firstHum = roomEnvs.find((r) => r.humidity !== undefined);
  const pinnedQuickDevices = homeEntities
    .filter((e) => e.pinned && isControllableDomain(e.domain) && e.visibility !== 'hide' && !e.offline && e.effectiveSafety !== 'L3')
    .slice(0, 4);
  const homeSummaryLine = abnormal > 0
    ? `${abnormal} 项异常`
    : [
      firstTemp?.temperature !== undefined ? `室内 ${firstTemp.temperature}°C` : '',
      firstHum?.humidity !== undefined ? `湿度 ${firstHum.humidity}%` : '',
    ].filter(Boolean).join(' · ') || '状态正常';
  const upcoming = store.trips
    .filter((trip) => {
      const status = tripStatus(trip, today);
      return status === '进行中' || status === '即将开始';
    })
    .sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? ''))[0];
  const filterAlert = store.alerts.find((alert) => alert.id === 'a-filter');
  const liveAlerts = store.home.connected ? store.alerts.filter((alert) => !alert.handled && alert.id.startsWith('ha-')) : [];
  const expiringPantry = sortPantryItems(store.pantryItems, today)
    .filter((item) => item.stockStatus !== 'out')
    .map((item) => ({ item, info: pantryExpiryInfo(item.expiresAt, today, item.remindDaysBefore) }))
    .filter(({ info }) => info.status === 'expired' || info.status === 'expiring_soon');

  const todayPlans = store.outfitPlans.filter(plan => plan.date === today);
  type Look = {date:string;occasion:string;title:string;weather:string;planned?:boolean;itemIds?:string[]};
  const [looks,setLooks] = useState<Look[]>([]);
  useEffect(()=>{
    if (!m.wardrobe) return;
    let active = true;
    api<Look[]>('/api/wardrobe/home').then(data=>{ if(active) setLooks(data); }).catch(()=>{ if(active) setLooks([]); });
    return ()=>{active=false};
  },[m.wardrobe,today,store.outfitPlans,store.source]);
  const current = looks.find(row=>row.date===today);
  const tips = [
    ...(expiringPantry.length > 0 ? [{
      id: 'pantry-expiry',
      icon: 'diet' as const,
      title: `冰箱有 ${expiringPantry.length} 项食材已过期或即将到期`,
      detail: expiringPantry.slice(0, 3).map(({ item, info }) => `${item.name}（${info.label}）`).join('、'),
      done: false,
      action: async () => { navigate('/diet?tab=pantry'); },
    }] : []),
    ...(current?.itemIds?.length && !current.planned ? [{
      id: 'outfit', icon:'wardrobe' as const, title:'今日穿搭 · '+current.occasion,
      detail:current.title,done:false,action:async()=>{
        if (await store.savePlan({date:today,itemIds:current.itemIds ?? [],title:current.title.slice(0,100),
          occasion:current.occasion,weatherSummary:current.weather,source:'suggestion'})) navigate('/wardrobe');
      },
    }] : []),
    {
      id: 'protein',
      icon: 'diet' as const,
      title: mealPick ? `还可以补一顿${mealPick.slot}` : '今日热量和蛋白质已达标',
      detail: mealPick ? `热量还剩 ${kcalGap} kcal，蛋白质还差 ${proteinGap} g，可以加一份${mealPick.name}。` : '三餐结构已经够用。',
      done: !mealPick,
      action: async () => { if (mealPick && await store.applyRecipe(mealPick.id)) navigate('/diet'); },
    },
    ...(store.home.connected
      ? (liveAlerts.length > 0 ? [{
        id: 'filter',
        icon: 'home' as const,
        title: liveAlerts.length > 1 ? `${liveAlerts.length} 项家居异常` : liveAlerts[0].title,
        detail: liveAlerts.map((alert) => alert.title).join('、'),
        done: false,
        action: async () => { if (await store.dismissHomeAlerts()) navigate('/home'); },
      }] : [])
      : [{
        id: 'filter',
        icon: 'home' as const,
        title: filterAlert?.title ?? '净水器滤芯该换了',
        detail: filterAlert?.detail ?? '处理前可以先比价。',
        done: store.adoptedTips.includes('filter') || filterAlert?.handled === true,
        action: async () => { if (await store.adoptFilterTip()) navigate('/home'); },
      }]),
    {
      id: 'prep',
      icon: 'travel' as const,
      title: upcoming ? `${upcoming.title}出发前记得离家` : '最近没有待出发的行程',
      detail: '查看准备包，离家动作单独确认。',
      done: store.adoptedTips.includes('prep') || !upcoming || upcoming.prepAdopted,
      action: async () => { if (upcoming && await store.selectTrip(upcoming.id)) navigate('/travel'); },
    },
  ].filter(tip => m[tip.icon] && (tip.id !== 'prep' || m.full));

  const budgetUrl = `/spending?month=${period}`;

  return (
    <div className="overview-page">
      <header className="page-head overview-greeting">
        <div>
          <h1 className="display">今日概览</h1>
          {session?.member && <p className="muted greeting-sub">你好，{session.member.name}。</p>}
        </div>
        <time className="overview-date" dateTime={today}>{todayLabel()}</time>
      </header>
      {m.full && <section className="daily-hero" aria-labelledby="daily-heading">
        <div className="hero-copy">
          <h2 id="daily-heading">AI 生活安排</h2>
          <p>从今天穿什么，到下一趟出发。</p>
          <button type="button" className="overview-arrange" aria-haspopup="dialog" onClick={onArrange}><Icon name="spark" /> 帮我安排今天 <span aria-hidden="true">→</span></button>
        </div>
        {looks.length > 0 && <div className="today-note" style={{display:'grid',gap:12,flexBasis:360}}>
          {looks.map(row=><button key={row.date} className="btn-text" style={{textAlign:'left',whiteSpace:'normal',display:'block'}}
            onClick={()=>navigate('/wardrobe?date='+row.date+'#wardrobe-saved')}>
            <span className="today-note-head">{row.date===today?'今日':'明日'}穿搭 · {row.occasion}{row.planned?' · 已计划':''} {row.weather}</span>
            <strong>{row.title}</strong>
          </button>)}
          <button className="btn-text" onClick={()=>navigate('/wardrobe#wear-photo')}><Icon name="camera"/> 拍照记穿搭</button>
        </div>}
      </section>}
      <section className="grid-4 overview-modules" aria-label="生活概览">
        {m.wardrobe && <button type="button" className="card stat link-card life-wardrobe" onClick={() => navigate('/wardrobe')}>
          <span className="module-top"><span className="module-icon"><Icon name="wardrobe" /></span><span>衣橱</span><span className="module-arrow" aria-hidden="true">→</span></span>
          <strong>{store.items.length}<small>件单品</small></strong>
          <span>{todayPlans.length ? `今日有 ${todayPlans.length} 套穿搭计划` : current ? '有一套待采纳的穿搭' : '查看衣橱'}</span>
        </button>}
        {m.diet && <button type="button" className="card stat link-card life-diet" onClick={() => navigate('/diet')}>
          <span className="module-top"><span className="module-icon"><Icon name="diet" /></span><span>饮食</span><span className="module-arrow" aria-hidden="true">→</span></span>
          <strong>{kcal}<small>kcal</small></strong>
          <span>{store.targets.kcal > 0 ? `目标 ${store.targets.kcal}` : '还没设目标'}</span>
        </button>}
        {m.home && <button type="button" className="card stat link-card life-home" onClick={() => navigate('/home')}>
          <span className="module-top"><span className="module-icon"><Icon name="home" /></span><span>家居</span><span className="module-arrow" aria-hidden="true">→</span></span>
          <strong>{online}<small>台在线</small></strong>
          <span className={abnormal > 0 ? 'module-warning' : undefined}>{homeSummaryLine}</span>
        </button>}
        {m.travel && <button type="button" className="card stat link-card life-travel" onClick={() => navigate('/travel')}>
          <span className="module-top"><span className="module-icon"><Icon name="travel" /></span><span>出行</span><span className="module-arrow" aria-hidden="true">→</span></span>
          <strong>{upcoming?.title ?? '无行程'}</strong>
          <span>{upcoming?.dateLabel ?? '可以新建一趟'}</span>
        </button>}
      </section>

      {m.home && pinnedQuickDevices.length > 0 ? (
        <section className="card" style={{ marginBottom: 14, padding: '12px 16px' }} aria-label="常用家居快捷控制">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13 }}>常用家居快捷开关</strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {pinnedQuickDevices.map((dev) => (
                <button
                  key={dev.id}
                  type="button"
                  className={dev.on ? 'pill active' : 'pill'}
                  onClick={() => void store.controlEntity(dev.id, dev.on ? 'turn_off' : 'turn_on', {}, dev.name)}
                >
                  {dev.name} · {dev.on ? '开' : '关'}
                </button>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <div className="grid-2 overview-detail">
        {tips.length > 0 && <article className="card daily-tips">
          <header className="overview-section-head"><h2>AI 建议</h2></header>
          {tips.map((tip) => (
            <div className="alert" key={tip.id}>
              <span className={`tip-icon tip-${tip.id}`}><Icon name={tip.icon} /></span>
              <div>
                <strong>{tip.title}</strong>
                <p className="muted">{tip.detail}</p>
              </div>
              <button type="button" className="btn small" disabled={tip.done} onClick={tip.action}>{tip.id === 'outfit' ? (tip.done ? '已加入计划' : '加入今日计划') : tip.done ? '已采纳' : '采纳'}</button>
            </div>
          ))}
        </article>}
        {m.spending && <article className="card overview-budget">
          <header className="overview-section-head"><h2>生活账本</h2><input type="month" aria-label="选择账本月份" value={period} onChange={(event) => { if (isMonth(event.target.value)) setSelectedMonth(event.target.value); }} /></header>
          <p className="budget-label muted">{period === today.slice(0, 7) ? '本月' : `${period.replace('-', ' 年 ')} 月`}累计支出</p>
          <p className="stat"><strong>{yuan(total)}</strong></p>
          <p className="muted">{store.budgets.total > 0 ? `对照当前月预算，还剩 ${yuan(Math.max(0, left))} / ${yuan(store.budgets.total)}` : '还没设月预算'}</p>
          {store.budgets.total > 0 && <Progress value={total} max={store.budgets.total} />}
          <div className="legend">
            {SPEND_TAGS.map((tag) => {
              const amount = sumAmount(expenses.filter((entry) => entry.tag === tag));
              return (
                <button type="button" className="hit" key={tag} onClick={() => navigate(`${budgetUrl}&tag=${encodeURIComponent(tag)}`)}>
                  <strong><span className={`tag tag-${tag}`}>{tag}</span> {yuan(amount)}</strong>
                  <small>占 {share(amount, total)}% <span aria-hidden="true">→</span></small>
                </button>
              );
            })}
          </div>
          <button type="button" className="btn-text" onClick={() => navigate(budgetUrl)}>查看完整账本 <span aria-hidden="true">→</span></button>
        </article>}
      </div>
      {m.full && <button type="button" className="arrange-cat" aria-haspopup="dialog" onClick={onArrange}>
        <span className="arrange-cat-art" aria-hidden="true">
          <span className="arrange-cat-portrait" />
          <span className="arrange-cat-question">?</span>
        </span>
        <span className="arrange-cat-label">今天安排</span>
      </button>}
    </div>
  );
}
