import * as SelectPrimitive from '@radix-ui/react-select';
import './select.css';

type SelectOption = { value: string; label: string; disabled?: boolean };

type SelectProps = {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  disabled?: boolean;
};

/** A themed, keyboard-accessible select for single, non-empty values. */
export function Select({ label, value, onValueChange, options, disabled }: SelectProps) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger className="app-select-trigger" aria-label={label}>
        <SelectPrimitive.Value />
        <SelectPrimitive.Icon aria-hidden="true" className="app-select-icon">⌄</SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content className="app-select-content" position="popper" sideOffset={4}>
          <SelectPrimitive.Viewport className="app-select-viewport">
            {options.map((option) => (
              <SelectPrimitive.Item className="app-select-item" key={option.value} value={option.value} disabled={option.disabled}>
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="app-select-indicator" aria-hidden="true">✓</SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
