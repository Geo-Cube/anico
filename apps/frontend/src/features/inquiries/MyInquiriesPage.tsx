import { useQuery } from '@tanstack/react-query';
import { Inbox, Send } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { useCurrentSession } from '@/features/auth';
import { MY_OFFERS_PATH, OFFERS_PATH } from '@/features/offers/api';
import { cn } from '@/shared/lib/cn';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { buttonVariants } from '@/shared/ui/button';
import { DataTable, rowClassName, tdClassName } from '@/shared/ui/data-table';
import { DateTime } from '@/shared/ui/date-time';
import { PageHeader } from '@/shared/ui/page-header';
import {
  LoadingText,
  QueryErrorState,
  StatePanel,
} from '@/shared/ui/state-panel';
import {
  inquiryDetailPath,
  receivedInquiriesQuery,
  sentInquiriesQuery,
  type InquiryTab,
  type ReceivedInquiryItem,
  type SentInquiryItem,
} from './inquiries-list.api';
import { InquiryStatusBadge, VerifiedBreederBadge } from './InquiryBadges';

function parseTab(raw: string | null): InquiryTab {
  return raw === 'odeslane' ? 'odeslane' : 'prijate';
}

function pendingCountLabel(count: number): string {
  if (count === 1) return '1 čeká';
  if (count >= 2 && count <= 4) return `${count} čekají`;
  return `${count} čeká`;
}

/**
 * US-08 (WF 01 & WF 03): Přehled přijatých a odeslaných poptávek chovatele.
 */
export function MyInquiriesPage() {
  const { identity } = useCurrentSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseTab(searchParams.get('tab'));

  const received = useQuery(receivedInquiriesQuery(identity.userId));
  const sent = useQuery({
    ...sentInquiriesQuery(identity.userId),
    enabled: activeTab === 'odeslane',
  });

  const pendingReceivedCount =
    received.data?.filter((item) => item.status === 'PENDING').length ?? 0;

  function selectTab(tab: InquiryTab) {
    setSearchParams(tab === 'prijate' ? {} : { tab }, { replace: true });
  }

  return (
    <section className="space-y-8">
      <div className="space-y-4">
        <Breadcrumb
          items={[
            { label: 'Moje poptávky' },
            { label: activeTab === 'prijate' ? 'Přijaté' : 'Odeslané' },
          ]}
        />
        <PageHeader eyebrow="Poptávky" title="Moje poptávky" />
      </div>

      <div
        role="tablist"
        aria-label="Typ poptávek"
        className="flex border-b border-border"
      >
        <TabButton
          selected={activeTab === 'prijate'}
          onClick={() => selectTab('prijate')}
        >
          Přijaté
          {pendingReceivedCount > 0 &&
            ` (${pendingCountLabel(pendingReceivedCount)})`}
        </TabButton>
        <TabButton
          selected={activeTab === 'odeslane'}
          onClick={() => selectTab('odeslane')}
        >
          Odeslané
        </TabButton>
      </div>

      {activeTab === 'prijate' ? (
        <ReceivedTabPanel
          isPending={received.isPending}
          isError={received.isError}
          error={received.error}
          isFetching={received.isFetching}
          onRetry={() => void received.refetch()}
          items={received.data ?? []}
        />
      ) : (
        <SentTabPanel
          isPending={sent.isPending}
          isError={sent.isError}
          error={sent.error}
          isFetching={sent.isFetching}
          onRetry={() => void sent.refetch()}
          items={sent.data ?? []}
        />
      )}
    </section>
  );
}

