import type { ReceivedInquiryDetail } from '@anico/shared-schemas';
import { Dialog } from '@base-ui/react/dialog';
import { ShieldCheck } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { regionName } from '@/features/offers/api';
import { cn } from '@/shared/lib/cn';
import { actionsClassName, Button } from '@/shared/ui/button';
import { DateTime } from '@/shared/ui/date-time';
import { FieldError } from '@/shared/ui/field';

const CONSENT_REQUIRED_MESSAGE =
  'Souhlas se zpřístupněním kontaktních údajů je povinný. Zaškrtněte souhlas nebo zvolte Zrušit.';

export function ApproveInquiryDialog({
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
  const [consentChecked, setConsentChecked] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const consentId = useId();
  const consentErrorId = `${consentId}-error`;

  useEffect(() => {
    if (!open) {
      setConsentChecked(false);
      setConsentError(null);
    }
  }, [open]);

  const handleClose = () => {
    if (isSaving) return;
    setConsentChecked(false);
    setConsentError(null);
    onClose();
  };

  const handleConfirm = () => {
    if (!consentChecked) {
      setConsentError(CONSENT_REQUIRED_MESSAGE);
      return;
    }
    setConsentError(null);
    onConfirm();
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) handleClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-foreground/30" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-2xl border border-border bg-card p-4 sm:p-6 text-card-foreground shadow-xl outline-none">
          <Dialog.Title className="text-lg font-semibold text-brand">
            Schválit poptávku?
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

          <Dialog.Description className="space-y-2 text-sm text-secondary-foreground">
            <span className="block">
              Po schválení si oba chovatelé navzájem zpřístupní kontaktní údaje
              (jméno, příjmení, e-mail a název chovatelské stanice).
            </span>
            <span className="block text-muted-foreground">
              Zájemce s tím souhlasil při odeslání poptávky.
            </span>
          </Dialog.Description>

          <div className="space-y-1.5">
            <label
              htmlFor={consentId}
              className={cn(
                'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3.5 text-sm transition',
                consentError
                  ? 'border-destructive bg-destructive-soft/40'
                  : 'border-input bg-card hover:bg-muted/40',
              )}
            >
              <input
                id={consentId}
                type="checkbox"
                checked={consentChecked}
                disabled={isSaving}
                aria-required="true"
                aria-invalid={consentError ? true : undefined}
                aria-describedby={consentError ? consentErrorId : undefined}
                onChange={(event) => {
                  setConsentChecked(event.target.checked);
                  if (event.target.checked && consentError) {
                    setConsentError(null);
                  }
                }}
                className="mt-0.5 size-4 accent-primary"
              />
              <span>
                Souhlasím se zpřístupněním svých kontaktních údajů tomuto
                zájemci.
                <span className="text-destructive" aria-hidden>
                  {' '}
                  *
                </span>
              </span>
            </label>
            {consentError && (
              <p
                id={consentErrorId}
                className="text-xs font-medium text-destructive"
              >
                {consentError}
              </p>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            Rozhodnutí nelze vrátit. Nabídka zůstane aktivní a ostatní poptávky
            se nezmění.
          </p>

          {error && <FieldError>{error}</FieldError>}

          <div className={cn(actionsClassName, 'pt-1')}>
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={handleClose}
            >
              Zrušit
            </Button>
            <Button type="button" disabled={isSaving} onClick={handleConfirm}>
              {isSaving ? 'Schvaluji…' : 'Schválit poptávku'}
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
