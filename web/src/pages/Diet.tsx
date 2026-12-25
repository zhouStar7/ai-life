import { useModules } from '../modules';
import { Select } from '../components/ui/select';
import { DatePicker } from '../components/ui/date-picker';
import { MealCalendar } from '../components/diet/MealCalendar';
import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { addLocalDays, FOOD_SUBCATEGORIES, normalizeIngredientName, pantryExpiryInfo } from '../../../shared/diet';
import { useStore } from '../store';
import { isLocalDate, useLocalDate } from '../localDate';
import { commonMeals, portionNutrition, pickRecipe, weekFromMeals, type MealDraft } from '../dietPlan';
import { dietPhotoFromFile } from '../dietPhotos';
import { MEAL_SLOTS, type BillDraft, type Meal, type MealSlot, type NutritionTarget, type PantryItem, type RecipeIngredient, type ShoppingItem } from '../types';
import { Empty, Field, Modal, Progress, SpendCard } from '../components/ui';
import { ShortcutMeals, type ShortcutMeal } from '../components/ShortcutMeals';
import { PhotoMealModal } from '../components/diet/PhotoMealModal';
import { MealPlanPanel } from '../components/diet/MealPlanPanel';
import { RecipeLibraryPanel } from '../components/diet/RecipeLibraryPanel';
import { RecipeImportModal } from '../components/diet/RecipeImportModal';
import { PantryPanel } from '../components/diet/PantryPanel';
import { ShoppingPanel } from '../components/diet/ShoppingPanel';
import './diet.css';

type DietTab = 'today' | 'plan' | 'recipes' | 'pantry' | 'shopping';
const TABS: DietTab[] = ['today', 'plan', 'recipes', 'pantry', 'shopping'];

const EMPTY: Omit<Meal, 'id'> = { slot: '午餐', name: '', time: '12:30', date: '', kcal: 0, protein: 0, carb: 0, fat: 0 };

