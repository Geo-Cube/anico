import type {
  AdminVerificationRequest,
  DecideVerificationRequestInput,
} from '@anico/shared-schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { sessionGuard, useCurrentSession } from '@/features/auth';
import { apiErrorText, type ErrorTexts } from '@/shared/lib/error-text';
import { contentTypeLabel } from '@/shared/lib/format';
import { Alert } from '@/shared/ui/alert';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { DateTime } from '@/shared/ui/date-time';
import { FileActions } from '@/shared/ui/file-actions';
import { eyebrowClassName, pageTitleClassName } from '@/shared/ui/page-header';
import {
  LoadingText,
  NotFoundPanel,
  QueryErrorState,
} from '@/shared/ui/state-panel';
import {
  breederName,
  decideRequest,
  decisionConflict,
  downloadCertificate,
  requestDetailKey,
  requestDetailQuery,
  STATUS_LABEL,
  verificationKey,
} from './api';
import { isQueueLocationState, PENDING_QUEUE_SEARCH } from './queue-location';
import { ApproveRequestDialog } from '@/features/review/ApproveRequestDialog';
import type { DecisionNoticeState } from '@/features/review/decision-notice';
import { RejectRequestDialog } from '@/features/review/RejectRequestDialog';
import { ReturnRequestDialog } from '@/features/review/ReturnRequestDialog';
import { StatusChip } from './StatusChip';

const CONFLICT_TEXT = {
  'already-decided':
    'Jiný administrátor už o této žádosti rozhodl. Zobrazuji uložený výsledek.',
  stale:
    'Chovatel mezitím žádost opravil. Zobrazuji aktuální podání; zkontrolujte ho a rozhodněte znovu.',
} as const;

const SAVED_TEXT = {
  APPROVED: 'Ověření účtu bylo schváleno.',
  REJECTED: 'Ověření účtu bylo zamítnuto.',
  RETURNED: 'Žádost byla vrácena chovateli k doplnění.',
} as const;

type DecisionKind = 'approve' | 'reject' | 'return';

const DECISION_ERROR_TEXTS: ErrorTexts = {
  statuses: {
    403: 'K posuzování žádostí nemáte oprávnění.',
    404: 'Žádost už neexistuje.',
    400: 'Rozhodnutí není platné. Zkontrolujte uvedený důvod (nejvýše 500 znaků).',
  },
  fallback:
    'Rozhodnutí se nepodařilo uložit kvůli chybě spojení. Zkuste to znovu.',
};

const CERTIFICATE_ERROR_TEXTS = {
  forbidden: 'K certifikátu nemáte oprávnění.',
  notFound: 'Certifikát nebyl nalezen.',
  failed: 'Certifikát se nepodařilo načíst. Zkuste to znovu.',
};

export function BreederRequestDetail() {
  const { requestId = '' } = useParams();
  const query = useQuery(requestDetailQuery(requestId));

  if (query.isPending) return <LoadingText>Načítám žádost…</LoadingText>;
  if (query.isError)
    return (
      <QueryErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
        notFound={
          <NotFoundPanel
            title="Žádost nebyla nalezena"
            titleId="breeder-detail-missing-title"
            to={{ pathname: '..', search: PENDING_QUEUE_SEARCH }}
            backLabel="Zpět na žádosti"
          >
            Žádost o ověření s tímto označením neexistuje.
          </NotFoundPanel>
        }
      />
    );
  return <RequestReview request={query.data} />;
}

