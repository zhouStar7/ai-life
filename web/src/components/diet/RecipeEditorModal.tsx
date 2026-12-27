import { Select } from '../ui/select';
import { useState } from 'react';
import { useStore } from '../../store';
import { dietPhotoFromFile } from '../../dietPhotos';
import { MEAL_SLOTS, type MealSlot, type Recipe, type RecipeIngredient } from '../../types';
import { Field, Modal } from '../ui';

export function RecipeEditorModal({
  initial,
  onClose,
}: {
  initial?: Recipe | Partial<Omit<Recipe, 'id'>>;
  onClose: () => void;
}) {
  const store = useStore();
  const editing = initial && 'id' in initial ? initial : null;
  const [name, setName] = useState(initial?.name ?? '');
  const [slot, setSlot] = useState<MealSlot>(initial?.slot ?? '晚餐');
  const [tagText, setTagText] = useState((initial?.tags ?? []).join(' '));
  const [servings, setServings] = useState(initial?.servings ?? 2);
  const [prepMinutes, setPrepMinutes] = useState(initial?.prepMinutes ?? 20);
  const [kcal, setKcal] = useState(initial?.kcal ?? 400);
  const [protein, setProtein] = useState(initial?.protein ?? 25);
  const [carb, setCarb] = useState(initial?.carb ?? 40);
  const [fat, setFat] = useState(initial?.fat ?? 12);
  const [sourceUrl, setSourceUrl] = useState(initial?.sourceUrl ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [cover, setCover] = useState<string | undefined>(undefined);
  const [previewCover, setPreviewCover] = useState(initial?.cover ?? '');
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>(
    initial?.ingredients && initial.ingredients.length > 0
      ? initial.ingredients
      : [{ name: '', quantity: null, unit: '', note: '' }],
  );
  const [stepsText, setStepsText] = useState((initial?.steps ?? []).join('\n'));

  async function onPickCover(file: File | undefined) {
    if (!file) return;
    const dataUrl = await dietPhotoFromFile(file, 720, 0.76);
    setCover(dataUrl);
    setPreviewCover(dataUrl);
  }

  function updateIng(index: number, patch: Partial<RecipeIngredient>) {
    setIngredients((current) => current.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  }

  async function save() {
    if (!name.trim()) return;
    const cleanTags = tagText.split(/[,，、\s]+/).map((t) => t.trim()).filter(Boolean);
    const cleanIngredients = ingredients
      .map((row) => ({
        ...row,
        name: row.name.trim(),
        unit: row.unit.trim(),
        note: row.note?.trim() || undefined,
      }))
      .filter((row) => row.name);
    const cleanSteps = stepsText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

    const payload: Omit<Recipe, 'id'> = {
      name: name.trim(),
      slot,
      tags: cleanTags,
      servings: Math.max(0.5, Number(servings) || 1),
      prepMinutes: Math.max(0, Math.round(Number(prepMinutes) || 0)),
      kcal: Math.max(0, Math.round(Number(kcal) || 0)),
      protein: Math.max(0, Math.round(Number(protein) || 0)),
      carb: Math.max(0, Math.round(Number(carb) || 0)),
      fat: Math.max(0, Math.round(Number(fat) || 0)),
      ingredients: cleanIngredients,
      steps: cleanSteps,
      sourceUrl: sourceUrl.trim(),
      sourcePlatform: initial?.sourcePlatform ?? 'manual',
      notes: notes.trim(),
      ...(cover !== undefined ? { cover } : {}),
    };

    const ok = editing
      ? await store.updateRecipe(editing.id, payload)
      : await store.addRecipe(payload);
    if (ok) onClose();
  }

  return (
    <Modal title={editing ? '编辑菜谱' : '新建菜谱'} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="form-grid">
          <Field label="菜谱名称" wide>
            <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：番茄炒蛋" />
          </Field>
          <Field label="适合餐次">
            <Select label="适合餐次" value={slot} onValueChange={value => setSlot(value as MealSlot)}
              options={MEAL_SLOTS.map(value => ({ value, label: value }))} />
          </Field>
          <Field label="基准份数">
            <input type="number" min={0.5} step={0.5} value={servings} onChange={(e) => setServings(Number(e.target.value))} />
          </Field>
          <Field label="预计耗时（分钟）">
            <input type="number" min={0} value={prepMinutes} onChange={(e) => setPrepMinutes(Number(e.target.value))} />
          </Field>
          <Field label="标签（空格分隔）">
            <input value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="家常 快手 减脂" />
          </Field>
          <Field label="整道热量 (kcal)">
            <input type="number" min={0} value={kcal} onChange={(e) => setKcal(Number(e.target.value))} />
          </Field>
          <Field label="蛋白质 (g)">
            <input type="number" min={0} value={protein} onChange={(e) => setProtein(Number(e.target.value))} />
          </Field>
          <Field label="碳水 (g)">
            <input type="number" min={0} value={carb} onChange={(e) => setCarb(Number(e.target.value))} />
          </Field>
          <Field label="脂肪 (g)">
            <input type="number" min={0} value={fat} onChange={(e) => setFat(Number(e.target.value))} />
          </Field>
          <Field label="原链接（可选）" wide>
            <input value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://..." />
          </Field>
          <Field label="封面图（可选）" wide>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {previewCover ? <img className="recipe-cover-thumb" src={previewCover} alt="封面预览" /> : null}
              <input type="file" accept="image/*" onChange={(e) => void onPickCover(e.target.files?.[0])} />
              {previewCover && (
                <button type="button" className="btn-text small" onClick={() => { setCover(''); setPreviewCover(''); }}>移除封面</button>
              )}
            </div>
          </Field>
        </div>

        <div style={{ marginTop: 12 }}>
          <div className="diet-section-head">
            <strong style={{ fontSize: 13 }}>所需食材（用于自动生成买菜清单）</strong>
            <button type="button" className="btn-text small" onClick={() => setIngredients((c) => [...c, { name: '', quantity: null, unit: '', note: '' }])}>
              + 加一行食材
            </button>
          </div>
          <div className="dish-rows">
            {ingredients.map((row, idx) => (
              <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 0.7fr 0.7fr 1fr auto', gap: 6, alignItems: 'center' }} key={idx}>
                <input placeholder="食材名（如番茄）" value={row.name} onChange={(e) => updateIng(idx, { name: e.target.value })} />
                <input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="数量"
                  value={row.quantity ?? ''}
                  onChange={(e) => updateIng(idx, { quantity: e.target.value === '' ? null : Number(e.target.value) })}
                />
                <input placeholder="单位(g/个)" value={row.unit} onChange={(e) => updateIng(idx, { unit: e.target.value })} />
                <input placeholder="备注(少许/切块)" value={row.note ?? ''} onChange={(e) => updateIng(idx, { note: e.target.value })} />
                <button type="button" className="btn-text small" onClick={() => setIngredients((c) => c.filter((_, i) => i !== idx))}>删</button>
              </div>
            ))}
          </div>
        </div>

        <div className="form-grid" style={{ marginTop: 8 }}>
          <Field label="做法步骤（每行一步）" wide>
            <textarea rows={4} value={stepsText} onChange={(e) => setStepsText(e.target.value)} placeholder={'1. 番茄切块，鸡蛋打散\n2. 热油炒蛋盛出再炒番茄'} />
          </Field>
          <Field label="备注" wide>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="口味、火候或替代建议" />
          </Field>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn">保存菜谱</button>
        </div>
      </form>
    </Modal>
  );
}
