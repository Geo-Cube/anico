import { Dialog } from '@base-ui/react/dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Megaphone, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { sessionGuard, useCurrentSession } from '@/features/auth';
import { AnimalDocuments } from '@/features/documents/AnimalDocuments';
import {
  isBlockingOffer,
  myOffersQuery,
  newOfferPath,
  offerPath,
  offerKey,
} from '@/features/offers/api';
import { actionsClassName, Button, buttonVariants } from '@/shared/ui/button';
import { PageHeader } from '@/shared/ui/page-header';
import { LoadingText } from '@/shared/ui/state-panel';
import {
  ANIMAL_HAS_OFFERS_TEXT,
  animalKey,
  animalQuery,
  archiveAnimal,
  breedLabel,
  deleteAnimal,
  photoUrl,
  restoreAnimal,
  sexLabel,
  speciesLabel,
} from './api';
import { AnimalError } from './AnimalError';
import { AnimalFacts } from './AnimalFacts';
import { PhotoGallery } from './PhotoGallery';
import type { ResultState } from './ResultMessage';
import { ResultMessage } from './ResultMessage';

const backLink = (
  <Link
    to="/zvirata"
    className="inline-flex items-center gap-1.5 py-1 text-sm text-muted-foreground hover:text-foreground"
  >
    <ArrowLeft className="size-4" aria-hidden />
    Moje zvířata
  </Link>
);

