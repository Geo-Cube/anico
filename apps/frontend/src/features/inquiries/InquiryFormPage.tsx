import {
  MAX_INQUIRY_MESSAGE_LENGTH,
  type InquiryUnavailableReason,
  type OfferDetail,
} from '@anico/shared-schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleSlash, Clock, SearchX, Send } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { breedLabel, speciesLabel } from '@/features/animals/api';
import { sessionGuard, useCurrentSession } from '@/features/auth';
import {
  isOfferNotActive,
  offerKey,
  offerPath,
  offerQuery,
  OFFERS_PATH,
  regionName,
} from '@/features/offers/api';
import { cn } from '@/shared/lib/cn';
import { Alert } from '@/shared/ui/alert';
import { Breadcrumb } from '@/shared/ui/breadcrumb';
import { actionsClassName, Button, buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { controlClassName, Field } from '@/shared/ui/field';
import { PageHeader } from '@/shared/ui/page-header';
import {
  LoadingText,
  QueryErrorState,
  StatePanel,
} from '@/shared/ui/state-panel';
import {
  inquiryOutcome,
  inquiryProblem,
  sentInquiryPath,
  sentInquiryQuery,
  submitInquiry,
  type InquiryBlockedState,
} from './api';
import type { InquirySentState } from './InquirySentPage';

const MESSAGE_ID = 'inquiry-message';

/** Důvod z detailu nabídky převedený na stav, který nahradí formulář. */
const BLOCKED_BY_REASON: Record<InquiryUnavailableReason, InquiryBlockedState> =
  {
    OWN_OFFER: 'own',
    INQUIRY_PENDING: 'pending',
  };

type Detail = { pathname: string; search: string };

/** WF 01: ověřený chovatel odešle zprávu k cizí aktivní nabídce (UC-07). */
export function InquiryFormPage() {
  const { offerId = '' } = useParams();
  const location = useLocation();
  const offer = useQuery(offerQuery(offerId));
  const [blocked, setBlocked] = useState<InquiryBlockedState | null>(null);
  // Detail i výsledky nabídek se zachovanými parametry (filtry vyhledávání).
  const detail = { pathname: offerPath(offerId), search: location.search };

  const state =
    blocked ??
    (offer.data?.inquiryUnavailableReason
      ? BLOCKED_BY_REASON[offer.data.inquiryUnavailableReason]
      : null);

  return (
    <section className="mx-auto max-w-3xl space-y-8">
      <div className="space-y-4">
        <Breadcrumb
          items={[
            {
              label: 'Nabídky',
              to: { pathname: OFFERS_PATH, search: location.search },
            },
            ...(offer.data
              ? [{ label: offer.data.animal.name, to: detail }]
              : []),
            { label: 'Poptávka' },
          ]}
        />
        <PageHeader eyebrow="Poptávka" title="Odeslat poptávku" />
      </div>
      {offer.isPending ? (
        <LoadingText>Načítám nabídku…</LoadingText>
      ) : offer.isError && isOfferNotActive(offer.error) ? (
        // cizí nabídka mezitím skončila (410): žádná data, odeslání nenabízet
        <BlockedState state="inactive" detail={detail} />
      ) : offer.isError ? (
        <QueryErrorState
          error={offer.error}
          onRetry={() => void offer.refetch()}
          retrying={offer.isFetching}
          notFound={<BlockedState state="not-found" detail={detail} />}
        />
      ) : state ? (
        <BlockedState state={state} detail={detail} />
      ) : (
        <InquiryForm
          offer={offer.data}
          detail={detail}
          onBlocked={setBlocked}
        />
      )}
    </section>
  );
}

function DetailLink({ to }: { to: Detail }) {
  return (
    <Link to={to} className={buttonVariants({ variant: 'outline' })}>
      Zpět na detail nabídky
    </Link>
  );
}

function OffersLink() {
  const { search } = useLocation();
  return (
    <Link
      to={{ pathname: OFFERS_PATH, search }}
      className={buttonVariants({ variant: 'outline' })}
    >
      Zpět na nabídky
    </Link>
  );
}

/** Proč formulář chybí: podle detailu nabídky, nebo 404/409 z odeslání. */
function BlockedState({
  state,
  detail,
}: {
  state: InquiryBlockedState;
  detail: Detail;
}) {
  switch (state) {
    case 'not-found':
      return (
        <StatePanel
          icon={<SearchX />}
          title="Nabídka nebyla nalezena"
          action={<OffersLink />}
        >
          Nabídka neexistuje nebo už není dostupná.
        </StatePanel>
      );
    case 'inactive':
      return (
        <StatePanel
          icon={<CircleSlash />}
          title="Nabídka již není aktivní"
          action={<OffersLink />}
        >
          Poptávku k této nabídce již nelze odeslat.
        </StatePanel>
      );
    case 'own':
      return (
        <StatePanel
          icon={<CircleSlash />}
          title="Na tuto nabídku nelze odeslat poptávku"
          action={<DetailLink to={detail} />}
        >
          Poptávku lze odeslat jen k aktivní nabídce jiného chovatele.
        </StatePanel>
      );
    case 'pending':
      return (
        <StatePanel
          icon={<Clock />}
          title="Poptávka už čeká na vyřízení"
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <DetailLink to={detail} />
              <OffersLink />
            </div>
          }
        >
          K této nabídce už máte odeslanou poptávku, která čeká na vyřízení.
        </StatePanel>
      );
  }
}

