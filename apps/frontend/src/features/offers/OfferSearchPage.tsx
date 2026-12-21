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
import { Button, buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { controlClassName } from '@/shared/ui/field';
import { PageHeader } from '@/shared/ui/page-header';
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
  const set = <K extends keyof OfferFilter>(
    key: K,
    value: OfferFilter[K] | '',
  ) => {
    const { [key]: _removed, ...rest } = draft;
    setDraft(value ? { ...rest, [key]: value } : rest);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSearch(draft);
  };
  // Below `lg` the criteria fold away so the offers start on the first screen.
  const [open, setOpen] = useState(false);
  const formId = useId();
  const activeCount = Object.keys(filter).length;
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
          {open
            ? 'Skrýt filtry'
            : activeCount > 0
              ? `Zobrazit filtry (${activeCount})`
              : 'Zobrazit filtry'}
        </Button>
      </div>
      <form
        id={formId}
        onSubmit={submit}
        className={cn(
          'grid grid-cols-1 gap-4 max-lg:mt-5 sm:grid-cols-2 lg:grid-cols-4',
          !open && 'max-lg:hidden',
        )}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="offer-species" className="text-sm font-medium">
            Druh
          </label>
          <select
            id="offer-species"
            className={controlClassName}
            value={draft.species ?? ''}
            onChange={(event) => {
              // plemeno patří k druhu, změna druhu ho proto vždy zruší
              const { species: _species, breedId: _breed, ...rest } = draft;
              const species = event.target.value as AnimalSpecies | '';
              setDraft(species ? { ...rest, species } : rest);
            }}
          >
            <option value="">Všechny druhy</option>
            {SPECIES_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="offer-breed" className="text-sm font-medium">
            Plemeno
          </label>
          <select
            id="offer-breed"
            className={controlClassName}
            value={draft.breedId ?? ''}
            disabled={!draft.species}
            onChange={(event) => set('breedId', event.target.value)}
          >
            <option value="">Všechna plemena</option>
            {draft.species &&
              animalBreeds(draft.species).map((breed) => (
                <option key={breed.id} value={breed.id}>
                  {breed.name}
                </option>
              ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="offer-region" className="text-sm font-medium">
            Kraj
          </label>
          <select
            id="offer-region"
            className={controlClassName}
            value={draft.regionId ?? ''}
            onChange={(event) =>
              set('regionId', event.target.value as RegionId | '')
            }
          >
            <option value="">Všechny kraje</option>
            {regions().map((region) => (
              <option key={region.id} value={region.id}>
                {region.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="offer-sex" className="text-sm font-medium">
            Pohlaví
          </label>
          <select
            id="offer-sex"
            className={controlClassName}
            value={draft.sex ?? ''}
            onChange={(event) =>
              set('sex', event.target.value as AnimalSex | '')
            }
          >
            <option value="">Všechna</option>
            {SEX_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap justify-end gap-2 sm:col-span-2 lg:col-span-4">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              // Při prázdné adrese se formulář nezaloží znovu; nepotvrzený výběr se smaže zde.
              setDraft({});
              onSearch({});
            }}
          >
            Vymazat filtry
          </Button>
          <Button type="submit">Vyhledat</Button>
        </div>
      </form>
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
