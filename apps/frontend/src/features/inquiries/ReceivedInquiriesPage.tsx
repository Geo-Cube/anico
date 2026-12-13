import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { cn } from '@/shared/lib/cn';
import { buttonVariants } from '@/shared/ui/button';
import { DataTable, rowClassName, tdClassName } from '@/shared/ui/data-table';
import { DateTime } from '@/shared/ui/date-time';
import { PageHeader } from '@/shared/ui/page-header';
import { LoadingText, QueryErrorState } from '@/shared/ui/state-panel';
import { receivedInquiriesQuery } from './api';
import { InquiryStatusChip } from './InquiryStatusChip';
import type { InquiryStatus } from './types';

const STATUS_FILTERS: { value: '' | InquiryStatus; label: string }[] = [
  { value: '', label: 'Všechny' },
  { value: 'PENDING', label: 'Čekající' },
  { value: 'APPROVED', label: 'Schválené' },
  { value: 'REJECTED', label: 'Zamítnuté' },
];

export function ReceivedInquiriesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawStatus = searchParams.get('stav');
  const statusFilter: InquiryStatus | undefined =
    rawStatus === 'PENDING' ||
    rawStatus === 'APPROVED' ||
    rawStatus === 'REJECTED'
      ? rawStatus
      : undefined;

  const query = useQuery(receivedInquiriesQuery(statusFilter));

  return (
    <section className="space-y-6">
      <PageHeader
        eyebrow="Správa poptávek"
        title="Moje poptávky"
        description="Přijaté poptávky k vašim nabídkám krytí. Čekající poptávky můžete schválit nebo zamítnout."
      />

      <nav aria-label="Filtr stavu poptávek">
        <ul className="inline-flex flex-wrap gap-1 rounded-xl border border-border bg-card p-1">
          {STATUS_FILTERS.map(({ value, label }) => {
            const isActive = (statusFilter ?? '') === value;
            return (
              <li key={value || 'all'}>
                <button
                  type="button"
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => setSearchParams(value ? { stav: value } : {})}
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'sm' }),
                    isActive &&
                      'bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground',
                  )}
                >
                  {label}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {query.isPending ? (
        <LoadingText>Načítám poptávky…</LoadingText>
      ) : query.isError ? (
        <QueryErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <DataTable
          columns={[
            'Nabídka a lokalita',
            'Odesláno',
            'Rozhodnuto',
            'Stav',
            <span key="actions" className="sr-only">
              Akce
            </span>,
          ]}
          minWidthClassName="min-w-[700px]"
          empty={
            query.data.items.length === 0
              ? 'V tomto přehledu zatím nejsou žádné poptávky k zobrazení.'
              : null
          }
        >
          {query.data.items.map((item) => (
            <tr key={item.inquiryId} className={rowClassName}>
              <th scope="row" className={cn(tdClassName, 'text-left')}>
                <span className="block font-semibold">{item.animalName}</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {item.offerRegion}
                </span>
              </th>
              <td className={cn(tdClassName, 'text-muted-foreground')}>
                <DateTime value={item.submittedAt} />
              </td>
              <td className={cn(tdClassName, 'text-muted-foreground')}>
                {item.decidedAt ? <DateTime value={item.decidedAt} /> : '—'}
              </td>
              <td className={tdClassName}>
                <InquiryStatusChip status={item.status} />
              </td>
              <td className={cn(tdClassName, 'text-right')}>
                <Link
                  to={encodeURIComponent(item.inquiryId)}
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  {item.status === 'PENDING' ? 'Posoudit' : 'Zobrazit detail'}
                </Link>
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </section>
  );
}
