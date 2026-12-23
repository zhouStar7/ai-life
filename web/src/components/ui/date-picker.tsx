import { toDate } from './utils';
import { useRef, useState } from 'react';
import { format } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { Calendar, type CalendarProps } from './calendar';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

type DatePickerProps = CalendarProps & { label: string; disabled?: boolean; required?: boolean };

export function DatePicker({ label, disabled, required, ...props }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const date = toDate(props.value);
  const text = date ? format(date, 'yyyy年M月d日', { locale: zhCN }) : '选择日期';
  function choose(value: string) {
    props.onValueChange(value);
    setOpen(false);
  }

  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <PopoverTrigger ref={trigger} type="button" disabled={disabled} aria-label={label + ' ' + text}
        role="combobox" aria-required={required} className="app-select-trigger">
        {text}
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M7 3v4m10-4v4M3 10h18" />
        </svg>
      </PopoverTrigger>
      <input type="date" hidden aria-hidden="true" tabIndex={-1} disabled={disabled} required={required}
        value={props.value} min={props.min} max={props.max} onChange={() => {}}
        onInvalid={(event) => { event.preventDefault(); trigger.current?.focus(); setOpen(true); }} />
      <PopoverContent aria-label={label} onOpenAutoFocus={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key === 'Tab') event.stopPropagation();
        }}>
        <Calendar {...props} onValueChange={choose} />
        {!required && <button type="button" onClick={() => choose('')}>清空</button>}
      </PopoverContent>
    </Popover>
  );
}