function RequestReview({ request }: { request: AdminVerificationRequest }) {
  const { breeder } = request;
  const session = useCurrentSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { state } = useLocation();
  const queueSearch = isQueueLocationState(state)
    ? state.queueSearch
    : PENDING_QUEUE_SEARCH;

  // Revize, kterou administrátor viděl při otevření dialogu; rozhodnutí ji
  // posílá, takže nikdy neschválí novější, nezkontrolované podání.
  const [openDialog, setOpenDialog] = useState<{
    kind: DecisionKind;
    revision: number;
  } | null>(null);
  const [conflict, setConflict] = useState<keyof typeof CONFLICT_TEXT | null>(
    null,
  );

  const fullName = breederName(request);
  const certificate = request.breedingStationCertificate;

  const decide = useMutation({
    mutationFn: (input: DecideVerificationRequestInput) =>
      decideRequest(request.id, input, session.csrfToken),
    onMutate: () => {
      setConflict(null);
      return { session: sessionGuard(client) };
    },
    onSuccess: async (saved, _input, { session }) => {
      // Odpověď z relace jiného účtu nesmí měnit cache ani přesměrovat.
      if (!session.isCurrent()) return;
      client.setQueryData(requestDetailKey(request.id), saved);
      await client.invalidateQueries({ queryKey: verificationKey });
      if (!session.isCurrent()) return;
      if (saved.status === 'PENDING') return;
      const notice: DecisionNoticeState = {
        notice: SAVED_TEXT[saved.status],
      };
      void navigate(
        { pathname: '..', search: PENDING_QUEUE_SEARCH },
        { state: notice },
      );
    },
    onError: async (error, _input, context) => {
      // Totéž pro 409: `current` po odhlášení nebo změně účtu nesmí zpět do cache.
      if (!context?.session.isCurrent()) return;
      const found = decisionConflict(error);
      if (!found) return;
      setOpenDialog(null);
      setConflict(found.reason);
      if (found.current)
        client.setQueryData(requestDetailKey(request.id), found.current);
      await client.invalidateQueries({
        queryKey: verificationKey,
        // Detail without a valid `current` must be reloaded; otherwise keep it.
        predicate: (query) =>
          !found.current ||
          query.queryKey.join('/') !== requestDetailKey(request.id).join('/'),
      });
    },
  });

  const isSaving = decide.isPending;
  const decisionErrorMessage =
    decide.isError && !decisionConflict(decide.error)
      ? apiErrorText(decide.error, DECISION_ERROR_TEXTS)
      : null;
  const isOwnDecision = request.reviewedBy === session.identity.userId;
  // Žádost se mezitím změnila (obnovení detailu): dialog se zavře a admin musí
  // aktuální podání zkontrolovat znovu. Během ukládání platí odeslaná revize.
  const outdated =
    openDialog !== null &&
    !isSaving &&
    !decide.isSuccess &&
    (openDialog.revision !== request.revision || request.status !== 'PENDING')
      ? request.status === 'PENDING'
        ? 'stale'
        : 'already-decided'
      : null;
  const dialog = outdated ? null : openDialog;
  const shownConflict = conflict ?? outdated;

  const openDecision = (kind: DecisionKind) => {
    decide.reset();
    setConflict(null);
    setOpenDialog({ kind, revision: request.revision });
  };

  return (
    <section
      className="flex flex-col gap-6"
      aria-labelledby="breeder-detail-title"
    >
      <div className="flex flex-col gap-1">
        <Breadcrumb
          items={[
            {
              label: 'Žádosti chovatelů',
              to: { pathname: '..', search: queueSearch },
            },
            { label: fullName },
          ]}
        />
        <h1 id="breeder-detail-title" className={pageTitleClassName}>
          Posoudit žádost chovatele
        </h1>
      </div>

      {shownConflict && (
        <Alert variant="warning">{CONFLICT_TEXT[shownConflict]}</Alert>
      )}
      {decisionErrorMessage !== null && dialog === null && (
        <Alert variant="error">{decisionErrorMessage}</Alert>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-4 p-6">
          <div className="flex flex-col gap-1">
            <p className={eyebrowClassName}>Chovatel</p>
            <h2 className="text-lg font-semibold">{fullName}</h2>
            <p className="text-sm text-muted-foreground">
              {breeder.emailAddress ?? 'E-mail neuveden'}
            </p>
          </div>
          <dl className="grid grid-cols-1 gap-x-4 sm:grid-cols-[auto_minmax(0,1fr)] gap-y-2 text-sm">
            <dt className="font-semibold">Chovatelská stanice</dt>
            <dd>{breeder.breedingStationName ?? 'Neuvedeno'}</dd>
            <dt className="font-semibold">Registrační číslo</dt>
            <dd>{breeder.breedingStationNumber ?? 'Neuvedeno'}</dd>
            <dt className="font-semibold">Odesláno</dt>
            <dd>
              <DateTime value={request.submittedAt} />
            </dd>
            {request.lastSubmittedAt !== request.submittedAt && (
              <>
                <dt className="font-semibold">Naposledy odesláno</dt>
                <dd>
                  <DateTime value={request.lastSubmittedAt} />
                  {request.revision > 1 && ` (verze ${request.revision})`}
                </dd>
              </>
            )}
          </dl>
        </Card>

        <Card className="flex flex-col justify-between gap-4 p-6">
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold">Přiložený soubor</h2>
              <h3 className="text-sm text-muted-foreground">
                Certifikát stanice
              </h3>
            </div>
            <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/50 p-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                <FileText aria-hidden="true" className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium break-all">
                  {certificate.fileName}
                </p>
                <p className="text-xs text-muted-foreground">
                  Formát: {contentTypeLabel(certificate.contentType)}
                </p>
              </div>
            </div>
          </div>
          <FileActions
            load={() => downloadCertificate(request.id)}
            fileName={certificate.fileName}
            contentType={certificate.contentType}
            errorTexts={CERTIFICATE_ERROR_TEXTS}
            size="default"
            className="grid grid-cols-1 sm:grid-cols-2 [&>p]:col-span-full"
          />
        </Card>
      </div>

      <Card className="flex flex-col items-start gap-3 p-6">
        <p className={eyebrowClassName}>Stav žádosti</p>
        <StatusChip status={request.status} />
        {request.status === 'PENDING' && request.revision > 1 && (
          <p className="text-sm font-semibold">
            Opravené podání (verze {request.revision})
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          {request.status === 'RETURNED'
            ? 'Žádost čeká na opravu od chovatele. Rozhodnout bude možné po jejím opětovném odeslání.'
            : 'Údaje a přílohu porovnejte s příslušnou evidencí chovu.'}
        </p>
        {request.reviewedAt && (
          <div className="flex flex-col gap-2 border-t border-border pt-3 text-sm">
            <dl className="grid grid-cols-1 gap-x-4 sm:grid-cols-[auto_minmax(0,1fr)] gap-y-1">
              <dt className="font-semibold">Rozhodl (ID administrátora)</dt>
              <dd>
                <code className="break-all">{request.reviewedBy}</code>
                {isOwnDecision && ' (vy)'}
              </dd>
              <dt className="font-semibold">Rozhodnuto</dt>
              <dd>
                <DateTime value={request.reviewedAt} />
              </dd>
            </dl>
            {request.rejectionReason && (
              <p className="text-destructive">
                <strong className="font-semibold">Důvod zamítnutí:</strong>{' '}
                {request.rejectionReason}
              </p>
            )}
            {request.returnReason && (
              <p>
                <strong className="font-semibold">Důvod vrácení:</strong>{' '}
                {request.returnReason}
              </p>
            )}
          </div>
        )}
      </Card>

      {request.reviewHistory.length >
        (request.status === 'PENDING' ? 0 : 1) && (
        <Card className="flex flex-col gap-3 p-6">
          <h2 id="review-history-title" className="text-lg font-semibold">
            Historie posouzení
          </h2>
          <ol
            aria-labelledby="review-history-title"
            className="flex flex-col divide-y divide-border text-sm"
          >
            {request.reviewHistory.map((review) => (
              <li
                key={`${review.revision}-${review.reviewedAt}`}
                className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0"
              >
                <p>
                  <strong className="font-semibold">
                    {STATUS_LABEL[review.decision]}
                  </strong>{' '}
                  <span className="text-muted-foreground">
                    · verze {review.revision} ·{' '}
                    <DateTime value={review.reviewedAt} />
                  </span>
                </p>
                {review.reason && (
                  <p>
                    <span className="font-semibold">Důvod:</span>{' '}
                    {review.reason}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </Card>
      )}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <Button
          variant="outline"
          onClick={() => void navigate({ pathname: '..', search: queueSearch })}
          disabled={isSaving}
        >
          Zpět na žádosti
        </Button>
        {request.status === 'PENDING' && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap">
            <Button
              variant="destructive"
              onClick={() => openDecision('reject')}
              disabled={isSaving}
            >
              Zamítnout
            </Button>
            <Button
              variant="outline"
              onClick={() => openDecision('return')}
              disabled={isSaving}
            >
              Vrátit k doplnění
            </Button>
            <Button onClick={() => openDecision('approve')} disabled={isSaving}>
              Schválit ověření
            </Button>
          </div>
        )}
      </div>

      <ApproveRequestDialog
        open={dialog?.kind === 'approve'}
        isSaving={isSaving}
        title="Schválit ověření"
        description={
          <>
            Opravdu chcete ověřit chovatele <strong>{fullName}</strong>?
            Rozhodnutí je konečné a nelze ho změnit.
          </>
        }
        error={dialog?.kind === 'approve' ? decisionErrorMessage : null}
        onClose={() => setOpenDialog(null)}
        onConfirm={() =>
          dialog &&
          decide.mutate({ decision: 'APPROVED', revision: dialog.revision })
        }
      />
      <RejectRequestDialog
        open={dialog?.kind === 'reject'}
        isSaving={isSaving}
        error={dialog?.kind === 'reject' ? decisionErrorMessage : null}
        title="Zamítnout žádost"
        placeholder="Např.: Na certifikátu není čitelné registrační číslo stanice."
        note="Důvod se chovateli zobrazí u výsledku posouzení. Zamítnutí je konečné."
        onClose={() => setOpenDialog(null)}
        onConfirm={(reason) =>
          dialog &&
          decide.mutate({
            decision: 'REJECTED',
            revision: dialog.revision,
            rejectionReason: reason,
          })
        }
      />
      <ReturnRequestDialog
        open={dialog?.kind === 'return'}
        isSaving={isSaving}
        error={dialog?.kind === 'return' ? decisionErrorMessage : null}
        title="Vrátit žádost k doplnění"
        placeholder="Např.: Nahrajte čitelný sken certifikátu včetně registračního čísla stanice."
        note="Důvod uvidí chovatel u žádosti; podle něj žádost opraví a odešle znovu."
        onClose={() => setOpenDialog(null)}
        onConfirm={(reason) =>
          dialog &&
          decide.mutate({
            decision: 'RETURNED',
            revision: dialog.revision,
            returnReason: reason,
          })
        }
      />
    </section>
  );
}
