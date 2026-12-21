import { Link } from 'react-router';
import { cn } from '@/shared/lib/cn';
import { isApiError } from '@/shared/lib/http';
import { buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { DateTime } from '@/shared/ui/date-time';
import { InlineQueryError, LoadingText } from '@/shared/ui/state-panel';
import {
  ACCOUNT_STATE_LABEL,
  requestActionLabel,
  useBreederAccount,
  VERIFICATION_REQUEST_PATH,
} from './api';

const unverifiedMessages = {
  NOT_SUBMITTED: 'Žádost o ověření chovatele jste zatím neodeslali.',
  PENDING: 'Žádost o ověření čeká na posouzení administrátorem.',
  RETURNED: 'Žádost byla vrácena k doplnění.',
  REJECTED:
    'Žádost o ověření byla zamítnuta. Zamítnutí je konečné a další žádost už podat nelze.',
};

export function VerificationStatusCard() {
  const { isBreeder, account } = useBreederAccount();

  if (!isBreeder) return null;
  if (account.isPending)
    return (
      <Card className="p-6">
        <LoadingText>Načítám stav ověření účtu…</LoadingText>
      </Card>
    );
  if (account.isError)
    return (
      <InlineQueryError
        message={
          isApiError(account.error, 'forbidden')
            ? 'K zobrazení stavu ověření účtu nemáte oprávnění.'
            : 'Stav ověření účtu se nepodařilo načíst.'
        }
        onRetry={() => void account.refetch()}
        retrying={account.isFetching}
      />
    );

  const {
    accountState,
    verificationRequest,
    breedingStationName,
    breedingStationNumber,
  } = account.data;
  const approved = accountState === 'APPROVED';
  const reason =
    accountState === 'RETURNED'
      ? verificationRequest?.returnReason
      : accountState === 'REJECTED'
        ? verificationRequest?.rejectionReason
        : null;
  const action = requestActionLabel(accountState);

  return (
    <Card
      className={cn(
        'flex flex-col items-start gap-3 p-6',
        approved ? 'border-accent-foreground' : 'border-destructive',
      )}
    >
      <h2
        className={cn(
          'text-lg font-semibold',
          approved ? 'text-accent-foreground' : 'text-destructive',
        )}
      >
        {ACCOUNT_STATE_LABEL[accountState]}
      </h2>
      <p className="text-sm text-muted-foreground">
        {accountState === 'APPROVED'
          ? 'Váš chovatelský účet je ověřen. Můžete pokračovat ke svým zvířatům.'
          : unverifiedMessages[accountState]}
      </p>
      {reason && <p className="text-sm">Důvod: {reason}</p>}
      {verificationRequest && (
        <dl className="grid grid-cols-1 gap-x-4 sm:grid-cols-[auto_minmax(0,1fr)] gap-y-1 text-sm">
          <dt className="text-muted-foreground">Chovatelská stanice</dt>
          <dd>
            {breedingStationName ?? 'Neuvedeno'}
            {breedingStationNumber && ` (${breedingStationNumber})`}
          </dd>
          <dt className="text-muted-foreground">Žádost podána</dt>
          <dd>
            <DateTime value={verificationRequest.submittedAt} dateOnly />
          </dd>
          {verificationRequest.lastSubmittedAt !==
            verificationRequest.submittedAt && (
            <>
              <dt className="text-muted-foreground">Naposledy odesláno</dt>
              <dd>
                <DateTime
                  value={verificationRequest.lastSubmittedAt}
                  dateOnly
                />
              </dd>
            </>
          )}
          {verificationRequest.reviewedAt && (
            <>
              <dt className="text-muted-foreground">Datum rozhodnutí</dt>
              <dd>
                <DateTime value={verificationRequest.reviewedAt} dateOnly />
              </dd>
            </>
          )}
        </dl>
      )}
      {approved && (
        <Link to="/zvirata" className={buttonVariants()}>
          Pokračovat
        </Link>
      )}
      {action && (
        <Link to={VERIFICATION_REQUEST_PATH} className={buttonVariants()}>
          {action}
        </Link>
      )}
    </Card>
  );
}
