import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';

export type SegmentOption<T extends string> = {
  value: T;
  label: string;
  /** Second line, only in the `card` variant. */
  description?: ReactNode;
};

const itemClassName =
  'flex cursor-pointer items-center gap-2.5 rounded-lg border text-sm transition has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-data-disabled:cursor-not-allowed has-data-disabled:opacity-60';
const checkedClassName =
  'border-primary bg-accent font-medium text-accent-foreground';
const uncheckedClassName = 'border-input bg-card hover:bg-muted';

/**
 * Radio group drawn as buttons: `segment` is one row of equal buttons (2–4 short
 * choices: species, sex), `card` stacks on phones and shows a radio dot
 * (choices with a consequence: start now / later). One click instead of a dropdown.
 */
export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  variant = 'segment',
  disabled,
  className,
  ...aria
}: {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SegmentOption<T>[];
  variant?: 'segment' | 'card';
  disabled?: boolean;
  className?: string;
  id?: string;
  'aria-labelledby'?: string;
  'aria-label'?: string;
  'aria-describedby'?: string | undefined;
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      disabled={disabled ?? false}
      className={cn(
        variant === 'segment'
          ? 'flex gap-2'
          : 'grid gap-2 sm:auto-cols-fr sm:grid-flow-col',
        className,
      )}
      {...aria}
    >
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <label
            key={option.value}
            className={cn(
              itemClassName,
              checked ? checkedClassName : uncheckedClassName,
              variant === 'segment'
                ? 'h-10 min-w-0 flex-1 justify-center px-2 pointer-coarse:h-11'
                : 'items-start px-3.5 py-3',
            )}
          >
            <Radio.Root
              value={option.value}
              className={
                variant === 'segment'
                  ? 'sr-only'
                  : 'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-input bg-card outline-none data-checked:border-primary'
              }
            >
              {variant === 'card' && (
                <Radio.Indicator className="size-2 rounded-full bg-primary data-unchecked:hidden" />
              )}
            </Radio.Root>
            <span className="min-w-0">
              <span className="block truncate">{option.label}</span>
              {variant === 'card' && option.description && (
                <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                  {option.description}
                </span>
              )}
            </span>
          </label>
        );
      })}
    </RadioGroup>
  );
}
