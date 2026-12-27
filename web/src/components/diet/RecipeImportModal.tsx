import { Select } from '../ui/select';
import { errorDetail } from '../../api/client';
import { estimateIngredients } from '../../../../shared/recipeNutrition';
import { useState } from 'react';
import { useStore } from '../../store';
import { dietPhotoFromFile } from '../../dietPhotos';
import { MEAL_SLOTS, type MealSlot, type RecipeImportDraft, type RecipeIngredient } from '../../types';
import { Field, Modal } from '../ui';

const PLATFORM_NAMES: Record<string, string> = {
  xiaohongshu: '小红书',
  bilibili: 'B站',
  xiachufang: '下厨房',
  web: '网页',
  manual: '文本/截图',
};

export function RecipeImportModal({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const [mode,setMode]=useState('文字导入');
  function switchMode(next:string) {
    setMode(next);
    setStatusMessage('');
    setFetchStatus(null);
    setTagText('');
    setStepsText('');
    setDraft(next==='手动创建'?{name:'',slot:'晚餐',tags:[],servings:1,prepMinutes:20,kcal:0,protein:0,carb:0,fat:0,ingredients:[],steps:[],sourceUrl:'',sourcePlatform:'manual',notes:''}:null);
  }
  const [urlOrText, setUrlOrText] = useState('');
  const [extraText, setExtraText] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [parsing, setParsing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [fetchStatus, setFetchStatus] = useState<'ok' | 'partial' | 'blocked' | 'manual' | null>(null);
  const [draft, setDraft] = useState<RecipeImportDraft | null>(null);
  const [tagText, setTagText] = useState('');
  const [stepsText, setStepsText] = useState('');

  async function onPickImages(fileList: FileList | null) {
    if (!fileList) return;
    const files = Array.from(fileList).slice(0, Math.max(0, 4 - images.length));
    const converted: string[] = [];
    for (const file of files) {
      const dataUrl = await dietPhotoFromFile(file, 960, 0.78).catch(() => null);
      if (dataUrl) converted.push(dataUrl);
    }
    setImages((current) => [...current, ...converted].slice(0, 4));
  }

  async function runPreview() {
    if (mode==='链接导入' && !/https?:\/\//i.test(urlOrText)) {
      setDraft(null);
      setStatusMessage('没有找到公开网页链接，请改用截图或文字。');
      return;
    }
    setParsing(true);
    try {
      const result = await store.previewRecipeImport({
        urlOrText: mode==='链接导入'?urlOrText.trim():'',
        text: mode==='链接导入'?'':extraText.trim(),
        images: mode==='截图导入'?images:[],
      });
      setFetchStatus(result.fetchStatus);
      setStatusMessage(result.message);
      setDraft(result.draft.kcal ? result.draft : {...result.draft,...estimateIngredients(result.draft.ingredients)});
      setTagText(result.draft.tags.join(' '));
      setStepsText(result.draft.steps.join('\n'));
    } catch (error) {
      setDraft(null);
      setStatusMessage(errorDetail(error) + (mode==='链接导入'?'。可在上方切换到截图或文字导入。':'。请重试或手动创建。'));
    } finally {
      setParsing(false);
    }
  }

  function updateIngredient(index: number, patch: Partial<RecipeIngredient>) {
    if (!draft) return;
    setDraft({
      ...draft,
      ingredients: draft.ingredients.map((row, idx) => (idx === index ? { ...row, ...patch } : row)),
    });
  }

  async function saveDraft() {
    if (!draft || !draft.name.trim() || store.saving || parsing) return;
    const ok = await store.addRecipe({
      name: draft.name.trim(),
      slot: draft.slot,
      tags: tagText.split(/[,，、\s]+/).map((t) => t.trim()).filter(Boolean),
      servings: Math.max(0.5, Number(draft.servings) || 1),
      prepMinutes: Math.max(0, Math.round(Number(draft.prepMinutes) || 0)),
      kcal: Math.max(0, Math.round(Number(draft.kcal) || 0)),
      protein: Math.max(0, Math.round(Number(draft.protein) || 0)),
      carb: Math.max(0, Math.round(Number(draft.carb) || 0)),
      fat: Math.max(0, Math.round(Number(draft.fat) || 0)),
      ingredients: draft.ingredients.filter((i) => i.name.trim()),
      steps: stepsText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      sourceUrl: draft.sourceUrl,
      sourcePlatform: draft.sourcePlatform,
      notes: draft.notes,
    });
    if (ok) onClose();
  }

  return (
    <Modal title="导入食谱" onClose={onClose}>
      <div className="stack">
        <div className="chips catalog-tabs">
          {['截图导入','文字导入','链接导入','手动创建'].map(label=><button key={label} disabled={parsing} type="button" className={label===mode?'btn small':'btn-ghost small'} onClick={()=>{if(mode!==label)switchMode(label);}}>{label}</button>)}
        </div>
        {mode!=='手动创建'&&<>
        <div className="form-grid">
          {mode==='链接导入'&&
          <Field label="粘贴链接或 App 分享口令" wide>
            <textarea
              rows={3}
              data-testid="recipe-import-input"
              value={urlOrText}
              onChange={(e) => setUrlOrText(e.target.value)}
              placeholder="粘贴允许读取的公开链接或分享口令"
            />
          </Field>}
          {mode!=='链接导入'&&<Field label={mode==='截图导入'?'补充说明（可选）':'粘贴菜名、配料和做法'} wide>
            <textarea
              rows={2}
              value={extraText}
              onChange={(e) => setExtraText(e.target.value)}
              placeholder="例如复制的配料表与做法步骤"
            />
          </Field>}
          {mode==='截图导入'&&<Field label={`附带菜谱截图（最多 4 张，已选 ${images.length}/4）`} wide>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <input
                type="file"
                accept="image/*"
                multiple
                disabled={images.length >= 4}
                onChange={(e) => {
                  void onPickImages(e.target.files);
                  e.target.value = '';
                }}
              />
              {images.length > 0 && (
                <div className="chips">
                  {images.map((src, idx) => (
                    <div key={idx} style={{ position: 'relative' }}>
                      <img className="recipe-import-thumb" src={src} alt={`截图 ${idx + 1}`} />
                      <button
                        type="button"
                        className="btn-text small"
                        onClick={() => setImages((current) => current.filter((_, i) => i !== idx))}
                      >
                        移除
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Field>}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button
            type="button"
            className="btn"
            data-testid="recipe-import-parse"
            disabled={parsing || (mode==='链接导入'?!urlOrText.trim():mode==='截图导入'?!images.length:!extraText.trim())}
            onClick={() => void runPreview()}
          >
            {parsing ? '解析中…' : (draft ? '重新解析' : '解析生成草稿')}
          </button>
        </div>

        {!draft&&statusMessage&&<p role="alert">{statusMessage}</p>}
        </>}
        {draft && (
          <form onSubmit={(e) => { e.preventDefault(); void saveDraft(); }} style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
            {mode!=='手动创建'&&<div className="photo-status-banner"  style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
                <span className={`meal-badge ${fetchStatus === 'blocked' || fetchStatus === 'partial' ? 'unknown' : 'success'}`}>
                  {PLATFORM_NAMES[draft.sourcePlatform] ?? draft.sourcePlatform} · {fetchStatus === 'ok' ? '已解析草稿' : fetchStatus === 'blocked' ? '受限降级' : '部分解析'}
                </span>
                {draft.sourceUrl && (
                  <a href={draft.sourceUrl} target="_blank" rel="noreferrer" className="btn-text small">
                    原链接 ↗
                  </a>
                )}
              </div>
              <p className="muted" style={{ margin: 0 }}>{statusMessage}</p>
            </div>}

            <div className="form-grid">
              <Field label="菜名" wide>
                <input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="请输入菜名" />
              </Field>
              <Field label="餐次">
                <Select label="餐次" value={draft.slot} onValueChange={value => setDraft({ ...draft, slot: value as MealSlot })}
                  options={MEAL_SLOTS.map(value => ({ value, label: value }))} />
              </Field>
              <Field label="基准份数">
                <input type="number" min={0.5} step={0.5} value={draft.servings} onChange={(e) => setDraft({ ...draft, servings: Number(e.target.value) })} />
              </Field>
              <Field label="耗时（分钟）">
                <input type="number" min={0} value={draft.prepMinutes} onChange={(e) => setDraft({ ...draft, prepMinutes: Number(e.target.value) })} />
              </Field>
              <Field label="标签">
                <input value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="家常 快手" />
              </Field>
              <button type="button" className="btn-ghost small" onClick={()=>setDraft({...draft,...estimateIngredients(draft.ingredients)})}>按食材估算整道菜营养</button>
              <Field label="热量 (kcal)">
                <input type="number" min={0} value={draft.kcal} onChange={(e) => setDraft({ ...draft, kcal: Number(e.target.value) })} />
              </Field>
              <Field label="蛋白质 (g)">
                <input type="number" min={0} value={draft.protein} onChange={(e) => setDraft({ ...draft, protein: Number(e.target.value) })} />
              </Field>
              <Field label="碳水 (g)">
                <input type="number" min={0} value={draft.carb} onChange={(e) => setDraft({ ...draft, carb: Number(e.target.value) })} />
              </Field>
              <Field label="脂肪 (g)">
                <input type="number" min={0} value={draft.fat} onChange={(e) => setDraft({ ...draft, fat: Number(e.target.value) })} />
              </Field>
            </div>

            <div style={{ marginTop: 10 }}>
              <div className="diet-section-head">
                <strong style={{ fontSize: 13 }}>食材草稿（可编辑增删）</strong>
                <button
                  type="button"
                  className="btn-text small"
                  onClick={() => setDraft({ ...draft, ingredients: [...draft.ingredients, { name: '', quantity: null, unit: '', note: '' }] })}
                >
                  + 加食材
                </button>
              </div>
              <div className="dish-rows">
                {draft.ingredients.map((ing, idx) => (
                  <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.7fr 0.7fr 1fr auto', gap: 6, alignItems: 'center' }} key={idx}>
                    <input placeholder="食材名" value={ing.name} onChange={(e) => updateIngredient(idx, { name: e.target.value })} />
                    <input
                      type="number"
                      min={0}
                      step="any"
                      placeholder="数量"
                      value={ing.quantity ?? ''}
                      onChange={(e) => updateIngredient(idx, { quantity: e.target.value === '' ? null : Number(e.target.value) })}
                    />
                    <input placeholder="单位" value={ing.unit} onChange={(e) => updateIngredient(idx, { unit: e.target.value })} />
                    <input placeholder="备注" value={ing.note ?? ''} onChange={(e) => updateIngredient(idx, { note: e.target.value })} />
                    <button
                      type="button"
                      className="btn-text small"
                      onClick={() => setDraft({ ...draft, ingredients: draft.ingredients.filter((_, i) => i !== idx) })}
                    >
                      删
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="form-grid" style={{ marginTop: 8 }}>
              <Field label="做法步骤（每行一步）" wide>
                <textarea rows={4} value={stepsText} onChange={(e) => setStepsText(e.target.value)} />
              </Field>
              <Field label="备注" wide>
                <input value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
              </Field>
            </div>

            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
              <button type="submit" disabled={parsing||store.saving} className="btn" data-testid="save-imported-recipe">确认保存到我的食谱</button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
