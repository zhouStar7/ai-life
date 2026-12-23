import { format } from 'date-fns';
import { DayPicker } from 'react-day-picker';
import { zhCN } from 'date-fns/locale';
import { toDate } from './utils';
import { localDate } from '../../localDate';

export type CalendarProps = {
  value: string;
  onValueChange: (value: string) => void;
  min?: string;
  max?: string;
};

export function Calendar({ value, onValueChange, min, max }: CalendarProps) {
  const selected = toDate(value);
  const start = toDate(min);
  const end = toDate(max);
  return (
    <DayPicker
      mode="single"
      required
      autoFocus
      locale={zhCN}
      selected={selected}
      defaultMonth={selected ?? start}
      startMonth={start}
      endMonth={end}
      disabled={[...(start ? [{ before: start }] : []), ...(end ? [{ after: end }] : [])]}
      onSelect={(day) => onValueChange(localDate(day))}
      labels={{
        labelPrevious: () => '上个月',
        labelNext: () => '下个月',
        labelDayButton: (day, flags) => [flags.today && '今天', format(day, 'PPPP', { locale: zhCN }), flags.selected && '已选中'].filter(Boolean).join('，'),
      }}
    />
  );
}
