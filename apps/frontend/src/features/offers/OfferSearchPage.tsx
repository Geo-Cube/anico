import {
  animalBreeds,
  regions,
  type AnimalSex,
  type AnimalSpecies,
  type OfferListItem,
  type RegionId,
} from '@anico/shared-schemas';
import { useInfiniteQuery } from '@tanstack/react-query';
import { PawPrint, SearchX, SlidersHorizontal } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  breedLabel,
  offerPhotoUrl,
  SEX_OPTIONS,
  sexLabel,
  SPECIES_OPTIONS,
  speciesLabel,
} from '@/features/animals/api';
import { cn } from '@/shared/lib/cn';
import { useCompactScreen } from '@/shared/lib/use-media-query';
import { Button, buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Field } from '@/shared/ui/field';
import { PageHeader } from '@/shared/ui/page-header';
import { SearchSelect } from '@/shared/ui/search-select';
import { SegmentedControl, type SegmentOption } from '@/shared/ui/segmented';
import { Select } from '@/shared/ui/select';
import { Sheet } from '@/shared/ui/sheet';
import {
  LoadingText,
  QueryErrorState,
  StatePanel,
} from '@/shared/ui/state-panel';
import {
  listOffers,
  offerListKey,
  offerPath,
  parseOfferFilter,
  regionName,
  type OfferFilter,
} from './api';
import { VerificationChip } from './VerificationChip';

const ALL_SPECIES = [
  { value: '', label: 'Všechny' },
  ...SPECIES_OPTIONS.map(([value, label]) => ({ value, label })),
] as const satisfies readonly SegmentOption<AnimalSpecies | ''>[];
const ALL_SEXES = [
  { value: '', label: 'Všechna' },
  ...SEX_OPTIONS.map(([value, label]) => ({ value, label })),
] as const satisfies readonly SegmentOption<AnimalSex | ''>[];
const REGION_OPTIONS = regions().map((region) => ({
  value: region.id,
  label: region.name,
}));

function FilterFields({
  draft,
  setDraft,
}: {
  draft: OfferFilter;
  setDraft: (next: OfferFilter) => void;
}) {
  const set = <K extends keyof OfferFilter>(
    key: K,
    value: OfferFilter[K] | '',
  ) => {
    const { [key]: _removed, ...rest } = draft;
    setDraft(value ? { ...rest, [key]: value } : rest);
  };
  return (
    <>
      <div className="min-w-0 space-y-1.5">
        <span id="offer-species-label" className="block text-sm font-medium">
          Druh
        </span>
        <SegmentedControl<AnimalSpecies | ''>
          aria-labelledby="offer-species-label"
          value={draft.species ?? ''}
          options={ALL_SPECIES}
          onValueChange={(species) => {
            // plemeno patří k druhu, změna druhu ho proto vždy zruší
            const { species: _species, breedId: _breed, ...rest } = draft;
            setDraft(species ? { ...rest, species } : rest);
          }}
        />
      </div>
      <Field id="offer-breed" label="Plemeno" className="min-w-0">
        {(props) => (
          <SearchSelect
            {...props}
            label="Plemeno"
            clearable
            placeholder="Všechna plemena"
            disabled={!draft.species}
            value={draft.breedId ?? ''}
            options={
              draft.species
                ? animalBreeds(draft.species).map((breed) => ({
                    value: breed.id,
                    label: breed.name,
                  }))
                : []
            }
            onValueChange={(breedId) => set('breedId', breedId)}
          />
        )}
      </Field>
      <Field id="offer-region" label="Kraj" className="min-w-0">
        {(props) => (
          <Select<RegionId>
            {...props}
            clearable
            placeholder="Všechny kraje"
            value={draft.regionId ?? ''}
            options={REGION_OPTIONS}
            onValueChange={(regionId) => set('regionId', regionId)}
          />
        )}
      </Field>
      <div className="min-w-0 space-y-1.5">
        <span id="offer-sex-label" className="block text-sm font-medium">
          Pohlaví
        </span>
        <SegmentedControl<AnimalSex | ''>
          aria-labelledby="offer-sex-label"
          value={draft.sex ?? ''}
          options={ALL_SEXES}
          onValueChange={(sex) => set('sex', sex)}
        />
      </div>
    </>
  );
}

/**
 * Kritéria před potvrzením „Vyhledat“. Platný filtr drží adresa; formulář se při
 * její změně (např. návrat z detailu) založí znovu z jejích hodnot.
 */
