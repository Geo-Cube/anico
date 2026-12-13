import {
  InquiryIdSchema,
  type InquiryRecordStatus,
  type ReceivedInquiryDetail,
  type SentInquiryDetail,
} from '@anico/shared-schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { breedLabel, speciesLabel } from '@/features/animals/api';
import { sessionGuard, useCurrentSession } from '@/features/auth';
import { regionName } from '@/features/offers/api';
import { OfferStatusChip } from '@/features/offers/OfferStatusChip';
import { apiErrorText } from '@/shared/lib/error-text';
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
  approveInquiry,
  INQUIRY_EXPIRY_REASON_LABEL,
  inquiryConflictDetail,
  inquiryDetailQuery,
  myInquiriesPath,
  rejectInquiry,
  type InquiryDirection,
} from './api';
import { ApproveInquiryDialog } from './ApproveInquiryDialog';
import { InquiryStatusBadge, VerifiedBreederBadge } from './InquiryBadges';
import { InquiryError } from './InquiryError';
import { RejectInquiryDialog } from './RejectInquiryDialog';

const RECIPIENT_NOTICE: Record<InquiryRecordStatus, string> = {
  PENDING: 'Údaje o zájemci se zpřístupní po schválení poptávky.',
  APPROVED: 'Poptávka byla schválena.',
  REJECTED:
    'Poptávka byla zamítnuta. Kontaktní údaje zájemce nebyly zpřístupněny.',
  EXPIRED: 'Poptávka vypršela. Kontaktní údaje zájemce nebyly zpřístupněny.',
};

