import { Select } from '../ui/select';
import { DatePicker } from '../ui/date-picker';
import { useMemo, useState } from 'react';
import { addLocalDays } from '../../../../shared/diet';
import { useStore } from '../../store';
import { MEAL_SLOTS, type MealPlan, type MealSlot, type Recipe, type RecipeIngredient } from '../../types';
import { Empty, Field, Modal } from '../ui';
import { slotToneClass } from './dietUi';
import { RecipeDetailModal } from './RecipeDetailModal';

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function parseYmd(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function formatDayMeta(dateStr: string, todayStr: string) {
  const d = parseYmd(dateStr);
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const weekday = WEEKDAY_NAMES[d.getDay()] ?? '';
  const isToday = dateStr === todayStr;
  const isTomorrow = dateStr === addLocalDays(todayStr, 1);
  return {
    shortDate: `${month}月${String(day).padStart(2, '0')}日`,
    dayNum: String(day).padStart(2, '0'),
    monthNum: `${month}月`,
    weekday,
    relativeLabel: isToday ? '今天' : isTomorrow ? '明天' : weekday,
    isToday,
  };
}

function estimatePlanNutrition(plan: MealPlan, recipe?: Recipe) {
  if (!recipe) return null;
  const ratio = plan.plannedServings / Math.max(recipe.servings || 1, 0.1);
  return {
    kcal: Math.round(recipe.kcal * ratio),
    protein: Math.round(recipe.protein * ratio),
    carb: Math.round(recipe.carb * ratio),
    fat: Math.round(recipe.fat * ratio),
  };
}

function slotRank(slot: MealSlot): number {
  const idx = MEAL_SLOTS.indexOf(slot);
  return idx === -1 ? 99 : idx;
}

export function MealPlanPanel({
  selectedDate,
  today,
  compact = false,
  onPlanCompleted,
  onOpenRecipes,
  onOpenShopping,
  onOpenFullPlan,
}: {
  selectedDate: string;
  today?: string;
  compact?: boolean;
  onPlanCompleted?: (title: string, ingredients: RecipeIngredient[]) => void;
  onOpenRecipes?: () => void;
  onOpenShopping?: () => void;
  onOpenFullPlan?: () => void;
}) {
  const store = useStore();
  const actualToday = today ?? selectedDate;
  const [weekOffset, setWeekOffset] = useState(0);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const [addingDate, setAddingDate] = useState<string | null>(null);
  const [completing, setCompleting] = useState<MealPlan | null>(null);
  const [viewingRecipe, setViewingRecipe] = useState<Recipe | null>(null);

  const windowStart = compact ? selectedDate : addLocalDays(selectedDate, weekOffset * 7);
  const dates = useMemo(
    () => (compact ? [selectedDate] : Array.from({ length: 7 }, (_, i) => addLocalDays(windowStart, i))),
    [compact, selectedDate, windowStart],
  );

  const activeFocusedDate = focusedDate && dates.includes(focusedDate) ? focusedDate : null;

  const recipeMap = useMemo(() => {
    const map = new Map<string, Recipe>();
    for (const r of store.recipes) map.set(r.id, r);
    return map;
  }, [store.recipes]);

  const plansByDate = useMemo(() => {
    const grouped = new Map<string, MealPlan[]>();
    for (const d of dates) grouped.set(d, []);
    for (const plan of store.mealPlans) {
      const bucket = grouped.get(plan.date);
      if (bucket) bucket.push(plan);
    }
    for (const rows of grouped.values()) {
      rows.sort((a, b) => slotRank(a.slot) - slotRank(b.slot));
    }
    return grouped;
  }, [store.mealPlans, dates]);

  const visiblePlans = useMemo(
    () => dates.flatMap((d) => plansByDate.get(d) ?? []),
    [dates, plansByDate],
  );

  const stats = useMemo(() => {
    let planned = 0;
    let cooked = 0;
    let totalKcal = 0;
    const daysWithPlans = new Set<string>();
    for (const plan of visiblePlans) {
      if (plan.status === 'planned') planned += 1;
      if (plan.status === 'cooked') cooked += 1;
      if (plan.status !== 'skipped') {
        daysWithPlans.add(plan.date);
        const est = estimatePlanNutrition(plan, plan.recipeId ? recipeMap.get(plan.recipeId) : undefined);
        if (est) totalKcal += est.kcal;
      }
    }
    return {
      total: visiblePlans.length,
      planned,
      cooked,
      totalKcal,
      activeDays: daysWithPlans.size,
    };
  }, [visiblePlans, recipeMap]);

  function renderPlanRow(plan: MealPlan) {
    const recipe = plan.recipeId ? recipeMap.get(plan.recipeId) : undefined;
    const est = estimatePlanNutrition(plan, recipe);
    const tone = slotToneClass(plan.slot);
    return (
      <div className={`plan-row-card status-${plan.status}`} key={plan.id}>
        <div className="plan-row-main">
          <div className={`plan-thumb ${tone}`}>
            {recipe?.cover ? (
              <img src={recipe.cover} alt={plan.title} />
            ) : (
              <span aria-hidden="true">{plan.title.slice(0, 1) || plan.slot.slice(0, 1)}</span>
            )}
          </div>
          <div className="plan-row-body">
            <div className="plan-row-title-line">
              <span className={`slot-pill ${tone}`}>{plan.slot}</span>
              {recipe ? (
                <button
                  type="button"
                  className="plan-title-link"
                  onClick={() => setViewingRecipe(recipe)}
                  title="查看餐谱做法"
                >
                  {plan.title}
                </button>
              ) : (
                <strong className="plan-title-text">{plan.title}</strong>
              )}
              {plan.status === 'cooked' && <span className="meal-badge success">已吃</span>}
              {plan.status === 'skipped' && <span className="meal-badge unknown">已跳过</span>}
              {plan.status === 'planned' && <span className="meal-badge">计划中</span>}
            </div>
            <div className="plan-row-meta">
              <span>做 {plan.plannedServings} 份</span>
              {est ? (
                <span>约 {est.kcal} kcal · 蛋白 {est.protein}g</span>
              ) : (
                <span>自定义计划餐次</span>
              )}
              {plan.note && <span className="plan-row-note">备注：{plan.note}</span>}
            </div>
          </div>
        </div>
        <div className="plan-row-actions">
          {recipe && (
            <button type="button" className="btn-text small" onClick={() => setViewingRecipe(recipe)}>
              看做法
            </button>
          )}
          {plan.status === 'planned' && (
            <>
              <button
                type="button"
                className="btn small"
                data-testid={`complete-plan-${plan.id}`}
                onClick={() => setCompleting(plan)}
              >
                记为已吃
              </button>
              <button
                type="button"
                className="btn-text small"
                onClick={() => void store.updateMealPlan(plan.id, { status: 'skipped' })}
              >
                跳过
              </button>
            </>
          )}
          {plan.status === 'skipped' && (
            <button
              type="button"
              className="btn-ghost small"
              onClick={() => void store.updateMealPlan(plan.id, { status: 'planned' })}
            >
              恢复计划
            </button>
          )}
          <button
            type="button"
            className="btn-text small"
            onClick={() => void store.removeMealPlan(plan.id)}
          >
            移除
          </button>
        </div>
      </div>
    );
  }

  if (compact) {
    const todayRows = plansByDate.get(selectedDate) ?? [];
    return (
      <article className="card">
        <div className="diet-section-head">
          <div>
            <h2>今日餐单（打算吃）</h2>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 13 }}>
              {todayRows.length > 0
                ? `已排 ${todayRows.length} 顿${stats.totalKcal > 0 ? ` · 整锅预计约 ${stats.totalKcal} kcal` : ''}；确认实吃后才计入摄入。`
                : '排进餐单不会计入已吃热量；做好确认实吃份数后才入账。'}
            </p>
          </div>
          <div className="chips">
            {onOpenFullPlan && (
              <button type="button" className="btn-text small" onClick={onOpenFullPlan}>
                完整餐单 →
              </button>
            )}
            <button type="button" className="btn-ghost small" data-testid="add-meal-plan" onClick={() => setAddingDate(selectedDate)}>
              + 排一餐
            </button>
          </div>
        </div>

        {todayRows.length === 0 ? (
          <Empty
            title="今日还没排餐单"
            desc="从餐谱挑选想做的菜排进来，备菜清单会自动帮你算缺什么食材。"
            action={
              <div className="chips" style={{ justifyContent: 'center' }}>
                <button type="button" className="btn small" onClick={() => setAddingDate(selectedDate)}>安排一餐</button>
                {onOpenRecipes && (
                  <button type="button" className="btn-ghost small" onClick={onOpenRecipes}>去餐谱挑菜</button>
                )}
              </div>
            }
          />
        ) : (
          <div className="plan-day-list">
            {todayRows.map(renderPlanRow)}
          </div>
        )}

        {addingDate && <AddMealPlanModal defaultDate={addingDate} onClose={() => setAddingDate(null)} />}
        {completing && (
          <CompletePlanModal
            plan={completing}
            onCompleted={(ingredients) => {
              onPlanCompleted?.(completing.title, ingredients);
              setCompleting(null);
            }}
            onClose={() => setCompleting(null)}
          />
        )}
        {viewingRecipe && (
          <RecipeDetailModal
            recipe={viewingRecipe}
            onEat={() => {
              void store.applyRecipe(viewingRecipe.id, selectedDate);
              setViewingRecipe(null);
            }}
            onClose={() => setViewingRecipe(null)}
          />
        )}
      </article>
    );
  }

  const startMeta = formatDayMeta(dates[0], actualToday);
  const endMeta = formatDayMeta(dates[dates.length - 1], actualToday);
  const displayedDates = activeFocusedDate ? [activeFocusedDate] : dates;

  return (
    <div className="stack meal-plan-board">
      <article className="card plan-hero-card">
        <div className="plan-hero-head">
          <div>
            <div className="plan-hero-title-row">
              <h2>每日餐单</h2>
              <span className="plan-range-pill">
                {startMeta.shortDate} – {endMeta.shortDate}
              </span>
            </div>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              先排好「打算吃什么」，不污染已吃统计；买菜时按餐单算差集，做完再按实吃份数一键入账。
            </p>
          </div>
          <div className="chips">
            <button
              type="button"
              className="btn"
              data-testid="add-meal-plan"
              onClick={() => setAddingDate(activeFocusedDate ?? selectedDate)}
            >
              + 排一餐
            </button>
            {onOpenRecipes && (
              <button type="button" className="btn-ghost" onClick={onOpenRecipes}>
                去餐谱挑菜
              </button>
            )}
            {onOpenShopping && (
              <button type="button" className="btn-ghost" onClick={onOpenShopping}>
                生成备菜清单
              </button>
            )}
          </div>
        </div>

        <div className="plan-kpi-strip">
          <div className="plan-kpi-item">
            <span>本周期已排</span>
            <strong>{stats.total} <small>顿</small></strong>
          </div>
          <div className="plan-kpi-item">
            <span>待完成</span>
            <strong>{stats.planned} <small>顿</small></strong>
          </div>
          <div className="plan-kpi-item">
            <span>已实吃</span>
            <strong>{stats.cooked} <small>顿</small></strong>
          </div>
          <div className="plan-kpi-item">
            <span>已排日均热量</span>
            <strong>
              {stats.activeDays > 0 && stats.totalKcal > 0
                ? Math.round(stats.totalKcal / stats.activeDays)
                : '—'}
              {stats.activeDays > 0 && stats.totalKcal > 0 ? <small> kcal</small> : null}
            </strong>
          </div>
        </div>

        <div className="plan-week-toolbar">
          <div className="chips">
            <button type="button" className="btn-ghost small" onClick={() => setWeekOffset((w) => w - 1)}>
              ← 上 7 天
            </button>
            {weekOffset !== 0 && (
              <button type="button" className="btn-text small" onClick={() => setWeekOffset(0)}>
                回到起始周
              </button>
            )}
            <button type="button" className="btn-ghost small" onClick={() => setWeekOffset((w) => w + 1)}>
              下 7 天 →
            </button>
          </div>
          {activeFocusedDate && (
            <button type="button" className="btn-text small" onClick={() => setFocusedDate(null)}>
              显示全部 7 天
            </button>
          )}
        </div>

        <div className="plan-week-strip" role="tablist" aria-label="7 日餐单日期切换">
          {dates.map((date) => {
            const meta = formatDayMeta(date, actualToday);
            const rows = plansByDate.get(date) ?? [];
            const isSelected = activeFocusedDate === date;
            return (
              <button
                key={date}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`plan-day-pill ${meta.isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''} ${rows.length > 0 ? 'has-plans' : ''}`}
                onClick={() => setFocusedDate((cur) => (cur === date ? null : date))}
              >
                <span className="plan-day-pill-week">{meta.relativeLabel}</span>
                <strong className="plan-day-pill-num">{meta.dayNum}</strong>
                <span className="plan-day-pill-dots" aria-hidden="true">
                  {rows.length === 0 ? (
                    <i className="dot-empty" />
                  ) : (
                    rows.slice(0, 4).map((p) => (
                      <i key={p.id} className={`dot-${p.status}`} />
                    ))
                  )}
                </span>
                <span className="plan-day-pill-count">
                  {rows.length > 0 ? `${rows.length} 顿` : '空闲'}
                </span>
              </button>
            );
          })}
        </div>
      </article>

      {stats.total === 0 && !activeFocusedDate ? (
        <article className="card">
          <Empty
            title="这 7 天还没排餐单"
            desc="先安排几顿想做的菜，既能清晰规划三餐，也能一键生成备菜购买清单。"
            action={
              <div className="chips" style={{ justifyContent: 'center' }}>
                <button type="button" className="btn" onClick={() => setAddingDate(selectedDate)}>安排第一餐</button>
                {onOpenRecipes && (
                  <button type="button" className="btn-ghost" onClick={onOpenRecipes}>去餐谱挑菜</button>
                )}
              </div>
            }
          />
        </article>
      ) : (
        <div className="plan-days-stack">
          {displayedDates.map((date) => {
            const meta = formatDayMeta(date, actualToday);
            const rows = plansByDate.get(date) ?? [];
            const dayKcal = rows.reduce((sum, plan) => {
              if (plan.status === 'skipped') return sum;
              const est = estimatePlanNutrition(plan, plan.recipeId ? recipeMap.get(plan.recipeId) : undefined);
              return sum + (est?.kcal ?? 0);
            }, 0);

            return (
              <article className={`card plan-day-card ${meta.isToday ? 'is-today' : ''} ${rows.length === 0 ? 'is-empty' : ''}`} key={date}>
                <header className="plan-day-card-head">
                  <div className="plan-day-card-title">
                    <span className="plan-day-date">{meta.shortDate}</span>
                    <span className="plan-day-weekday">{meta.weekday}</span>
                    {meta.isToday && <span className="meal-badge">今天</span>}
                    {rows.length > 0 ? (
                      <span className="plan-day-summary">
                        {rows.length} 顿{dayKcal > 0 ? ` · 预计 ${dayKcal} kcal` : ''}
                      </span>
                    ) : (
                      <span className="plan-day-summary">暂未安排餐单</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn-ghost small"
                    onClick={() => setAddingDate(date)}
                  >
                    + 排这天
                  </button>
                </header>

                {rows.length > 0 && (
                  <div className="plan-day-list">
                    {rows.map(renderPlanRow)}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {addingDate && <AddMealPlanModal defaultDate={addingDate} onClose={() => setAddingDate(null)} />}
      {completing && (
        <CompletePlanModal
          plan={completing}
          onCompleted={(ingredients) => {
            onPlanCompleted?.(completing.title, ingredients);
            setCompleting(null);
          }}
          onClose={() => setCompleting(null)}
        />
      )}
      {viewingRecipe && (
        <RecipeDetailModal
          recipe={viewingRecipe}
          onPlan={() => {
            setViewingRecipe(null);
            setAddingDate(activeFocusedDate ?? selectedDate);
          }}
          onEat={() => {
            void store.applyRecipe(viewingRecipe.id, activeFocusedDate ?? selectedDate);
            setViewingRecipe(null);
          }}
          onClose={() => setViewingRecipe(null)}
        />
      )}
    </div>
  );
}

function AddMealPlanModal({ defaultDate, onClose }: { defaultDate: string; onClose: () => void }) {
  const store = useStore();
  const [date, setDate] = useState(defaultDate);
  const [slot, setSlot] = useState<MealSlot>('晚餐');
  const [recipeId, setRecipeId] = useState('');
  const [title, setTitle] = useState('');
  const [plannedServings, setPlannedServings] = useState(2);
  const [note, setNote] = useState('');

  function pickRecipe(id: string) {
    setRecipeId(id);
    const r = store.recipes.find((row) => row.id === id);
    if (r) {
      setTitle(r.name);
      setSlot(r.slot);
      setPlannedServings(r.servings ?? 1);
    }
  }

  async function save() {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    const ok = await store.addMealPlan({
      date,
      slot,
      recipeId: recipeId || undefined,
      title: cleanTitle,
      plannedServings: Math.max(0.5, Number(plannedServings) || 1),
      note: note.trim(),
    });
    if (ok) onClose();
  }

  return (
    <Modal title="排进每日餐单" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="form-grid">
          <Field label="从餐谱库选择（可选）" wide>
            <Select label="从餐谱库选择（可选）" value={recipeId || 'manual'} onValueChange={value => pickRecipe(value === 'manual' ? '' : value)}
              options={[
                { value: 'manual', label: '不关联餐谱，手动填写' },
                ...store.recipes.map(r => ({ value: r.id, label: `${r.name}（${r.slot} · 基准 ${r.servings ?? 1} 份）` })),
              ]} />
          </Field>
          <Field label="菜名" wide>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：番茄牛腩面" />
          </Field>
          <Field label="日期">
            <DatePicker label="日期" required value={date} onValueChange={setDate} />
          </Field>
          <Field label="餐次">
            <Select label="餐次" value={slot} onValueChange={value => setSlot(value as MealSlot)}
              options={MEAL_SLOTS.map(value => ({ value, label: value }))} />
          </Field>
          <Field label="打算做几份（用于买菜算量）">
            <input type="number" min={0.5} step={0.5} value={plannedServings} onChange={(e) => setPlannedServings(Number(e.target.value))} />
          </Field>
          <Field label="备注">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="如：留一半明天带饭" />
          </Field>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn">确认排入餐单</button>
        </div>
      </form>
    </Modal>
  );
}

function CompletePlanModal({
  plan,
  onCompleted,
  onClose,
}: {
  plan: MealPlan;
  onCompleted: (ingredients: RecipeIngredient[]) => void;
  onClose: () => void;
}) {
  const store = useStore();
  const recipe = plan.recipeId ? store.recipes.find((r) => r.id === plan.recipeId) : undefined;
  const [actualServings, setActualServings] = useState(Math.min(1, plan.plannedServings));
  const now = new Date();
  const [time, setTime] = useState(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);

  const baseServings = Math.max(recipe?.servings || 1, 0.1);
  const ratio = actualServings / baseServings;
  const estKcal = recipe ? Math.round(recipe.kcal * ratio) : 0;
  const estProtein = recipe ? Math.round(recipe.protein * ratio) : 0;
  const estCarb = recipe ? Math.round(recipe.carb * ratio) : 0;
  const estFat = recipe ? Math.round(recipe.fat * ratio) : 0;

  async function confirm() {
    const result = await store.completeMealPlan(plan.id, {
      actualServings: Math.max(0.25, Number(actualServings) || 1),
      time,
    });
    if (result.ok) onCompleted(result.recipeIngredients);
  }

  return (
    <Modal title={`确认已吃 · ${plan.title}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
        <p className="muted" style={{ marginTop: 0 }}>
          计划做 <strong>{plan.plannedServings}</strong> 份。填写你本次实际吃了多少份，热量会按实吃比例计入 {plan.date} 摄入。
        </p>
        <div className="form-grid">
          <Field label="实吃份数">
            <input
              type="number"
              min={0.25}
              step={0.25}
              value={actualServings}
              onChange={(e) => setActualServings(Number(e.target.value))}
            />
          </Field>
          <Field label="用餐时间">
            <input value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
        </div>
        {recipe && (
          <div className="photo-status-banner" style={{ marginTop: 10 }}>
            本次记入：<strong>{estKcal} kcal</strong> · 蛋白 {estProtein}g · 碳水 {estCarb}g · 脂肪 {estFat}g
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn" data-testid="confirm-complete-plan">确认记为已吃</button>
        </div>
      </form>
    </Modal>
  );
}
