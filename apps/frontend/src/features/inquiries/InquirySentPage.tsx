import type { InquiryStatus } from '@anico/shared-schemas';
import { CheckCircle2, XCircle } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, Clock, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { useCurrentSession } from '@/features/auth';
import { OFFERS_PATH, regionName } from '@/features/offers/api';
import { cn } from '@/shared/lib/cn';
import { formatDateTime } from '@/shared/lib/format';
import { Alert } from '@/shared/ui/alert';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { chipClassName, chipTone, type ChipTone } from '@/shared/ui/chip';
import { PageHeader } from '@/shared/ui/page-header';
import {
  LoadingText,
  NotFoundPanel,
  QueryErrorState,
} from '@/shared/ui/state-panel';
import { INQUIRY_STATUS_LABEL, sentInquiryQuery } from './api';

/** History state z formuláře: poptávka byla právě odeslána (zobrazí se hláška). */
export type InquirySentState = { sent: true };

const STATUS_CHIP: Record<
  InquiryStatus,
  { icon: typeof Clock; tone: ChipTone }
> = {
  PENDING: { icon: Clock, tone: 'pending' },
  APPROVED: { icon: CheckCircle2, tone: 'ok' },
  REJECTED: { icon: XCircle, tone: 'bad' },
  EXPIRED: { icon: X, tone: 'neutral' },
};

function InquiryStatusChip({ status }: { status: InquiryStatus }) {
  const { icon: Icon, tone } = STATUS_CHIP[status];
  return (
    <span
      className={cn(chipClassName, 'gap-1 text-xs font-medium', chipTone[tone])}
    >
      <Icon className="size-3.5" aria-hidden />
      {INQUIRY_STATUS_LABEL[status]}
    </span>
  );
}

/**
 * WF 02: odeslaná poptávka pro jejího odesílatele (UC-07). Údaje se načítají z API podle
 * ID v adrese, takže stránka přežije reload i ukončení nabídky (stav pak „Vypršela“).
 * Cizí nebo neexistující poptávka je 404. Kontakty se nezobrazují.
 */
export function InquirySentPage() {
  const { offerId = '', inquiryId = '' } = useParams();
  const location = useLocation();
  const { identity } = useCurrentSession();
  const [confirmationOpen, setConfirmationOpen] = useState(() => {
    const state: unknown = location.state;
    return !!state && typeof state === 'object' && 'sent' in state;
  });
  const offers = { pathname: OFFERS_PATH, search: location.search };
  const query = useQuery(sentInquiryQuery(identity.userId, offerId, inquiryId));

  if (query.isPending) return <LoadingText>Načítám poptávku…</LoadingText>;
  if (query.isError)
    return (
      <QueryErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
        notFound={
          <NotFoundPanel
            title="Poptávka není dostupná"
            to={offers}
            backLabel="Zpět na nabídky"
          >
            Poptávka neexistuje nebo k ní nemáte přístup.
          </NotFoundPanel>
        }
      />
    );
  const inquiry = query.data;

  return (
    <section className="mx-auto max-w-3xl space-y-8">
      {/* Zavření jen skryje zprávu; údaje poptávky na obrazovce zůstanou. */}
      {confirmationOpen && (
        <Alert onDismiss={() => setConfirmationOpen(false)}>
          <p className="flex items-start gap-2">
            <CircleCheck aria-hidden />
            Poptávka byla odeslána.
          </p>
        </Alert>
      )}
      <div className="space-y-4">
        <Breadcrumb
          items={[
            { label: 'Nabídky', to: offers },
            { label: 'Odeslaná poptávka' },
          ]}
        />
        <PageHeader eyebrow="Poptávka" title="Odeslaná poptávka" />
      </div>
      <Card className="flex flex-wrap items-start justify-between gap-4 rounded-2xl p-6">
        <div className="min-w-0 space-y-1">
          <p className="text-base font-semibold break-words text-brand">
            {inquiry.animalName}
          </p>
          <p className="text-sm">{regionName(inquiry.regionId)}</p>
          <p className="text-sm text-muted-foreground">
            Odesláno:{' '}
            <time dateTime={inquiry.submittedAt}>
              {formatDateTime(inquiry.submittedAt)}
            </time>
          </p>
        </div>
        <InquiryStatusChip status={inquiry.status} />
      </Card>
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-brand">Vaše zpráva</h2>
        <Card className="rounded-2xl p-6">
          <p className="text-sm break-words whitespace-pre-line">
            {inquiry.message}
          </p>
        </Card>
      </div>
      <p className="text-sm text-muted-foreground">
        Kontaktní údaje zatím nejsou dostupné. O jejich zpřístupnění rozhodne až
        pozdější schválení poptávky.
      </p>
      <div className="flex justify-end">
        <Link to={offers} className={buttonVariants()}>
          Zpět na nabídky
        </Link>
      </div>
    </section>
  );
}
