import type { ReceivedInquiryDetail } from '@anico/shared-schemas';
import { Dialog } from '@base-ui/react/dialog';
import { ShieldCheck } from 'lucide-react';
import { regionName } from '@/features/offers/api';
import { cn } from '@/shared/lib/cn';
import { actionsClassName, Button } from '@/shared/ui/button';
import { DateTime } from '@/shared/ui/date-time';
import { FieldError } from '@/shared/ui/field';

export function RejectInquiryDialog({
  open,
  inquiry,
  isSaving,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean;
  inquiry: ReceivedInquiryDetail;
  isSaving: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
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
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-2xl border border-border bg-card p-4 sm:p-6 text-card-foreground shadow-xl outline-none">
          <Dialog.Title className="text-lg font-semibold text-brand">
            Zamítnout poptávku?
          </Dialog.Title>

          <div className="space-y-2 rounded-xl border border-border bg-muted/50 p-3.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                Poptávka z <DateTime value={inquiry.submittedAt} />
              </span>
              {inquiry.senderVerified && (
                <span className="inline-flex items-center gap-1 rounded-md border border-accent-foreground/20 bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
                  <ShieldCheck className="size-3.5" aria-hidden />
                  Ověřený chovatel
                </span>
              )}
            </div>
            <p className="text-muted-foreground">
              Nabídka: {inquiry.animal.name} ·{' '}
              {regionName(inquiry.offer.regionId)}
            </p>
          </div>

          <Dialog.Description className="space-y-1.5 text-sm text-secondary-foreground">
            <span className="block">Kontaktní údaje se nezpřístupní.</span>
            <span className="block">
              Zájemce uvidí u své poptávky stav Zamítnutá.
            </span>
          </Dialog.Description>

          <p className="text-xs text-muted-foreground">
            Rozhodnutí nelze vrátit. Dokud je nabídka aktivní, zájemce může
            poslat novou poptávku.
          </p>

          {error && <FieldError>{error}</FieldError>}

          <div className={cn(actionsClassName, 'pt-1')}>
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={onClose}
            >
              Zrušit
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isSaving}
              onClick={onConfirm}
            >
              {isSaving ? 'Zamítám…' : 'Zamítnout poptávku'}
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
