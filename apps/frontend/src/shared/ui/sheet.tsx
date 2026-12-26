import { Drawer } from '@base-ui/react/drawer';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { Button } from './button';

/** Backdrop and bottom panel; also used by the date picker's own (React Aria) sheet. */
export const sheetBackdropClassName =
  'fixed inset-0 z-40 bg-foreground/30 transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0';
export const sheetPanelClassName =
  'flex max-h-[calc(100dvh-2rem)] w-full flex-col rounded-t-2xl border-t border-border bg-card text-card-foreground shadow-xl outline-none pb-[env(safe-area-inset-bottom)]';

/**
 * Controlled bottom sheet for phones (Base UI Drawer, swipe down to close); the
 * caller's own button opens it. `footer` stays pinned under the scrolling body.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  id,
  footer,
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  id?: string;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.VirtualKeyboardProvider>
        <Drawer.Portal>
          <Drawer.Backdrop className={sheetBackdropClassName} />
          <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
            <Drawer.Popup
              id={id}
              className={cn(
                sheetPanelClassName,
                '[transform:translateY(var(--drawer-swipe-movement-y))] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:select-none data-ending-style:[transform:translateY(100%)] data-starting-style:[transform:translateY(100%)]',
                className,
              )}
            >
              <div className="relative flex shrink-0 items-center justify-between gap-4 border-b border-border px-4 pt-5 pb-3">
                <span
                  aria-hidden
                  className="absolute top-2 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full bg-border"
                />
                <Drawer.Title className="text-base font-semibold">
                  {title}
                </Drawer.Title>
                <Drawer.Close
                  render={
                    <Button variant="ghost" size="icon" aria-label="Zavřít" />
                  }
                >
                  <X aria-hidden />
                </Drawer.Close>
              </div>
              <Drawer.Content className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
                {children}
              </Drawer.Content>
              {footer && (
                <div className="shrink-0 border-t border-border px-4 py-3">
                  {footer}
                </div>
              )}
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.VirtualKeyboardProvider>
    </Drawer.Root>
  );
}
