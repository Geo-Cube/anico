import {
  MAX_OFFER_MESSAGE_LENGTH,
  regions,
  type Animal,
  type CreateOfferInput,
  type RegionId,
} from '@anico/shared-schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Megaphone } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { animalQuery, breedLabel, speciesLabel } from '@/features/animals/api';
import { AnimalError } from '@/features/animals/AnimalError';
import type { ResultState } from '@/features/animals/ResultMessage';
import { sessionGuard, useCurrentSession } from '@/features/auth';
import { cn } from '@/shared/lib/cn';
import { formatDateTime } from '@/shared/lib/format';
import { Alert } from '@/shared/ui/alert';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { Button, buttonVariants } from '@/shared/ui/button';
import { controlClassName, Field } from '@/shared/ui/field';
import { PageHeader } from '@/shared/ui/page-header';
import { LoadingText, StatePanel } from '@/shared/ui/state-panel';
import {
  createOffer,
  createOfferOutcome,
  isBlockingOffer,
  MY_OFFERS_PATH,
  myOffersQuery,
  OFFER_FIELD_TEXT,
  OFFER_STATUS_LABEL,
  offerKey,
  offerPath,
  type CreateOfferOutcome,
  type OfferFormField,
} from './api';

/** Stejná tolerance jako `OFFER_START_TOLERANCE_MS` v animal-service. */
const START_TOLERANCE_MS = 60_000;
/** `datetime-local` jinak dovolí i šestimístný rok; server bere nejvýše rok 9999. */
const LATEST_LOCAL = '9999-12-31T23:59';

type Draft = {
  regionId: RegionId | '';
  /** Volba „Ihned“: začátek určí server časem vytvoření (`validFrom` se neposílá). */
  startNow: boolean;
  /** Místní čas z `datetime-local`; použije se jen bez volby „Ihned“. */
  validFrom: string;
  /** Místní čas z `datetime-local`; prázdný = bez omezení. */
  validTo: string;
  message: string;
};

const EMPTY: Draft = {
  regionId: '',
  startNow: true,
  validFrom: '',
  validTo: '',
  message: '',
};

type Problems = Partial<Record<OfferFormField, string>>;

/** `datetime-local` se čte v časové zóně prohlížeče. */
const instant = (local: string) => {
  const ms = new Date(local).getTime();
  return Number.isNaN(ms) ? null : ms;
};

/** Klientská obdoba `planValidity` a `CreateOfferSchema`; rozhoduje server. */
function draftProblems(draft: Draft, now: number): Problems {
  const problems: Problems = {};
  if (!draft.regionId) problems.regionId = OFFER_FIELD_TEXT.regionId;
  let from: number | null = now;
  if (!draft.startNow) {
    from = draft.validFrom ? instant(draft.validFrom) : null;
    if (!draft.validFrom) problems.validFrom = 'Zadejte začátek platnosti.';
    else if (from === null) problems.validFrom = 'Zadejte platné datum a čas.';
    else if (from < now - START_TOLERANCE_MS)
      problems.validFrom = OFFER_FIELD_TEXT.validFrom;
  }
  if (draft.validTo) {
    const to = instant(draft.validTo);
    if (to === null) problems.validTo = 'Zadejte platné datum a čas.';
    else if (to <= Math.max(from ?? now, now))
      problems.validTo = OFFER_FIELD_TEXT.validTo;
  }
  if (draft.message.trim().length > MAX_OFFER_MESSAGE_LENGTH)
    problems.message = OFFER_FIELD_TEXT.message;
  return problems;
}

const toInput = (animalId: string, draft: Draft): CreateOfferInput => ({
  animalId,
  regionId: draft.regionId as RegionId,
  ...(draft.startNow
    ? {}
    : { validFrom: new Date(draft.validFrom).toISOString() }),
  validTo: draft.validTo ? new Date(draft.validTo).toISOString() : null,
  message: draft.message.trim() || null,
});

function MyOffersLink() {
  return (
    <Link
      to={MY_OFFERS_PATH}
      className={buttonVariants({ variant: 'outline' })}
    >
      Moje nabídky
    </Link>
  );
}

