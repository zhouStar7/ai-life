const tags = ['衣', '食', '住', '行'] as const;
export type SpendTagKey = (typeof tags)[number];
export type SettlementGranularity = 'week' | 'month' | 'year';

export function isMonth(value: unknown): value is string {
  return typeof value === 'string' && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function defaultSpendingMonth(today: string, demo: boolean) {
  return demo ? '2026-09' : today.slice(0, 7);
}

export function spendingSummary<T extends { date: string; tag: string }>(rows: readonly T[], month: string, cents: (row: T) => bigint) {
  const [year, number] = month.split('-').map(Number);
  const end = year * 12 + number - 1;
  const totals = new Map<string, bigint>();
  for (let index = end - 5; index <= end; index++) {
    const y = String(Math.floor(index / 12)).padStart(4, '0');
    const m = String(index % 12 + 1).padStart(2, '0');
    totals.set(`${y}-${m}`, 0n);
  }
  const categories = { 衣: 0n, 食: 0n, 住: 0n, 行: 0n };
  for (const row of rows) {
    const key = row.date.slice(0, 7);
    const running = totals.get(key);
    if (running === undefined) continue;
    const amount = cents(row);
    totals.set(key, running + amount);
    if (key === month && Object.hasOwn(categories, row.tag)) categories[row.tag as keyof typeof categories] += amount;
  }
  const trend = Array.from(totals, ([month, cents]) => ({ month, label: `${Number(month.slice(5))}月`, amount: Number(cents) / 100 }));
  const byTag = { 衣: 0, 食: 0, 住: 0, 行: 0 };
  for (const tag of tags) byTag[tag] = Number(categories[tag]) / 100;
  return { month, monthTotal: trend[5].amount, byTag, trend };
}

function parseYmd(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatYmdUtc(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysUtc(ymd: string, delta: number): string {
  const d = parseYmd(ymd);
  d.setUTCDate(d.getUTCDate() + delta);
  return formatYmdUtc(d);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export interface WeekRangeInfo {
  start: string;
  end: string;
  prevStart: string;
  prevEnd: string;
  label: string;
  dates: string[];
}

export function weekRange(anchorDate: string): WeekRangeInfo {
  const d = parseYmd(anchorDate);
  // JS getUTCDay(): 0 = Sun, 1 = Mon, ... 6 = Sat. Offset from Monday:
  const offsetFromMon = (d.getUTCDay() + 6) % 7;
  const start = addDaysUtc(anchorDate, -offsetFromMon);
  const end = addDaysUtc(start, 6);
  const prevStart = addDaysUtc(start, -7);
  const prevEnd = addDaysUtc(start, -1);
  const dates = Array.from({ length: 7 }, (_, i) => addDaysUtc(start, i));
  return {
    start,
    end,
    prevStart,
    prevEnd,
    label: `${start} ~ ${end}`,
    dates,
  };
}

export function shiftWeek(anchorDate: string, deltaWeeks: number): string {
  return addDaysUtc(anchorDate, deltaWeeks * 7);
}

export function shiftYear(anchorDate: string, deltaYears: number): string {
  const [y, m, d] = anchorDate.split('-').map(Number);
  const nextYear = Math.max(1970, Math.min(9999, y + deltaYears));
  const clampedDay = Math.min(d, daysInMonth(nextYear, m));
  return `${String(nextYear).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export interface SettlementBucket {
  key: string;
  label: string;
  amount: number;
  current?: boolean;
}

export interface SettlementSubCategory {
  name: string;
  amount: number;
  count: number;
}

export interface SettlementMerchant {
  merchant: string;
  amount: number;
  count: number;
}

export interface SpendingSettlementResult {
  granularity: SettlementGranularity;
  anchorDate: string;
  tag: SpendTagKey | null;
  range: {
    start: string;
    end: string;
    prevStart: string;
    prevEnd: string;
    label: string;
  };
  total: number;
  prevTotal: number;
  changePercent: number | null;
  average: number;
  averageLabel: string;
  buckets: SettlementBucket[];
  byTag: Record<SpendTagKey, number>;
  bySubCategory: SettlementSubCategory[];
  topMerchants: SettlementMerchant[];
  peakBucket: SettlementBucket | null;
}

const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

export function settlementFetchWindow(granularity: SettlementGranularity, anchorDate: string): { from: string; to: string } {
  if (granularity === 'week') {
    const w = weekRange(anchorDate);
    return { from: w.prevStart, to: w.end };
  }
  if (granularity === 'month') {
    const month = anchorDate.slice(0, 7);
    const first = spendingSummary([], month, () => 0n).trend[0].month;
    return { from: `${first}-01`, to: `${month}-31` };
  }
  const year = Number(anchorDate.slice(0, 4));
  return { from: `${String(year - 1).padStart(4, '0')}-01-01`, to: `${String(year).padStart(4, '0')}-12-31` };
}

export function spendingSettlement<
  T extends { date: string; tag: string; subCategory?: string; merchant?: string },
>(
  rows: readonly T[],
  options: { granularity: SettlementGranularity; anchorDate: string; tag?: SpendTagKey | null },
  cents: (row: T) => bigint,
): SpendingSettlementResult {
  const { granularity, anchorDate } = options;
  const focusTag = options.tag ?? null;

  let start = '';
  let end = '';
  let prevStart = '';
  let prevEnd = '';
  let label = '';
  let bucketMap = new Map<string, { label: string; cents: bigint; current?: boolean }>();
  let averageDivisor = 7;
  let averageLabel = '日均支出';

  if (granularity === 'week') {
    const w = weekRange(anchorDate);
    start = w.start;
    end = w.end;
    prevStart = w.prevStart;
    prevEnd = w.prevEnd;
    label = w.label;
    averageDivisor = 7;
    averageLabel = '本周日均';
    w.dates.forEach((d, idx) => {
      bucketMap.set(d, { label: `${WEEKDAY_LABELS[idx]} ${d.slice(8)}`, cents: 0n, current: d === anchorDate });
    });
  } else if (granularity === 'month') {
    const month = anchorDate.slice(0, 7);
    const [y, m] = month.split('-').map(Number);
    const lastDay = String(daysInMonth(y, m)).padStart(2, '0');
    start = `${month}-01`;
    end = `${month}-${lastDay}`;
    const prevIdx = y * 12 + (m - 1) - 1;
    const py = Math.floor(prevIdx / 12);
    const pm = (prevIdx % 12) + 1;
    const prevMonth = `${String(py).padStart(4, '0')}-${String(pm).padStart(2, '0')}`;
    prevStart = `${prevMonth}-01`;
    prevEnd = `${prevMonth}-${String(daysInMonth(py, pm)).padStart(2, '0')}`;
    label = `${y}年${m}月`;
    averageDivisor = daysInMonth(y, m);
    averageLabel = '本月日均';

    const endIdx = y * 12 + m - 1;
    for (let idx = endIdx - 5; idx <= endIdx; idx++) {
      const by = String(Math.floor(idx / 12)).padStart(4, '0');
      const bm = String((idx % 12) + 1).padStart(2, '0');
      const key = `${by}-${bm}`;
      bucketMap.set(key, { label: `${Number(bm)}月`, cents: 0n, current: key === month });
    }
  } else {
    const year = Number(anchorDate.slice(0, 4));
    const yStr = String(year).padStart(4, '0');
    const prevYearStr = String(year - 1).padStart(4, '0');
    start = `${yStr}-01-01`;
    end = `${yStr}-12-31`;
    prevStart = `${prevYearStr}-01-01`;
    prevEnd = `${prevYearStr}-12-31`;
    label = `${year}年`;
    averageDivisor = 12;
    averageLabel = '全年每月均支出';
    for (let m = 1; m <= 12; m++) {
      const key = `${yStr}-${String(m).padStart(2, '0')}`;
      bucketMap.set(key, { label: `${m}月`, cents: 0n, current: key === anchorDate.slice(0, 7) });
    }
  }

  const allTagCents: Record<SpendTagKey, bigint> = { 衣: 0n, 食: 0n, 住: 0n, 行: 0n };
  const subCatMap = new Map<string, { cents: bigint; count: number }>();
  const merchantMap = new Map<string, { cents: bigint; count: number }>();
  let totalCents = 0n;
  let prevTotalCents = 0n;

  for (const row of rows) {
    const amount = cents(row);
    const inCurrent = row.date >= start && row.date <= end;
    const inPrev = row.date >= prevStart && row.date <= prevEnd;

    if (inCurrent && Object.hasOwn(allTagCents, row.tag)) {
      allTagCents[row.tag as SpendTagKey] += amount;
    }

    if (focusTag && row.tag !== focusTag) continue;

    if (inCurrent) {
      totalCents += amount;
      const sub = row.subCategory?.trim();
      if (sub) {
        const entry = subCatMap.get(sub) ?? { cents: 0n, count: 0 };
        entry.cents += amount;
        entry.count += 1;
        subCatMap.set(sub, entry);
      }
      const merchant = row.merchant?.trim();
      if (merchant) {
        const entry = merchantMap.get(merchant) ?? { cents: 0n, count: 0 };
        entry.cents += amount;
        entry.count += 1;
        merchantMap.set(merchant, entry);
      }
    }
    if (inPrev) {
      prevTotalCents += amount;
    }

    const bucketKey = granularity === 'week' ? row.date : row.date.slice(0, 7);
    const bucket = bucketMap.get(bucketKey);
    if (bucket) bucket.cents += amount;
  }

  const total = Number(totalCents) / 100;
  const prevTotal = Number(prevTotalCents) / 100;
  const changePercent = prevTotalCents > 0n
    ? Math.round((Number(totalCents - prevTotalCents) / Number(prevTotalCents)) * 100)
    : null;
  const average = Math.round((Number(totalCents) / averageDivisor)) / 100;

  const buckets: SettlementBucket[] = Array.from(bucketMap, ([key, v]) => ({
    key,
    label: v.label,
    amount: Number(v.cents) / 100,
    ...(v.current ? { current: true } : {}),
  }));

  const byTag: Record<SpendTagKey, number> = { 衣: 0, 食: 0, 住: 0, 行: 0 };
  for (const t of tags) byTag[t] = Number(allTagCents[t]) / 100;

  const bySubCategory: SettlementSubCategory[] = Array.from(subCatMap, ([name, v]) => ({
    name,
    amount: Number(v.cents) / 100,
    count: v.count,
  })).sort((a, b) => b.amount - a.amount);

  const topMerchants: SettlementMerchant[] = Array.from(merchantMap, ([merchant, v]) => ({
    merchant,
    amount: Number(v.cents) / 100,
    count: v.count,
  })).sort((a, b) => b.amount - a.amount).slice(0, 5);

  const nonZeroBuckets = buckets.filter((b) => b.amount > 0);
  const peakBucket = nonZeroBuckets.length > 0
    ? nonZeroBuckets.reduce((best, item) => (item.amount > best.amount ? item : best))
    : null;

  return {
    granularity,
    anchorDate,
    tag: focusTag,
    range: { start, end, prevStart, prevEnd, label },
    total,
    prevTotal,
    changePercent,
    average,
    averageLabel,
    buckets,
    byTag,
    bySubCategory,
    topMerchants,
    peakBucket,
  };
}
