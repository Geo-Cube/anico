import type {
  InquiryContact,
  ReceivedInquiryDetail,
  ReceivedInquiryListItem,
  SentInquiryDetail,
  SentInquiryListItem,
} from '@anico/shared-schemas';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { animalId, dogBreed, offerId } from './fixtures';
import { renderApp, withoutRetry } from './render-app';
import { server, useApprovedBreeder } from './server';

const receivedEndpoint = '/api/animal/inquiries/received';
const sentEndpoint = '/api/animal/inquiries/sent';

const receivedItem = (
  id: string,
  overrides: Partial<ReceivedInquiryListItem> = {},
): ReceivedInquiryListItem => ({
  id,
  offerId,
  status: 'PENDING',
  submittedAt: '2026-11-18T16:10:00.000Z',
  expiredReason: null,
  animalName: 'Rex z Modrého údolí',
  regionId: 'jihomoravsky',
  senderVerified: true,
  ...overrides,
});

const sentItem = (
  id: string,
  overrides: Partial<SentInquiryListItem> = {},
): SentInquiryListItem => ({
  id,
  offerId,
  status: 'PENDING',
  submittedAt: '2026-11-18T16:10:00.000Z',
  expiredReason: null,
  animal: { name: 'Aron ze Skalky', species: 'dog', breedId: dogBreed.id },
  regionId: 'olomoucky',
  ...overrides,
});

const inquiryId = '64f000000000000000000001';
const detailBase = {
  id: inquiryId,
  offerId,
  submittedAt: '2026-11-12T08:45:00.000Z',
  expiredReason: null,
  message: 'Hledáme krycího psa.\nProsím o zvážení.',
  animal: { name: 'Rex z Modrého údolí', species: 'dog', breedId: dogBreed.id },
  offer: {
    id: offerId,
    animalId,
    regionId: 'jihomoravsky',
    validFrom: '2026-11-01T08:00:00.000Z',
    validTo: null,
    status: 'ACTIVE',
  },
} satisfies Partial<SentInquiryDetail>;

/** Zaznamená `before` každého požadavku na seznam a odpoví podle něj. */
function listRequests(
  endpoint: string,
  respond: (before: string | null) => Response,
) {
  const befores: (string | null)[] = [];
  server.use(
    http.get(endpoint, ({ request }) => {
      const before = new URL(request.url).searchParams.get('before');
      befores.push(before);
      return respond(before);
    }),
  );
  return befores;
}

beforeEach(() => {
  useApprovedBreeder();
});

describe('US-08 Moje poptávky – přijaté (WF 01)', () => {
  it('ukáže počet čekajících z API, důvod vypršení a další stránku podle kurzoru', async () => {
    const befores = listRequests(receivedEndpoint, (before) =>
      HttpResponse.json(
        before
          ? {
              items: [
                receivedItem('64f000000000000000000003', {
                  animalName: 'Mia od Rybníka',
                  status: 'EXPIRED',
                  expiredReason: 'OFFER_WITHDRAWN',
                }),
              ],
              // Mezitím rozhodnuté poptávky: počet je aktuální k této stránce.
              pendingCount: 1,
              nextCursor: null,
            }
          : {
              items: [receivedItem('64f000000000000000000002')],
              pendingCount: 3,
              nextCursor: 'mi0abc.64f000000000000000000002',
            },
      ),
    );
    renderApp('/moje-poptavky');

    // Počet zahrnuje celý seznam, ne jen načtenou stránku.
    expect(
      await screen.findByRole('tab', { name: 'Přijaté (3 čekají)' }),
    ).toBeInTheDocument();
    const firstRow = screen.getByRole('row', { name: /Rex z Modrého údolí/ });
    expect(within(firstRow).getByText('Jihomoravský kraj')).toBeVisible();
    expect(within(firstRow).getByText('Ověřený chovatel')).toBeVisible();
    expect(
      within(firstRow).getByRole('link', { name: 'Zobrazit' }),
    ).toHaveAttribute(
      'href',
      '/moje-poptavky/prijate/64f000000000000000000002',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Načíst další' }));

    const expiredRow = await screen.findByRole('row', {
      name: /Mia od Rybníka/,
    });
    expect(within(expiredRow).getByText('Vypršela')).toBeVisible();
    expect(within(expiredRow).getByText('Nabídka byla stažena')).toBeVisible();
    expect(
      screen.getByRole('row', { name: /Rex z Modrého údolí/ }),
    ).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Přijaté (1 čeká)' })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Načíst další' }),
    ).not.toBeInTheDocument();
    expect(befores).toEqual([null, 'mi0abc.64f000000000000000000002']);
  });

  it('prázdný seznam ukáže odkaz na Moje nabídky', async () => {
    listRequests(receivedEndpoint, () =>
      HttpResponse.json({ items: [], pendingCount: 0, nextCursor: null }),
    );
    renderApp('/moje-poptavky');

    expect(
      await screen.findByText('Zatím nemáte žádné přijaté poptávky'),
    ).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Přijaté' })).toBeInTheDocument();
  });
});

