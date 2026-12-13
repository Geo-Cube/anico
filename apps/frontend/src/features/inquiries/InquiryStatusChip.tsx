import { Check, Clock, X, type LucideIcon } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { chipClassName, chipTone, type ChipTone } from '@/shared/ui/chip';
import { INQUIRY_STATUS_LABEL } from './api';
import type { InquiryStatus } from './types';

const STATUS_STYLE: Record<
  InquiryStatus,
  { icon: LucideIcon; tone: ChipTone }
> = {
  PENDING: { icon: Clock, tone: 'pending' },
  APPROVED: { icon: Check, tone: 'ok' },
  REJECTED: { icon: X, tone: 'bad' },
};

export function InquiryStatusChip({
  status,
  className,
}: {
  status: InquiryStatus;
  className?: string;
}) {
  const { icon: Icon, tone } = STATUS_STYLE[status];
  return (
    <span
      className={cn(
        chipClassName,
        'gap-1 text-xs font-semibold',
        chipTone[tone],
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {INQUIRY_STATUS_LABEL[status]}
    </span>
  );
}
