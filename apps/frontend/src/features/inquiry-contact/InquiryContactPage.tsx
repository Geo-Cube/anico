import type {
  InquiryContact,
  InquiryRecordStatus,
} from '@anico/shared-schemas';
import { useQuery } from '@tanstack/react-query';
import { Clock, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { useCurrentSession } from '@/features/auth';
import {
  inquiryDetailPath,
  MY_INQUIRIES_PATH,
  myInquiriesPath,
} from '@/features/inquiries/api';
import { InquiryStatusBadge } from '@/features/inquiries/InquiryBadges';
import { regionName } from '@/features/offers/api';
import { isApiError } from '@/shared/lib/http';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { DateTime } from '@/shared/ui/date-time';
import { eyebrowClassName, PageHeader } from '@/shared/ui/page-header';
import {
  LoadingText,
  NotFoundPanel,
  QueryErrorState,
  StatePanel,
} from '@/shared/ui/state-panel';
import {
  directionForRole,
  inquiryContactQuery,
  isNotApproved,
  notApprovedStatus,
} from './api';
import { ContactEmailActions } from './ContactEmailActions';

const BACK_LABEL = 'Zpět na poptávky';

/** Texty podle role protistrany: WF 01 (`OFFER_OWNER`) a WF 02 (`REQUESTER`). */
const VIEW = {
  OFFER_OWNER: {
    tabLabel: 'Odeslané',
    eyebrow: 'Odeslaná poptávka',
    heading: 'Kontaktní údaje majitele nabídky',
  },
  REQUESTER: {
    tabLabel: 'Přijaté',
    eyebrow: 'Přijatá poptávka',
    heading: 'Kontaktní údaje zájemce',
  },
} as const;

/** A1: stav poptávky místo kontaktu; neznámý stav dostane obecný text. */
const NOT_APPROVED: Partial<
  Record<InquiryRecordStatus, { icon: ReactNode; title: string; text: string }>
> = {
  PENDING: {
    icon: <Clock aria-hidden />,
    title: 'Kontakt zatím není dostupný',
    text: 'Poptávka čeká na vyřízení. Kontakt se zpřístupní po jejím schválení.',
  },
  REJECTED: {
    icon: <X aria-hidden />,
    title: 'Kontakt není dostupný',
    text: 'Poptávka byla zamítnuta, kontaktní údaje se nezpřístupňují.',
  },
  EXPIRED: {
    icon: <X aria-hidden />,
    title: 'Kontakt není dostupný',
    text: 'Poptávka vypršela, kontaktní údaje se nezpřístupňují.',
  },
};
const NOT_APPROVED_FALLBACK = {
  icon: <X aria-hidden />,
  title: 'Kontakt není dostupný',
  text: 'Poptávka není schválená.',
};

const backToInquiries = (
  <Link
    to={MY_INQUIRIES_PATH}
    className={buttonVariants({ variant: 'outline' })}
  >
    {BACK_LABEL}
  </Link>
);

function NotApprovedState({ status }: { status: InquiryRecordStatus | null }) {
  const { icon, title, text } =
    (status && NOT_APPROVED[status]) || NOT_APPROVED_FALLBACK;
  return (
    <StatePanel icon={icon} title={title} action={backToInquiries}>
      {text}
    </StatePanel>
  );
}

function ContactView({ contact }: { contact: InquiryContact }) {
  const { inquiry, offer, animal, counterparty } = contact;
  const view = VIEW[counterparty.role];
  const direction = directionForRole(counterparty.role);
  const list = myInquiriesPath(direction);
  const items = [
    {
      label: 'Jméno a příjmení',
      value: `${counterparty.firstName} ${counterparty.lastName}`,
    },
    { label: 'E-mail', value: counterparty.emailAddress },
    { label: 'Chovatelská stanice', value: counterparty.breedingStationName },
  ];

  return (
    <section className="mx-auto max-w-3xl space-y-8">
      <div className="space-y-4">
        <Breadcrumb
          items={[
            { label: 'Moje poptávky', to: MY_INQUIRIES_PATH },
            { label: view.tabLabel, to: list },
            {
              label: 'Detail poptávky',
              to: inquiryDetailPath(direction, inquiry.id),
            },
            { label: 'Kontakt' },
          ]}
        />
        <PageHeader
          eyebrow={view.eyebrow}
          title={`Poptávka na nabídku ${animal.name}`}
        />
      </div>
      <Card className="flex flex-wrap items-start justify-between gap-4 rounded-2xl p-6">
        <div className="min-w-0 space-y-1">
          <p className="text-base font-semibold break-words text-brand">
            {animal.name}
          </p>
          <p className="text-sm">{regionName(offer.regionId)}</p>
          <p className="text-sm text-muted-foreground">
            Odesláno: <DateTime value={inquiry.submittedAt} />
            {inquiry.decidedAt && (
              <>
                {' · '}Schváleno: <DateTime value={inquiry.decidedAt} />
              </>
            )}
          </p>
        </div>
        <InquiryStatusBadge status={inquiry.status} />
      </Card>
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-brand">{view.heading}</h2>
        <Card className="space-y-6 rounded-2xl p-6">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
            {items.map(({ label, value }) => (
              <div key={label}>
                <dt className={eyebrowClassName}>{label}</dt>
                <dd className="mt-1 text-sm font-semibold break-words">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <ContactEmailActions emailAddress={counterparty.emailAddress} />
        </Card>
      </div>
      <div className="space-y-1 text-sm text-muted-foreground">
        <p>
          Kontakt vidíte, protože oba chovatelé souhlasili s jeho zpřístupněním.
        </p>
        <p>Další domluva o krytí probíhá mimo aplikaci AniCo.</p>
      </div>
      <div className="flex justify-end">
        <Link to={list} className={buttonVariants()}>
          {BACK_LABEL}
        </Link>
      </div>
    </section>
  );
}

/**
 * UC-10: kontakt protistrany schválené poptávky pro oba účastníky (WF 01 / WF 02).
 * Směr (odeslaná / přijatá) určuje `counterparty.role` z odpovědi, ne adresa.
 * Mimo 200 se nezobrazí žádné údaje poptávky ani kontaktu. Kontakt i akce se ukážou až
 * po načtení v tomto zobrazení: údaje z cache předchozí návštěvy mohou být zastaralé
 * a uživatel by si zkopíroval nebo začal psát na starou adresu.
 */
export function InquiryContactPage() {
  const { inquiryId = '' } = useParams();
  const { identity } = useCurrentSession();
  const query = useQuery(inquiryContactQuery(identity.userId, inquiryId));

  if (query.isPending || !query.isFetchedAfterMount)
    return <LoadingText>Načítám kontakt…</LoadingText>;
  if (query.isError) {
    const { error } = query;
    if (isNotApproved(error))
      return <NotApprovedState status={notApprovedStatus(error)} />;
    const notFound = (
      <NotFoundPanel
        title="Poptávka není dostupná"
        to={MY_INQUIRIES_PATH}
        backLabel={BACK_LABEL}
      >
        Poptávka neexistuje nebo k ní nemáte přístup.
      </NotFoundPanel>
    );
    // Neplatné ID (400) je pro uživatele totéž jako neexistující poptávka (A2).
    if (isApiError(error) && error.status === 400) return notFound;
    return (
      <QueryErrorState
        error={error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
        notFound={notFound}
      />
    );
  }
  return <ContactView contact={query.data} />;
}
