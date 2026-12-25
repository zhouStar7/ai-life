import { Cooking } from './Cooking';
import { shortages } from './shortages';
import { localDate } from '../../localDate';
import { useState } from 'react';
import { normalizeIngredientName } from '../../../../shared/diet';
import { useStore } from '../../store';
import type { Recipe } from '../../types';
import { Modal } from '../ui';
import { RECIPE_PLATFORM_LABELS, slotToneClass } from './dietUi';

export function RecipeDetailModal({
  recipe, date=localDate(),
  onPlan,
  onEat,
  onEdit,
  onDelete,
  onClose,
}: {
  recipe: Recipe; date?:string;
  onPlan?: () => void;
  onEat?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const store = useStore();
  const ingredients = recipe.ingredients ?? [];
  const steps = recipe.steps ?? [];
  const servings = Math.max(recipe.servings ?? 1, 0.5);
  const perServingKcal = Math.round(recipe.kcal / servings);

  const [cooking,setCooking]=useState(false);
  const diff=shortages(recipe,store.pantryItems);
  const matchedCount=diff.filter(item=>item.status==='in_stock').length;
  const system=recipe.id.startsWith('builtin-');
  const people=Math.min(6,Math.max(1,Math.round(servings)));
  if(cooking)return <Cooking recipe={recipe} date={date} onClose={onClose}/>;

  return (
    <div className="diet-recipe-sheet">
      <Modal title={recipe.name} onClose={onClose}>
        <div className="recipe-detail">
          <div className={`recipe-detail-hero ${slotToneClass(recipe.slot)} ${recipe.cover ? 'has-cover' : 'no-cover'}`}>
            {recipe.cover ? (
              <img src={recipe.cover} alt={recipe.name} />
            ) : (
              <div className="recipe-cover-placeholder detail-placeholder" aria-hidden="true">
                <span className="recipe-cover-seal">{recipe.name.slice(0, 1) || '食'}</span>
                <span className="recipe-cover-sub">{recipe.slot} · 餐谱</span>
              </div>
            )}
            <div className="recipe-cover-badges">
              <span className={`slot-pill ${slotToneClass(recipe.slot)}`}>{recipe.slot}</span>
              <div className="recipe-cover-badges-right">
                {recipe.prepMinutes ? <span className="cover-meta-pill">{recipe.prepMinutes} 分钟</span> : null}
                {recipe.sourcePlatform && recipe.sourcePlatform !== 'manual' && (
                  <span className="cover-meta-pill">
                    {RECIPE_PLATFORM_LABELS[recipe.sourcePlatform] ?? recipe.sourcePlatform}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="recipe-detail-meta">
            <span>基准 {servings} 份</span>
            <span>每份约 {perServingKcal} kcal</span>
            {ingredients.length > 0 && (
              <span>
                食材 {ingredients.length} 项
                {store.pantryItems.length > 0 ? `（齐全 ${matchedCount} 项）` : ''}
              </span>
            )}
            {steps.length > 0 && <span>共 {steps.length} 步</span>}
          </div>

          {recipe.tags.length > 0 && (
            <div className="chips">
              {recipe.tags.map((tag) => (
                <span className="chip" key={tag}>#{tag}</span>
              ))}
            </div>
          )}

          <div className="chips kitchen-actions">
            {!!steps.length&&<button className="btn" onClick={()=>setCooking(true)}>开始做菜</button>}
            {diff.some(i=>i.status!=='in_stock')&&<button className="btn-ghost" disabled={store.saving} onClick={()=>void store.kitchen(recipe.id,'shop',date,people)}>缺料加入采购</button>}
            {system&&<>
              <button className="btn-ghost" disabled={store.saving} onClick={()=>void store.kitchen(recipe.id,'save',date,people)}>收藏到我的食谱</button>
              <button className="btn-ghost" disabled={store.saving} onClick={()=>void store.kitchen(recipe.id,'plan',date,people)}>收藏并排进餐单 · {date}</button>
            </>}
          </div>
          <div className="recipe-macro-grid">
            <div className="recipe-macro-cell is-primary">
              <span>每份热量</span>
              <strong>{perServingKcal}</strong>
              <small>kcal</small>
            </div>
            <div className="recipe-macro-cell">
              <span>蛋白质</span>
              <strong>{Math.round(recipe.protein/servings*10)/10}</strong>
              <small>g</small>
            </div>
            <div className="recipe-macro-cell">
              <span>碳水</span>
              <strong>{Math.round(recipe.carb/servings*10)/10}</strong>
              <small>g</small>
            </div>
            <div className="recipe-macro-cell">
              <span>脂肪</span>
              <strong>{Math.round(recipe.fat/servings*10)/10}</strong>
              <small>g</small>
            </div>
          </div>

          <section className="recipe-detail-section">
            <div className="diet-section-head">
              <h3>所需食材（基准 {servings} 份）</h3>
              {ingredients.length > 0 && store.pantryItems.length > 0 && (
                <span className={`meal-badge ${matchedCount === ingredients.length ? 'success' : ''}`}>
                  齐全 {matchedCount}/{diff.length}
                </span>
              )}
            </div>
            {ingredients.length === 0 ? (
              <p className="muted" style={{ fontSize: 13 }}>暂未填写食材清单，可点击下方「编辑」补充。</p>
            ) : (
              <ul className="recipe-ingredient-list">
                {ingredients.map((ing, idx) => {
                  const gap=diff.find(item=>item.normalizedName===normalizeIngredientName(ing.name));
                  const hasInPantry=gap?.status==='in_stock';
                  const amount = ing.quantity != null ? `${ing.quantity}${ing.unit}` : (ing.note || '适量');
                  return (
                    <li className={`recipe-ingredient-row ${hasInPantry ? 'in-pantry' : ''}`} key={`${ing.name}-${idx}`}>
                      <span className="recipe-ingredient-name">
                        {ing.name}
                        <small> · {hasInPantry?'齐全':gap?.status==='need_confirm'?'待确认':'缺 '+(gap?.rawAmount||'适量')}</small>
                        {gap?.pantrySummary&&<small style={{display:'block'}}>{gap.pantrySummary}</small>}
                      </span>
                      <span className="recipe-ingredient-amount">{amount}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="recipe-detail-section">
            <h3>做法步骤</h3>
            {steps.length === 0 ? (
              <p className="muted" style={{ fontSize: 13 }}>暂未填写具体步骤，可点击下方「编辑」补充。</p>
            ) : (
              <ol className="recipe-step-list">
                {steps.map((step, idx) => (
                  <li className="recipe-step-item" key={idx}>
                    <span className="recipe-step-num" aria-hidden="true">{idx + 1}</span>
                    <p>{step}</p>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {recipe.notes && (
            <section className="recipe-detail-section">
              <h3>小贴士 / 备注</h3>
              <p className="recipe-detail-note">{recipe.notes}</p>
            </section>
          )}

          {recipe.sourceUrl && (
            <div className="recipe-detail-source">
              <a href={recipe.sourceUrl} target="_blank" rel="noreferrer" className="btn-text small">
                查看原菜谱链接 ↗
              </a>
            </div>
          )}

          <div className="modal-actions recipe-detail-actions">
            <div className="chips">
              {onEdit && <button type="button" className="btn-ghost small" onClick={onEdit}>编辑</button>}
              {onDelete && <button type="button" className="btn-text small danger-text" onClick={onDelete}>删除</button>}
            </div>
            <div className="chips">
              {onEat && <button type="button" className="btn-ghost" onClick={onEat}>记为已吃</button>}
              {onPlan && <button type="button" className="btn" onClick={onPlan}>排进餐单</button>}
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
