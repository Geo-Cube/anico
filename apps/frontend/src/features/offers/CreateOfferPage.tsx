import {
  MAX_OFFER_MESSAGE_LENGTH,
  regions,
  type Animal,
  type CreateOfferInput,
  type RegionId,
} from '@anico/shared-schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Megaphone, PawPrint } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { breedLabel, speciesLabel } from '@/features/animals/api';
import { AnimalError } from '@/features/animals/AnimalError';
import { sessionGuard, useCurrentSession } from '@/features/auth';
import { cn } from '@/shared/lib/cn';
import { Alert } from '@/shared/ui/alert';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { actionsClassName, Button, buttonVariants } from '@/shared/ui/button';
import { controlClassName, Field } from '@/shared/ui/field';
import { PageHeader } from '@/shared/ui/page-header';
import { LoadingText, StatePanel } from '@/shared/ui/state-panel';
import {
  createdOfferQuery,
  createOffer,
  createOfferOutcome,
  isBlockingOffer,
  MY_OFFERS_PATH,
  myOffersQuery,
  OFFER_FIELD_TEXT,
  OFFER_STATUS_LABEL,
  offerKey,
  offerPath,
  ownAnimalsQuery,
  type CreatedOffer,
  type CreatedOfferState,
  type CreateOfferOutcome,
  type OfferFormField,
} from './api';

/** Stejná tolerance jako `OFFER_START_TOLERANCE_MS` v animal-service. */
const START_TOLERANCE_MS = 60_000;
/** `datetime-local` jinak dovolí i šestimístný rok; server bere nejvýše rok 9999. */
const LATEST_LOCAL = '9999-12-31T23:59';

type Draft = {
  /** Vybrané vlastní zvíře bez naplánované či aktivní nabídky. */
  animalId: string;
  regionId: RegionId | '';
  /** Volba „Ihned“: začátek určí server časem vytvoření (`validFrom` se neposílá). */
  startNow: boolean;
  /** Místní čas z `datetime-local`; použije se jen bez volby „Ihned“. */
  validFrom: string;
  /** Místní čas z `datetime-local`; prázdný = bez omezení. */
  validTo: string;
  message: string;
};

const emptyDraft = (animalId: string): Draft => ({
  animalId,
  regionId: '',
  startNow: true,
  validFrom: '',
  validTo: '',
  message: '',
});

type Problems = Partial<Record<OfferFormField, string>>;

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Okamžik z `datetime-local` v časové zóně prohlížeče. `Date` čas v mezeře při
 * přechodu na letní čas (např. 28. 3. 2027 02:30 v Praze) tiše posune o hodinu;
 * takový čas neexistuje a formulář ho musí odmítnout, ne uložit jiný.
 */
function localInstant(local: string): number | 'invalid' | 'nonexistent' {
  const match = LOCAL_INPUT.exec(local);
  if (!match) return 'invalid';
  const [year, month, day, hours, minutes, seconds = 0] = match
    .slice(1)
    .map((part) => (part === undefined ? undefined : Number(part)));
  const date = new Date(2000, 0, 1);
  // `setFullYear` místo konstruktoru: roky 0–99 by konstruktor převedl na 19xx.
  date.setFullYear(year!, month! - 1, day!);
  date.setHours(hours!, minutes!, seconds, 0);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month! - 1 ||
    date.getDate() !== day
  )
    return 'invalid';
  if (date.getHours() !== hours || date.getMinutes() !== minutes)
    return 'nonexistent';
  return date.getTime();
}

const INVALID_TIME = 'Zadejte platné datum a čas.';
const NONEXISTENT_TIME =
  'Tento čas v daný den neexistuje (přechod na letní čas). Zvolte jiný.';

/** Chyba pole pro neplatný nebo neexistující místní čas, jinak `null`. */
const timeProblem = (parsed: ReturnType<typeof localInstant>) =>
  parsed === 'invalid'
    ? INVALID_TIME
    : parsed === 'nonexistent'
      ? NONEXISTENT_TIME
      : null;

/** Klientská obdoba `planValidity` a `CreateOfferSchema`; rozhoduje server. */
function draftProblems(draft: Draft, now: number): Problems {
  const problems: Problems = {};
  if (!draft.animalId) problems.animalId = OFFER_FIELD_TEXT.animalId;
  if (!draft.regionId) problems.regionId = OFFER_FIELD_TEXT.regionId;
  let from = now;
  if (!draft.startNow) {
    const parsed = draft.validFrom ? localInstant(draft.validFrom) : null;
    if (parsed === null) problems.validFrom = 'Zadejte začátek platnosti.';
    else if (typeof parsed !== 'number')
      problems.validFrom = timeProblem(parsed)!;
    else if (parsed < now - START_TOLERANCE_MS)
      problems.validFrom = OFFER_FIELD_TEXT.validFrom;
    else from = parsed;
  }
  if (draft.validTo) {
    const to = localInstant(draft.validTo);
    if (typeof to !== 'number') problems.validTo = timeProblem(to)!;
    else if (to <= Math.max(from, now))
      problems.validTo = OFFER_FIELD_TEXT.validTo;
  }
  if (draft.message.trim().length > MAX_OFFER_MESSAGE_LENGTH)
    problems.message = OFFER_FIELD_TEXT.message;
  return problems;
}

/** Jen po `draftProblems` bez chyb: oba časy jsou existující místní okamžiky. */
const isoOf = (local: string) =>
  new Date(localInstant(local) as number).toISOString();

