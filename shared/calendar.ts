// Callers supply only the two record collections owned by their calendar.
export function monthCounts(month: string, plans: readonly { date: string }[], records: readonly { date: string }[]) {
  const days = new Map<string, { plans: number; records: number }>();
  for (const kind of ['plans', 'records'] as const) {
    for (const { date } of kind === 'plans' ? plans : records) {
      if (!date.startsWith(month + '-')) continue;
      const counts = days.get(date) ?? { plans: 0, records: 0 };
      counts[kind]++;
      days.set(date, counts);
    }
  }
  return days;
}
