import {
  InquiryIdSchema,
  type InquiryRecordStatus,
} from '@anico/shared-schemas';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { breedLabel, speciesLabel } from '@/features/animals/api';
import { useCurrentSession } from '@/features/auth';
import { regionName } from '@/features/offers/api';
import { OfferStatusChip } from '@/features/offers/OfferStatusChip';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { DateTime } from '@/shared/ui/date-time';
import { PageHeader } from '@/shared/ui/page-header';
import {
  LoadingText,
  NotFoundPanel,
  QueryErrorState,
} from '@/shared/ui/state-panel';
import {
  inquiryDetailQuery,
  myInquiriesPath,
  type InquiryDirection,
} from './api';
import { InquiryStatusBadge, VerifiedBreederBadge } from './InquiryBadges';

const RECIPIENT_NOTICE: Record<InquiryRecordStatus, string> = {
  PENDING: 'Údaje o zájemci se zpřístupní po schválení poptávky.',
  APPROVED: 'Poptávka byla schválena.',
  REJECTED:
    'Poptávka byla zamítnuta. Kontaktní údaje zájemce nebyly zpřístupněny.',
  EXPIRED: 'Poptávka vypršela. Kontaktní údaje zájemce nebyly zpřístupněny.',
};

function footerNotice(
  direction: InquiryDirection,
  status: InquiryRecordStatus,
): string {
  if (status === 'APPROVED') {
    return 'Kontaktní údaje se po schválení zpřístupní oběma účastníkům poptávky.';
  }
  if (direction === 'prijate') {
    return status === 'PENDING'
      ? 'Kontaktní údaje zájemce zatím nejsou dostupné. Zpřístupní se oběma stranám po schválení poptávky.'
      : 'Kontaktní údaje zůstávají skryté.';
  }
  return status === 'PENDING'
    ? 'O poptávce rozhoduje majitel nabídky. Kontaktní údaje se zpřístupní až po schválení poptávky.'
    : 'Kontaktní údaje nejsou u této poptávky dostupné.';
}

/**
 * US-08 (WF 02): Detail přijaté nebo odeslané poptávky podle směru v adrese. API nevrací
 * jméno, stanici ani kontakty protistrany; cizí i neexistující poptávka je 404.
 */
export function InquiryDetailPage({
  direction,
}: {
  direction: InquiryDirection;
}) {
  const { inquiryId = '' } = useParams();
  const { identity } = useCurrentSession();
  // Neplatné ID by API odmítlo 400; pro uživatele je to stejná nedostupná poptávka.
  const validId = InquiryIdSchema.safeParse(inquiryId).success;
  const query = useQuery({
    ...inquiryDetailQuery(identity.userId, direction, inquiryId),
    enabled: validId,
  });
  const backUrl = myInquiriesPath(direction);
  const isReceived = direction === 'prijate';

  const notFound = (
    <NotFoundPanel
      title="Poptávka není dostupná"
      to={backUrl}
      backLabel="Zpět na poptávky"
    >
      Poptávka neexistuje nebo k ní nemáte přístup.
    </NotFoundPanel>
  );

  if (!validId) return notFound;
  if (query.isPending) return <LoadingText>Načítám poptávku…</LoadingText>;
  if (query.isError) {
    return (
      <QueryErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
        notFound={notFound}
      />
    );
  }

  const inquiry = query.data;
  const { animal, offer } = inquiry;

  return (
    <section className="mx-auto max-w-3xl space-y-8">
      <div className="space-y-4">
        <Breadcrumb
          items={[
            { label: 'Moje poptávky', to: myInquiriesPath() },
            { label: isReceived ? 'Přijaté' : 'Odeslané', to: backUrl },
            { label: 'Detail poptávky' },
          ]}
        />
        <PageHeader
          eyebrow="Detail poptávky"
          title={`Poptávka na nabídku ${animal.name}`}
        />
      </div>

      <Card className="flex flex-wrap items-start justify-between gap-4 rounded-2xl p-6">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-base font-semibold break-words text-brand">
              {animal.name}
            </p>
            <OfferStatusChip status={offer.status} />
          </div>
          <p className="text-sm text-muted-foreground">
            {speciesLabel(animal.species)} · {breedLabel(animal)} ·{' '}
            {regionName(offer.regionId)}
          </p>
          <p className="text-sm text-muted-foreground">
            Platí od <DateTime value={offer.validFrom} /> · Do:{' '}
            {offer.validTo ? <DateTime value={offer.validTo} /> : 'Bez omezení'}
          </p>
        </div>
        <InquiryStatusBadge
          status={inquiry.status}
          expiredReason={inquiry.expiredReason}
        />
      </Card>

      {'senderVerified' in inquiry && (
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-brand">Zájemce</h2>
          <Card className="flex flex-wrap items-center justify-between gap-4 rounded-2xl p-6">
            <p className="text-sm text-muted-foreground">
              {RECIPIENT_NOTICE[inquiry.status]}
            </p>
            <VerifiedBreederBadge verified={inquiry.senderVerified} />
          </Card>
        </div>
      )}

      <div className="space-y-3">
        <h2 className="text-base font-semibold text-brand">
          {isReceived ? 'Zpráva zájemce' : 'Vaše zpráva'}
        </h2>
        <Card className="rounded-2xl p-6">
          <p className="text-sm break-words whitespace-pre-line">
            {inquiry.message}
          </p>
        </Card>
      </div>

      <div className="space-y-1 text-sm text-muted-foreground">
        <p>
          Odesláno: <DateTime value={inquiry.submittedAt} />
        </p>
        {inquiry.status === 'APPROVED' && inquiry.decidedAt && (
          <p>
            Schváleno: <DateTime value={inquiry.decidedAt} />
          </p>
        )}
        {inquiry.status === 'REJECTED' && inquiry.decidedAt && (
          <p>
            Zamítnuto: <DateTime value={inquiry.decidedAt} />
          </p>
        )}
        <p className="pt-1">{footerNotice(direction, inquiry.status)}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to={backUrl} className={buttonVariants({ variant: 'outline' })}>
          Zpět na poptávky
        </Link>
      </div>
    </section>
  );
}