const toInput = (draft: Draft): CreateOfferInput => ({
  animalId: draft.animalId,
  regionId: draft.regionId as RegionId,
  ...(draft.startNow ? {} : { validFrom: isoOf(draft.validFrom) }),
  validTo: draft.validTo ? isoOf(draft.validTo) : null,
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

/** Chovatel nemá žádné zvíře: nabídku není k čemu vytvořit. */
function NoAnimals() {
  return (
    <StatePanel
      icon={<PawPrint />}
      title="Nemáte žádné zvíře"
      action={
        <Link to="/zvirata" className={buttonVariants()}>
          Moje zvířata
        </Link>
      }
    >
      Nabídku krytí lze zveřejnit jen k vlastnímu zvířeti. Nejdřív si v Mých
      zvířatech přidejte zvíře.
    </StatePanel>
  );
}

/** Každé zvíře už má naplánovanou nebo aktivní nabídku; další by server odmítl. */
function AllAnimalsOffered() {
  return (
    <StatePanel
      icon={<CalendarClock />}
      title="Žádné zvíře nelze vybrat"
      action={<MyOffersLink />}
    >
      Všechna vaše zvířata už mají naplánovanou nebo aktivní nabídku. Zvíře může
      mít jen jednu takovou nabídku; novou zveřejníte po stažení nebo skončení
      současné.
    </StatePanel>
  );
}

/**
 * US-04: ověřený chovatel vybere své zvíře bez naplánované či aktivní nabídky a zveřejní
 * k němu nabídku krytí. Vstup z detailu zvířete zvíře předvybere (`?animalId=`). Nabídka
 * nese jen vlastní podmínky; jméno, fotografie a ověření se čtou z aktuálního profilu zvířete.
 */
export function CreateOfferPage() {
  const [params] = useSearchParams();
  const requestedId = params.get('animalId')?.toLowerCase() ?? null;
  const animals = useQuery(ownAnimalsQuery);
  // Jen předběžná kontrola; při výpadku rozhodne odpověď na vytvoření (409).
  const mine = useQuery(myOffersQuery);
  const blocking = new Map(
    (mine.data?.items ?? [])
      .filter((offer) => isBlockingOffer(offer.status))
      .map((offer) => [offer.animalId, offer]),
  );
  const requested = animals.data?.find((animal) => animal.id === requestedId);
  const requestedOffer = requested && blocking.get(requested.id);
  const selectable =
    animals.data?.filter((animal) => !blocking.has(animal.id)) ?? [];

  return (
    <section className="mx-auto max-w-3xl space-y-8">
      <div className="space-y-4">
        <Breadcrumb
          items={[
            { label: 'Moje nabídky', to: MY_OFFERS_PATH },
            { label: 'Nová nabídka' },
          ]}
        />
        <PageHeader
          eyebrow="Nabídka krytí"
          title="Zveřejnit nabídku"
          description="Vyberte své zvíře a podmínky nabídky."
        />
      </div>
      {animals.isPending || mine.isPending ? (
        <LoadingText>Načítám zvířata…</LoadingText>
      ) : animals.isError ? (
        <AnimalError
          error={animals.error}
          onRetry={() => void animals.refetch()}
          retrying={animals.isFetching}
        />
      ) : animals.data.length === 0 ? (
        <NoAnimals />
      ) : requestedOffer ? (
        <ExistingOffer
          offerId={requestedOffer.id}
          status={OFFER_STATUS_LABEL[requestedOffer.status]}
        />
      ) : selectable.length === 0 ? (
        <AllAnimalsOffered />
      ) : (
        <OfferForm
          animals={selectable}
          preselectedId={requested?.id ?? ''}
          cancelTo={requested ? `/zvirata/${requested.id}` : MY_OFFERS_PATH}
        />
      )}
    </section>
  );
}

function OfferForm({
  animals,
  preselectedId,
  cancelTo,
}: {
  animals: Animal[];
  preselectedId: string;
  cancelTo: string;
}) {
  const session = useCurrentSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(preselectedId));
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
      // Údaje potvrzení jen do cache svázané s účtem (mazané při změně relace);
      // historie prohlížeče nese jen ID nabídky, nikdy jméno zvířete ani termín.
      const animalName =
        animals.find((animal) => animal.id === offer.animalId)?.name ?? '';
      const confirmation: CreatedOffer = { animalName, offer };
      client.setQueryData(
        createdOfferQuery(session.identity.userId, offer.id).queryKey,
        confirmation,
      );
      // `replace`: Zpět v prohlížeči nevrátí odeslaný formulář.
      void navigate(MY_OFFERS_PATH, {
        replace: true,
        state: { createdOfferId: offer.id } satisfies CreatedOfferState,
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
    mutation.mutate(toInput(draft));
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <fieldset disabled={mutation.isPending} className="space-y-6">
        <legend className="sr-only">Podmínky nabídky</legend>
        <Field
          id="offer-animal"
          label="Zvíře"
          required
          hint="Jen vaše zvířata bez naplánované nebo aktivní nabídky."
          error={problems.animalId}
        >
          {(props) => (
            <select
              {...props}
              className={controlClassName}
              value={draft.animalId}
              onChange={(event) => set('animalId', event.target.value)}
            >
              <option value="">Vyberte zvíře</option>
              {animals.map((animal) => (
                <option key={animal.id} value={animal.id}>
                  {animal.name} · {speciesLabel(animal.species)} ·{' '}
                  {breedLabel(animal)}
                </option>
              ))}
            </select>
          )}
        </Field>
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
            <label className="flex items-center gap-2 py-1">
              <input
                type="radio"
                name="offer-start"
                checked={draft.startNow}
                onChange={() => set('startNow', true)}
                className="accent-primary"
              />
              Ihned
            </label>
            <label className="flex items-center gap-2 py-1">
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
        <div className={actionsClassName}>
          <Button variant="outline" onClick={() => void navigate(cancelTo)}>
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
