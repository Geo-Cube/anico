import type {
  Animal,
  AnimalDocumentsState,
  AnimalSex,
  AnimalSpecies,
} from '@anico/shared-schemas';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  FilterX,
  MapPin,
  PawPrint,
  Plus,
  SearchX,
  SlidersHorizontal,
} from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { cn } from '@/shared/lib/cn';
import { formatWeightKg } from '@/shared/lib/format';
import { Button, buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { eyebrowClassName, PageHeader } from '@/shared/ui/page-header';
import { SearchSelect } from '@/shared/ui/search-select';
import { StatePanel } from '@/shared/ui/state-panel';
import {
  ageLabel,
  animalListKey,
  breedLabel,
  breedsQuery,
  DOCUMENTS_STATE_OPTIONS,
  listAnimals,
  parseAnimalFilter,
  photoUrl,
  SEX_OPTIONS,
  sexLabel,
  SPECIES_OPTIONS,
  speciesLabel,
  type AnimalFilter,
} from './api';
import { AnimalError } from './AnimalError';
import { DocumentsStateChip } from './DocumentsStateChip';
import { ResultMessage } from './ResultMessage';

/** Výběr jedné hodnoty jako „čipy“ (v0); prázdná hodnota znamená „vše“. */
function ChoiceChips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | '';
  options: readonly (readonly [T | '', string])[];
  onChange: (value: T | '') => void;
}) {
  const labelId = useId();
  return (
    <div className="space-y-2.5">
      <p id={labelId} className={eyebrowClassName}>
        {label}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        className="flex flex-wrap gap-2"
      >
        {options.map(([option, text]) => (
          <button
            key={option || 'all'}
            type="button"
            role="radio"
            aria-checked={value === option}
            onClick={() => onChange(option)}
            className={cn(
              'h-9 rounded-lg border px-3.5 text-sm transition outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
              value === option
                ? 'border-primary/40 bg-accent font-medium text-accent-foreground'
                : 'border-input bg-card text-secondary-foreground hover:bg-muted',
            )}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function FilterPanel({
  filter,
  onChange,
}: {
  filter: AnimalFilter;
  onChange: (next: AnimalFilter) => void;
}) {
  const breeds = useQuery({
    // bez druhu se nenačítá (`enabled`), klíč je jen zástupný
    ...breedsQuery(filter.species ?? ''),
    enabled: Boolean(filter.species),
  });
  const breedOptions = useMemo(
    () =>
      breeds.data?.breeds.map((breed) => ({
        value: breed.id,
        label: breed.name,
      })) ?? [],
    [breeds.data],
  );
  const { species, breedId, sex, documentsState } = filter;
  const without = (key: keyof AnimalFilter) => {
    const { [key]: _removed, ...rest } = filter;
    return rest;
  };
  // Below `lg` the filters fold away so the animals start on the first screen.
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const activeCount = Object.keys(filter).length;
  return (
    <Card className="rounded-2xl p-5 lg:sticky lg:top-24">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-brand">
          Filtrovat zvířata
        </h2>
        <SlidersHorizontal
          className="size-4 text-muted-foreground max-lg:hidden"
          aria-hidden
        />
        <Button
          variant="outline"
          size="sm"
          className="lg:hidden"
          aria-expanded={open}
          aria-controls={panelId}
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
      <div
        id={panelId}
        className={cn('mt-6 space-y-6', !open && 'max-lg:hidden')}
      >
        <ChoiceChips<'true'>
          label="Archivace"
          value={filter.archived ?? ''}
          options={[
            ['', 'Aktivní'],
            ['true', 'Archivovaná'],
          ]}
          onChange={(next) =>
            onChange(next ? { ...filter, archived: next } : without('archived'))
          }
        />
        <ChoiceChips<AnimalSpecies>
          label="Druh zvířete"
          value={species ?? ''}
          options={[['', 'Všechny'], ...SPECIES_OPTIONS]}
          onChange={(next) => {
            // plemeno patří k druhu, změna druhu ho proto vždy zruší
            const { species: _species, breedId: _breed, ...rest } = filter;
            onChange(next ? { ...rest, species: next } : rest);
          }}
        />
        <div className="space-y-2.5">
          <label
            htmlFor="filter-breed"
            className={cn(eyebrowClassName, 'block')}
          >
            Plemeno
          </label>
          <SearchSelect
            id="filter-breed"
            label="Plemeno"
            clearable
            value={breedId ?? ''}
            disabled={!species || !breeds.data}
            aria-describedby={species ? undefined : 'filter-breed-hint'}
            placeholder={
              species && breeds.isPending
                ? 'Načítám plemena…'
                : 'Všechna plemena'
            }
            options={breedOptions}
            onValueChange={(next) =>
              onChange(
                next
                  ? { ...without('breedId'), breedId: next }
                  : without('breedId'),
              )
            }
          />
          {!species && (
            <p id="filter-breed-hint" className="text-xs text-muted-foreground">
              Nejdřív vyberte druh.
            </p>
          )}
          {breeds.isError && (
            <AnimalError
              error={breeds.error}
              onRetry={() => void breeds.refetch()}
              retrying={breeds.isFetching}
            />
          )}
        </div>
        <ChoiceChips<AnimalSex>
          label="Pohlaví"
          value={sex ?? ''}
          options={[['', 'Obě'], ...SEX_OPTIONS]}
          onChange={(next) =>
            onChange(next ? { ...without('sex'), sex: next } : without('sex'))
          }
        />
        <ChoiceChips<AnimalDocumentsState>
          label="Doklady"
          value={documentsState ?? ''}
          options={[['', 'Všechna'], ...DOCUMENTS_STATE_OPTIONS]}
          onChange={(next) =>
            onChange(
              next
                ? { ...without('documentsState'), documentsState: next }
                : without('documentsState'),
            )
          }
        />
        <Button
          variant="outline"
          className="w-full"
          disabled={Object.keys(filter).length === 0}
          onClick={() => onChange({})}
        >
          <FilterX aria-hidden />
          Vymazat filtry
        </Button>
      </div>
    </Card>
  );
}

function AnimalCard({ animal }: { animal: Animal }) {
  const photo = animal.photos.find((item) => item.isPrimary);
  const details = [
    animal.weightKg !== null && formatWeightKg(animal.weightKg),
    animal.coatColor,
  ].filter(Boolean);
  return (
    <Card className="group flex h-full flex-col overflow-hidden rounded-2xl transition hover:-translate-y-0.5 hover:shadow-[0_12px_32px_rgba(34,60,43,0.10)]">
      <div className="relative aspect-[16/11] overflow-hidden bg-muted">
        {photo ? (
          <img
            src={photoUrl(animal.id, photo.id, 'thumbnail')}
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
        <DocumentsStateChip
          state={animal.documentsState}
          onImage
          className="absolute top-3 left-3"
        />
      </div>
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div>
          <h2 className="line-clamp-2 text-lg font-semibold break-words text-brand">
            {animal.name}
          </h2>
          <p className="text-xs text-muted-foreground">
            {speciesLabel(animal.species)} / {sexLabel(animal.sex)}
          </p>
        </div>
        <div className="space-y-0.5 rounded-xl bg-muted px-3.5 py-2.5 text-xs">
          <p className="text-secondary-foreground">
            <span className="font-semibold">{breedLabel(animal)}</span>
            {animal.birthDate && (
              <span className="text-muted-foreground">
                {' '}
                · {ageLabel(animal.birthDate)}
              </span>
            )}
          </p>
          {details.length > 0 && (
            <p className="text-muted-foreground">{details.join(' · ')}</p>
          )}
        </div>
        {animal.city && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MapPin className="size-3.5" aria-hidden />
            {animal.city}
          </p>
        )}
        <div className="mt-auto border-t border-border pt-4">
          <Link
            to={`/zvirata/${animal.id}`}
            aria-label={`Zobrazit detail: ${animal.name}`}
            className={buttonVariants({ size: 'lg', className: 'w-full' })}
          >
            Zobrazit detail
          </Link>
        </div>
      </div>
    </Card>
  );
}

function CardSkeleton() {
  return (
    <Card className="overflow-hidden rounded-2xl" aria-hidden>
      <div className="aspect-[16/11] animate-pulse bg-muted" />
      <div className="space-y-3 p-5">
        <div className="h-5 w-1/2 animate-pulse rounded bg-muted" />
        <div className="h-12 animate-pulse rounded-xl bg-muted" />
        <div className="h-11 animate-pulse rounded-lg bg-muted" />
      </div>
    </Card>
  );
}

/** WF 01: vlastní zvířata s hlavní fotografií, stavem dokladů a filtrem. */
export function AnimalsPage() {
  const [params, setParams] = useSearchParams();
  const filter = parseAnimalFilter(params);
  const filtered = Object.keys(filter).length > 0;
  const query = useInfiniteQuery({
    queryKey: animalListKey(filter),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => listAnimals(filter, pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const animals = query.data?.pages.flatMap((page) => page.items) ?? [];
  const addLink = (
    <Link className={buttonVariants({ size: 'lg' })} to="/zvirata/nove">
      <Plus aria-hidden />
      Přidat zvíře
    </Link>
  );
  return (
    <section className="space-y-8">
      <PageHeader
        eyebrow="Správa chovu"
        title="Moje zvířata"
        description="Profily vašich psů a koní včetně fotografií a stavu dokladů."
        actions={addLink}
      />
      <ResultMessage />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        <FilterPanel
          filter={filter}
          onChange={(next) => setParams(new URLSearchParams(next))}
        />
        <div className="space-y-5">
          {query.isPending && (
            <div role="status" aria-label="Načítám zvířata…">
              <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {[0, 1, 2].map((index) => (
                  <li key={index}>
                    <CardSkeleton />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {query.isError && (
            <AnimalError
              error={query.error}
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          )}
          {query.isSuccess && animals.length === 0 && (
            <StatePanel
              icon={filtered ? <SearchX /> : <PawPrint />}
              title={
                filtered
                  ? 'Filtru neodpovídá žádné zvíře'
                  : 'Zatím nemáte žádná zvířata'
              }
              action={
                filtered ? (
                  <Button variant="outline" onClick={() => setParams({})}>
                    Vymazat filtry
                  </Button>
                ) : (
                  addLink
                )
              }
            >
              {filtered
                ? 'Zkuste změnit nebo vymazat filtry.'
                : 'Přidejte první profil svého psa nebo koně.'}
            </StatePanel>
          )}
          {animals.length > 0 && (
            <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {animals.map((animal) => (
                <li key={animal.id}>
                  <AnimalCard animal={animal} />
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
        </div>
      </div>
    </section>
  );
}