/** Zvíře už má naplánovanou nebo aktivní nabídku; druhou server odmítne (409). */
function ExistingOffer({
  offerId,
  status,
}: {
  offerId: string | null;
  status: string | null;
}) {
  return (
    <StatePanel
      icon={<CalendarClock />}
      title="Zvíře už má zveřejněnou nabídku"
      action={
        <div className="flex flex-wrap justify-center gap-3">
          {offerId && (
            <Link to={offerPath(offerId)} className={buttonVariants()}>
              Zobrazit nabídku
            </Link>
          )}
          <MyOffersLink />
        </div>
      }
    >
      {status ? `Stav nabídky: ${status}. ` : ''}Novou nabídku lze zveřejnit až
      po stažení nebo skončení současné.
    </StatePanel>
  );
}

/**
 * US-04: ověřený chovatel zveřejní nabídku krytí svého zvířete. Nabídka nese jen
 * vlastní podmínky; jméno, fotografie a ověření se čtou z aktuálního profilu zvířete.
 */
export function CreateOfferPage() {
  const { animalId = '' } = useParams();
  const animal = useQuery(animalQuery(animalId));
  // Jen předběžná kontrola; při výpadku rozhodne odpověď na vytvoření.
  const mine = useQuery(myOffersQuery);
  const existing = mine.data?.items.find(
    (offer) => offer.animalId === animalId && isBlockingOffer(offer.status),
  );

  return (
    <section className="mx-auto max-w-3xl space-y-8">
      <div className="space-y-4">
        <Breadcrumb
          items={[
            { label: 'Moje zvířata', to: '/zvirata' },
            ...(animal.data
              ? [{ label: animal.data.name, to: `/zvirata/${animalId}` }]
              : []),
            { label: 'Nová nabídka' },
          ]}
        />
        <PageHeader
          eyebrow="Nabídka krytí"
          title="Zveřejnit nabídku"
          {...(animal.data
            ? {
                description: `${animal.data.name} · ${speciesLabel(animal.data.species)} · ${breedLabel(animal.data)}`,
              }
            : {})}
        />
      </div>
      {animal.isPending || mine.isPending ? (
        <LoadingText>Načítám zvíře…</LoadingText>
      ) : animal.isError ? (
        <AnimalError
          error={animal.error}
          onRetry={() => void animal.refetch()}
          retrying={animal.isFetching}
        />
      ) : existing ? (
        <ExistingOffer
          offerId={existing.id}
          status={OFFER_STATUS_LABEL[existing.status]}
        />
      ) : (
        <OfferForm animal={animal.data} />
      )}
    </section>
  );
}

