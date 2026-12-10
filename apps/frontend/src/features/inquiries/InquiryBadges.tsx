import type { OfferStatus } from '@anico/shared-schemas';
import { Check, CircleCheck, CircleX, Clock, X } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { chipClassName, chipTone, type ChipTone } from '@/shared/ui/chip';
import {
  expiredReasonLabel,
  FULL_INQUIRY_STATUS_LABEL,
  type FullInquiryStatus,
} from './inquiries-list.api';

const STATUS_STYLE: Record<
  FullInquiryStatus,
  { icon: typeof Clock; tone: ChipTone }
> = {
  PENDING: { icon: Clock, tone: 'pending' },
  APPROVED: { icon: CircleCheck, tone: 'ok' },
  REJECTED: { icon: CircleX, tone: 'bad' },
  EXPIRED: { icon: X, tone: 'neutral' },
};

export function InquiryStatusBadge({
  status,
  offerStatus,
}: {
  status: FullInquiryStatus;
  offerStatus?: OfferStatus;
}) {
  const { icon: Icon, tone } = STATUS_STYLE[status];
  const expiredReason = offerStatus
    ? expiredReasonLabel(status, offerStatus)
    : null;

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
        {FULL_INQUIRY_STATUS_LABEL[status]}
      </span>
      {expiredReason && (
        <span className="text-xs text-muted-foreground">{expiredReason}</span>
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
