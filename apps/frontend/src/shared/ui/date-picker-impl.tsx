import {
  CalendarDateTime,
  createCalendar,
  getLocalTimeZone,
  now,
  parseDate,
  parseDateTime,
} from '@internationalized/date';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';
import { useContext, useEffect, useRef, type FocusEvent } from 'react';
import { useDateField, useLocale } from 'react-aria';
import {
  Button as AriaButton,
  Calendar,
  CalendarCell,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHeader,
  CalendarHeaderCell,
  CalendarStateContext,
  DateFieldContext,
  DateFieldStateContext,
  DatePicker as AriaDatePicker,
  DateSegment,
  Dialog,
  Group,
  Heading,
  I18nProvider,
  Modal,
  ModalOverlay,
  Popover,
  type DateSegmentProps,
  type DateValue,
  useContextProps,
} from 'react-aria-components';
import { useDateFieldState } from 'react-stately';
import { cn } from '@/shared/lib/cn';
import { useCompactScreen } from '@/shared/lib/use-media-query';
import { INCOMPLETE_DATE, type PickerProps } from './date-picker';
import { fieldLabelId } from './field';
import { popupClassName } from './select';
import { sheetBackdropClassName, sheetPanelClassName } from './sheet';

type Granularity = 'day' | 'minute';
type Segment = DateSegmentProps['segment'];

const LOCALE = 'cs-CZ';

function parse(value: string, granularity: Granularity): DateValue | null {
  try {
    return granularity === 'day' ? parseDate(value) : parseDateTime(value);
  } catch {
    return null;
  }
}

/** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, the strings `<input type=date|datetime-local>` used. */
const format = (value: DateValue, granularity: Granularity) =>
  value.toString().slice(0, granularity === 'day' ? 10 : 16);

type DraftState = 'empty' | 'complete' | 'incomplete';

/**
 * Typed segments vs the committed value. React Aria keeps a partial or invalid
 * entry only on screen and leaves the value at its last complete state.
 */
function draftState(
  segments: readonly Segment[],
  value: DateValue | null,
): DraftState {
  const editable = segments.filter((segment) => segment.isEditable);
  if (editable.every((segment) => segment.isPlaceholder)) return 'empty';
  if (!value) return 'incomplete';
  const fields = value as unknown as Record<string, number>;
  return editable.every(
    (segment) =>
      !segment.isPlaceholder && segment.value === fields[segment.type],
  )
    ? 'complete'
    : 'incomplete';
}