const ACTION_ERROR_TEXTS = {
  codes: {
    'Inquiry already decided':
      'Tato poptávka už byla vyřízena. Zobrazuji aktuální stav poptávky.',
    'Offer is not active':
      'Nabídka již není aktivní. Rozhodnutí nebylo uloženo.',
    'Consent required':
      'Pro schválení poptávky je povinný souhlas se zpřístupněním kontaktních údajů.',
  },
  statuses: {
    400: 'Údaje pro potvrzení nejsou platné.',
    403: 'O této poptávce může rozhodnout pouze vlastník aktivní nabídky.',
    404: 'Poptávka nebyla nalezena.',
    409: 'Poptávka už byla mezitím vyřízena nebo nabídka již není aktivní.',
  },
  fallback:
    'Rozhodnutí se nepodařilo uložit. Nic nebylo částečně uloženo; zkuste to prosím znovu.',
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
  inquiry: initialInquiry,
}: {
  userId: string;
  direction: InquiryDirection;
  inquiryId: string;
  inquiry: ReceivedInquiryDetail | SentInquiryDetail;
}) {
  const session = useCurrentSession();
  const client = useQueryClient();
  const [inquiry, setInquiry] = useState(initialInquiry);
  const [dialog, setDialog] = useState<'approve' | 'reject' | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [conflictWarning, setConflictWarning] = useState<string | null>(null);

  const isReceived = direction === 'prijate';
  const backUrl = myInquiriesPath(direction);
  const { animal, offer } = inquiry;

  const detailKey = inquiryDetailQuery(userId, direction, inquiryId).queryKey;

  const receivedInquiry: ReceivedInquiryDetail | null = isReceived
    ? (inquiry as ReceivedInquiryDetail)
    : null;

  const syncAfterDecision = async (
    nextStatus: 'APPROVED' | 'REJECTED',
    decidedAt: string,
    guard: ReturnType<typeof sessionGuard>,
  ) => {
    if (!guard.isCurrent()) return;
    const updated = {
      ...inquiry,
      status: nextStatus,
      decidedAt,
    };
    setInquiry(updated);
    client.setQueryData(detailKey, updated);
    await client.invalidateQueries({
      queryKey: ['inquiries', 'received-list', userId],
    });
  };

  const approveMutation = useMutation({
    mutationFn: async (consentConfirmed: boolean) => {
      const guard = sessionGuard(client);
      const result = await approveInquiry(
        inquiryId,
        consentConfirmed,
        session.csrfToken,
      );
      return { guard, result };
    },
    onSuccess: async ({ guard, result }) => {
      if (!guard.isCurrent()) return;
      await syncAfterDecision('APPROVED', result.decidedAt, guard);
      if (!guard.isCurrent()) return;
      setDialog(null);
      setConflictWarning(null);
      setBannerNotice(
        'Poptávka byla schválena. Kontaktní údaje jsou nyní dostupné oběma stranám.',
      );
    },
    onError: async (error) => {
      const conflict = inquiryConflictDetail(error);
      if (conflict) {
        setInquiry(conflict);
        client.setQueryData(detailKey, conflict);
        await client.invalidateQueries({
          queryKey: ['inquiries', 'received-list', userId],
        });
        setDialog(null);
        setConflictWarning(
          'Poptávka už byla mezitím vyřízena nebo nabídka již není aktivní. Zobrazuji aktuální stav.',
        );
      }
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async () => {
      const guard = sessionGuard(client);
      const result = await rejectInquiry(inquiryId, session.csrfToken);
      return { guard, result };
    },
    onSuccess: async ({ guard, result }) => {
      if (!guard.isCurrent()) return;
      await syncAfterDecision('REJECTED', result.decidedAt, guard);
      if (!guard.isCurrent()) return;
      setDialog(null);
      setConflictWarning(null);
      setBannerNotice(
        'Poptávka byla zamítnuta. Kontaktní údaje zůstávají skryté.',
      );
    },
    onError: async (error) => {
      const conflict = inquiryConflictDetail(error);
      if (conflict) {
        setInquiry(conflict);
        client.setQueryData(detailKey, conflict);
        await client.invalidateQueries({
          queryKey: ['inquiries', 'received-list', userId],
        });
        setDialog(null);
        setConflictWarning(
          'Poptávka už byla mezitím vyřízena nebo nabídka již není aktivní. Zobrazuji aktuální stav.',
        );
      }
    },
  });

  const isSaving = approveMutation.isPending || rejectMutation.isPending;
  const activeDialogError =
    dialog === 'approve' && approveMutation.isError
      ? apiErrorText(approveMutation.error, ACTION_ERROR_TEXTS)
      : dialog === 'reject' && rejectMutation.isError
        ? apiErrorText(rejectMutation.error, ACTION_ERROR_TEXTS)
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

      {bannerNotice && (
        <Alert onDismiss={() => setBannerNotice(null)}>{bannerNotice}</Alert>
      )}

      {conflictWarning && (
        <Alert variant="warning" onDismiss={() => setConflictWarning(null)}>
          {conflictWarning}
        </Alert>
      )}

      {dialog === null && approveMutation.isError && (
        <InquiryError
          error={approveMutation.error}
          onDismiss={() => approveMutation.reset()}
        />
      )}

      {dialog === null && rejectMutation.isError && (
        <InquiryError
          error={rejectMutation.error}
          onDismiss={() => rejectMutation.reset()}
        />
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

      {isReceived && receivedInquiry && (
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

        <div className="flex flex-wrap gap-2">
          {canDecide && (
            <>
              <Button
                type="button"
                variant="destructive"
                disabled={isSaving}
                onClick={() => {
                  rejectMutation.reset();
                  setConflictWarning(null);
                  setDialog('reject');
                }}
              >
                Zamítnout
              </Button>
              <Button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  approveMutation.reset();
                  setConflictWarning(null);
                  setDialog('approve');
                }}
              >
                Schválit poptávku
              </Button>
            </>
          )}

          {inquiry.status === 'APPROVED' && (
            <Link
              to={`/moje-poptavky/${direction}/${encodeURIComponent(inquiryId)}/kontakt`}
              className={buttonVariants()}
            >
              <UserCheck aria-hidden />
              Zobrazit kontakt
            </Link>
          )}
        </div>
      </div>

      {receivedInquiry && (
        <>
          <ApproveInquiryDialog
            open={dialog === 'approve'}
            inquiry={receivedInquiry}
            isSaving={approveMutation.isPending}
            error={activeDialogError}
            onClose={() => {
              approveMutation.reset();
              setDialog(null);
            }}
            onConfirm={(consentConfirmed) =>
              approveMutation.mutate(consentConfirmed)
            }
          />

          <RejectInquiryDialog
            open={dialog === 'reject'}
            inquiry={receivedInquiry}
            isSaving={rejectMutation.isPending}
            error={activeDialogError}
            onClose={() => {
              rejectMutation.reset();
              setDialog(null);
            }}
            onConfirm={() => rejectMutation.mutate()}
          />
        </>
      )}
    </section>
  );
}
