import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { Card } from './card';
import { eyebrowClassName } from './page-header';

export const thClassName = cn('px-4 py-3 text-left', eyebrowClassName);
/**
 * Below `xl` each row is a card of cells (one column on phones, two from `sm`,
 * the last action cell spans the row) and a cell shows its column name from
 * `data-label` above the value (the header row is hidden there). Browsers drop
 * table semantics of re-displayed table elements, so rows and cells carry
 * explicit roles (`row`, `cell`, `rowheader`).
 */
export const tdClassName =
  'px-4 py-3 max-xl:block max-xl:py-1.5 sm:max-xl:last:col-span-2 max-xl:data-label:before:mb-0.5 max-xl:data-label:before:block max-xl:data-label:before:text-[11px] max-xl:data-label:before:font-bold max-xl:data-label:before:tracking-[0.14em] max-xl:data-label:before:text-muted-foreground max-xl:data-label:before:uppercase max-xl:data-label:before:content-[attr(data-label)]';
export const rowClassName =
  'border-b border-border last:border-b-0 max-xl:grid max-xl:grid-cols-1 max-xl:py-2.5 sm:max-xl:grid-cols-2';

/**
 * Card with a table: a stacked list on phones and tablets, a table from
 * `xl`. `columns` are the header labels (use `<span className="sr-only">…</span>`
 * for action columns); rows come as children, `empty` is shown instead when
 * there are none. Cells use `tdClassName` with `data-label` set to the column.
 */
export function DataTable({
  columns,
  minWidthClassName,
  empty,
  children,
}: {
  columns: ReactNode[];
  /** e.g. `xl:min-w-[720px]` */
  minWidthClassName: string;
  empty: ReactNode | null;
  children: ReactNode;
}) {
  return (
    <Card className="relative overflow-x-auto">
      <table
        role="table"
        className={cn('w-full text-sm max-xl:block', minWidthClassName)}
      >
        <thead
          role="rowgroup"
          className="border-b border-border bg-muted/50 max-xl:hidden"
        >
          <tr role="row">
            {columns.map((column, index) => (
              <th
                key={index}
                role="columnheader"
                scope="col"
                className={thClassName}
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="max-xl:block">
          {empty !== null ? (
            <tr role="row" className="max-xl:block">
              <td
                role="cell"
                colSpan={columns.length}
                className="px-4 py-10 text-center text-muted-foreground max-xl:block"
              >
                {empty}
              </td>
            </tr>
          ) : (
            children
          )}
        </tbody>
      </table>
    </Card>
  );
}