function StrictDateInput({
  onDraft,
}: {
  onDraft: (state: DraftState, value: DateValue | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [props, fieldRef] = useContextProps({}, ref, DateFieldContext);
  const { locale } = useLocale();
  const fieldState = useDateFieldState({ ...props, locale, createCalendar });
  const state = {
    ...fieldState,
    // React Aria normally rounds an impossible day on blur. Keep the typed
    // segments visible and leave them uncommitted so the form can reject them.
    confirmPlaceholder() {},
  };
  const { fieldProps } = useDateField(props, state, fieldRef);
  const draft = draftState(state.segments, state.value);
  useEffect(() => {
    onDraft(draft, state.value);
  });
  return (
    <DateFieldStateContext.Provider value={state}>
      <div
        {...fieldProps}
        ref={fieldRef}
        className="flex min-w-0 flex-1 items-center overflow-x-auto"
      >
        {state.segments.map((segment, index) => (
          <DateSegment
            key={index}
            segment={segment}
            className="rounded-sm px-0.5 tabular-nums caret-transparent outline-none data-[type=literal]:px-0 data-focused:bg-primary data-focused:text-primary-foreground data-placeholder:text-muted-foreground data-focused:data-placeholder:text-primary-foreground"
          />
        ))}
      </div>
    </DateFieldStateContext.Provider>
  );
}

function YearButton({ years }: { years: 1 | -1 }) {
  const state = useContext(CalendarStateContext)!;
  return (
    <button
      type="button"
      aria-label={years > 0 ? 'Následující rok' : 'Předchozí rok'}
      onClick={() => state.setFocusedDate(state.focusedDate.add({ years }))}
      className={navButtonClassName}
    >
      {years > 0 ? (
        <ChevronsRight className="size-4" aria-hidden />
      ) : (
        <ChevronsLeft className="size-4" aria-hidden />
      )}
    </button>
  );
}

const navButtonClassName =
  'flex size-9 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-40';

function MonthCalendar() {
  return (
    <Calendar className="w-full p-3 sm:w-auto">
      <header className="mb-2 flex items-center gap-1">
        <YearButton years={-1} />
        <AriaButton slot="previous" className={navButtonClassName}>
          <ChevronLeft className="size-4" aria-hidden />
        </AriaButton>
        <Heading className="flex-1 text-center text-sm font-semibold capitalize" />
        <AriaButton slot="next" className={navButtonClassName}>
          <ChevronRight className="size-4" aria-hidden />
        </AriaButton>
        <YearButton years={1} />
      </header>
      <CalendarGrid className="w-full table-fixed border-separate border-spacing-0.5 sm:w-[16.75rem] sm:pointer-coarse:w-[20.25rem]">
        <CalendarGridHeader>
          {(day) => (
            <CalendarHeaderCell className="pb-1 text-xs font-medium text-muted-foreground">
              {day}
            </CalendarHeaderCell>
          )}
        </CalendarGridHeader>
        <CalendarGridBody>
          {(date) => (
            <CalendarCell
              date={date}
              className="flex aspect-square w-full cursor-default items-center justify-center rounded-lg text-sm tabular-nums outline-none data-outside-month:invisible hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:text-muted-foreground/50 data-disabled:hover:bg-transparent data-today:font-semibold data-today:text-primary data-selected:bg-primary data-selected:text-primary-foreground pointer-coarse:min-h-11"
            />
          )}
        </CalendarGridBody>
      </CalendarGrid>
    </Calendar>
  );
}

/** Next full hour, so picking only a day gives a sensible time. */
function nextFullHour() {
  const current = now(getLocalTimeZone()).add({ hours: 1 });
  return new CalendarDateTime(
    current.year,
    current.month,
    current.day,
    current.hour,
  );
}

/** Loaded on demand by `./date-picker`: React Aria is ~80 kB gzip. */
export default function Picker({
  granularity,
  id,
  value,
  onChange,
  min,
  max,
  disabled,
  className,
  'aria-labelledby': labelledBy = fieldLabelId(id),
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  'aria-required': required,
}: PickerProps & { granularity: Granularity }) {
  const compact = useCompactScreen();
  const latest = useRef(value);
  latest.current = value;
  // A partial entry keeps the last complete value, otherwise React Aria would wipe the segments.
  const shown = useRef<DateValue | null>(null);
  if (value !== INCOMPLETE_DATE) shown.current = parse(value, granularity);

  const emit = (next: string) => {
    if (next === latest.current) return;
    latest.current = next;
    onChange(next);
  };
  const onDraft = (draft: DraftState, current: DateValue | null) =>
    emit(
      draft === 'empty'
        ? ''
        : draft === 'incomplete' || !current
          ? INCOMPLETE_DATE
          : format(current, granularity),
    );

  const minValue = min ? parse(min, granularity) : null;
  const maxValue = max ? parse(max, granularity) : null;

  // `id` sits on a wrapper so `getElementById(id).focus()` lands in the first segment.
  const focusFirstSegment = (event: FocusEvent<HTMLDivElement>) => {
    if (!disabled && event.target === event.currentTarget)
      event.currentTarget
        .querySelector<HTMLElement>('[role="spinbutton"]')
        ?.focus();
  };

  return (
    <I18nProvider locale={LOCALE}>
      <div
        id={id}
        tabIndex={-1}
        onFocus={focusFirstSegment}
        className={cn('outline-none', className)}
      >
        <AriaDatePicker
          value={shown.current}
          onChange={(next) => emit(next ? format(next, granularity) : '')}
          granularity={granularity}
          hourCycle={24}
          {...(granularity === 'minute'
            ? { placeholderValue: nextFullHour() }
            : {})}
          minValue={minValue}
          maxValue={maxValue}
          isDisabled={disabled ?? false}
          isRequired={required === true}
          isInvalid={invalid === true}
          validationBehavior="aria"
          aria-labelledby={labelledBy}
          {...(describedBy ? { 'aria-describedby': describedBy } : {})}
          className="group"
        >
          <Group className="flex h-10 w-full items-center gap-1 rounded-lg border border-input bg-card pr-1 pl-3 text-base shadow-sm transition focus-within:ring-3 focus-within:ring-ring/50 data-disabled:cursor-not-allowed data-disabled:bg-muted data-disabled:opacity-70 data-invalid:border-destructive md:pointer-fine:text-sm">
            <StrictDateInput onDraft={onDraft} />
            <AriaButton
              aria-label="Otevřít kalendář"
              className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:size-10"
            >
              <CalendarDays className="size-4" aria-hidden />
            </AriaButton>
          </Group>
          {compact ? (
            <ModalOverlay
              isDismissable
              className={cn(
                sheetBackdropClassName,
                'flex items-end data-entering:opacity-0 data-exiting:opacity-0',
              )}
            >
              <Modal className={cn(sheetPanelClassName, 'z-50')}>
                <Dialog
                  aria-label="Kalendář"
                  className="mx-auto w-full max-w-sm outline-none"
                >
                  <MonthCalendar />
                </Dialog>
              </Modal>
            </ModalOverlay>
          ) : (
            <Popover
              placement="bottom start"
              offset={4}
              className={cn(popupClassName, 'z-50')}
            >
              <Dialog aria-label="Kalendář" className="outline-none">
                <MonthCalendar />
              </Dialog>
            </Popover>
          )}
        </AriaDatePicker>
      </div>
    </I18nProvider>
  );
}