export function DietPage() {
  const m = useModules();
  const store = useStore();
  const today = useLocalDate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTabParam = searchParams.get('tab');
  const recipeFilterFromUrl = searchParams.get('q') ?? '';
  const activeTab: DietTab = rawTabParam === 'menu'
    ? (recipeFilterFromUrl ? 'recipes' : 'plan')
    : (rawTabParam && TABS.includes(rawTabParam as DietTab) ? (rawTabParam as DietTab) : 'today');

  function setTab(next: DietTab, query?: string) {
    const params = new URLSearchParams(searchParams);
    if (next === 'today') params.delete('tab');
    else params.set('tab', next);
    if (query !== undefined) {
      if (query) params.set('q', query);
      else params.delete('q');
    } else if (next !== 'recipes') {
      params.delete('q');
    }
    setSearchParams(params, { replace: true });
  }

  const initialDate = searchParams.get('date');
  const [chosenDate, setChosenDate] = useState(isLocalDate(initialDate) ? initialDate : '');
  const selectedDate = chosenDate || today;
  const dayLabel = selectedDate === today ? '今日' : '当日';
  function selectDate(date: string) {
    setChosenDate(date === today ? '' : date);
  }

  const [phrase, setPhrase] = useState('');
  const [hint, setHint] = useState('');
  const [editor, setEditor] = useState<Meal | Omit<Meal, 'id'> | 'new' | null>(null);
  const [photoDraftUrl, setPhotoDraftUrl] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const [shortcutDraftId, setShortcutDraftId] = useState<string>();
  const [shortcutRevision, setShortcutRevision] = useState(0);
  const [targetOpen, setTargetOpen] = useState(store.targets.kcal <= 0);
  const [importOpen, setImportOpen] = useState(false);
  const [groceryExpenseItems, setGroceryExpenseItems] = useState<ShoppingItem[] | null>(null);
  const [deductPrompt, setDeductPrompt] = useState<{ title: string; hits: Array<{ pantry: PantryItem; suggestedDelta: number }> } | null>(null);

  function handlePlanCompleted(title: string, ingredients: RecipeIngredient[]) {
    if (ingredients.length === 0 || store.pantryItems.length === 0) return;
    const hits: Array<{ pantry: PantryItem; suggestedDelta: number }> = [];
    const seen = new Set<string>();
    for (const ing of ingredients) {
      const norm = normalizeIngredientName(ing.name);
      if (!norm) continue;
      const matched = store.pantryItems.find(
        (p) => p.stockStatus !== 'out' && p.trackingMode === 'quantity' && (p.normalizedName || normalizeIngredientName(p.name)) === norm && !seen.has(p.id),
      );
      if (matched) {
        seen.add(matched.id);
        hits.push({ pantry: matched, suggestedDelta: ing.quantity && ing.unit === matched.unit ? ing.quantity : 1 });
      }
    }
    if (hits.length > 0) setDeductPrompt({ title, hits });
  }

  const dayMeals = store.meals.filter((meal) => meal.date === selectedDate);
  const totals = useMemo(() => dayMeals.reduce(
    (sum, meal) => ({
      kcal: sum.kcal + meal.kcal,
      protein: sum.protein + meal.protein,
      carb: sum.carb + meal.carb,
      fat: sum.fat + meal.fat,
    }),
    { kcal: 0, protein: 0, carb: 0, fat: 0 },
  ), [dayMeals]);

  const frequent = useMemo(() => commonMeals(store.meals), [store.meals]);
  const suggestion = pickRecipe(store.recipes, dayMeals, store.targets);
  const week = weekFromMeals(store.meals, selectedDate);
  const peak = Math.max(2000, ...week.map((day) => day.kcal));
  const kcalLeft = Math.max(0, store.targets.kcal - totals.kcal);
  const proteinLeft = Math.max(0, store.targets.protein - totals.protein);

  const expiringCount = useMemo(() => store.pantryItems.filter((item) => {
    if (item.stockStatus === 'out') return false;
    const info = pantryExpiryInfo(item.expiresAt, today, item.remindDaysBefore);
    return info.status === 'expired' || info.status === 'expiring_soon';
  }).length, [store.pantryItems, today]);

  const pendingBuyCount = useMemo(
    () => store.shoppingItems.filter((item) => (item.status === 'need_buy' || item.status === 'need_confirm') && !item.checked).length,
    [store.shoppingItems],
  );

  const upcomingPlanCount = useMemo(() => {
    const endDate = addLocalDays(selectedDate, 6);
    return store.mealPlans.filter(
      (plan) => plan.status === 'planned' && plan.date >= selectedDate && plan.date <= endDate,
    ).length;
  }, [store.mealPlans, selectedDate]);

  async function estimate() {
    const draft = await store.estimateMeal(phrase);
    if (!draft) return;
    setHint(draft.note);
    setEditor(draftToMeal({ ...draft, date: chosenDate }));
  }

  async function reviewShortcut(shortcut: ShortcutMeal) {
    const draft = await store.estimateMeal(shortcut.text);
    if (!draft) throw new Error('无法估算这条草稿');
    setShortcutDraftId(shortcut.id);
    setHint(draft.note);
    setEditor(draftToMeal({ ...draft, date: shortcut.date }));
  }

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setPhotoBusy(true);
    try {
      const dataUrl = await dietPhotoFromFile(file);
      setPhotoDraftUrl(dataUrl);
    } finally {
      setPhotoBusy(false);
    }
  }

  return (
    <>
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(event) => {
          void pickPhoto(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          void pickPhoto(event.target.files?.[0]);
          event.target.value = '';
        }}
      />

      <header className="page-head">
        <h1 className="display" style={{ fontSize: 32 }}>饮食</h1>
        <div className="chips">
          <label>记录日期 <input className="select" type="date" value={selectedDate} onChange={(event) => selectDate(event.target.value)} /></label>
          {selectedDate !== today && <button type="button" className="btn-text" onClick={() => selectDate(today)}>回到今天</button>}
          <button type="button" className="btn" data-testid="photo-meal-btn" disabled={photoBusy} onClick={() => galleryInputRef.current?.click()}>
            {photoBusy ? '处理照片…' : '拍照记一餐'}
          </button>
          <button type="button" className="btn-ghost" data-testid="add-meal" onClick={() => { setHint(''); setEditor('new'); }}>手动添加</button>
        </div>
      </header>

      <nav className="diet-tabs" aria-label="饮食分区">
        <button type="button" className={`diet-tab ${activeTab === 'today' ? 'active' : ''}`} data-testid="diet-tab-today" onClick={() => setTab('today')}>
          今日
        </button>
        <button type="button" className={`diet-tab ${activeTab === 'plan' ? 'active' : ''}`} data-testid="diet-tab-plan" onClick={() => setTab('plan')}>
          餐单
          {upcomingPlanCount > 0 ? <span className="badge">{upcomingPlanCount}</span> : null}
        </button>
        <button type="button" className={`diet-tab ${activeTab === 'recipes' ? 'active' : ''}`} data-testid="diet-tab-recipes" onClick={() => setTab('recipes')}>
          餐谱
          <span className="badge">{store.recipes.length}</span>
        </button>
        <button type="button" className={`diet-tab ${activeTab === 'pantry' ? 'active' : ''}`} data-testid="diet-tab-pantry" onClick={() => setTab('pantry')}>
          家中食材
          {expiringCount > 0 ? <span className="badge warn">{expiringCount}</span> : <span className="badge">{store.pantryItems.length}</span>}
        </button>
        <button type="button" className={`diet-tab ${activeTab === 'shopping' ? 'active' : ''}`} data-testid="diet-tab-shopping" onClick={() => setTab('shopping')}>
          备菜清单
          {pendingBuyCount > 0 ? <span className="badge">{pendingBuyCount}</span> : null}
        </button>
      </nav>

      {activeTab === 'today' && <MealCalendar date={selectedDate} select={selectDate} />}
      {activeTab === 'today' && (
        <div className="layout-2">
          <section className="stack">
            <article className="card photo-capture-card">
              <div className="photo-capture-copy">
                <h2>拍照记餐 · AI 估算大致热量</h2>
                <p className="muted">拍下餐桌照自动拆分多道菜并估算热量；未配置视觉模型也能先存照片，稍后再补估。</p>
              </div>
              <div className="photo-capture-actions">
                <button type="button" className="btn" disabled={photoBusy} onClick={() => cameraInputRef.current?.click()}>直接拍照</button>
                <button type="button" className="btn-ghost" disabled={photoBusy} onClick={() => galleryInputRef.current?.click()}>从相册选图</button>
              </div>
            </article>

            {expiringCount > 0 && (
              <div className="diet-alert-banner">
                <span>家中冰箱有 <strong>{expiringCount}</strong> 项食材已过期或临近保质期，建议优先安排进餐单。</span>
                <button type="button" className="btn-ghost small" onClick={() => setTab('pantry')}>查看临期食材 →</button>
              </div>
            )}

            {store.source === 'api' && !store.demoMode && <ShortcutMeals revision={shortcutRevision} onReview={reviewShortcut} />}

            <MealPlanPanel
              selectedDate={selectedDate}
              today={today}
              compact
              onPlanCompleted={handlePlanCompleted}
              onOpenFullPlan={() => setTab('plan')}
              onOpenRecipes={() => setTab('recipes')}
            />

            <article className="card">
              <h2>一句话记餐</h2>
              <form className="form-grid" style={{ marginTop: 8 }} onSubmit={(event) => { event.preventDefault(); void estimate(); }}>
                <Field label="吃了什么" wide>
                  <input data-testid="meal-phrase" placeholder="例如：中午一碗牛肉面" value={phrase} onChange={(event) => setPhrase(event.target.value)} />
                </Field>
                <button type="submit" className="btn" data-testid="estimate-meal">估算并确认</button>
              </form>
              {frequent.length > 0 && (
                <>
                  <h3>常用餐食</h3>
                  <div className="chips">
                    {frequent.map((meal) => (
                      <button
                        className="btn-ghost small"
                        key={meal.id}
                        type="button"
                        onClick={() => {
                          setHint('按上次记录的份量，可调整后入账。');
                          setEditor({ name: meal.name, slot: meal.slot, time: meal.time, date: chosenDate, ...portionNutrition(meal, 1) });
                        }}
                      >
                        {meal.name}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </article>

            <article className="card">
              <h2>{dayLabel}已吃记录</h2>
              {dayMeals.length === 0 ? (
                <Empty
                  title={`${dayLabel}还没记餐`}
                  desc="拍照记一餐或说一句吃了什么，估算后确认入账。"
                  action={<button type="button" className="btn" onClick={() => { setHint(''); setEditor('new'); }}>快捷添加</button>}
                />
              ) : MEAL_SLOTS.map((slot) => {
                const rows = dayMeals.filter((meal) => meal.slot === slot);
                if (rows.length === 0) return null;
                return (
                  <div key={slot}>
                    {rows.map((meal) => (
                      <div className="meal" key={meal.id}>
                        <time>{meal.time}</time>
                        {meal.photo ? <img className="meal-row-photo" src={meal.photo} alt={meal.name} /> : null}
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <strong>{meal.slot} · {meal.name}</strong>
                            {meal.accuracy === 'unknown' && <span className="meal-badge unknown">待估算</span>}
                            {meal.source === 'photo' && meal.accuracy !== 'unknown' && <span className="meal-badge">拍照估算</span>}
                            {meal.source === 'plan' && <span className="meal-badge success">来自餐单</span>}
                          </div>
                          <p className="muted">
                            {meal.accuracy === 'unknown' && meal.kcal === 0
                              ? '热量待估算（点编辑可补填）'
                              : `${meal.kcal} kcal · 蛋白 ${meal.protein}g · 碳水 ${meal.carb}g · 脂肪 ${meal.fat}g`}
                          </p>
                          {meal.items && meal.items.length > 0 && (
                            <div className="meal-item-list">
                              {meal.items.map((dish, idx) => (
                                <span className="chip" key={`${meal.id}-${idx}`}>
                                  {dish.name}{dish.portion ? ` ${dish.portion}` : ''}{dish.kcal > 0 ? ` · ${dish.kcal}kcal` : ''}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <button type="button" className="btn-text small" onClick={() => { setHint(''); setEditor(meal); }}>编辑</button>
                        <button type="button" className="btn-text small" onClick={() => store.removeMeal(meal.id)}>删除</button>
                      </div>
                    ))}
                  </div>
                );
              })}
            </article>

            <article className="card">
              <h2>近 7 日摄入</h2>
              <div className="week">
                {week.map((day) => (
                  <div className="week-col" key={day.date} title={`${day.date} · ${day.kcal} kcal`} aria-label={`${day.date}，${day.kcal} 千卡`}>
                    <b style={{ height: `${Math.max(6, (day.kcal / peak) * 100)}%`, background: store.targets.kcal > 0 && day.kcal > store.targets.kcal ? 'var(--warning)' : undefined }} />
                    <span>{day.label}</span>
                  </div>
                ))}
              </div>
            </article>
          </section>

          <aside className="stack">
            <article className="card">
              <h2>{dayLabel}目标</h2>
              {store.targets.kcal <= 0 ? (
                <Empty title="还没设营养目标" desc="先定一个每日热量，进度才有对照。" action={<button type="button" className="btn" onClick={() => setTargetOpen(true)}>设置目标</button>} />
              ) : (
                <>
                  <div className="nutrition-summary">
                    <div className="ring-wrap" aria-hidden="true">
                      <svg viewBox="0 0 100 100">
                        <circle cx="50" cy="50" r="42" fill="none" stroke="var(--bg-inner)" strokeWidth="10" />
                        <circle cx="50" cy="50" r="42" fill="none" stroke="var(--primary)" strokeWidth="10" strokeLinecap="round" strokeDasharray={264} strokeDashoffset={264 * (1 - Math.min(1, totals.kcal / store.targets.kcal))} />
                      </svg>
                      <div className="ring-label"><strong>{totals.kcal}</strong><span className="muted">/ {store.targets.kcal}</span></div>
                    </div>
                    <p className="muted">{dayLabel}热量进度</p>
                  </div>
                  <Macro label="热量" value={totals.kcal} max={store.targets.kcal} unit="kcal" />
                  <Macro label="蛋白质" value={totals.protein} max={store.targets.protein} unit="g" />
                  <Macro label="碳水" value={totals.carb} max={store.targets.carb} unit="g" />
                  <Macro label="脂肪" value={totals.fat} max={store.targets.fat} unit="g" />
                  <p className="muted" style={{ marginTop: 10 }}>还剩 {kcalLeft} kcal，蛋白质还差 {proteinLeft} g</p>
                  <button type="button" className="btn-text" onClick={() => setTargetOpen(true)}>调整目标</button>
                </>
              )}
            </article>

            <article className="card">
              <h2>按缺口推荐</h2>
              {suggestion ? (
                <>
                  <strong>{suggestion.name}</strong>
                  <p className="muted">热量还剩 {kcalLeft} kcal，蛋白质还差 {proteinLeft} g。这份大约 {suggestion.kcal} kcal、蛋白 {suggestion.protein} g。</p>
                  <div className="chips">{suggestion.tags.map((tag) => <span className="chip" key={tag}>{tag}</span>)}</div>
                  <div className="chips" style={{ marginTop: 10 }}>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => void store.addMealPlan({ date: selectedDate, slot: suggestion.slot, recipeId: suggestion.id })}
                    >
                      排进{suggestion.slot}餐单
                    </button>
                    <button
                      type="button"
                      className="btn-ghost small"
                      data-testid="apply-suggestion"
                      onClick={() => store.applyRecipe(suggestion.id, selectedDate)}
                    >
                      直接记已吃
                    </button>
                  </div>
                </>
              ) : (
                <p className="muted">{store.targets.kcal <= 0 && store.targets.protein <= 0 ? '先设好热量和蛋白质目标。' : `${dayLabel}热量和蛋白质已经够用。`}</p>
              )}
            </article>

            <SpendCard tag="食" label="本月饮食支出" />
            {m.spending && <article className="card">
              <div className="diet-section-head" style={{ marginBottom: 0 }}>
                <span className="muted" style={{ fontSize: 13 }}>周 / 月 / 年度餐饮支出与分类分析统一在支出模块管理</span>
                <Link className="btn-text small" to="/spending?tag=食">去支出模块查看 →</Link>
              </div>
            </article>}
          </aside>
        </div>
      )}

      {activeTab === 'plan' && (
        <MealPlanPanel
          selectedDate={selectedDate}
          today={today}
          onPlanCompleted={handlePlanCompleted}
          onOpenRecipes={() => setTab('recipes')}
          onOpenShopping={() => setTab('shopping')}
        />
      )}

      {activeTab === 'recipes' && (
        <RecipeLibraryPanel
          key={recipeFilterFromUrl}
          selectedDate={selectedDate}
          initialQuery={recipeFilterFromUrl}
          onOpenImport={() => setImportOpen(true)}
          onOpenPlan={() => setTab('plan')}
        />
      )}

      {activeTab === 'pantry' && (
        <PantryPanel
          today={today}
          onFindRecipes={(ingredientName) => setTab('recipes', ingredientName)}
        />
      )}

      {activeTab === 'shopping' && (
        <ShoppingPanel
          today={today}
          onQuickLogExpense={m.spending ? (items) => setGroceryExpenseItems(items) : undefined}
          onOpenPlan={() => setTab('plan')}
        />
      )}

      {photoDraftUrl && (
        <PhotoMealModal
          photoDataUrl={photoDraftUrl}
          selectedDate={selectedDate}
          onSaved={(date) => selectDate(date)}
          onClose={() => setPhotoDraftUrl(null)}
        />
      )}
      {editor && (
        <MealModal
          initial={editor}
          selectedDate={selectedDate}
          shortcutDraftId={shortcutDraftId}
          hint={hint}
          onSaved={(date) => {
            selectDate(date);
            if (shortcutDraftId) setShortcutRevision((revision) => revision + 1);
          }}
          onClose={() => { setEditor(null); setShortcutDraftId(undefined); }}
        />
      )}
      {importOpen ? <RecipeImportModal onClose={() => setImportOpen(false)} /> : null}
      {m.spending && groceryExpenseItems ? (
        <GroceryExpenseModal
          items={groceryExpenseItems}
          today={today}
          onClose={() => setGroceryExpenseItems(null)}
        />
      ) : null}
      {deductPrompt ? (
        <DeductPantryModal
          title={deductPrompt.title}
          hits={deductPrompt.hits}
          onClose={() => setDeductPrompt(null)}
        />
      ) : null}
      {targetOpen ? <TargetModal onClose={() => setTargetOpen(false)} /> : null}
    </>
  );
}

function draftToMeal(draft: MealDraft): Omit<Meal, 'id'> {
  return {
    slot: draft.slot,
    name: draft.name,
    time: draft.time,
    date: draft.date,
    kcal: draft.kcal,
    protein: draft.protein,
    carb: draft.carb,
    fat: draft.fat,
    source: 'text',
    accuracy: 'estimated',
  };
}

function Macro({ label, value, max, unit }: { label: string; value: number; max: number; unit: string }) {
  return (
    <div className="macro">
      <div className="macro-label"><span>{label}</span><span>{value}/{max} {unit}</span></div>
      <Progress value={value} max={max} />
    </div>
  );
}

function MealModal({ initial, selectedDate, shortcutDraftId, hint, onSaved, onClose }: {
  initial: Meal | Omit<Meal, 'id'> | 'new';
  selectedDate: string;
  shortcutDraftId?: string;
  hint: string;
  onSaved: (date: string) => void;
  onClose: () => void;
}) {
  const store = useStore();
  const editing = typeof initial === 'object' && 'id' in initial ? initial : null;
  const [draft, setDraft] = useState<Omit<Meal, 'id'>>(editing ?? (initial === 'new' ? EMPTY : initial));
  const [portions, setPortions] = useState(1);
  const {spending} = useModules();
  const [logExpense, setLogExpense] = useState(false);
  const [expAmount, setExpAmount] = useState('');
  const [expMerchant, setExpMerchant] = useState('');
  const [expSubCategory, setExpSubCategory] = useState<string>('外卖');
  const nutrition = portionNutrition(draft, portions);

  async function save() {
    if (!draft.name.trim()) return;
    const parsedAmount = Number(expAmount);
    const expense = spending && !editing && logExpense && Number.isFinite(parsedAmount) && parsedAmount > 0
      ? {
          amount: parsedAmount,
          merchant: expMerchant.trim() || draft.name.trim(),
          subCategory: expSubCategory,
          note: `记餐消费：${draft.name.trim()}`,
        }
      : undefined;
    const meal = {
      ...draft,
      name: draft.name.trim(),
      date: draft.date || selectedDate,
      ...nutrition,
      accuracy: draft.accuracy === 'unknown' && nutrition.kcal > 0 ? 'estimated' as const : draft.accuracy,
    };
    const saved = editing
      ? await store.updateMeal({ ...meal, id: editing.id })
      : await store.addMeal({ ...meal, ...(expense ? { expense } : {}) }, shortcutDraftId);
    if (saved) {
      onSaved(meal.date);
      onClose();
    }
  }

  return (
    <Modal title={editing ? '编辑餐次' : '确认餐次'} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {hint ? <p className="muted">{hint}</p> : null}
        <div className="form-grid">
          <Field label="餐次">
            <Select label="餐次" value={draft.slot} options={MEAL_SLOTS.map((slot) => ({ value: slot, label: slot }))}
              onValueChange={(slot) => setDraft({ ...draft, slot: slot as MealSlot })} />
          </Field>
          <Field label="时间"><input required value={draft.time} onChange={(event) => setDraft({ ...draft, time: event.target.value })} /></Field>
          <Field label="日期" wide>
            <DatePicker label="日期" required value={draft.date || selectedDate}
              onValueChange={(date) => setDraft({ ...draft, date })} />
          </Field>
          <Field label="吃了什么" wide><input autoFocus required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></Field>
          <Field label="份量" wide>
            <select value={portions} onChange={(event) => setPortions(Number(event.target.value))}>
              {[0.25, 0.5, 0.75, 1, 1.5, 2, 3].map((size) => <option key={size} value={size}>{size} 份</option>)}
            </select>
          </Field>
          <Field label="热量"><input type="number" min={0} value={nutrition.kcal} onChange={(event) => setDraft({ ...draft, kcal: Number(event.target.value) / portions })} /></Field>
          <Field label="蛋白质"><input type="number" min={0} value={nutrition.protein} onChange={(event) => setDraft({ ...draft, protein: Number(event.target.value) / portions })} /></Field>
          <Field label="碳水"><input type="number" min={0} value={nutrition.carb} onChange={(event) => setDraft({ ...draft, carb: Number(event.target.value) / portions })} /></Field>
          <Field label="脂肪"><input type="number" min={0} value={nutrition.fat} onChange={(event) => setDraft({ ...draft, fat: Number(event.target.value) / portions })} /></Field>
        </div>
        {spending && !editing && (
          <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 12, background: 'var(--bg-inner)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
              <input type="checkbox" checked={logExpense} onChange={(e) => setLogExpense(e.target.checked)} />
              <strong>同时记一笔餐饮账（写入支出模块统一结算）</strong>
            </label>
            {logExpense && (
              <div className="form-grid" style={{ marginTop: 8 }}>
                <Field label="金额（元）">
                  <input type="number" min="0.01" step="0.01" value={expAmount} onChange={(e) => setExpAmount(e.target.value)} placeholder="如 28.5" />
                </Field>
                <Field label="餐饮分类">
                  <select value={expSubCategory} onChange={(e) => setExpSubCategory(e.target.value)}>
                    {FOOD_SUBCATEGORIES.map((sub) => <option key={sub} value={sub}>{sub}</option>)}
                  </select>
                </Field>
                <Field label="商户（默认用菜名）" wide>
                  <input value={expMerchant} onChange={(e) => setExpMerchant(e.target.value)} placeholder={draft.name || '如：美团 / 楼下餐馆'} />
                </Field>
              </div>
            )}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn">确认入账</button>
        </div>
      </form>
    </Modal>
  );
}

function GroceryExpenseModal({ items, today, onClose }: { items: ShoppingItem[]; today: string; onClose: () => void }) {
  const store = useStore();
  const names = items.map((i) => i.name).slice(0, 4).join('、');
  const defaultNote = items.length > 4 ? `买菜：${names} 等 ${items.length} 项` : `买菜：${names}`;
  const [amount, setAmount] = useState('');
  const [merchant, setMerchant] = useState('超市/买菜');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState(defaultNote);
  const [readingShot, setReadingShot] = useState(false);
  const [shotRows, setShotRows] = useState<BillDraft[] | null>(null);
  const shotInputRef = useRef<HTMLInputElement>(null);

  async function saveManual() {
    const num = Number(amount);
    if (!merchant.trim() || !Number.isFinite(num) || num <= 0) return;
    const ok = await store.addExpense({
      tag: '食',
      subCategory: '买菜食材',
      amount: num,
      date,
      merchant: merchant.trim(),
      note: note.trim() || defaultNote,
    });
    if (ok) onClose();
  }

  async function onReceiptShot(file: File | undefined) {
    if (!file) return;
    setReadingShot(true);
    try {
      const dataUrl = await dietPhotoFromFile(file, 1080, 0.8);
      const rows = await store.previewBills({ image: dataUrl });
      if (rows && rows.length > 0) {
        setShotRows(rows.map((r) => ({ ...r, tag: r.tag ?? '食', date: r.date || today })));
      }
    } finally {
      setReadingShot(false);
    }
  }

  async function importShot() {
    if (!shotRows || shotRows.length === 0) return;
    const result = await store.importExpenses(shotRows);
    if (result && !('reviewRows' in result)) onClose();
  }

  return (
    <Modal title="顺手记一笔买菜账" onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        将本次采购直接记入「支出统计」（分类：食 / 买菜食材），后续可在支出页统一做周 / 月 / 年结算分析。
      </p>
      <div style={{ marginBottom: 12 }}>
        <input
          ref={shotInputRef}
          hidden
          type="file"
          accept="image/*"
          onChange={(e) => {
            void onReceiptShot(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button type="button" className="btn-ghost small" disabled={readingShot} onClick={() => shotInputRef.current?.click()}>
          {readingShot ? '正在识别小票…' : '拍小票 / 传账单截图自动识别'}
        </button>
      </div>

      {shotRows ? (
        <div className="stack" style={{ marginBottom: 12 }}>
          <strong style={{ fontSize: 13 }}>小票识别结果（共 {shotRows.length} 笔）：</strong>
          {shotRows.map((row, idx) => (
            <div className="pantry-row" key={idx}>
              <span><strong>{row.merchant}</strong> · {row.date} · {row.note}</span>
              <strong>¥{row.amount}</strong>
            </div>
          ))}
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={() => setShotRows(null)}>改回手填</button>
            <button type="button" className="btn" onClick={() => void importShot()}>确认导入账单</button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void saveManual(); }}>
          <div className="form-grid">
            <Field label="买菜金额（元）">
              <input autoFocus required type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="如 86.5" />
            </Field>
            <Field label="日期">
              <input required type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="商户 / 菜场 / 平台" wide>
              <input required value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="如：盒马 / 叮咚买菜 / 菜市场" />
            </Field>
            <Field label="备注" wide>
              <input value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
            <button type="submit" className="btn" data-testid="save-grocery-expense">保存买菜账单</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function DeductPantryModal({
  title,
  hits,
  onClose,
}: {
  title: string;
  hits: Array<{ pantry: PantryItem; suggestedDelta: number }>;
  onClose: () => void;
}) {
  const store = useStore();
  const [selected, setSelected] = useState<Record<string, boolean>>(
    () => Object.fromEntries(hits.map((h) => [h.pantry.id, true])),
  );
  const [deltas, setDeltas] = useState<Record<string, number>>(
    () => Object.fromEntries(hits.map((h) => [h.pantry.id, h.suggestedDelta])),
  );

  async function confirm() {
    for (const h of hits) {
      if (!selected[h.pantry.id]) continue;
      const delta = Math.max(0, Number(deltas[h.pantry.id]) || 0);
      if (delta > 0) await store.consumePantryItem(h.pantry.id, { delta });
    }
    onClose();
  }

  return (
    <Modal title={`做完「${title}」· 顺手扣减库存`} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        以下家中生鲜食材与这道菜匹配，勾选需要扣减的数量（不做静默自动扣减，点跳过即保持原库存）。
      </p>
      <div className="stack" style={{ gap: 8 }}>
        {hits.map(({ pantry }) => (
          <div className="pantry-row" key={pantry.id}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(selected[pantry.id])}
                onChange={(e) => setSelected((c) => ({ ...c, [pantry.id]: e.target.checked }))}
              />
              <span>
                <strong>{pantry.name}</strong>
                <span className="muted">（现存 {pantry.quantity ?? 0} {pantry.unit || '份'}）</span>
              </span>
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="muted" style={{ fontSize: 12 }}>扣减</span>
              <input
                type="number"
                min={0}
                step="any"
                style={{ width: 76 }}
                value={deltas[pantry.id] ?? 1}
                onChange={(e) => setDeltas((c) => ({ ...c, [pantry.id]: Number(e.target.value) }))}
              />
              <span className="muted" style={{ fontSize: 12 }}>{pantry.unit || '份'}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn-ghost" onClick={onClose}>跳过不扣</button>
        <button type="button" className="btn" onClick={() => void confirm()}>确认扣减</button>
      </div>
    </Modal>
  );
}

function TargetModal({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const [draft, setDraft] = useState<NutritionTarget>(store.targets.kcal > 0 ? store.targets : { kcal: 1800, protein: 120, carb: 200, fat: 60 });
  function set<K extends keyof NutritionTarget>(key: K, value: number) {
    setDraft((current) => ({ ...current, [key]: value }));
  }
  return (
    <Modal title="营养目标" onClose={onClose}>
      <form onSubmit={async (event) => { event.preventDefault(); if (await store.setTargets(draft)) onClose(); }}>
        <div className="form-grid">
          <Field label="热量 kcal"><input type="number" min={0} value={draft.kcal} onChange={(event) => set('kcal', Number(event.target.value))} /></Field>
          <Field label="蛋白质 g"><input type="number" min={0} value={draft.protein} onChange={(event) => set('protein', Number(event.target.value))} /></Field>
          <Field label="碳水 g"><input type="number" min={0} value={draft.carb} onChange={(event) => set('carb', Number(event.target.value))} /></Field>
          <Field label="脂肪 g"><input type="number" min={0} value={draft.fat} onChange={(event) => set('fat', Number(event.target.value))} /></Field>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn-text" onClick={async () => { if (await store.setTargets({ kcal: 0, protein: 0, carb: 0, fat: 0 })) onClose(); }}>清除目标</button>
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn">保存</button>
        </div>
      </form>
    </Modal>
  );
}
