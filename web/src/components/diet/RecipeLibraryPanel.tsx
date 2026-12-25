import { Discovery } from './Discovery';
import { useMemo, useState } from 'react';
import { shortages } from './shortages';
import { useStore } from '../../store';
import { MEAL_SLOTS, type MealSlot, type Recipe } from '../../types';
import { Empty, Field, Modal } from '../ui';
import { RECIPE_PLATFORM_LABELS, slotToneClass } from './dietUi';
import { RecipeDetailModal } from './RecipeDetailModal';
import { RecipeEditorModal } from './RecipeEditorModal';

type RecipeSort = 'default' | 'kcal_asc' | 'protein_desc' | 'time_asc';

export function RecipeLibraryPanel({
  selectedDate,
  initialQuery = '',
  onOpenImport,
  onOpenPlan,
}: {
  selectedDate: string;
  initialQuery?: string;
  onOpenImport?: () => void;
  onOpenPlan?: () => void;
}) {
  const store = useStore();
  const [section,setSection]=useState('我的食谱');
  const [query, setQuery] = useState(initialQuery);
  const [slotFilter, setSlotFilter] = useState<'全部' | MealSlot>('全部');
  const [onlyMakeable, setOnlyMakeable] = useState(false);
  const [sortBy, setSortBy] = useState<RecipeSort>('default');
  const [viewing, setViewing] = useState<Recipe | null>(null);
  const [editing, setEditing] = useState<Recipe | 'new' | null>(null);
  const [planningRecipe, setPlanningRecipe] = useState<Recipe | null>(null);

  const pantryMatchMap = useMemo(() => {
    const map = new Map<string, { matched: number; total: number }>();
    for (const recipe of store.recipes) {
      const diff = shortages(recipe, store.pantryItems);
      map.set(recipe.id, { matched: diff.filter(i => i.status === 'in_stock').length, total: diff.length });
    }
    return map;
  }, [store.recipes, store.pantryItems]);

  const slotCounts = useMemo(() => {
    const counts: Record<string, number> = { 全部: store.recipes.length };
    for (const slot of MEAL_SLOTS) counts[slot] = 0;
    for (const recipe of store.recipes) {
      counts[recipe.slot] = (counts[recipe.slot] ?? 0) + 1;
    }
    return counts;
  }, [store.recipes]);

  const makeableCount = useMemo(
    () => store.recipes.filter((r) => (pantryMatchMap.get(r.id)?.matched ?? 0) > 0).length,
    [store.recipes, pantryMatchMap],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = store.recipes.filter((recipe) => {
      if (slotFilter !== '全部' && recipe.slot !== slotFilter) return false;
      if (q) {
        const hay = [
          recipe.name,
          ...recipe.tags,
          ...(recipe.ingredients ?? []).map((i) => i.name),
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (onlyMakeable) {
        const match = pantryMatchMap.get(recipe.id);
        if (!match || match.total === 0 || match.matched === 0) return false;
      }
      return true;
    });

    if (sortBy === 'kcal_asc') {
      return [...rows].sort((a, b) => a.kcal - b.kcal);
    }
    if (sortBy === 'protein_desc') {
      return [...rows].sort((a, b) => b.protein - a.protein);
    }
    if (sortBy === 'time_asc') {
      return [...rows].sort((a, b) => (a.prepMinutes || 999) - (b.prepMinutes || 999));
    }
    return rows;
  }, [store.recipes, slotFilter, query, onlyMakeable, pantryMatchMap, sortBy]);

  const activeViewing = viewing ? store.recipes.find((r) => r.id === viewing.id) ?? null : null;

  return (
    <div className="stack recipe-library">
      <div className="chips catalog-tabs">
        {['我的食谱','发现食谱','今天吃什么'].map(label=><button key={label} aria-pressed={section===label} className={section===label?'btn':'btn-ghost'} onClick={()=>setSection(label)}>{label}</button>)}
        {section!=='我的食谱'&&<button className="btn-text" onClick={onOpenImport}>导入食谱</button>}
      </div>
      {section!=='我的食谱'?<Discovery key={section} today={section==='今天吃什么'} date={selectedDate}/>:<>
      <article className="card recipe-toolbar-card">
        <div className="diet-section-head">
          <div>
            <div className="plan-hero-title-row">
              <h2>我的食谱</h2>
              <span className="plan-range-pill">共 {store.recipes.length} 道</span>
            </div>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              按餐次或家中食材挑菜，排进每日餐单。
            </p>
          </div>
          <div className="chips">
            {onOpenImport && (
              <button type="button" className="btn" data-testid="import-recipe-btn" onClick={onOpenImport}>
                导入食谱
              </button>
            )}
            <button type="button" className="btn-ghost" data-testid="add-recipe" onClick={() => setEditing('new')}>
              + 新建餐谱
            </button>
            {onOpenPlan && (
              <button type="button" className="btn-text small" onClick={onOpenPlan}>
                查看餐单 →
              </button>
            )}
          </div>
        </div>

        <div className="recipe-filter-bar">
          <div className="recipe-search-wrap">
            <input
              type="search"
              className="recipe-search-input"
              placeholder="搜索菜名、标签或食材（如：番茄、鸡胸肉）"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="recipe-search-clear"
                aria-label="清空搜索"
                onClick={() => setQuery('')}
              >
                ×
              </button>
            )}
          </div>

          <div className="recipe-filter-controls">
            <div className="recipe-slot-facets" role="group" aria-label="按餐次筛选">
              {(['全部', ...MEAL_SLOTS] as const).map((slot) => (
                <button
                  key={slot}
                  type="button"
                  aria-pressed={slotFilter === slot}
                  onClick={() => setSlotFilter(slot)}
                >
                  {slot}
                  <span className="facet-count">{slotCounts[slot] ?? 0}</span>
                </button>
              ))}
            </div>

            <div className="recipe-secondary-filters">
              {store.pantryItems.length > 0 && (
                <button
                  type="button"
                  className={`recipe-toggle-pill ${onlyMakeable ? 'active' : ''}`}
                  aria-pressed={onlyMakeable}
                  onClick={() => setOnlyMakeable((v) => !v)}
                >
                  命中家中食材 ({makeableCount})
                </button>
              )}
              <select
                aria-label="餐谱排序"
                className="select recipe-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as RecipeSort)}
              >
                <option value="default">默认排序</option>
                <option value="kcal_asc">热量从低到高</option>
                <option value="protein_desc">蛋白从高到低</option>
                <option value="time_asc">耗时最短</option>
              </select>
            </div>
          </div>
        </div>
      </article>

      {filtered.length === 0 ? (
        <article className="card">
          <Empty
            title="没有匹配的餐谱"
            desc={query || slotFilter !== '全部' || onlyMakeable
              ? '试试放宽筛选条件，或直接导入 / 新建一道想做的菜。'
              : '还没有收藏餐谱，可以粘贴小红书 / B站 / 下厨房链接一键导入，或手动新建。'}
            action={
              <div className="chips" style={{ justifyContent: 'center' }}>
                {(query || slotFilter !== '全部' || onlyMakeable) && (
                  <button
                    type="button"
                    className="btn-ghost small"
                    onClick={() => {
                      setQuery('');
                      setSlotFilter('全部');
                      setOnlyMakeable(false);
                    }}
                  >
                    重置筛选
                  </button>
                )}
                {onOpenImport && (
                  <button type="button" className="btn small" onClick={onOpenImport}>导入食谱</button>
                )}
                <button type="button" className="btn-ghost small" onClick={() => setEditing('new')}>新建餐谱</button>
              </div>
            }
          />
        </article>
      ) : (
        <div className="recipe-grid">
          {filtered.map((recipe) => {
            const ingredients = recipe.ingredients ?? [];
            const steps = recipe.steps ?? [];
            const match = pantryMatchMap.get(recipe.id) ?? { matched: 0, total: ingredients.length };
            const tone = slotToneClass(recipe.slot);
            const visibleTags = recipe.tags.slice(0, 3);
            const extraTags = Math.max(0, recipe.tags.length - visibleTags.length);
            const servings = recipe.servings ?? 1;

            return (
              <article className="card recipe-gallery-card" key={recipe.id}>
                <button
                  type="button"
                  className={`recipe-card-cover ${tone}`}
                  onClick={() => setViewing(recipe)}
                  aria-label={`查看 ${recipe.name} 详情`}
                >
                  {recipe.cover ? (
                    <img src={recipe.cover} alt={recipe.name} loading="lazy" />
                  ) : (
                    <div className="recipe-cover-placeholder" aria-hidden="true">
                      <span className="recipe-cover-seal">{recipe.name.slice(0, 1) || '食'}</span>
                      <span className="recipe-cover-sub">{recipe.slot}</span>
                    </div>
                  )}
                  <div className="recipe-cover-badges">
                    <span className={`slot-pill ${tone}`}>{recipe.slot}</span>
                    <div className="recipe-cover-badges-right">
                      {recipe.prepMinutes ? <span className="cover-meta-pill">{recipe.prepMinutes} 分钟</span> : null}
                      {recipe.sourcePlatform && recipe.sourcePlatform !== 'manual' && (
                        <span className="cover-meta-pill">
                          {RECIPE_PLATFORM_LABELS[recipe.sourcePlatform] ?? recipe.sourcePlatform}
                        </span>
                      )}
                    </div>
                  </div>
                </button>

                <div className="recipe-card-body">
                  <div className="recipe-card-head">
                    <button
                      type="button"
                      className="recipe-card-title"
                      onClick={() => setViewing(recipe)}
                    >
                      {recipe.name}
                    </button>
                    <span className="recipe-servings-tag">{servings} 份</span>
                  </div>

                  <div className="recipe-nutrition-bar">
                    <span className="recipe-kcal">
                      <strong>{recipe.kcal}</strong> kcal
                    </span>
                    <span className="recipe-macros-inline">
                      蛋白 {recipe.protein}g · 碳 {recipe.carb}g · 脂 {recipe.fat}g
                    </span>
                  </div>

                  <div className="recipe-structure-row">
                    <span className="muted">
                      {ingredients.length > 0 ? `食材 ${ingredients.length} 项` : '待补食材'}
                      {' · '}
                      {steps.length > 0 ? `步骤 ${steps.length} 步` : '待补步骤'}
                    </span>
                    {store.pantryItems.length > 0 && match.total > 0 && match.matched > 0 && (
                      <span className={`meal-badge ${match.matched === match.total ? 'success' : ''}`}>
                        {match.matched === match.total ? '食材齐全' : `家有 ${match.matched}/${match.total}`}
                      </span>
                    )}
                  </div>

                  {visibleTags.length > 0 && (
                    <div className="recipe-card-tags">
                      {visibleTags.map((tag) => (
                        <span className="chip" key={tag}>#{tag}</span>
                      ))}
                      {extraTags > 0 && <span className="chip">+{extraTags}</span>}
                    </div>
                  )}
                </div>

                <footer className="recipe-card-footer">
                  <div className="recipe-card-primary-actions">
                    <button type="button" className="btn small" onClick={() => setPlanningRecipe(recipe)}>
                      排进餐单
                    </button>
                    <button type="button" className="btn-ghost small" onClick={() => void store.applyRecipe(recipe.id, selectedDate)}>
                      记为已吃
                    </button>
                  </div>
                  <div className="recipe-card-secondary-actions">
                    <button type="button" className="btn-text small" onClick={() => setViewing(recipe)}>
                      做法
                    </button>
                    <button type="button" className="btn-text small" onClick={() => setEditing(recipe)}>
                      编辑
                    </button>
                    <button type="button" className="btn-text small" onClick={() => void store.removeRecipe(recipe.id)}>
                      删除
                    </button>
                  </div>
                </footer>
              </article>
            );
          })}
        </div>
      )}

      </>}
      {activeViewing && (
        <RecipeDetailModal
          recipe={activeViewing} date={selectedDate}
          onPlan={() => {
            const target = activeViewing;
            setViewing(null);
            setPlanningRecipe(target);
          }}
          onEat={() => {
            void store.applyRecipe(activeViewing.id, selectedDate);
            setViewing(null);
          }}
          onEdit={() => {
            const target = activeViewing;
            setViewing(null);
            setEditing(target);
          }}
          onDelete={() => {
            const id = activeViewing.id;
            setViewing(null);
            void store.removeRecipe(id);
          }}
          onClose={() => setViewing(null)}
        />
      )}

      {editing && (
        <RecipeEditorModal
          initial={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}

      {planningRecipe && (
        <QuickPlanRecipeModal
          recipe={planningRecipe}
          defaultDate={selectedDate}
          onClose={() => setPlanningRecipe(null)}
        />
      )}
    </div>
  );
}

function QuickPlanRecipeModal({ recipe, defaultDate, onClose }: { recipe: Recipe; defaultDate: string; onClose: () => void }) {
  const store = useStore();
  const [date, setDate] = useState(defaultDate);
  const [slot, setSlot] = useState<MealSlot>(recipe.slot);
  const [plannedServings, setPlannedServings] = useState(recipe.servings ?? 2);
  const [note, setNote] = useState('');

  async function save() {
    const ok = await store.addMealPlan({
      date,
      slot,
      recipeId: recipe.id,
      title: recipe.name,
      plannedServings: Math.max(0.5, Number(plannedServings) || 1),
      note: note.trim(),
    });
    if (ok) onClose();
  }

  return (
    <Modal title={`排进餐单 · ${recipe.name}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="form-grid">
          <Field label="安排日期">
            <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="餐次">
            <select value={slot} onChange={(e) => setSlot(e.target.value as MealSlot)}>
              {MEAL_SLOTS.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="计划做几份">
            <input type="number" min={0.5} step={0.5} value={plannedServings} onChange={(e) => setPlannedServings(Number(e.target.value))} />
          </Field>
          <Field label="备注">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="可选" />
          </Field>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn">排入餐单</button>
        </div>
      </form>
    </Modal>
  );
}
