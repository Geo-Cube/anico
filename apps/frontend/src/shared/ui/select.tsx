import { Select as BaseSelect } from '@base-ui/react/select';
import { Check, ChevronsUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { controlClassName } from './field';

/** One choice; `description` is a second, muted line inside the list. */
export type SelectOption<T extends string = string> = {
  value: T;
  label: string;
  description?: ReactNode;
  icon?: ReactNode;
};

/** Props shared by `Select` and `SearchSelect`; `''` stands for "nothing chosen". */
export type ChoiceProps<T extends string> = {
  id: string;
  value: T | '';
  onValueChange: (value: T | '') => void;
  options: readonly SelectOption<T>[];
  /** Text shown while nothing is chosen. */
  placeholder: string;
  /** The placeholder is also an item in the list, so the choice can be cleared (filters). */
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
  'aria-required'?: true | boolean;
  'aria-invalid'?: true | boolean;
  'aria-describedby'?: string | undefined;
  'aria-label'?: string;
};

/** Trigger that looks like the other inputs; the value text truncates on narrow screens. */
export const choiceTriggerClassName = cn(
  controlClassName,
  'flex items-center justify-between gap-2 text-left select-none data-placeholder:text-muted-foreground data-popup-open:ring-3 data-popup-open:ring-ring/50',
);

export const popupClassName =
  'overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-lg outline-none origin-(--transform-origin) transition-[scale,opacity] duration-100 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0';

/** List row; 44 px tall on touch screens. */
export const optionClassName =
  'grid cursor-default grid-cols-[1rem_1fr] items-center gap-2 rounded-lg px-2.5 py-2 text-base outline-none select-none pointer-coarse:min-h-11 md:pointer-fine:text-sm data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-50';

/** Icon, label (`children`) and description of a list row, after the check column. */
export function OptionContent({
  option,
  children,
}: {
  option: Pick<SelectOption, 'icon' | 'description'>;
  children: ReactNode;
}) {
  return (
    <span className="col-start-2 flex min-w-0 items-center gap-2.5">
      {option.icon}
      <span className="min-w-0">
        {children}
        {option.description && (
          <span className="block truncate text-xs text-muted-foreground">
            {option.description}
          </span>
        )}
      </span>
    </span>
  );
}

/**
 * Dropdown for short lists (regions, document types). Long lists (breeds) use
 * `SearchSelect`. The trigger carries `id`, so `<label htmlFor>` names it.
 */
export function Select<T extends string>({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  clearable = false,
  disabled,
  className,
  ...aria
}: ChoiceProps<T>) {
  const items: (Omit<SelectOption, 'value'> & { value: T | null })[] = [
    ...(clearable ? [{ value: null, label: placeholder }] : []),
    ...options,
  ];
  return (
    <BaseSelect.Root<T | null>
      items={items}
      value={value === '' ? null : value}
      onValueChange={(next) => onValueChange(next ?? '')}
      disabled={disabled ?? false}
    >
      <BaseSelect.Trigger
        id={id}
        className={cn(choiceTriggerClassName, className)}
        {...aria}
      >
        <BaseSelect.Value
          className="min-w-0 truncate"
          placeholder={placeholder}
        />
        <BaseSelect.Icon className="shrink-0 text-muted-foreground">
          <ChevronsUpDown className="size-4" aria-hidden />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner
          className="z-50 outline-none"
          sideOffset={4}
          alignItemWithTrigger={false}
        >
          <BaseSelect.Popup
            className={cn(
              popupClassName,
              'max-w-(--available-width) min-w-(--anchor-width)',
            )}
          >
            <BaseSelect.List className="max-h-[min(22rem,var(--available-height))] scroll-py-1 overflow-y-auto overscroll-contain p-1">
              {items.map((option) => (
                <BaseSelect.Item
                  key={option.value ?? ''}
                  value={option.value}
                  label={option.label}
                  className={optionClassName}
                >
                  <BaseSelect.ItemIndicator className="col-start-1 text-primary">
                    <Check className="size-4" aria-hidden />
                  </BaseSelect.ItemIndicator>
                  <OptionContent option={option}>
                    <BaseSelect.ItemText
                      className={cn(
                        'block truncate',
                        option.value === null && 'text-muted-foreground',
                      )}
                    >
                      {option.label}
                    </BaseSelect.ItemText>
                  </OptionContent>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
