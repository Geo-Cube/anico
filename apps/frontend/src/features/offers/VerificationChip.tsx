import { CheckCircle2 } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { chipClassName, chipTone } from '@/shared/ui/chip';

/** Zelené „Ověřeno“ při alespoň jednom aktuálním schváleném dokladu (UC-05, UC-06). */
export function VerificationChip({
  verified,
  className,
}: {
  verified: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        chipClassName,
        'gap-1.5 text-xs font-semibold',
        verified ? chipTone.ok : chipTone.neutral,
        className,
      )}
    >
      {verified && <CheckCircle2 className="size-4" aria-hidden />}
      {verified ? 'Ověřeno' : 'Bez ověřených dokladů'}
    </span>
  );
}
