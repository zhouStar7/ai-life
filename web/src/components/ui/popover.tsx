import * as Primitive from '@radix-ui/react-popover';
import type { ComponentProps } from 'react';
import { cn } from './utils';
import './controls.css';

export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;

export function PopoverContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        sideOffset={6}
        collisionPadding={8}
        onEscapeKeyDown={(event) => event.stopPropagation()}
        className={cn('life-popover tw:bg-popover tw:text-popover-foreground tw:rounded-box', className)}
        {...props}
      />
    </Primitive.Portal>
  );
}
