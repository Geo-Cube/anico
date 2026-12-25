import { Combobox } from '@base-ui/react/combobox';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { useCompactScreen } from '@/shared/lib/use-media-query';
import {
  choiceTriggerClassName,
  OptionContent,
  optionClassName,
  popupClassName,
  type ChoiceProps,
  type SelectOption,
} from './select';
import { Sheet } from './sheet';

const searchInputClassName =
  'h-10 w-full rounded-lg border border-input bg-card pr-3 pl-9 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:pointer-fine:text-sm';

/**
 * Dropdown with a search box for long lists (breeds). Matching ignores case and
 * diacritics ("cesky" finds "Český"). On phones the list opens in a bottom sheet
 * so the software keyboard does not cover it.
 */
export function SearchSelect<T extends string>({
  id,
  label,
  value,
  onValueChange,
  options,
  placeholder,
  clearable = false,
  disabled,
  className,
  searchPlaceholder = 'Hledat…',
  emptyText = 'Nic nenalezeno.',
  ...aria
}: ChoiceProps<T> & {
  /** Title of the sheet and name of the search box. */
  label: string;
  searchPlaceholder?: string;
  emptyText?: string;
}) {
  const compact = useCompactScreen();
  const [open, setOpen] = useState(false);
  // "Nothing chosen" of a clearable list is an ordinary item with value ''.
  const items = useMemo(
    () =>
      Combobox.createItems<SelectOption<T | ''>, T | ''>(
        clearable ? [{ value: '', label: placeholder }, ...options] : options,
        {
          getValue: (option) => option.value,
          getLabel: (option) => option.label,
        },
      ),
    [clearable, placeholder, options],
  );

  const triggerContent = (
    <>
      <Combobox.Value placeholder={placeholder}>
        {(selected: T | '' | null) => (
          <span
            className={cn(
              'min-w-0 truncate',
              !selected && 'text-muted-foreground',
            )}
          >
            {options.find((option) => option.value === selected)?.label ??
              placeholder}
          </span>
        )}
      </Combobox.Value>
      <ChevronsUpDown
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden
      />
    </>
  );
  const triggerClassName = cn(choiceTriggerClassName, className);

  const search = (
    <div className="relative">
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Combobox.Input
        aria-label={label}
        placeholder={searchPlaceholder}
        className={searchInputClassName}
      />
    </div>
  );

  const list = (
    <>
      <Combobox.Empty className="px-3 py-4 text-sm text-muted-foreground empty:hidden">
        {emptyText}
      </Combobox.Empty>
      <Combobox.List className="scroll-py-1 overflow-y-auto overscroll-contain empty:hidden">
        {(option: SelectOption<T | ''>) => (
          <Combobox.Item
            key={option.value}
            value={option.value}
            className={optionClassName}
          >
            <Combobox.ItemIndicator className="col-start-1 text-primary">
              <Check className="size-4" aria-hidden />
            </Combobox.ItemIndicator>
            <OptionContent option={option}>
              <span
                className={cn(
                  'block truncate',
                  option.value === '' && 'text-muted-foreground',
                )}
              >
                {option.label}
              </span>
            </OptionContent>
          </Combobox.Item>
        )}
      </Combobox.List>
    </>
  );

  return (
    <Combobox.Root<T | '', false, SelectOption<T | ''>>
      items={items}
      value={value === '' && !clearable ? null : value}
      onValueChange={(next) => onValueChange(next ?? '')}
      open={open}
      onOpenChange={setOpen}
      disabled={disabled ?? false}
      locale="cs"
      autoHighlight
      inline={compact}
    >
      {compact ? (
        <>
          <button
            type="button"
            id={id}
            disabled={disabled}
            role="combobox"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? `${id}-choices` : undefined}
            onClick={() => setOpen(true)}
            onKeyDown={(event) => {
              // Enter and Space already click; a combobox also opens with arrows.
              if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
              event.preventDefault();
              setOpen(true);
            }}
            className={triggerClassName}
            {...aria}
          >
            {triggerContent}
          </button>
          <Sheet
            open={open}
            onOpenChange={setOpen}
            title={label}
            id={`${id}-choices`}
            className="h-[85dvh]"
          >
            <div className="flex h-full flex-col gap-3">
              {search}
              <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
                {list}
              </div>
            </div>
          </Sheet>
        </>
      ) : (
        <>
          <Combobox.Trigger id={id} className={triggerClassName} {...aria}>
            {triggerContent}
          </Combobox.Trigger>
          <Combobox.Portal>
            <Combobox.Positioner
              className="z-50 outline-none"
              align="start"
              sideOffset={4}
            >
              <Combobox.Popup
                aria-label={label}
                className={cn(
                  popupClassName,
                  'flex max-h-[min(24rem,var(--available-height))] w-(--anchor-width) max-w-(--available-width) min-w-72 flex-col',
                )}
              >
                <div className="border-b border-border p-2">{search}</div>
                <div className="min-h-0 flex-1 overflow-y-auto p-1">{list}</div>
              </Combobox.Popup>
            </Combobox.Positioner>
          </Combobox.Portal>
        </>
      )}
    </Combobox.Root>
  );
}