/** WF 04 detail, WF 07 potvrzení odstranění; výsledek (WF 08) ukáže seznam. */
export function AnimalDetailPage() {
  const { animalId = '' } = useParams();
  const query = useQuery(animalQuery(animalId));
  // Všechny nabídky vlastníka (i stažené a prošlé); nejvýše jedna naplánovaná/aktivní
  // na zvíře: místo nové ukážeme stávající.
  const offers = useQuery(myOffersQuery);
  const animalOffers =
    offers.data?.items.filter((offer) => offer.animalId === animalId) ?? [];
  const currentOffer = animalOffers.find((offer) =>
    isBlockingOffer(offer.status),
  );
  // Zvíře s jakoukoli nabídkou nelze smazat; bez načtených nabídek rozhodne server (409).
  const hasOffers = animalOffers.length > 0;
  const session = useCurrentSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'delete' | 'archive' | 'restore' | null>(
    null,
  );
  const changeActivity = useMutation({
    mutationFn: async (action: 'archive' | 'restore') => {
      const guard = sessionGuard(client);
      const animal = await (
        action === 'archive' ? archiveAnimal : restoreAnimal
      )(animalId, session.csrfToken);
      return { guard, animal };
    },
    onSuccess: async ({ guard, animal }) => {
      if (!guard.isCurrent()) return;
      client.setQueryData(animalQuery(animalId).queryKey, animal);
      await Promise.all([
        client.invalidateQueries({ queryKey: animalKey }),
        client.invalidateQueries({ queryKey: offerKey }),
      ]);
      if (guard.isCurrent()) {
        setDialog(null);
        changeActivity.reset();
      }
    },
  });
  const remove = useMutation({
    mutationFn: async (name: string) => {
      const guard = sessionGuard(client);
      await deleteAnimal(animalId, session.csrfToken);
      return { guard, name };
    },
    onSuccess: async ({ guard, name }) => {
      // Odpověď z relace jiného účtu nesmí měnit cache ani přesměrovat.
      if (!guard.isCurrent()) return;
      client.removeQueries({ queryKey: [...animalKey, animalId] });
      await client.invalidateQueries({ queryKey: animalKey });
      if (!guard.isCurrent()) return;
      void navigate('/zvirata', {
        state: { result: `Zvíře ${name} bylo smazáno.` } satisfies ResultState,
      });
    },
  });
  if (query.isPending) return <LoadingText>Načítám zvíře…</LoadingText>;
  if (query.isError)
    return (
      <section className="space-y-4">
        {backLink}
        <AnimalError
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </section>
    );
  const animal = query.data;
  return (
    <Dialog.Root
      open={dialog !== null}
      onOpenChange={(open) => {
        if (open || remove.isPending || changeActivity.isPending) return;
        setDialog(null);
        remove.reset();
        changeActivity.reset();
      }}
    >
      <section className="space-y-8">
        <div className="space-y-4">
          {backLink}
          <PageHeader
            eyebrow={animal.active ? 'Detail zvířete' : 'Archivované zvíře'}
            title={animal.name}
            description={`${speciesLabel(animal.species)} / ${sexLabel(animal.sex)} · ${breedLabel(animal)}`}
            actions={
              <>
                {animal.active && currentOffer ? (
                  <Link
                    to={offerPath(currentOffer.id)}
                    className={buttonVariants({ variant: 'outline' })}
                  >
                    <Megaphone aria-hidden />
                    Zobrazit nabídku
                  </Link>
                ) : animal.active ? (
                  <Link
                    to={newOfferPath(animal.id)}
                    className={buttonVariants()}
                  >
                    <Megaphone aria-hidden />
                    Zveřejnit nabídku
                  </Link>
                ) : null}
                {animal.active && (
                  <Link
                    to={`/zvirata/${animal.id}/upravit`}
                    className={buttonVariants({ variant: 'outline' })}
                  >
                    <Pencil aria-hidden />
                    Upravit
                  </Link>
                )}
                <Button
                  variant="outline"
                  onClick={() =>
                    setDialog(animal.active ? 'archive' : 'restore')
                  }
                >
                  {animal.active ? 'Archivovat zvíře' : 'Obnovit zvíře'}
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => setDialog('delete')}
                >
                  <Trash2 aria-hidden />
                  Smazat zvíře
                </Button>
              </>
            }
          />
        </div>
        <ResultMessage />
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <PhotoGallery
            key={animal.id}
            name={animal.name}
            photos={animal.photos}
            src={(photoId, size) => photoUrl(animal.id, photoId, size)}
            originalHref={(photoId) => photoUrl(animal.id, photoId)}
          />
          <AnimalFacts animal={animal} />
        </div>
        <AnimalDocuments animalId={animal.id} active={animal.active} />
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-foreground/30" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-2xl border border-border bg-card p-4 sm:p-6 text-card-foreground shadow-xl outline-none">
            {dialog === 'archive' || dialog === 'restore' ? (
              <>
                <Dialog.Title className="text-lg font-semibold text-brand">
                  {dialog === 'archive' ? 'Archivovat' : 'Obnovit'} zvíře{' '}
                  {animal.name}?
                </Dialog.Title>
                <Dialog.Description className="text-sm text-muted-foreground">
                  {dialog === 'archive'
                    ? 'Profil zůstane jen pro čtení. Aktivní nebo naplánovaná nabídka se stáhne a její nevyřízené poptávky vyprší.'
                    : 'Profil budete opět moci upravovat. Dřívější nabídka se neobnoví.'}
                </Dialog.Description>
                {changeActivity.isError && (
                  <AnimalError error={changeActivity.error} />
                )}
                <div className={actionsClassName}>
                  <Dialog.Close
                    disabled={changeActivity.isPending}
                    render={<Button variant="outline" />}
                  >
                    Zrušit
                  </Dialog.Close>
                  <Button
                    disabled={changeActivity.isPending}
                    onClick={() => changeActivity.mutate(dialog)}
                  >
                    {dialog === 'archive' ? 'Archivovat' : 'Obnovit'}
                  </Button>
                </div>
              </>
            ) : hasOffers ? (
              <>
                <Dialog.Title className="text-lg font-semibold text-brand">
                  Zvíře {animal.name} nelze smazat
                </Dialog.Title>
                <Dialog.Description className="text-sm text-muted-foreground">
                  {ANIMAL_HAS_OFFERS_TEXT} Nabídka zůstává v historii i po
                  stažení nebo vypršení.
                </Dialog.Description>
                <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
                  {animal.active && (
                    <Button onClick={() => setDialog('archive')}>
                      Místo smazání archivovat
                    </Button>
                  )}
                  <Dialog.Close render={<Button variant="outline" />}>
                    Zavřít
                  </Dialog.Close>
                </div>
              </>
            ) : (
              <>
                <Dialog.Title className="text-lg font-semibold text-brand">
                  Opravdu smazat zvíře {animal.name}?
                </Dialog.Title>
                <Dialog.Description className="text-sm text-muted-foreground">
                  Tento krok je nevratný. Odstraní profil zvířete, všechny
                  fotografie i všechny verze dokladů.
                </Dialog.Description>
                {remove.isError && <AnimalError error={remove.error} />}
                <div className={actionsClassName}>
                  <Button
                    variant="outline"
                    disabled={remove.isPending}
                    onClick={() => {
                      setDialog(null);
                      remove.reset();
                    }}
                  >
                    Zrušit
                  </Button>
                  <Button
                    className="bg-destructive text-primary-foreground hover:bg-destructive/90"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(animal.name)}
                  >
                    {remove.isPending ? 'Mažu…' : 'Nenávratně smazat'}
                  </Button>
                </div>
              </>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </section>
    </Dialog.Root>
  );
}
