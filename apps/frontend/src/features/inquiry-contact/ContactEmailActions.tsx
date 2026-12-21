import { Check, Copy, Mail } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { Button, buttonVariants } from '@/shared/ui/button';

type CopyResult = 'copied' | 'failed' | null;

const COPIED_FOR_MS = 2000;

/**
 * Kopírování e-mailu do schránky a odkaz do poštovního klienta. `mailto:` nese jen
 * holou adresu – žádný předvyplněný předmět ani text s osobními údaji.
 */
export function ContactEmailActions({
  emailAddress,
}: {
  emailAddress: string;
}) {
  const [result, setResult] = useState<CopyResult>(null);

  useEffect(() => {
    if (result !== 'copied') return;
    const timer = setTimeout(() => setResult(null), COPIED_FOR_MS);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(emailAddress);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button variant="outline" onClick={() => void copy()}>
          {result === 'copied' ? (
            <>
              <Check aria-hidden />
              Zkopírováno
            </>
          ) : (
            <>
              <Copy aria-hidden />
              Kopírovat e-mail
            </>
          )}
        </Button>
        <a
          href={`mailto:${emailAddress}`}
          className={buttonVariants({ variant: 'outline' })}
        >
          <Mail aria-hidden />
          Napsat e-mail
        </a>
      </div>
      <p
        role="status"
        className={cn(
          'text-sm',
          result === 'failed' ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {result === 'copied' && 'E-mail byl zkopírován.'}
        {result === 'failed' &&
          'E-mail se nepodařilo zkopírovat. Označte ho a zkopírujte ručně.'}
      </p>
    </div>
  );
}