describe('US-08 Moje poptávky – odeslané (WF 03)', () => {
  beforeEach(() => {
    listRequests(receivedEndpoint, () =>
      HttpResponse.json({ items: [], pendingCount: 0, nextCursor: null }),
    );
  });

  it('vypršelé uložené pořadí (409) načte seznam znovu od první stránky', async () => {
    const cursor = '64f0000000000000000000aa.1.mi0abc.64f000000000000000000002';
    const befores = listRequests(sentEndpoint, (before) =>
      before
        ? HttpResponse.json(
            { error: 'Inquiry list cursor expired; reload the first page' },
            { status: 409 },
          )
        : HttpResponse.json({
            items: [sentItem('64f000000000000000000002')],
            nextCursor: cursor,
          }),
    );
    renderApp('/moje-poptavky?tab=odeslane', withoutRetry());

    const row = await screen.findByRole('row', { name: /Aron ze Skalky/ });
    expect(
      within(row).getByText(`Pes · ${dogBreed.name} · Olomoucký kraj`),
    ).toBeVisible();
    expect(within(row).getByRole('link', { name: 'Zobrazit' })).toHaveAttribute(
      'href',
      '/moje-poptavky/odeslane/64f000000000000000000002',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Načíst další' }));

    await waitFor(() => expect(befores).toEqual([null, cursor, null]));
    expect(
      await screen.findByRole('row', { name: /Aron ze Skalky/ }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Načíst další' })).toBeEnabled();
  });
});

describe('US-08 detail poptávky (WF 02)', () => {
  it('přijatá: zpráva zájemce a ověření bez jeho identity, aktuální nabídka z API', async () => {
    const detail: ReceivedInquiryDetail = {
      ...detailBase,
      status: 'APPROVED',
      decidedAt: '2026-11-12T13:20:00.000Z',
      senderVerified: true,
    };
    server.use(
      http.get(`${receivedEndpoint}/${inquiryId}`, () =>
        HttpResponse.json(detail),
      ),
    );
    renderApp(`/moje-poptavky/prijate/${inquiryId}`);

    expect(
      await screen.findByRole('heading', {
        name: 'Poptávka na nabídku Rex z Modrého údolí',
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('heading', { name: 'Zpráva zájemce' }),
    ).toBeVisible();
    expect(screen.getByText(/Hledáme krycího psa\./)).toBeVisible();
    expect(screen.getByText('Ověřený chovatel')).toBeVisible();
    expect(screen.getByText('Schválená')).toBeVisible();
    expect(screen.getByText(/Schváleno:/)).toBeVisible();
    expect(
      screen.getByText(`Pes · ${dogBreed.name} · Jihomoravský kraj`),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Zpět na poptávky' }),
    ).toHaveAttribute('href', '/moje-poptavky');
    expect(
      screen.getByRole('link', { name: 'Zobrazit kontakt' }),
    ).toHaveAttribute('href', `/moje-poptavky/${inquiryId}/kontakt`);
  });

  it('odeslaná schválená: „Zobrazit kontakt“ otevře kontakt majitele nabídky (UC-10)', async () => {
    const detail: SentInquiryDetail = {
      ...detailBase,
      status: 'APPROVED',
      decidedAt: '2026-11-12T13:20:00.000Z',
    };
    const contact: InquiryContact = {
      inquiry: {
        id: inquiryId,
        status: 'APPROVED',
        submittedAt: detail.submittedAt,
        decidedAt: detail.decidedAt,
      },
      offer: { id: offerId, regionId: 'jihomoravsky' },
      animal: { name: detail.animal.name },
      counterparty: {
        role: 'OFFER_OWNER',
        firstName: 'Karel',
        lastName: 'Novák',
        emailAddress: 'karel.novak@example.cz',
        breedingStationName: 'Z Modrého údolí',
      },
    };
    server.use(
      http.get(`${sentEndpoint}/${inquiryId}`, () => HttpResponse.json(detail)),
      http.get(`/api/animal/inquiries/${inquiryId}/contact`, () =>
        HttpResponse.json(contact),
      ),
    );
    renderApp(`/moje-poptavky/odeslane/${inquiryId}`, withoutRetry());

    await userEvent.click(
      await screen.findByRole('link', { name: 'Zobrazit kontakt' }),
    );

    expect(
      await screen.findByRole('heading', {
        name: 'Kontaktní údaje majitele nabídky',
      }),
    ).toBeVisible();
    expect(screen.getByText('karel.novak@example.cz')).toBeVisible();
  });

  it('odeslaná: vlastní zpráva, důvod vypršení a návrat na záložku Odeslané', async () => {
    const detail: SentInquiryDetail = {
      ...detailBase,
      status: 'EXPIRED',
      expiredReason: 'OFFER_EXPIRED',
      decidedAt: null,
      offer: { ...detailBase.offer, status: 'EXPIRED' },
    };
    server.use(
      http.get(`${sentEndpoint}/${inquiryId}`, () => HttpResponse.json(detail)),
    );
    renderApp(`/moje-poptavky/odeslane/${inquiryId}`);

    expect(
      await screen.findByRole('heading', { name: 'Vaše zpráva' }),
    ).toBeVisible();
    expect(screen.getByText('Platnost nabídky skončila')).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'Zájemce' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Zpět na poptávky' }),
    ).toHaveAttribute('href', '/moje-poptavky?tab=odeslane');
    expect(
      screen.queryByRole('link', { name: 'Zobrazit kontakt' }),
    ).not.toBeInTheDocument();
  });

  it('cizí nebo neexistující poptávka (404) ukáže nedostupnou poptávku', async () => {
    server.use(
      http.get(`${receivedEndpoint}/${inquiryId}`, () =>
        HttpResponse.json({ error: 'Inquiry not found' }, { status: 404 }),
      ),
    );
    renderApp(`/moje-poptavky/prijate/${inquiryId}`, withoutRetry());
    expect(
      await screen.findByText('Poptávka není dostupná'),
    ).toBeInTheDocument();
  });

  it('neplatné ID v adrese se na API neposílá', async () => {
    const requests: string[] = [];
    server.use(
      http.get(`${sentEndpoint}/:id`, ({ request }) => {
        requests.push(request.url);
        return HttpResponse.json({}, { status: 400 });
      }),
    );
    renderApp('/moje-poptavky/odeslane/neplatne-id');

    expect(
      await screen.findByText('Poptávka není dostupná'),
    ).toBeInTheDocument();
    expect(requests).toEqual([]);
  });
});

describe('UC-07 potvrzení rozhodnuté poptávky', () => {
  it('409 rozhodnuté poptávky přesměruje na detail odeslané poptávky', async () => {
    server.use(
      http.get(`/api/animal/offers/${offerId}/inquiries/${inquiryId}`, () =>
        HttpResponse.json(
          { error: 'Inquiry has been decided; use the sent inquiry detail' },
          { status: 409 },
        ),
      ),
      http.get(`${sentEndpoint}/${inquiryId}`, () =>
        HttpResponse.json({
          ...detailBase,
          status: 'REJECTED',
          decidedAt: '2026-11-13T09:00:00.000Z',
        } satisfies SentInquiryDetail),
      ),
    );
    const { router } = renderApp(
      `/nabidky/${offerId}/poptavka/${inquiryId}`,
      withoutRetry(),
    );

    expect(await screen.findByText('Zamítnutá')).toBeVisible();
    expect(router.state.location.pathname).toBe(
      `/moje-poptavky/odeslane/${inquiryId}`,
    );
  });
});

describe('US-09 rozhodnutí o přijaté poptávce', () => {
  const decisionEndpoint = `/api/animal/offers/${offerId}/inquiries/${inquiryId}/decision`;
  const pending: ReceivedInquiryDetail = {
    ...detailBase,
    status: 'PENDING',
    decidedAt: null,
    senderVerified: true,
  };

  /** Detail odpoví postupně zadanými stavy (poslední se opakuje). */
  function detailResponses(...details: ReceivedInquiryDetail[]) {
    let calls = 0;
    server.use(
      http.get(`${receivedEndpoint}/${inquiryId}`, () =>
        HttpResponse.json(details[Math.min(calls++, details.length - 1)]),
      ),
    );
    return () => calls;
  }

  function decisionRequests(respond: () => Response) {
    const bodies: unknown[] = [];
    server.use(
      http.patch(decisionEndpoint, async ({ request }) => {
        bodies.push(await request.json());
        return respond();
      }),
    );
    return bodies;
  }

  const decided = (status: 'APPROVED' | 'REJECTED') =>
    HttpResponse.json({
      id: inquiryId,
      offerId,
      status,
      decidedAt: '2026-11-20T10:00:00.000Z',
    });

  it('schválení odešle rozhodnutí se souhlasem a ukáže schválený stav s odkazem na kontakt', async () => {
    detailResponses(pending);
    const bodies = decisionRequests(() => decided('APPROVED'));
    renderApp(`/moje-poptavky/prijate/${inquiryId}`, withoutRetry());

    await userEvent.click(
      await screen.findByRole('button', { name: 'Schválit poptávku' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('checkbox'));
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Schválit poptávku' }),
    );

    expect(
      await screen.findByText(/Poptávka byla schválena\. Kontaktní údaje/),
    ).toBeVisible();
    expect(bodies).toEqual([{ decision: 'APPROVED', consent: true }]);
    expect(screen.getByText('Schválená')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Zamítnout' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Zobrazit kontakt' }),
    ).toHaveAttribute('href', `/moje-poptavky/${inquiryId}/kontakt`);
  });

  it('zamítnutí odešle rozhodnutí bez souhlasu', async () => {
    detailResponses(pending);
    const bodies = decisionRequests(() => decided('REJECTED'));
    renderApp(`/moje-poptavky/prijate/${inquiryId}`, withoutRetry());

    await userEvent.click(
      await screen.findByRole('button', { name: 'Zamítnout' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Zamítnout poptávku' }),
    );

    expect(await screen.findByText('Zamítnutá')).toBeVisible();
    expect(bodies).toEqual([{ decision: 'REJECTED' }]);
  });

  it('opožděné načtení detailu nepřepíše úspěšné rozhodnutí', async () => {
    let release = () => {};
    const delayed = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    let served = 0;
    server.use(
      http.get(`${receivedEndpoint}/${inquiryId}`, async () => {
        if (calls++ > 0) await delayed;
        served++;
        return HttpResponse.json(pending);
      }),
    );
    decisionRequests(() => decided('REJECTED'));
    const { client } = renderApp(
      `/moje-poptavky/prijate/${inquiryId}`,
      withoutRetry(),
    );

    await userEvent.click(
      await screen.findByRole('button', { name: 'Zamítnout' }),
    );
    // Načítání detailu běží už před odesláním rozhodnutí a dokončí se až po něm.
    void client.refetchQueries({ queryKey: ['inquiries', 'detail'] });
    await waitFor(() => expect(calls).toBe(2));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Zamítnout poptávku',
      }),
    );
    expect(await screen.findByText('Zamítnutá')).toBeVisible();

    release();
    await waitFor(() => expect(served).toBe(2));
    // Dát klientovi čas zpracovat opožděnou odpověď, kdyby ji nezahodil.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.getByText('Zamítnutá')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Zamítnout' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Schválit poptávku' }),
    ).not.toBeInTheDocument();
  });

  it.each([
    {
      status: 409,
      error: 'Inquiry has already been decided',
      current: {
        ...pending,
        status: 'APPROVED',
        decidedAt: '2026-11-19T10:00:00.000Z',
      },
      warning: /Poptávka už byla mezitím vyřízena/,
    },
    {
      status: 410,
      error: 'Offer is no longer active',
      current: {
        ...pending,
        status: 'EXPIRED',
        expiredReason: 'OFFER_WITHDRAWN',
        offer: { ...pending.offer, status: 'WITHDRAWN' },
      },
      warning: /Nabídka již není aktivní/,
    },
  ] satisfies {
    status: number;
    error: string;
    current: ReceivedInquiryDetail;
    warning: RegExp;
  }[])(
    '$status při rozhodnutí znovu načte detail a skryje akce',
    async ({ status, error, current, warning }) => {
      const detailCalls = detailResponses(pending, current);
      decisionRequests(() => HttpResponse.json({ error }, { status }));
      renderApp(`/moje-poptavky/prijate/${inquiryId}`, withoutRetry());

      await userEvent.click(
        await screen.findByRole('button', { name: 'Zamítnout' }),
      );
      await userEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: 'Zamítnout poptávku',
        }),
      );

      expect(await screen.findByText(warning)).toBeVisible();
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Zamítnout' }),
        ).not.toBeInTheDocument(),
      );
      expect(
        screen.queryByRole('button', { name: 'Schválit poptávku' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(detailCalls()).toBe(2);
    },
  );
});
