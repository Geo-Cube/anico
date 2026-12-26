import {
  InquiryIdSchema,
  type DecideInquiryInput,
  type InquiryRecordStatus,
  type ReceivedInquiryDetail,
  type SentInquiryDetail,
} from '@anico/shared-schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { breedLabel, speciesLabel } from '@/features/animals/api';
import { sessionGuard, useCurrentSession } from '@/features/auth';
import { regionName } from '@/features/offers/api';
import { OfferStatusChip } from '@/features/offers/OfferStatusChip';
import { apiErrorText } from '@/shared/lib/error-text';
import { isApiError } from '@/shared/lib/http';
import { Alert } from '@/shared/ui/alert';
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
  decideInquiry,
  INQUIRY_EXPIRY_REASON_LABEL,
  inquiryContactPath,
  inquiryDetailQuery,
  isInquiryDecisionStale,
  myInquiriesPath,
  type InquiryDirection,
} from './api';
import { ApproveInquiryDialog } from './ApproveInquiryDialog';
import { InquiryStatusBadge, VerifiedBreederBadge } from './InquiryBadges';
import { RejectInquiryDialog } from './RejectInquiryDialog';

const RECIPIENT_NOTICE: Record<InquiryRecordStatus, string> = {
  PENDING: 'Údaje o zájemci se zpřístupní po schválení poptávky.',
  APPROVED: 'Poptávka byla schválena.',
  REJECTED:
    'Poptávka byla zamítnuta. Kontaktní údaje zájemce nebyly zpřístupněny.',
  EXPIRED: 'Poptávka vypršela. Kontaktní údaje zájemce nebyly zpřístupněny.',
};

/** Chyby rozhodnutí zobrazené v dialogu; 409 a 410 místo toho obnoví detail. */
const DECISION_ERROR_TEXTS = {
  statuses: {
    400: 'Údaje pro potvrzení nejsou platné.',
    403: 'Nejdřív musí být ověřen váš chovatelský účet. Bez ověření nelze poptávky vyřizovat.',
    404: 'Poptávka nebo nabídka nebyla nalezena.',
  },
  fallback:
    'Rozhodnutí se nepodařilo uložit. Nic nebylo uloženo; zkuste to prosím znovu.',
};

const STALE_DECISION_TEXT = {
  409: 'Poptávka už byla mezitím vyřízena. Rozhodnutí nebylo uloženo, zobrazuji aktuální stav.',
  410: 'Nabídka již není aktivní. Rozhodnutí nebylo uloženo, zobrazuji aktuální stav.',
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
 * US-09: vlastník rozhodne o čekající poptávce na aktivní nabídku.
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

  return (
    <InquiryDetailView
      key={`${direction}-${inquiryId}`}
      userId={identity.userId}
      direction={direction}
      inquiryId={inquiryId}
      inquiry={query.data}
    />
  );
}

