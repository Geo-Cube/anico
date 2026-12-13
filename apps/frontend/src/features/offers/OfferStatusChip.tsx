import type { OfferStatus } from '@anico/shared-schemas';
import { cn } from '@/shared/lib/cn';
import { chipClassName, chipTone, type ChipTone } from '@/shared/ui/chip';
import { OFFER_STATUS_LABEL } from './api';

const STATUS_TONE: Record<OfferStatus, ChipTone> = {
  SCHEDULED: 'pending',
  ACTIVE: 'ok',
  WITHDRAWN: 'neutral',
  EXPIRED: 'neutral',
};

export function OfferStatusChip({ status }: { status: OfferStatus }) {
  return (
    <span
      className={cn(
        chipClassName,
        'text-[10px] font-semibold',
        chipTone[STATUS_TONE[status]],
      )}
    >
      {OFFER_STATUS_LABEL[status]}
    </span>
  );
}
