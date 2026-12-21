import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import { Check } from 'lucide-react';
import { cn } from '@/shared/lib/cn';

/**
 * Checkbox box in the app's colours. Put it inside a `<label>` (it renders a
 * `<span role="checkbox">`, so a wrapping label names it). With `name` it
 * submits like a native checkbox, so it also works uncontrolled in a `<form>`.
 */
export function Checkbox({
  onCheckedChange,
  className,
  ...props
}: {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  className?: string;
  id?: string;
  name?: string;
  disabled?: boolean;
  'aria-required'?: true | 'true' | boolean;
  'aria-invalid'?: true | boolean;
  'aria-describedby'?: string | undefined;
}) {
  return (
    <BaseCheckbox.Root
      onCheckedChange={(next) => onCheckedChange?.(next)}
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded-md border border-input bg-card text-primary-foreground shadow-sm transition outline-none focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-primary data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-60 aria-invalid:border-destructive',
        className,
      )}
      {...props}
    >
      <BaseCheckbox.Indicator className="flex data-unchecked:hidden">
        <Check className="size-3.5" strokeWidth={3} aria-hidden />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
}