function TabButton({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onClick}
      className={cn(
        '-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition',
        selected
          ? 'border-brand text-brand'
          : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

function ReceivedTabPanel({
  isPending,
  isError,
  error,
  isFetching,
  onRetry,
  items,
}: {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  onRetry: () => void;
  items: ReceivedInquiryItem[];
}) {
  if (isPending) return <LoadingText>Načítám přijaté poptávky…</LoadingText>;
  if (isError) {
    return (
      <QueryErrorState error={error} onRetry={onRetry} retrying={isFetching} />
    );
  }
  if (items.length === 0) {
    return (
      <StatePanel
        icon={<Inbox />}
        title="Zatím nemáte žádné přijaté poptávky"
        action={
          <Link to={MY_OFFERS_PATH} className={buttonVariants()}>
            Moje nabídky
          </Link>
        }
      >
        Jakmile jiný ověřený chovatel zareaguje na některou z vašich nabídek,
        poptávka se zobrazí zde.
      </StatePanel>
    );
  }

  return (
    <div className="space-y-4">
      <DataTable
        minWidthClassName="min-w-[720px]"
        columns={[
          'Nabídka',
          'Zájemce',
          'Odesláno',
          'Stav',
          <span key="actions" className="sr-only">
            Akce
          </span>,
        ]}
        empty={null}
      >
        {items.map((item) => (
          <tr key={item.id} className={rowClassName}>
            <td className={tdClassName}>
              <p className="font-semibold break-words text-brand">
                {item.animalName}
              </p>
              <p className="text-xs text-muted-foreground">{item.regionName}</p>
            </td>
            <td className={tdClassName}>
              <VerifiedBreederBadge verified={item.senderVerified} />
            </td>
            <td className={cn(tdClassName, 'whitespace-nowrap')}>
              <DateTime value={item.submittedAt} />
            </td>
            <td className={tdClassName}>
              <InquiryStatusBadge
                status={item.status}
                offerStatus={item.offerStatus}
              />
            </td>
            <td className={cn(tdClassName, 'text-right')}>
              <Link
                to={inquiryDetailPath(item.id, 'prijate')}
                className={buttonVariants({ variant: 'outline' })}
              >
                Zobrazit
              </Link>
            </td>
          </tr>
        ))}
      </DataTable>
      <p className="text-sm text-muted-foreground">
        Kontaktní údaje zájemce se zobrazí až po schválení poptávky.
      </p>
    </div>
  );
}

function SentTabPanel({
  isPending,
  isError,
  error,
  isFetching,
  onRetry,
  items,
}: {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  onRetry: () => void;
  items: SentInquiryItem[];
}) {
  if (isPending) return <LoadingText>Načítám odeslané poptávky…</LoadingText>;
  if (isError) {
    return (
      <QueryErrorState error={error} onRetry={onRetry} retrying={isFetching} />
    );
  }
  if (items.length === 0) {
    return (
      <StatePanel
        icon={<Send />}
        title="Zatím jste neodeslali žádnou poptávku"
        action={
          <Link to={OFFERS_PATH} className={buttonVariants()}>
            Nabídky
          </Link>
        }
      >
        Projděte aktivní nabídky krytí a odešlete poptávku majiteli vybraného
        zvířete.
      </StatePanel>
    );
  }

  return (
    <div className="space-y-4">
      <DataTable
        minWidthClassName="min-w-[720px]"
        columns={[
          'Nabídka',
          'Odesláno',
          'Stav',
          <span key="actions" className="sr-only">
            Akce
          </span>,
        ]}
        empty={null}
      >
        {items.map((item) => (
          <tr key={item.id} className={rowClassName}>
            <td className={tdClassName}>
              <p className="font-semibold break-words text-brand">
                {item.animalName}
              </p>
              <p className="text-xs text-muted-foreground">
                {item.speciesLabel} · {item.breedLabel} · {item.regionName}
              </p>
            </td>
            <td className={cn(tdClassName, 'whitespace-nowrap')}>
              <DateTime value={item.submittedAt} />
            </td>
            <td className={tdClassName}>
              <InquiryStatusBadge
                status={item.status}
                offerStatus={item.offerStatus}
              />
            </td>
            <td className={cn(tdClassName, 'text-right')}>
              <Link
                to={inquiryDetailPath(item.id, 'odeslane')}
                className={buttonVariants({ variant: 'outline' })}
              >
                Zobrazit
              </Link>
            </td>
          </tr>
        ))}
      </DataTable>
      <p className="text-sm text-muted-foreground">
        O poptávce rozhoduje majitel nabídky. Kontakt se zobrazí jen u schválené
        poptávky.
      </p>
    </div>
  );
}
