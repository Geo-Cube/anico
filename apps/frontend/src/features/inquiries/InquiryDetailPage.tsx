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

export function InquiryDetailPage({
  direction,
}: {
  direction: InquiryDirection;
}) {
  const { inquiryId = '' } = useParams();
  const { identity } = useCurrentSession();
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
    <section className="mx-auto max-w-3xl space-y-6">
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

      <Card className="space-y-4 rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <p className="text-base font-semibold text-brand">{animal.name}</p>
            <p className="text-sm text-muted-foreground">
              {speciesLabel(animal.species)} · {breedLabel(animal)} ·{' '}
              {regionName(offer.regionId)}
            </p>
          </div>
          <InquiryStatusBadge
            status={inquiry.status}
            expiredReason={inquiry.expiredReason}
          />
        </div>

        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Odesláno</dt>
            <dd className="font-medium">
              <DateTime value={inquiry.submittedAt} />
            </dd>
          </div>
          {inquiry.decidedAt && (
            <div>
              <dt className="text-muted-foreground">
                {inquiry.status === 'APPROVED' ? 'Schváleno' : 'Rozhodnuto'}
              </dt>
              <dd className="font-medium">
                <DateTime value={inquiry.decidedAt} />
              </dd>
            </div>
          )}
          <div className="flex items-center gap-2">
            <dt className="text-muted-foreground">Stav nabídky</dt>
            <dd>
              <OfferStatusChip status={offer.status} />
            </dd>
          </div>
          {inquiry.expiredReason && (
            <div>
              <dt className="text-muted-foreground">Důvod vypršení</dt>
              <dd className="font-medium">
                {INQUIRY_EXPIRY_REASON_LABEL[inquiry.expiredReason]}
              </dd>
            </div>
          )}
        </dl>
      </Card>

      {receivedInquiry && (
        <Card className="space-y-3 rounded-2xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-brand">Zájemce</h2>
            <VerifiedBreederBadge verified={receivedInquiry.senderVerified} />
          </div>
          <p className="text-sm text-muted-foreground">
            {RECIPIENT_NOTICE[inquiry.status]}
          </p>
        </Card>
      )}

      <Card className="space-y-2 rounded-2xl p-6">
        <h2 className="text-base font-semibold text-brand">Zpráva</h2>
        <p className="text-sm whitespace-pre-wrap">{inquiry.message}</p>
      </Card>

      <p className="text-xs text-muted-foreground">
        {footerNotice(direction, inquiry.status)}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <Link to={backUrl} className={buttonVariants({ variant: 'outline' })}>
          Zpět na poptávky
        </Link>

        {canDecide && (
          <div className="flex flex-wrap gap-2">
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