function InquiryForm({
  offer,
  detail,
  onBlocked,
}: {
  offer: OfferDetail;
  detail: Detail;
  onBlocked: (state: InquiryBlockedState) => void;
}) {
  const session = useCurrentSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const mutation = useMutation({
    mutationFn: async (text: string) => {
      const guard = sessionGuard(client);
      const inquiry = await submitInquiry(
        offer.id,
        { message: text },
        session.csrfToken,
      );
      return { inquiry, guard };
    },
    onSuccess: ({ inquiry, guard }) => {
      // Mezitím přihlášený jiný účet nesmí vidět potvrzení předchozího uživatele.
      if (!guard.isCurrent()) return;
      // Potvrzení se načítá z API podle ID v adrese; odpověď odeslání ho jen předvyplní.
      client.setQueryData(
        sentInquiryQuery(session.identity.userId, offer.id, inquiry.id)
          .queryKey,
        inquiry,
      );
      // `replace`: Zpět v prohlížeči nevrátí vyplněný formulář.
      void navigate(
        {
          pathname: sentInquiryPath(offer.id, inquiry.id),
          search: detail.search,
        },
        { replace: true, state: { sent: true } satisfies InquirySentState },
      );
    },
    onError: (error) => {
      const outcome = inquiryOutcome(error);
      if (outcome.kind === 'blocked') onBlocked(outcome.state);
    },
    // Detail nabídky musí znovu načíst `canSendInquiry` (např. INQUIRY_PENDING).
    onSettled: () =>
      client.invalidateQueries({ queryKey: [...offerKey, offer.id] }),
  });

  const outcome = mutation.isError ? inquiryOutcome(mutation.error) : null;
  const clientProblem = submitted ? inquiryProblem(message) : null;
  const fieldError =
    clientProblem ?? (outcome?.kind === 'field' ? outcome.text : undefined);

  // Fokus až po odemčení formuláře (během odesílání je fieldset disabled).
  const serverFieldError = outcome?.kind === 'field';
  useEffect(() => {
    if (serverFieldError) textarea.current?.focus();
  }, [serverFieldError, mutation.error]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (inquiryProblem(message)) {
      textarea.current?.focus();
      return;
    }
    mutation.mutate(message.trim());
  }

  const { animal } = offer;
  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <fieldset disabled={mutation.isPending} className="space-y-6">
        <legend className="sr-only">Poptávka k nabídce</legend>
        <Card className="space-y-1 rounded-2xl p-6">
          <p className="text-base font-semibold break-words text-brand">
            {animal.name}
          </p>
          <p className="text-sm text-muted-foreground">
            {speciesLabel(animal.species)} · {breedLabel(animal)} ·{' '}
            {regionName(offer.regionId)}
          </p>
        </Card>
        <div className="space-y-1">
          <Field
            id={MESSAGE_ID}
            label="Zpráva"
            required
            hint={`Povinný údaj, nejvýše ${MAX_INQUIRY_MESSAGE_LENGTH} znaků. Vlastní zvíře zde nevybíráte.`}
            error={fieldError}
          >
            {(props) => (
              <textarea
                {...props}
                ref={textarea}
                rows={6}
                maxLength={MAX_INQUIRY_MESSAGE_LENGTH}
                value={message}
                onChange={(event) => {
                  setMessage(event.target.value);
                  // Chyba pole ze serveru se týká předchozího textu.
                  if (outcome?.kind === 'field') mutation.reset();
                }}
                className={cn(controlClassName, 'h-auto py-2')}
              />
            )}
          </Field>
          <p className="text-right text-xs text-muted-foreground">
            {message.length} / {MAX_INQUIRY_MESSAGE_LENGTH}
          </p>
        </div>
        <Alert variant="info">
          Odesláním poptávky souhlasíte se zpřístupněním svých kontaktních údajů
          majiteli nabídky pouze tehdy, pokud tuto poptávku později schválí.
          Samotné odeslání kontakty nezpřístupní.
        </Alert>
        {outcome?.kind === 'form' && (
          <Alert variant="error" onDismiss={() => mutation.reset()}>
            {outcome.text}
          </Alert>
        )}
        <div className={actionsClassName}>
          <Button variant="outline" onClick={() => void navigate(detail)}>
            Zrušit
          </Button>
          <Button type="submit">
            <Send aria-hidden />
            {mutation.isPending ? 'Odesílám…' : 'Odeslat poptávku'}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
