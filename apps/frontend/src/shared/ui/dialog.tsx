import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { actionsClassName, Button } from './button';

/**
 * Modal decision with Cancel and Confirm. While saving it cannot be closed and
 * both buttons are disabled; the body (`children`) is up to the caller.
 */
export function ConfirmDialog({
  open,
  isSaving,
  title,
  confirmLabel,
  confirmVariant = 'default',
  onClose,
  onConfirm,
  bodyClassName,
  children,
}: {
  open: boolean;
  isSaving: boolean;
  title: string;
  confirmLabel: string;
  confirmVariant?: 'default' | 'destructive';
  onClose: () => void;
  onConfirm: () => void;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isSaving) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-foreground/30" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card text-card-foreground shadow-xl outline-none">
          <div className="flex items-center justify-between gap-4 border-b border-border px-4 py-4 sm:px-6">
            <Dialog.Title className="text-lg font-semibold">
              {title}
            </Dialog.Title>
            <Dialog.Close
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Zavřít okno"
                  disabled={isSaving}
                />
              }
            >
              <X aria-hidden="true" />
            </Dialog.Close>
          </div>
          <div
            className={cn(
              'flex min-h-0 flex-col gap-2 overflow-y-auto px-4 py-5 sm:px-6',
              bodyClassName,
            )}
          >
            {children}
          </div>
          <div
            className={cn(
              actionsClassName,
              'gap-2 border-t border-border px-4 py-4 sm:px-6',
            )}
          >
            <Button variant="outline" onClick={onClose} disabled={isSaving}>
              Zrušit
            </Button>
            <Button
              variant={confirmVariant}
              onClick={onConfirm}
              disabled={isSaving}
            >
              {isSaving ? 'Ukládám…' : confirmLabel}
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
