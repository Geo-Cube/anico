import type { MyOffer } from '@anico/shared-schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, Megaphone } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { breedLabel, speciesLabel } from '@/features/animals/api';
import { AnimalError } from '@/features/animals/AnimalError';
import { sessionGuard, useCurrentSession } from '@/features/auth';
import { Alert } from '@/shared/ui/alert';
import { Button, buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { DateTime } from '@/shared/ui/date-time';
import { ConfirmDialog } from '@/shared/ui/dialog';
import { PageHeader } from '@/shared/ui/page-header';
import { LoadingText, StatePanel } from '@/shared/ui/state-panel';
import {
  createdOfferIdOf,
  createdOfferQuery,
  createdOfferText,
  myOffersQuery,
  offerKey,
  offerPath,
  regionName,
  withdrawErrorText,
  withdrawOffer,
} from './api';
import { OfferStatusChip } from './OfferStatusChip';

/**
 * Potvrzení zveřejnění. Historie nese jen ID nabídky; text se skládá z cache pod ID
 * aktuálního uživatele, takže po přepnutí účtu (i návratem v historii) se nezobrazí.
 */
function CreatedOfferMessage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { identity } = useCurrentSession();
  const offerId = createdOfferIdOf(location.state);
  const created = useQuery({
    ...createdOfferQuery(identity.userId, offerId ?? ''),
    enabled: offerId !== null,
  });
  if (!created.data) return null;
  return (
    <Alert
      onDismiss={() =>
        void navigate(
          { pathname: location.pathname, search: location.search },
          { replace: true, state: null },
        )
      }
    >
      <p className="flex items-start gap-2">
        <CircleCheck aria-hidden />
        {createdOfferText(created.data)}
      </p>
    </Alert>
  );
}

function OfferRow({
  offer,
  onWithdraw,
}: {
  offer: MyOffer;
  onWithdraw: (offer: MyOffer) => void;
}) {
  const { animal } = offer;
  return (
    <li>
      <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={offerPath(offer.id)}
              className="font-semibold break-words text-brand hover:underline"
            >
              {animal.name}
            </Link>
            <OfferStatusChip status={offer.status} />
          </div>
          <p className="text-sm text-muted-foreground">
            {speciesLabel(animal.species)} · {breedLabel(animal)} ·{' '}
            {regionName(offer.regionId)}
          </p>
          <p className="text-sm text-muted-foreground">
            Platí od <DateTime value={offer.validFrom} /> · Do:{' '}
            {offer.validTo ? <DateTime value={offer.validTo} /> : 'Bez omezení'}
            {offer.withdrawnAt && (
              <>
                {' '}
                · Stažena <DateTime value={offer.withdrawnAt} />
              </>
            )}
          </p>
        </div>
        {offer.canWithdraw && (
          <Button variant="destructive" onClick={() => onWithdraw(offer)}>
            Stáhnout nabídku
          </Button>
        )}
      </Card>
    </li>
  );
}

/**
 * US-04: nabídky přihlášeného chovatele ve všech stavech a jejich stažení.
 * Novou nabídku chovatel zveřejní z detailu zvířete.
 */
export function MyOffersPage() {
  const { identity } = useCurrentSession();
  // Výběr v dialogu stažení i hláška patří účtu, který je vytvořil. Po změně
  // identity (i na otevřené stránce) se stránka připojí znovu: dialog se zavře
  // a lokální stav s jménem zvířete předchozího účtu zmizí.
  return <MyOffersView key={identity.userId} />;
}

function MyOffersView() {
  const query = useQuery(myOffersQuery);
  const session = useCurrentSession();
  const client = useQueryClient();
  const [withdrawing, setWithdrawing] = useState<MyOffer | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const withdraw = useMutation({
    mutationFn: async (offer: MyOffer) => {
      const guard = sessionGuard(client);
      await withdrawOffer(offer.id, session.csrfToken);
      return { guard, name: offer.animal.name };
    },
    onSuccess: async ({ guard, name }) => {
      if (!guard.isCurrent()) return;
      setWithdrawing(null);
      setResult(`Nabídka zvířete ${name} byla stažena.`);
      await client.invalidateQueries({ queryKey: offerKey });
    },
    // 409: stav se mezitím změnil (stažená/vypršelá jinde), seznam je zastaralý.
    onError: () => client.invalidateQueries({ queryKey: offerKey }),
  });

  const animalsLink = (
    <Link to="/zvirata" className={buttonVariants()}>
      <Megaphone aria-hidden />
      Zveřejnit nabídku
    </Link>
  );

  return (
    <section className="space-y-8">
      <PageHeader
        eyebrow="Nabídky krytí"
        title="Moje nabídky"
        description="Nabídku zveřejníte z detailu svého zvířete. Zveřejněnou nabídku nelze upravit, jen stáhnout."
        actions={animalsLink}
      />
      <CreatedOfferMessage />
      {result && (
        <Alert onDismiss={() => setResult(null)}>
          <p>{result}</p>
        </Alert>
      )}
      {query.isPending ? (
        <LoadingText>Načítám nabídky…</LoadingText>
      ) : query.isError ? (
        <AnimalError
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : query.data.items.length === 0 ? (
        <StatePanel
          icon={<Megaphone />}
          title="Zatím nemáte žádnou nabídku"
          action={animalsLink}
        >
          Vyberte zvíře a zveřejněte k němu nabídku krytí.
        </StatePanel>
      ) : (
        <ul className="space-y-3" aria-label="Moje nabídky">
          {query.data.items.map((offer) => (
            <OfferRow
              key={offer.id}
              offer={offer}
              onWithdraw={(target) => {
                withdraw.reset();
                setResult(null);
                setWithdrawing(target);
              }}
            />
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={withdrawing !== null}
        isSaving={withdraw.isPending}
        title={`Stáhnout nabídku zvířete ${withdrawing?.animal.name ?? ''}?`}
        confirmLabel="Stáhnout nabídku"
        confirmVariant="destructive"
        onClose={() => {
          setWithdrawing(null);
          withdraw.reset();
        }}
        onConfirm={() => withdrawing && withdraw.mutate(withdrawing)}
      >
        <p className="text-sm text-muted-foreground">
          Stažená nabídka přestane být vidět ve vyhledávání a nelze ji znovu
          aktivovat. Pro zvíře pak můžete zveřejnit novou nabídku.
        </p>
        {withdraw.isError && (
          <Alert variant="error">{withdrawErrorText(withdraw.error)}</Alert>
        )}
      </ConfirmDialog>
    </section>
  );
}
