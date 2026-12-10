import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router';
import { useCurrentSession } from '@/features/auth';
import { OfferStatusChip } from '@/features/offers/OfferStatusChip';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { Button, buttonVariants } from '@/shared/ui/button';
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
  type InquiryDetail,
  type InquiryTab,
} from './inquiries-list.api';
import { InquiryStatusBadge, VerifiedBreederBadge } from './InquiryBadges';

function parseBackTab(
  raw: string | null,
  inquiry?: InquiryDetail | null,
): InquiryTab {
  if (raw === 'odeslane' || raw === 'prijate') return raw;
  return inquiry?.direction === 'SENT' ? 'odeslane' : 'prijate';
}

function recipientNotice(inquiry: InquiryDetail): string {
  switch (inquiry.status) {
    case 'PENDING':
      return 'Údaje o zájemci se zpřístupní po schválení poptávky.';
    case 'APPROVED':
      return 'Poptávka byla schválena. Kontaktní údaje protistrany jsou připravené ke zobrazení.';
    case 'REJECTED':
      return 'Poptávka byla zamítnuta. Kontaktní údaje zájemce nebyly zpřístupněny.';
    case 'EXPIRED':
      return 'Poptávka vypršela. Kontaktní údaje zájemce nebyly zpřístupněny.';
  }
}

function footerNotice(inquiry: InquiryDetail): string {
  if (inquiry.status === 'APPROVED') {
    return 'Kontaktní údaje jsou po schválení dostupné oběma účastníkům poptávky.';
  }
  if (inquiry.direction === 'RECEIVED') {
    return inquiry.status === 'PENDING'
      ? 'Kontaktní údaje zájemce zatím nejsou dostupné. Zpřístupní se oběma stranám po schválení poptávky.'
      : 'Kontaktní údaje zůstávají skryté.';
  }
  return inquiry.status === 'PENDING'
    ? 'O poptávce rozhoduje majitel nabídky. Kontaktní údaje se zpřístupní až po schválení poptávky.'
    : 'Kontaktní údaje nejsou u této poptávky dostupné.';
}

/**
 * US-08 (WF 02): Detail přijaté nebo odeslané poptávky.
 * U čekající poptávky nezobrazuje jméno, název stanice ani kontakty protistrany.
 */
export function InquiryDetailPage() {
  const { inquiryId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const { identity } = useCurrentSession();

  const query = useQuery(inquiryDetailQuery(identity.userId, inquiryId));
  const backTab = parseBackTab(searchParams.get('tab'), query.data);
  const backUrl = myInquiriesPath(backTab);

  const notFound = (
    <NotFoundPanel
      title="Poptávka není dostupná"
      to={backUrl}
      backLabel="Zpět na poptávky"
    >
      Poptávka neexistuje nebo k ní nemáte přístup.
    </NotFoundPanel>
  );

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
  if (!query.data) return notFound;

  const inquiry = query.data;
  const isReceived = inquiry.direction === 'RECEIVED';
  const canDecide =
    isReceived &&
    inquiry.status === 'PENDING' &&
    inquiry.offerStatus === 'ACTIVE';

  return (
    <section className="mx-auto max-w-3xl space-y-8">
      <div className="space-y-4">
        <Breadcrumb
          items={[
            { label: 'Moje poptávky', to: myInquiriesPath('prijate') },
            {
              label: isReceived ? 'Přijaté' : 'Odeslané',
              to: backUrl,
            },
            { label: 'Detail poptávky' },
          ]}
        />
        <PageHeader
          eyebrow="Detail poptávky"
          title={`Poptávka na nabídku ${inquiry.animalName}`}
        />
      </div>

      <Card className="flex flex-wrap items-start justify-between gap-4 rounded-2xl p-6">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-base font-semibold break-words text-brand">
              {inquiry.animalName}
            </p>
            <OfferStatusChip status={inquiry.offerStatus} />
          </div>
          <p className="text-sm text-muted-foreground">
            {inquiry.speciesLabel} · {inquiry.breedLabel} · {inquiry.regionName}
          </p>
          <p className="text-sm text-muted-foreground">
            Platí od <DateTime value={inquiry.offerValidFrom} /> · Do:{' '}
            {inquiry.offerValidTo ? (
              <DateTime value={inquiry.offerValidTo} />
            ) : (
              'Bez omezení'
            )}
          </p>
        </div>
        <InquiryStatusBadge
          status={inquiry.status}
          offerStatus={inquiry.offerStatus}
        />
      </Card>

      {isReceived && (
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-brand">Zájemce</h2>
          <Card className="flex flex-wrap items-center justify-between gap-4 rounded-2xl p-6">
            <p className="text-sm text-muted-foreground">
              {recipientNotice(inquiry)}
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
        <p className="pt-1">{footerNotice(inquiry)}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to={backUrl} className={buttonVariants({ variant: 'outline' })}>
          Zpět na poptávky
        </Link>

        {/* Připravený slot pro US-09 (Schválit / Zamítnout poptávku) */}
        {canDecide && (
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="outline"
              disabled
              title="Akce zamítnutí bude napojena v US-09"
            >
              Zamítnout
            </Button>
            <Button
              type="button"
              disabled
              title="Akce schválení bude napojena v US-09"
            >
              Schválit poptávku
            </Button>
          </div>
        )}

        {/* Připravený slot pro US-10 (Zobrazit kontaktní údaje po schválení) */}
        {inquiry.status === 'APPROVED' && (
          <Button
            type="button"
            disabled
            title="Zobrazení kontaktů bude napojeno v US-10"
          >
            Zobrazit kontakt
          </Button>
        )}
      </div>
    </section>
  );
}
