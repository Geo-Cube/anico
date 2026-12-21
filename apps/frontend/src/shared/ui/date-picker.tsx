import { lazy, Suspense } from 'react';
import { cn } from '@/shared/lib/cn';
import { controlClassName } from './field';

/**
 * Value of a partly typed or impossible date (only the day filled in, 30. 2.).
 * Forms must reject it instead of treating the field as empty.
 */
export const INCOMPLETE_DATE = 'incomplete';

export type PickerProps = {
  id: string;
  /** `''` empty, `INCOMPLETE_DATE`, or a complete `YYYY-MM-DD` / `YYYY-MM-DDTHH:mm`. */
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  className?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: true | boolean;
  'aria-required'?: true | boolean;
};

// React Aria loads only with the first form that has a date field.
const Picker = lazy(() => import('./date-picker-impl'));

function LoadingPicker(props: PickerProps & { granularity: 'day' | 'minute' }) {
  return (
    <Suspense
      fallback={
        <div
          aria-hidden
          className={cn(controlClassName, 'animate-pulse bg-muted')}
        />
      }
    >
      <Picker {...props} />
    </Suspense>
  );
}

/**
 * Date field typed by parts (den. měsíc. rok) with a calendar; on phones the
 * calendar opens as a bottom sheet. Value strings match `<input type="date">`.
 */
export function DatePicker(props: PickerProps) {
  return <LoadingPicker {...props} granularity="day" />;
}

/** Date and 24h time; value strings match `<input type="datetime-local">`. */
export function DateTimePicker(props: PickerProps) {
  return <LoadingPicker {...props} granularity="minute" />;
}
