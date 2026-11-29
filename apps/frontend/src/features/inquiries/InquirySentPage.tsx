import type { InquiryStatus } from '@anico/shared-schemas';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, Clock, FileQuestion, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { useCurrentSession } from '@/features/auth';
import { offerPath, OFFERS_PATH, regionName } from '@/features/offers/api';
import { cn } from '@/shared/lib/cn';
import { formatDateTime } from '@/shared/lib/format';
import { Alert } from '@/shared/ui/alert';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { chipClassName, chipTone, type ChipTone } from '@/shared/ui/chip';
import { PageHeader } from '@/shared/ui/page-header';
import { StatePanel } from '@/shared/ui/state-panel';
import { INQUIRY_STATUS_LABEL, sentInquiryQuery } from './api';

/** History state z formuláře: jen ID poptávky, obsah je v cache relace (`sentInquiryQuery`). */
export type InquirySentState = { inquiryId: string };

function inquiryIdOf(state: unknown) {
  return state &&
    typeof state === 'object' &&
    'inquiryId' in state &&
    typeof state.inquiryId === 'string'
    ? state.inquiryId
    : null;
}

const STATUS_CHIP: Record<
  InquiryStatus,
  { icon: typeof Clock; tone: ChipTone }
> = {
  PENDING: { icon: Clock, tone: 'pending' },
  EXPIRED: { icon: X, tone: 'neutral' },
};

function InquiryStatusChip({ status }: { status: InquiryStatus }) {
  const { icon: Icon, tone } = STATUS_CHIP[status];
  return (
    <span
      className={cn(chipClassName, 'gap-1 text-xs font-medium', chipTone[tone])}
    >
      <Icon className="size-3.5" aria-hidden />
      {INQUIRY_STATUS_LABEL[status]}
    </span>
  );
}

/** WF 02: potvrzení odeslané poptávky z dat odpovědi serveru (UC-07). */
export function InquirySentPage() {
  const { offerId = '' } = useParams();
  const location = useLocation();
  const { identity } = useCurrentSession();
  const [confirmationOpen, setConfirmationOpen] = useState(true);
  const inquiryId = inquiryIdOf(location.state);
  // Klíč obsahuje aktuálního uživatele: po změně identity (i na otevřené stránce) se
  // potvrzení hned skryje. Po reloadu ani přímém odkazu v cache nic není.
  const sent = useQuery({
    ...sentInquiryQuery(identity.userId, inquiryId ?? ''),
    enabled: inquiryId !== null,
  });
  const inquiry = sent.data?.offerId === offerId ? sent.data : null;

  if (inquiryId !== null && sent.isPending) return null;
  if (!inquiry)
    return (
      <StatePanel
        icon={<FileQuestion />}
        title="Potvrzení už není k dispozici"
        action={
          <Link
            to={{ pathname: offerPath(offerId), search: location.search }}
            className={buttonVariants({ variant: 'outline' })}
          >
            Zpět na detail nabídky
          </Link>
        }
      >
        Poptávka mohla být odeslána. Stav uvidíte v přehledu poptávek, až bude k
        dispozici.
      </StatePanel>
    );

  return (
    <section className="mx-auto max-w-3xl space-y-8">
      {/* Zavření jen skryje zprávu; údaje poptávky na obrazovce zůstanou. */}
      {confirmationOpen && (
        <Alert onDismiss={() => setConfirmationOpen(false)}>
          <p className="flex items-start gap-2">
            <CircleCheck aria-hidden />
            Poptávka byla odeslána.
          </p>
        </Alert>
      )}
      <div className="space-y-4">
        <Breadcrumb
          items={[
            {
              label: 'Nabídky',
              to: { pathname: OFFERS_PATH, search: location.search },
            },
            { label: 'Odeslaná poptávka' },
          ]}
        />
        <PageHeader eyebrow="Poptávka" title="Potvrzení odeslání" />
      </div>
      <Card className="flex flex-wrap items-start justify-between gap-4 rounded-2xl p-6">
        <div className="min-w-0 space-y-1">
          <p className="text-base font-semibold break-words text-brand">
            {inquiry.animalName}
          </p>
          <p className="text-sm">{regionName(inquiry.regionId)}</p>
          <p className="text-sm text-muted-foreground">
            Odesláno:{' '}
            <time dateTime={inquiry.submittedAt}>
              {formatDateTime(inquiry.submittedAt)}
            </time>
          </p>
        </div>
        <InquiryStatusChip status={inquiry.status} />
      </Card>
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-brand">Vaše zpráva</h2>
        <Card className="rounded-2xl p-6">
          <p className="text-sm break-words whitespace-pre-line">
            {inquiry.message}
          </p>
        </Card>
      </div>
      <p className="text-sm text-muted-foreground">
        Kontaktní údaje zatím nejsou dostupné. O jejich zpřístupnění rozhodne až
        pozdější schválení poptávky.
      </p>
      <div className="flex justify-end">
        <Link
          to={{ pathname: OFFERS_PATH, search: location.search }}
          className={buttonVariants()}
        >
          Zpět na nabídky
        </Link>
      </div>
    </section>
  );
}