function InquiryDetailView({
  userId,
  direction,
  inquiryId,
  inquiry,
}: {
  userId: string;
  direction: InquiryDirection;
  inquiryId: string;
  inquiry: ReceivedInquiryDetail | SentInquiryDetail;
}) {
  const session = useCurrentSession();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<'approve' | 'reject' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [staleWarning, setStaleWarning] = useState<string | null>(null);

  const isReceived = direction === 'prijate';
  const backUrl = myInquiriesPath(direction);
  const { animal, offer } = inquiry;
  const detailKey = inquiryDetailQuery(userId, direction, inquiryId).queryKey;
  const receivedListKey = ['inquiries', 'received-list', userId] as const;
  const receivedInquiry = isReceived
    ? (inquiry as ReceivedInquiryDetail)
    : null;

  const decision = useMutation({
    mutationFn: async (input: DecideInquiryInput) => {
      const guard = sessionGuard(client);
      const result = await decideInquiry(
        offer.id,
        inquiryId,
        input,
        session.csrfToken,
      );
      return { guard, result };
    },
    onSuccess: async ({ guard, result }) => {
      // Odpověď z relace jiného účtu nesmí měnit cache ani stránku.
      if (!guard.isCurrent()) return;
      // Načítání detailu spuštěné před rozhodnutím by po dokončení vrátilo PENDING.
      await client.cancelQueries({ queryKey: detailKey });
      if (!guard.isCurrent()) return;
      client.setQueryData(detailKey, {
        ...inquiry,
        status: result.status,
        decidedAt: result.decidedAt,
      });
      setDialog(null);
      setStaleWarning(null);
      setNotice(
        result.status === 'APPROVED'
          ? 'Poptávka byla schválena. Kontaktní údaje jsou nyní dostupné oběma stranám.'
          : 'Poptávka byla zamítnuta. Kontaktní údaje zůstávají skryté.',
      );
      await client.invalidateQueries({ queryKey: receivedListKey });
    },
    // 409/410: poptávku mezitím vyřídil jiný požadavek nebo nabídka skončila. Server
    // aktuální stav nevrací, proto se detail načte znovu a zmizí neplatné akce.
    onError: async (error) => {
      if (!isApiError(error) || !isInquiryDecisionStale(error)) return;
      setDialog(null);
      setNotice(null);
      setStaleWarning(STALE_DECISION_TEXT[error.status as 409 | 410]);
      await Promise.all([
        client.invalidateQueries({ queryKey: detailKey }),
        client.invalidateQueries({ queryKey: receivedListKey }),
      ]);
    },
  });

  const openDialog = (next: 'approve' | 'reject') => {
    decision.reset();
    setStaleWarning(null);
    setDialog(next);
  };
  const closeDialog = () => {
    decision.reset();
    setDialog(null);
  };
  const dialogError =
    decision.isError && !isInquiryDecisionStale(decision.error)
      ? apiErrorText(decision.error, DECISION_ERROR_TEXTS)
      : null;

  const canDecide =
    isReceived && inquiry.status === 'PENDING' && offer.status === 'ACTIVE';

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

      {notice && <Alert onDismiss={() => setNotice(null)}>{notice}</Alert>}

      {staleWarning && (
        <Alert variant="warning" onDismiss={() => setStaleWarning(null)}>
          {staleWarning}
        </Alert>
      )}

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

      {receivedInquiry && (
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-brand">Zájemce</h2>
          <Card className="flex flex-wrap items-center justify-between gap-4 rounded-2xl p-6">
            <p className="text-sm text-muted-foreground">
              {RECIPIENT_NOTICE[inquiry.status]}
            </p>
            <VerifiedBreederBadge verified={receivedInquiry.senderVerified} />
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

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <Link to={backUrl} className={buttonVariants({ variant: 'outline' })}>
          Zpět na poptávky
        </Link>

        {canDecide && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap">
            <Button
              type="button"
              variant="destructive"
              disabled={decision.isPending}
              onClick={() => openDialog('reject')}
            >
              Zamítnout
            </Button>
            <Button
              type="button"
              disabled={decision.isPending}
              onClick={() => openDialog('approve')}
            >
              Schválit poptávku
            </Button>
          </div>
        )}

        {inquiry.status === 'APPROVED' && (
          <Link to={inquiryContactPath(inquiryId)} className={buttonVariants()}>
            Zobrazit kontakt
          </Link>
        )}
      </div>

      {receivedInquiry && (
        <>
          <ApproveInquiryDialog
            open={dialog === 'approve'}
            inquiry={receivedInquiry}
            isSaving={decision.isPending}
            error={dialog === 'approve' ? dialogError : null}
            onClose={closeDialog}
            onConfirm={() =>
              decision.mutate({ decision: 'APPROVED', consent: true })
            }
          />

          <RejectInquiryDialog
            open={dialog === 'reject'}
            inquiry={receivedInquiry}
            isSaving={decision.isPending}
            error={dialog === 'reject' ? dialogError : null}
            onClose={closeDialog}
            onConfirm={() => decision.mutate({ decision: 'REJECTED' })}
          />
        </>
      )}
    </section>
  );
}
