import { Select } from '../ui/select';
import { DatePicker } from '../ui/date-picker';
import { useModules } from '../../modules';
import { useEffect, useMemo, useState } from 'react';
import { FOOD_SUBCATEGORIES } from '../../../../shared/diet';
import { useStore } from '../../store';
import { MEAL_SLOTS, type MealAccuracy, type MealFoodItem, type MealSlot } from '../../types';
import { Field, Modal } from '../ui';

const SCALES = [0.5, 0.75, 1, 1.5, 2] as const;

function defaultSlotNow(): MealSlot {
  const hour = new Date().getHours();
  if (hour < 10) return '早餐';
  if (hour < 15) return '午餐';
  if (hour < 21) return '晚餐';
  return '加餐';
}

function nowTimeString(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function PhotoMealModal({
  photoDataUrl,
  selectedDate,
  onSaved,
  onClose,
}: {
  photoDataUrl: string;
  selectedDate: string;
  onSaved: (date: string) => void;
  onClose: () => void;
}) {
  const m = useModules();
  const store = useStore();
  const [recognizing, setRecognizing] = useState(true);
  const [statusKind, setStatusKind] = useState<'loading' | 'ok' | 'degraded'>('loading');
  const [statusMessage, setStatusMessage] = useState('正在识别照片中的食物并估算大致热量…');
  const [name, setName] = useState('');
  const [slot, setSlot] = useState<MealSlot>(defaultSlotNow);
  const [date, setDate] = useState(selectedDate);
  const [time, setTime] = useState(nowTimeString);
  const [items, setItems] = useState<MealFoodItem[]>([]);
  const [manualKcal, setManualKcal] = useState(0);
  const [manualProtein, setManualProtein] = useState(0);
  const [manualCarb, setManualCarb] = useState(0);
  const [manualFat, setManualFat] = useState(0);
  const [scale, setScale] = useState(1);
  const [accuracy, setAccuracy] = useState<MealAccuracy>('estimated');
  const [note, setNote] = useState('');
  const [hintInput, setHintInput] = useState('');
  const [logExpense, setLogExpense] = useState(false);
  const [expAmount, setExpAmount] = useState('');
  const [expMerchant, setExpMerchant] = useState('');
  const [expSubCategory, setExpSubCategory] = useState<string>('外卖');

  async function runRecognition(extraNote?: string) {
    setRecognizing(true);
    setStatusKind('loading');
    setStatusMessage('正在识别照片中的食物并估算大致热量…');
    const result = await store.recognizeMealPhoto(photoDataUrl, extraNote);
    setRecognizing(false);
    if (result.status === 'ok') {
      setStatusKind('ok');
      setStatusMessage(result.draft.note || 'AI 拍照估算完成，可调整各菜品份量或倍率后保存。');
      setName(result.draft.name);
      setSlot(result.draft.slot);
      setTime(result.draft.time || nowTimeString());
      setItems(result.draft.items);
      setManualKcal(result.draft.kcal);
      setManualProtein(result.draft.protein);
      setManualCarb(result.draft.carb);
      setManualFat(result.draft.fat);
      setScale(1);
      setAccuracy('estimated');
      setNote(result.draft.note);
    } else {
      setStatusKind('degraded');
      setStatusMessage(result.message);
      setAccuracy('unknown');
      if (!name) setName(`${defaultSlotNow()}照片记录`);
    }
  }

  useEffect(() => {
    void runRecognition();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoDataUrl]);

  const totals = useMemo(() => {
    const base = items.length > 0
      ? items.reduce(
          (sum, item) => ({
            kcal: sum.kcal + (Number(item.kcal) || 0),
            protein: sum.protein + (Number(item.protein) || 0),
            carb: sum.carb + (Number(item.carb) || 0),
            fat: sum.fat + (Number(item.fat) || 0),
          }),
          { kcal: 0, protein: 0, carb: 0, fat: 0 },
        )
      : { kcal: manualKcal, protein: manualProtein, carb: manualCarb, fat: manualFat };
    return {
      kcal: Math.max(0, Math.round(base.kcal * scale)),
      protein: Math.max(0, Math.round(base.protein * scale)),
      carb: Math.max(0, Math.round(base.carb * scale)),
      fat: Math.max(0, Math.round(base.fat * scale)),
    };
  }, [items, manualKcal, manualProtein, manualCarb, manualFat, scale]);

  function updateItem(index: number, patch: Partial<MealFoodItem>) {
    setItems((current) => current.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
    if (accuracy === 'unknown') setAccuracy('estimated');
  }

  function addItemRow() {
    setItems((current) => [...current, { name: '', portion: '1份', kcal: 0, protein: 0, carb: 0, fat: 0 }]);
  }

  function removeItemRow(index: number) {
    setItems((current) => current.filter((_, idx) => idx !== index));
  }

  async function save() {
    const cleanName = name.trim() || items.map((i) => i.name.trim()).filter(Boolean).slice(0, 3).join(' + ');
    if (!cleanName) return;
    const cleanItems = items
      .map((item) => ({
        ...item,
        name: item.name.trim(),
        portion: item.portion.trim() || '1份',
        kcal: Math.max(0, Math.round((Number(item.kcal) || 0) * scale)),
        protein: Math.max(0, Math.round((Number(item.protein) || 0) * scale)),
        carb: Math.max(0, Math.round((Number(item.carb) || 0) * scale)),
        fat: Math.max(0, Math.round((Number(item.fat) || 0) * scale)),
      }))
      .filter((item) => item.name);

    const effectiveAccuracy: MealAccuracy = accuracy === 'unknown' && totals.kcal > 0 ? 'estimated' : accuracy;
    const parsedAmount = Number(expAmount);
    const expense = m.spending && logExpense && Number.isFinite(parsedAmount) && parsedAmount > 0
      ? {
          amount: parsedAmount,
          merchant: expMerchant.trim() || cleanName,
          subCategory: expSubCategory,
          note: `拍照记餐：${cleanName}`,
        }
      : undefined;
    const saved = await store.addMeal({
      name: cleanName,
      slot,
      date: date || selectedDate,
      time: time || nowTimeString(),
      kcal: totals.kcal,
      protein: totals.protein,
      carb: totals.carb,
      fat: totals.fat,
      photo: photoDataUrl,
      items: cleanItems,
      accuracy: effectiveAccuracy,
      source: 'photo',
      servings: scale,
      note: note.trim(),
      ...(expense ? { expense } : {}),
    });
    if (saved) {
      onSaved(date || selectedDate);
      onClose();
    }
  }

  return (
    <Modal title="拍照记一餐" onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="photo-preview-box">
          <img className="photo-preview-img" src={photoDataUrl} alt="餐食照片预览" />
          <div className="photo-status-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
              <span className={`meal-badge ${statusKind === 'degraded' ? 'unknown' : ''}`}>
                {statusKind === 'loading' ? '识别中' : statusKind === 'ok' ? 'AI 拍照估算' : '待估算 / 手动模式'}
              </span>
              <strong>
                {accuracy === 'unknown' && totals.kcal === 0
                  ? '热量待估算'
                  : `约 ${totals.kcal} kcal · 蛋白 ${totals.protein}g · 碳水 ${totals.carb}g · 脂肪 ${totals.fat}g`}
              </strong>
            </div>
            <p className="muted" style={{ margin: 0 }}>{statusMessage}</p>
            {!recognizing && (
              <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                <input
                  className="select"
                  style={{ flex: 1, minWidth: 140 }}
                  placeholder="补充说明后重估（如：只要半碗饭）"
                  value={hintInput}
                  onChange={(event) => setHintInput(event.target.value)}
                />
                <button type="button" className="btn-ghost small" onClick={() => void runRecognition(hintInput)}>
                  重新识别
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="form-grid">
          <Field label="整餐名称" wide>
            <input
              data-testid="photo-meal-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：番茄炒蛋配米饭"
              required
            />
          </Field>
          <Field label="餐次">
            <Select label="餐次" value={slot} onValueChange={value => setSlot(value as MealSlot)}
              options={MEAL_SLOTS.map(value => ({ value, label: value }))} />
          </Field>
          <Field label="日期">
            <DatePicker label="日期" value={date} onValueChange={setDate} />
          </Field>
          <Field label="时间">
            <input value={time} onChange={(event) => setTime(event.target.value)} />
          </Field>
          <Field label="实吃倍率">
            <div className="chips">
              {SCALES.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={scale === value ? 'btn small' : 'btn-ghost small'}
                  onClick={() => setScale(value)}
                >
                  {value}x
                </button>
              ))}
            </div>
          </Field>
        </div>

        <div style={{ marginTop: 12 }}>
          <div className="diet-section-head">
            <strong style={{ fontSize: 13 }}>食物拆解明细（可增删单道菜）</strong>
            <button type="button" className="btn-text small" onClick={addItemRow}>+ 加一道菜</button>
          </div>
          {items.length > 0 ? (
            <div className="dish-rows">
              <div className="dish-row dish-header">
                <span>菜名</span><span>份量</span><span>热量</span><span>蛋白</span><span>碳水</span><span>脂肪</span><span />
              </div>
              {items.map((item, idx) => (
                <div className="dish-row" key={idx}>
                  <input placeholder="食物名" value={item.name} onChange={(e) => updateItem(idx, { name: e.target.value })} />
                  <input placeholder="份量" value={item.portion} onChange={(e) => updateItem(idx, { portion: e.target.value })} />
                  <input type="number" min={0} placeholder="kcal" value={item.kcal} onChange={(e) => updateItem(idx, { kcal: Number(e.target.value) || 0 })} />
                  <input type="number" min={0} placeholder="蛋白" value={item.protein} onChange={(e) => updateItem(idx, { protein: Number(e.target.value) || 0 })} />
                  <input type="number" min={0} placeholder="碳水" value={item.carb} onChange={(e) => updateItem(idx, { carb: Number(e.target.value) || 0 })} />
                  <input type="number" min={0} placeholder="脂肪" value={item.fat} onChange={(e) => updateItem(idx, { fat: Number(e.target.value) || 0 })} />
                  <button type="button" className="btn-text small" onClick={() => removeItemRow(idx)}>删</button>
                </div>
              ))}
            </div>
          ) : (
            <div className="form-grid" style={{ marginTop: 6 }}>
              <Field label="热量 (kcal)">
                <input
                  type="number"
                  min={0}
                  value={manualKcal}
                  onChange={(e) => {
                    const v = Number(e.target.value) || 0;
                    setManualKcal(v);
                    if (v > 0) setAccuracy('estimated');
                  }}
                />
              </Field>
              <Field label="蛋白质 (g)">
                <input type="number" min={0} value={manualProtein} onChange={(e) => setManualProtein(Number(e.target.value) || 0)} />
              </Field>
              <Field label="碳水 (g)">
                <input type="number" min={0} value={manualCarb} onChange={(e) => setManualCarb(Number(e.target.value) || 0)} />
              </Field>
              <Field label="脂肪 (g)">
                <input type="number" min={0} value={manualFat} onChange={(e) => setManualFat(Number(e.target.value) || 0)} />
              </Field>
            </div>
          )}
        </div>

        <div className="form-grid" style={{ marginTop: 8 }}>
          <Field label="备注（可选）" wide>
            <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="例如：估算含炒菜用油，仅供参考" />
          </Field>
        </div>

        {m.spending && <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 12, background: 'var(--bg-inner)' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
            <input type="checkbox" checked={logExpense} onChange={(e) => setLogExpense(e.target.checked)} />
            <strong>同时记一笔餐饮账（写入支出模块统一结算）</strong>
          </label>
          {logExpense && (
            <div className="form-grid" style={{ marginTop: 8 }}>
              <Field label="消费金额（元）">
                <input type="number" min="0.01" step="0.01" placeholder="如 35.5" value={expAmount} onChange={(e) => setExpAmount(e.target.value)} />
              </Field>
              <Field label="餐饮分类">
                <Select label="餐饮分类" value={expSubCategory} onValueChange={setExpSubCategory}
                  options={FOOD_SUBCATEGORIES.map(value => ({ value, label: value }))} />
              </Field>
              <Field label="商户 / 店名（默认用菜名）" wide>
                <input value={expMerchant} onChange={(e) => setExpMerchant(e.target.value)} placeholder={name || '例如：美团外卖 / 楼下小馆'} />
              </Field>
            </div>
          )}
        </div>}

        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn" data-testid="save-photo-meal" disabled={recognizing}>
            {accuracy === 'unknown' && totals.kcal === 0 ? '先保存照片（待估算）' : '确认记入已吃'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
