import type { OfferDetail } from '@anico/shared-schemas';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, Send } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router';
import { AnimalFacts } from '@/features/animals/AnimalFacts';
import { offerPhotoUrl, speciesLabel } from '@/features/animals/api';
import { PhotoGallery } from '@/features/animals/PhotoGallery';
import { DOCUMENT_TYPE_LABEL } from '@/features/documents/api';
import { inquiryPath } from '@/features/inquiries/api';
import { Alert } from '@/shared/ui/alert';
import { buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { DateTime } from '@/shared/ui/date-time';
import { PageHeader } from '@/shared/ui/page-header';
import {
  LoadingText,
  NotFoundPanel,
  QueryErrorState,
} from '@/shared/ui/state-panel';
import {
  isOfferNotActive,
  OFFER_STATUS_LABEL,
  OFFERS_PATH,
  offerQuery,
  regionName,
} from './api';
import { VerificationChip } from './VerificationChip';

/** Proč nelze poslat poptávku; aktivní cizí nabídka (`null`) hlášku nemá. */
function InquiryNotice({ offer }: { offer: OfferDetail }) {
  switch (offer.inquiryUnavailableReason) {
    case 'OWN_OFFER':
      return (
        <Alert variant={offer.status === 'ACTIVE' ? 'info' : 'warning'}>
          Toto je vaše nabídka. Stav: {OFFER_STATUS_LABEL[offer.status]}.
        </Alert>
      );
    case 'INQUIRY_PENDING':
      return (
        <Alert variant="info">
          Poptávku k této nabídce jste již odeslali. Čeká na vyřízení.
        </Alert>
      );
    case null:
      return null;
  }
}

/**
 * Adresa detailu nese filtry vyhledávání (`?species=…`); „Zpět na nabídky“
 * i formulář poptávky je předávají dál, takže se výsledky vrátí se stejnými filtry.
 */
function OfferView({ offer, search }: { offer: OfferDetail; search: string }) {
  const { animal, verification } = offer;
  return (
    <section className="space-y-8">
      <PageHeader
        eyebrow={`Nabídka · ${speciesLabel(animal.species)}`}
        title={animal.name}
        description={
          <>
            {regionName(offer.regionId)} · Platí od{' '}
            <DateTime value={offer.validFrom} /> · Do:{' '}
            {offer.validTo ? <DateTime value={offer.validTo} /> : 'Bez omezení'}
          </>
        }
      />
      <InquiryNotice offer={offer} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <PhotoGallery
            key={offer.id}
            name={animal.name}
            photos={animal.photos}
            src={(photoId, size) => offerPhotoUrl(offer.id, photoId, size)}
          />
          <VerificationChip verified={verification.verified} />
        </div>
        <AnimalFacts animal={animal} />
      </div>
      <Card className="rounded-2xl bg-muted/40 p-5">
        <h2 className="mb-3 text-base font-semibold text-brand">
          Ověřené doklady
        </h2>
        {verification.verified ? (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {verification.documentTypes.map((type) => (
              <li
                key={type}
                className="inline-flex items-center gap-2 text-sm font-semibold text-accent-foreground"
              >
                <Check className="size-4 shrink-0" aria-hidden />
                {DOCUMENT_TYPE_LABEL[type]}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Bez ověřených dokladů</p>
        )}
      </Card>
      <div className="space-y-3">
        {offer.message && (
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-brand">
              Zpráva nabídky
            </h2>
            <p className="text-sm whitespace-pre-wrap">{offer.message}</p>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Kontaktní údaje ani soubory dokladů nejsou v nabídce dostupné.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <Link
          to={{ pathname: OFFERS_PATH, search }}
          className={buttonVariants({ variant: 'outline' })}
        >
          <ArrowLeft aria-hidden />
          Zpět na nabídky
        </Link>
        {offer.canSendInquiry && (
          <Link
            to={{ pathname: inquiryPath(offer.id), search }}
            className={buttonVariants()}
          >
            <Send aria-hidden />
            Odeslat poptávku
          </Link>
        )}
      </div>
    </section>
  );
}

/**
 * Detail nabídky pro ověřeného chovatele (US-06, WF 01). Cizí ukončená nabídka
 * (410) ukáže jen „Nabídka již není aktivní“ bez dat a odeslání; neexistující
 * či nepřístupná (404) „není dostupná“. Poptávku (UC-07) nabízí jen při
 * `canSendInquiry`; jinak `InquiryNotice` vysvětlí proč.
 */
export function OfferDetailPage() {
  const { offerId = '' } = useParams();
  const { search } = useLocation();
  const query = useQuery(offerQuery(offerId));
  if (query.isPending) return <LoadingText>Načítám nabídku…</LoadingText>;
  if (query.isError && isOfferNotActive(query.error))
    return (
      <NotFoundPanel
        title="Nabídka již není aktivní"
        to={{ pathname: OFFERS_PATH, search }}
        backLabel="Zpět na nabídky"
      >
        Platnost nabídky skončila nebo ji majitel stáhl. Poptávku k ní již nelze
        odeslat.
      </NotFoundPanel>
    );
  if (query.isError)
    return (
      <QueryErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
        notFound={
          <NotFoundPanel
            title="Nabídka není dostupná"
            to={{ pathname: OFFERS_PATH, search }}
            backLabel="Zpět na nabídky"
          >
            Nabídka neexistuje nebo k ní nemáte přístup.
          </NotFoundPanel>
        }
      />
    );
  return <OfferView offer={query.data} search={search} />;
}