function OfferForm({ animal }: { animal: Animal }) {
  const session = useCurrentSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [submitted, setSubmitted] = useState(false);

  const mutation = useMutation({
    mutationFn: async (input: CreateOfferInput) => {
      const guard = sessionGuard(client);
      const offer = await createOffer(input, session.csrfToken);
      return { offer, guard };
    },
    onSuccess: async ({ offer, guard }) => {
      // Odpověď z relace jiného účtu nesmí měnit cache ani přesměrovat.
      if (!guard.isCurrent()) return;
      await client.invalidateQueries({ queryKey: offerKey });
      if (!guard.isCurrent()) return;
      const result =
        offer.status === 'SCHEDULED'
          ? `Nabídka zvířete ${animal.name} je naplánovaná od ${formatDateTime(offer.validFrom)}.`
          : `Nabídka zvířete ${animal.name} byla zveřejněna.`;
      // `replace`: Zpět v prohlížeči nevrátí odeslaný formulář.
      void navigate(MY_OFFERS_PATH, {
        replace: true,
        state: { result } satisfies ResultState,
      });
    },
  });

  const outcome: CreateOfferOutcome | null = mutation.isError
    ? createOfferOutcome(mutation.error)
    : null;
  if (outcome?.kind === 'conflict')
    return (
      <ExistingOffer
        offerId={outcome.offerId}
        status={outcome.status && OFFER_STATUS_LABEL[outcome.status]}
      />
    );

  const clientProblems = submitted ? draftProblems(draft, Date.now()) : {};
  const serverProblems: Problems =
    outcome?.kind === 'fields'
      ? Object.fromEntries(
          outcome.fields.map((field) => [field, OFFER_FIELD_TEXT[field]]),
        )
      : {};
  const problems = { ...serverProblems, ...clientProblems };

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    // Chyba ze serveru se týká předchozích údajů.
    if (mutation.isError) mutation.reset();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (Object.keys(draftProblems(draft, Date.now())).length) return;
    mutation.mutate(toInput(animal.id, draft));
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <fieldset disabled={mutation.isPending} className="space-y-6">
        <legend className="sr-only">Podmínky nabídky</legend>
        <Field
          id="offer-region"
          label="Kraj"
          required
          error={problems.regionId}
        >
          {(props) => (
            <select
              {...props}
              className={controlClassName}
              value={draft.regionId}
              onChange={(event) =>
                set('regionId', event.target.value as RegionId | '')
              }
            >
              <option value="">Vyberte kraj</option>
              {regions().map((region) => (
                <option key={region.id} value={region.id}>
                  {region.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Začátek platnosti</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="offer-start"
                checked={draft.startNow}
                onChange={() => set('startNow', true)}
                className="accent-primary"
              />
              Ihned
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="offer-start"
                checked={!draft.startNow}
                onChange={() => set('startNow', false)}
                className="accent-primary"
              />
              Od zadaného data a času
            </label>
          </div>
          {!draft.startNow && (
            <Field
              id="offer-valid-from"
              label="Datum a čas začátku"
              required
              error={problems.validFrom}
              className="sm:max-w-xs"
            >
              {(props) => (
                <input
                  {...props}
                  type="datetime-local"
                  max={LATEST_LOCAL}
                  className={controlClassName}
                  value={draft.validFrom}
                  onChange={(event) => set('validFrom', event.target.value)}
                />
              )}
            </Field>
          )}
          {draft.startNow && problems.validFrom && (
            <p className="text-xs font-medium text-destructive">
              {problems.validFrom}
            </p>
          )}
        </fieldset>
        <div className="sm:max-w-xs">
          <Field
            id="offer-valid-to"
            label="Konec platnosti"
            hint="Nevyplněno = bez časového omezení."
            error={problems.validTo}
          >
            {(props) => (
              <input
                {...props}
                type="datetime-local"
                max={LATEST_LOCAL}
                className={controlClassName}
                value={draft.validTo}
                onChange={(event) => set('validTo', event.target.value)}
              />
            )}
          </Field>
        </div>
        <div className="space-y-1">
          <Field
            id="offer-message"
            label="Zpráva"
            hint={`Nepovinné, nejvýše ${MAX_OFFER_MESSAGE_LENGTH} znaků.`}
            error={problems.message}
          >
            {(props) => (
              <textarea
                {...props}
                rows={6}
                maxLength={MAX_OFFER_MESSAGE_LENGTH}
                value={draft.message}
                onChange={(event) => set('message', event.target.value)}
                className={cn(controlClassName, 'h-auto py-2')}
              />
            )}
          </Field>
          <p className="text-right text-xs text-muted-foreground">
            {draft.message.length} / {MAX_OFFER_MESSAGE_LENGTH}
          </p>
        </div>
        <Alert variant="info">
          Název nabídky tvoří jméno zvířete. Údaje, fotografie a ověření dokladů
          se v nabídce zobrazují vždy z aktuálního profilu zvířete. Nabídku
          nelze upravit, jen stáhnout.
        </Alert>
        {outcome?.kind === 'form' && (
          <Alert variant="error" onDismiss={() => mutation.reset()}>
            {outcome.text}
          </Alert>
        )}
        <div className="flex justify-end gap-3">
          <Button
            variant="outline"
            onClick={() => void navigate(`/zvirata/${animal.id}`)}
          >
            Zrušit
          </Button>
          <Button type="submit">
            <Megaphone aria-hidden />
            {mutation.isPending ? 'Zveřejňuji…' : 'Zveřejnit nabídku'}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