function FilterForm({
  filter,
  onSearch,
}: {
  filter: OfferFilter;
  onSearch: (next: OfferFilter) => void;
}) {
  const [draft, setDraft] = useState(filter);
  // Below `lg` the criteria fold away so the offers start on the first screen;
  // on phones they open in a bottom sheet instead.
  const [open, setOpen] = useState(false);
  const compact = useCompactScreen();
  const formId = useId();
  const activeCount = Object.keys(filter).length;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSearch(draft);
    if (compact) setOpen(false);
  };
  const clear = () => {
    // Při prázdné adrese se formulář nezaloží znovu; nepotvrzený výběr se smaže zde.
    setDraft({});
    onSearch({});
    if (compact) setOpen(false);
  };
  const clearButton = (
    <Button
      type="button"
      variant="outline"
      className={cn(compact && 'w-full')}
      onClick={clear}
    >
      Vymazat filtry
    </Button>
  );
  const submitButton = (
    <Button type="submit" form={formId} className={cn(compact && 'w-full')}>
      Vyhledat
    </Button>
  );
  const fields = <FilterFields draft={draft} setDraft={setDraft} />;
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between gap-3 lg:hidden">
        <h2 className="text-base font-semibold text-brand">
          Filtrovat nabídky
        </h2>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={open}
          aria-controls={formId}
          onClick={() => setOpen((value) => !value)}
        >
          <SlidersHorizontal aria-hidden />
          {open && !compact
            ? 'Skrýt filtry'
            : activeCount > 0
              ? `Zobrazit filtry (${activeCount})`
              : 'Zobrazit filtry'}
        </Button>
      </div>
      {compact ? (
        <Sheet
          open={open}
          onOpenChange={setOpen}
          title="Filtrovat nabídky"
          footer={
            <div className="flex flex-col gap-2">
              {submitButton}
              {clearButton}
            </div>
          }
        >
          <form id={formId} onSubmit={submit} className="grid gap-4">
            {fields}
          </form>
        </Sheet>
      ) : (
        <form
          id={formId}
          onSubmit={submit}
          className={cn(
            'grid grid-cols-1 gap-4 max-lg:mt-5 sm:grid-cols-2 lg:grid-cols-4',
            !open && 'max-lg:hidden',
          )}
        >
          {fields}
          <div className="flex flex-wrap justify-end gap-2 sm:col-span-2 lg:col-span-4">
            {clearButton}
            {submitButton}
          </div>
        </form>
      )}
    </Card>
  );
}

function OfferCard({
  offer,
  search,
}: {
  offer: OfferListItem;
  search: string;
}) {
  const { animal } = offer;
  return (
    <Card className="flex h-full flex-col overflow-hidden rounded-2xl">
      <div className="relative aspect-[16/11] overflow-hidden bg-muted">
        {animal.primaryPhotoId ? (
          <img
            src={offerPhotoUrl(offer.id, animal.primaryPhotoId, 'thumbnail')}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2 text-muted-foreground">
            <PawPrint className="size-8" aria-hidden />
            <span className="text-xs">Bez fotografie</span>
          </div>
        )}
        <VerificationChip
          verified={offer.verification.verified}
          className="absolute top-3 left-3"
        />
      </div>
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div>
          <h2 className="line-clamp-2 text-lg font-semibold break-words text-brand">
            {animal.name}
          </h2>
          <p className="text-sm text-muted-foreground">
            {speciesLabel(animal.species)} · {breedLabel(animal)}
          </p>
          <p className="text-sm text-muted-foreground">
            {sexLabel(animal.sex)} · {regionName(offer.regionId)}
          </p>
        </div>
        <div className="mt-auto border-t border-border pt-4">
          <Link
            to={{ pathname: offerPath(offer.id), search }}
            aria-label={`Zobrazit nabídku: ${animal.name}`}
            className={buttonVariants({
              variant: 'outline',
              className: 'w-full',
            })}
          >
            Zobrazit nabídku
          </Link>
        </div>
      </div>
    </Card>
  );
}

/** WF 01 UC-05: aktivní nabídky od nejnovějších s filtry; karta otevře UC-06. */
export function OfferSearchPage() {
  const [params, setParams] = useSearchParams();
  const filter = parseOfferFilter(params);
  const search = params.toString();
  const query = useInfiniteQuery({
    queryKey: offerListKey(filter),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => listOffers(filter, pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const offers = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <section className="space-y-6">
      <PageHeader
        eyebrow="Nabídky"
        title="Nabídky"
        description="Zobrazují se pouze aktuálně platné nabídky ověřených chovatelů."
      />
      <FilterForm
        key={search}
        filter={filter}
        onSearch={(next) => setParams(new URLSearchParams(next))}
      />
      {query.isPending && <LoadingText spinner>Načítám nabídky…</LoadingText>}
      {query.isError && (
        <QueryErrorState
          error={query.error}
          onRetry={() => {
            if (query.isFetchNextPageError) void query.fetchNextPage();
            else void query.refetch();
          }}
          retrying={query.isFetching}
        />
      )}
      {query.isSuccess && offers.length === 0 && (
        <StatePanel icon={<SearchX />} title="Nenašli jsme žádnou nabídku">
          Zkuste změnit nebo vymazat filtry.
        </StatePanel>
      )}
      {offers.length > 0 && (
        <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {offers.map((offer) => (
            <li key={offer.id}>
              <OfferCard offer={offer} search={search} />
            </li>
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? 'Načítám…' : 'Načíst další'}
          </Button>
        </div>
      )}
    </section>
  );
}
