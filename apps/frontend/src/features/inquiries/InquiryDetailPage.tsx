import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ShieldCheck, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { sessionGuard, useCurrentSession } from '@/features/auth';
import { apiErrorText } from '@/shared/lib/error-text';
import { Alert } from '@/shared/ui/alert';
import { Button, buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { DateTime } from '@/shared/ui/date-time';
import { eyebrowClassName, pageTitleClassName } from '@/shared/ui/page-header';
import {
  LoadingText,
  NotFoundPanel,
  QueryErrorState,
} from '@/shared/ui/state-panel';
import {
  approveInquiry,
  inquiryConflictDetail,
  inquiryDetailKey,
  inquiryDetailQuery,
  receivedInquiriesKey,
  rejectInquiry,
} from './api';
import { ApproveInquiryDialog } from './ApproveInquiryDialog';
import { InquiryError } from './InquiryError';
import { InquiryStatusChip } from './InquiryStatusChip';
import { RejectInquiryDialog } from './RejectInquiryDialog';
import type { ReceivedInquiryDetail } from './types';

const backToInquiries = (
  <Link
    to="/poptavky"
    className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
  >
    <ArrowLeft className="size-4" aria-hidden />
    Zpět na poptávky
  </Link>
);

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

export function InquiryDetailPage() {
  const { inquiryId = '' } = useParams();
  const query = useQuery(inquiryDetailQuery(inquiryId));

  if (query.isPending) return <LoadingText>Načítám poptávku…</LoadingText>;
  if (query.isError)
    return (
      <section className="space-y-4">
        {backToInquiries}
        <QueryErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
          notFound={
            <NotFoundPanel
              title="Poptávka nebyla nalezena"
              to="/poptavky"
              backLabel="Zpět na poptávky"
            >
              Poptávka s tímto označením neexistuje nebo k ní nemáte přístup.
            </NotFoundPanel>
          }
        />
      </section>
    );

  return <InquiryDetailView key={query.data.inquiryId} inquiry={query.data} />;
}

function InquiryDetailView({ inquiry }: { inquiry: ReceivedInquiryDetail }) {
  const session = useCurrentSession();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<'approve' | 'reject' | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [conflictWarning, setConflictWarning] = useState<string | null>(null);

  const syncAfterDecision = async (
    updated: ReceivedInquiryDetail,
    guard: ReturnType<typeof sessionGuard>,
  ) => {
    if (!guard.isCurrent()) return;
    client.setQueryData(inquiryDetailKey(inquiry.inquiryId), updated);
    await client.invalidateQueries({ queryKey: receivedInquiriesKey });
  };

  const approveMutation = useMutation({
    mutationFn: async (consentConfirmed: boolean) => {
      const guard = sessionGuard(client);
      const result = await approveInquiry(
        inquiry.inquiryId,
        consentConfirmed,
        session.csrfToken,
      );
      return { guard, result };
    },
    onSuccess: async ({ guard, result }) => {
      if (!guard.isCurrent()) return;
      const updated: ReceivedInquiryDetail = {
        ...inquiry,
        status: 'APPROVED',
        decidedAt: result.decidedAt,
      };
      await syncAfterDecision(updated, guard);
      if (!guard.isCurrent()) return;
      setDialog(null);
      setConflictWarning(null);
      setBannerNotice(
        'Poptávka byla schválena. Kontaktní údaje jsou nyní dostupné oběma stranám.',
      );
    },
    onError: async (error, _vars, _ctx) => {
      const conflict = inquiryConflictDetail(error);
      if (conflict) {
        client.setQueryData(inquiryDetailKey(inquiry.inquiryId), conflict);
        await client.invalidateQueries({ queryKey: receivedInquiriesKey });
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
      const result = await rejectInquiry(inquiry.inquiryId, session.csrfToken);
      return { guard, result };
    },
    onSuccess: async ({ guard, result }) => {
      if (!guard.isCurrent()) return;
      const updated: ReceivedInquiryDetail = {
        ...inquiry,
        status: 'REJECTED',
        decidedAt: result.decidedAt,
      };
      await syncAfterDecision(updated, guard);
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
        client.setQueryData(inquiryDetailKey(inquiry.inquiryId), conflict);
        await client.invalidateQueries({ queryKey: receivedInquiriesKey });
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

  const canDecide = inquiry.status === 'PENDING' && inquiry.offerIsActive;

  return (
    <section className="space-y-6">
      <div className="space-y-3">
        {backToInquiries}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className={eyebrowClassName}>Detail poptávky</p>
            <h1 className={pageTitleClassName}>
              Poptávka na nabídku {inquiry.animalName}
            </h1>
          </div>
          <InquiryStatusChip status={inquiry.status} />
        </div>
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-brand">
              {inquiry.animalName}
            </h2>
            <p className="text-sm text-muted-foreground">
              {inquiry.offerRegion} ·{' '}
              {inquiry.offerIsActive ? 'Aktivní nabídka' : 'Neaktivní nabídka'}
            </p>
          </div>
          <InquiryStatusChip status={inquiry.status} />
        </div>

        <dl className="grid gap-2 text-sm sm:grid-cols-2">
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
        </dl>
      </Card>

      <Card className="space-y-3 rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-brand">Zájemce</h2>
          {inquiry.applicant.isVerified && (
            <span className="inline-flex items-center gap-1 rounded-md border border-accent-foreground/20 bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground">
              <ShieldCheck className="size-3.5" aria-hidden />
              Ověřený chovatel
            </span>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {inquiry.status === 'APPROVED'
            ? 'Jméno, e-mail a chovatelskou stanici zobrazíte v kontaktu.'
            : inquiry.status === 'REJECTED'
              ? 'Poptávka byla zamítnuta; kontaktní údaje zůstávají skryté.'
              : 'Kontaktní údaje se zpřístupní až po schválení poptávky.'}
        </p>
      </Card>

      <Card className="space-y-2 rounded-2xl p-6">
        <h2 className="text-base font-semibold text-brand">Zpráva zájemce</h2>
        <p className="text-sm whitespace-pre-wrap">{inquiry.message}</p>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <Link to="/poptavky" className={buttonVariants({ variant: 'outline' })}>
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
              to={`/poptavky/${encodeURIComponent(inquiry.inquiryId)}/kontakt`}
              className={buttonVariants()}
            >
              <UserCheck aria-hidden />
              Zobrazit kontakt
            </Link>
          )}
        </div>
      </div>

      <ApproveInquiryDialog
        open={dialog === 'approve'}
        inquiry={inquiry}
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
        inquiry={inquiry}
        isSaving={rejectMutation.isPending}
        error={activeDialogError}
        onClose={() => {
          rejectMutation.reset();
          setDialog(null);
        }}
        onConfirm={() => rejectMutation.mutate()}
      />
    </section>
  );
}
