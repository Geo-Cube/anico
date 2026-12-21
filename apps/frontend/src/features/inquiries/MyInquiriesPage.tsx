import {
  useInfiniteQuery,
  useQueryClient,
  type InfiniteData,
  type UseInfiniteQueryResult,
} from '@tanstack/react-query';
import { Inbox, Send } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { breedLabel, speciesLabel } from '@/features/animals/api';
import { useCurrentSession } from '@/features/auth';
import { MY_OFFERS_PATH, OFFERS_PATH, regionName } from '@/features/offers/api';
import { cn } from '@/shared/lib/cn';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { Button, buttonVariants } from '@/shared/ui/button';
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
  isInquiryCursorExpired,
  receivedInquiriesQuery,
  sentInquiriesQuery,
  type InquiryDirection,
} from './api';
import { InquiryStatusBadge, VerifiedBreederBadge } from './InquiryBadges';

function parseTab(raw: string | null): InquiryDirection {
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

  // Počet čekajících je v záložce i při otevřených odeslaných; dotaz sdílí cache s panelem.
  // Každá stránka nese aktuální počet za celý seznam; nejčerstvější je z poslední načtené.
  const received = useInfiniteQuery(receivedInquiriesQuery(identity.userId));
  const pendingReceivedCount = received.data?.pages.at(-1)?.pendingCount ?? 0;

  function selectTab(tab: InquiryDirection) {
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
        <ReceivedTabPanel userId={identity.userId} />
      ) : (
        <SentTabPanel userId={identity.userId} />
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
  children: ReactNode;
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

/**
 * Načítání, chyba, prázdný stav a **Načíst další** pro kurzorový seznam. Chyba další
 * stránky nechá načtené položky na místě a opakuje jen ji.
 */
function PagedInquiries<T extends { items: unknown[] }>({
  query,
  loading,
  empty,
  onLoadMore,
  children,
}: {
  query: UseInfiniteQueryResult<InfiniteData<T>>;
  loading: string;
  empty: ReactNode;
  onLoadMore: () => void;
  children: ReactNode;
}) {
  if (query.isPending) return <LoadingText>{loading}</LoadingText>;
  const hasItems = query.data?.pages.some((page) => page.items.length > 0);
  return (
    <div className="space-y-4">
      {query.isError && (
        <QueryErrorState
          error={query.error}
          onRetry={() => {
            if (query.isFetchNextPageError) onLoadMore();
            else void query.refetch();
          }}
          retrying={query.isFetching}
        />
      )}
      {query.isSuccess && !hasItems && empty}
      {hasItems && children}
      {query.hasNextPage && !query.isError && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={onLoadMore}
          >
            {query.isFetchingNextPage ? 'Načítám…' : 'Načíst další'}
          </Button>
        </div>
      )}
    </div>
  );
}

function ReceivedTabPanel({ userId }: { userId: string }) {
  const query = useInfiniteQuery(receivedInquiriesQuery(userId));
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <PagedInquiries
      query={query}
      loading="Načítám přijaté poptávky…"
      onLoadMore={() => void query.fetchNextPage()}
      empty={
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
      }
    >
      <DataTable
        minWidthClassName="xl:min-w-[720px]"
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
          <tr key={item.id} role="row" className={rowClassName}>
            <td role="cell" data-label="Nabídka" className={tdClassName}>
              <p className="font-semibold break-words text-brand">
                {item.animalName}
              </p>
              <p className="text-xs text-muted-foreground">
                {regionName(item.regionId)}
              </p>
            </td>
            <td role="cell" data-label="Zájemce" className={tdClassName}>
              <VerifiedBreederBadge verified={item.senderVerified} />
            </td>
            <td
              role="cell"
              data-label="Odesláno"
              className={cn(tdClassName, 'whitespace-nowrap')}
            >
              <DateTime value={item.submittedAt} />
            </td>
            <td role="cell" data-label="Stav" className={tdClassName}>
              <InquiryStatusBadge
                status={item.status}
                expiredReason={item.expiredReason}
              />
            </td>
            <td role="cell" className={cn(tdClassName, 'xl:text-right')}>
              <Link
                to={inquiryDetailPath('prijate', item.id)}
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
    </PagedInquiries>
  );
}

function SentTabPanel({ userId }: { userId: string }) {
  const client = useQueryClient();
  const options = sentInquiriesQuery(userId);
  const query = useInfiniteQuery(options);
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];

  // Uložené pořadí odeslaných má omezenou platnost (409): seznam se načte od první stránky.
  async function loadMore() {
    const result = await query.fetchNextPage();
    if (isInquiryCursorExpired(result.error))
      await client.resetQueries({ queryKey: options.queryKey, exact: true });
  }

  return (
    <PagedInquiries
      query={query}
      loading="Načítám odeslané poptávky…"
      onLoadMore={() => void loadMore()}
      empty={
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
      }
    >
      <DataTable
        minWidthClassName="xl:min-w-[720px]"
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
          <tr key={item.id} role="row" className={rowClassName}>
            <td role="cell" data-label="Nabídka" className={tdClassName}>
              <p className="font-semibold break-words text-brand">
                {item.animal.name}
              </p>
              <p className="text-xs text-muted-foreground">
                {speciesLabel(item.animal.species)} · {breedLabel(item.animal)}{' '}
                · {regionName(item.regionId)}
              </p>
            </td>
            <td
              role="cell"
              data-label="Odesláno"
              className={cn(tdClassName, 'whitespace-nowrap')}
            >
              <DateTime value={item.submittedAt} />
            </td>
            <td role="cell" data-label="Stav" className={tdClassName}>
              <InquiryStatusBadge
                status={item.status}
                expiredReason={item.expiredReason}
              />
            </td>
            <td role="cell" className={cn(tdClassName, 'xl:text-right')}>
              <Link
                to={inquiryDetailPath('odeslane', item.id)}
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
    </PagedInquiries>
  );
}
