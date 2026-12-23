import { monthCounts } from '../../../../shared/calendar';
import { localDate } from '../../localDate';
import { useStore } from '../../store';
import './mealCalendar.css';

export function MealCalendar({ date, select }: { date: string; select: (date: string) => void }) {
  const { meals, mealPlans } = useStore();
  const month = date.slice(0, 7);
  const first = new Date(month + '-01T12:00:00');
  const offset = (first.getDay() + 6) % 7;
  const shift = (delta: number, day = 1) => {
    const result = new Date(first);
    result.setMonth(first.getMonth() + delta, day);
    return result;
  };
  const counts = monthCounts(month, mealPlans, meals);
  const plans = mealPlans.filter(row => row.date === date);
  const eaten = meals.filter(row => row.date === date);
  return <section className="card meal-calendar" aria-label="饮食日历">
    <div>
      <div className="meal-month-nav">
        <button className="btn-text" onClick={() => select(localDate(shift(-1)))}>上月</button>
        <strong>{first.getFullYear()} 年 {first.getMonth() + 1} 月</strong>
        <button className="btn-text" onClick={() => select(localDate(shift(1)))}>下月</button>
      </div>
      <div className="meal-month-grid">
        {Array.from('一二三四五六日', day => <small key={day}>周{day}</small>)}
        {Array.from({ length: shift(1, 0).getDate() }, (_, index) => {
          const key = localDate(shift(0, index + 1));
          const day = counts.get(key);
          return <button key={key} style={index ? undefined : { gridColumnStart: offset + 1 }}
            aria-label={`${key} 餐单 ${day?.plans ?? 0} 实吃 ${day?.records ?? 0}`}
            aria-pressed={date === key} onClick={() => select(key)}>
            {index + 1}
            <small>{day && [day.plans ? '单' + day.plans : '', day.records ? '吃' + day.records : ''].filter(Boolean).join(' ')}</small>
          </button>;
        })}
      </div>
    </div>
    <div className="meal-day-summary">
      <h2>{first.getMonth() + 1} 月 {Number(date.slice(-2))} 日</h2>
      <strong>餐单 · {plans.length}</strong>
      {plans.map(row => <div key={row.id}>{row.slot} · {row.title}{row.status === 'skipped' && '（已跳过）'}</div>)}
      <strong>实吃 · {eaten.length}</strong>
      {eaten.map(row => <div key={row.id}>{row.slot} · {row.name} · {row.kcal} kcal</div>)}
      {!plans.length && !eaten.length && <p className="muted">这一天还没有餐单或餐食记录。</p>}
    </div>
  </section>;
}
