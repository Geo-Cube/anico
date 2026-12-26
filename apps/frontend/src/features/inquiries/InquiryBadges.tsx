import type {
  InquiryExpiryReason,
  InquiryRecordStatus,
} from '@anico/shared-schemas';
import { Check, CircleCheck, CircleX, Clock, X } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { chipClassName, chipTone, type ChipTone } from '@/shared/ui/chip';
import { INQUIRY_EXPIRY_REASON_LABEL, INQUIRY_STATUS_LABEL } from './api';

const STATUS_STYLE: Record<
  InquiryRecordStatus,
  { icon: typeof Clock; tone: ChipTone }
> = {
  PENDING: { icon: Clock, tone: 'pending' },
  APPROVED: { icon: CircleCheck, tone: 'ok' },
  REJECTED: { icon: CircleX, tone: 'bad' },
  EXPIRED: { icon: X, tone: 'neutral' },
};

/** Stav poptávky; u vypršelé i důvod, pokud ho API vrátí (US-08). */
export function InquiryStatusBadge({
  status,
  expiredReason = null,
}: {
  status: InquiryRecordStatus;
  expiredReason?: InquiryExpiryReason | null;
}) {
  const { icon: Icon, tone } = STATUS_STYLE[status];
  return (
    <div className="inline-flex flex-col items-start gap-1">
      <span
        className={cn(
          chipClassName,
          'gap-1 text-xs font-medium',
          chipTone[tone],
        )}
      >
        <Icon className="size-3.5" aria-hidden />
        {INQUIRY_STATUS_LABEL[status]}
      </span>
      {expiredReason && (
        <span className="text-xs text-muted-foreground">
          {INQUIRY_EXPIRY_REASON_LABEL[expiredReason]}
        </span>
      )}
    </div>
  );
}

export function VerifiedBreederBadge({ verified }: { verified: boolean }) {
  if (!verified) return null;
  return (
    <span
      className={cn(chipClassName, 'gap-1 text-xs font-medium', chipTone.ok)}
    >
      <Check className="size-3.5" aria-hidden />
      Ověřený chovatel
    </span>
  );
}
