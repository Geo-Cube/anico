import type { SentInquiry } from '@anico/shared-schemas';
import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '@/app/query-client';
import { sentInquiryQuery } from '@/features/inquiries/api';
import { dogBreed, offerFixture, offerId } from './fixtures';
import { heldResponse, settle } from './helpers';
import { renderApp, withoutRetry } from './render-app';
import {
  server,
  sessionFor,
  unsubmittedAccount,
  useApprovedBreeder,
} from './server';

const detailPath = `/nabidky/${offerId}`;
const formPath = `${detailPath}/poptavka`;
const endpoint = `/api/animal/offers/${offerId}/inquiries`;

const inquiry: SentInquiry = {
  id: '64f000000000000000000001',
  offerId,
  animalName: 'Luna',
  // Jiný kraj než v detailu nabídky: potvrzení musí brát data z odpovědi.
  regionId: 'plzensky',
  message: 'Zajímá mě krytí.\nOzvěte se prosím.',
  status: 'PENDING',
  submittedAt: '2026-11-20T18:30:00.000Z',
};
const sentPath = `${formPath}/${inquiry.id}`;
const sentEndpoint = `${endpoint}/${inquiry.id}`;

/** Odeslaná poptávka, jak ji API vrátí jejímu odesílateli (WF 02). */
const respondWithSent = (body: object, status = 200) =>
  server.use(http.get(sentEndpoint, () => HttpResponse.json(body, { status })));

/** Detail nabídky (US-06), ze kterého formulář bere hlavičku a dostupnost. */
const respondWithOffer = (body: object, status = 200) =>
  server.use(
    http.get(`/api/animal/offers/${offerId}`, () =>
      HttpResponse.json(body, { status }),
    ),
  );

type Captured = { csrf: string | null; body: unknown };

/** Zaznamená každé odeslání poptávky a odpoví `response`. */
function answerWith(response: () => Response) {
  const requests: Captured[] = [];
  server.use(
    http.post(endpoint, async ({ request }) => {
      requests.push({
        csrf: request.headers.get('X-CSRF-Token'),
        body: await request.json(),
      });
      return response();
    }),
  );
  return requests;
}

const error = (status: number, body: Record<string, unknown>) => () =>
  HttpResponse.json(body, { status });

const messageField = () => screen.findByRole('textbox', { name: /Zpráva/ });
const submitButton = () =>
  screen.getByRole('button', { name: /Odeslat poptávku|Odesílám/ });

async function writeAndSubmit(text: string) {
  await userEvent.type(await messageField(), text);
  await userEvent.click(submitButton());
}

beforeEach(() => {
  useApprovedBreeder();
  respondWithOffer(offerFixture());
  respondWithSent(inquiry);
});

describe('UC-07 formulář poptávky (WF 01)', () => {
  it('ukáže souhrn nabídky, povinné pole Zpráva a text souhlasu', async () => {
    renderApp(formPath);

    expect(
      await screen.findByRole('heading', { name: 'Odeslat poptávku' }),
    ).toBeInTheDocument();
    const field = await messageField();
    expect(
      screen.getByRole('link', { name: 'Rex z Modrého údolí' }),
    ).toHaveAttribute('href', detailPath);
    expect(
      screen.getByText(`Pes · ${dogBreed.name} · Jihomoravský kraj`),
    ).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-required', 'true');
    expect(field).toHaveAttribute('maxLength', '1000');
    expect(screen.getByText('0 / 1000')).toBeInTheDocument();
    expect(
      screen.getByText(/souhlasíte se zpřístupněním svých kontaktních údajů/),
    ).toBeInTheDocument();
    // Vlastní zvíře se nevybírá.
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('prázdnou zprávu ani zprávu jen z mezer neodešle a označí pole', async () => {
    const requests = answerWith(() =>
      HttpResponse.json(inquiry, { status: 201 }),
    );
    renderApp(formPath);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Odeslat poptávku' }),
    );
    const field = await messageField();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveFocus();
    expect(
      screen.getByText('Napište zprávu pro majitele nabídky.'),
    ).toBeInTheDocument();

    await writeAndSubmit('   ');
    expect(
      screen.getByText('Napište zprávu pro majitele nabídky.'),
    ).toBeInTheDocument();
    await settle();
    expect(requests).toHaveLength(0);
  });

  it('odešle oříznutou zprávu s CSRF a ukáže potvrzení z odpovědi (WF 02)', async () => {
    const requests = answerWith(() =>
      HttpResponse.json(inquiry, { status: 201 }),
    );
    const { router } = renderApp(formPath);

    await writeAndSubmit('  Zajímá mě krytí.  ');

    expect(await screen.findByText('Poptávka byla odeslána.')).toBeVisible();
    expect(router.state.location.pathname).toBe(sentPath);
    expect(requests).toEqual([
      { csrf: 'csrf-token', body: { message: 'Zajímá mě krytí.' } },
    ]);
    expect(
      screen.getByRole('heading', { name: 'Odeslaná poptávka' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Luna')).toBeInTheDocument();
    expect(screen.getByText('Plzeňský kraj')).toBeInTheDocument();
    expect(screen.getByText('Čeká na vyřízení')).toBeInTheDocument();
    expect(screen.getByText(/Zajímá mě krytí\.\s+Ozvěte se/)).toBeVisible();
    expect(
      screen.getByText(/Kontaktní údaje zatím nejsou dostupné/),
    ).toBeInTheDocument();
    expect(document.querySelector('time')).toHaveAttribute(
      'dateTime',
      inquiry.submittedAt,
    );
    expect(
      screen.getByRole('link', { name: 'Zpět na nabídky' }),
    ).toHaveAttribute('href', '/nabidky');
    // `replace`: formulář už v historii není.
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('během odesílání zamkne formulář; dvojklik pošle jediný požadavek', async () => {
    const response = heldResponse(() =>
      HttpResponse.json(inquiry, { status: 201 }),
    );
    let calls = 0;
    server.use(
      http.post(endpoint, () => {
        calls += 1;
        return response.handler();
      }),
    );
    renderApp(formPath);

    await userEvent.type(await messageField(), 'Zajímá mě krytí.');
    await userEvent.dblClick(submitButton());

    expect(
      await screen.findByRole('button', { name: /Odesílám…/ }),
    ).toBeDisabled();
    expect(await messageField()).toBeDisabled();
    await userEvent.click(submitButton());
    response.release();
    await response.done;
    expect(await screen.findByText('Poptávka byla odeslána.')).toBeVisible();
    expect(calls).toBe(1);
  });

  it.each([true, false])(
    'UC07-FE-1 při 409 neaktivní nabídky zablokuje formulář, current: %s',
    async (withCurrent) => {
      answerWith(
        error(409, {
          error: 'Offer is no longer active',
          ...(withCurrent && { current: { id: offerId, status: 'WITHDRAWN' } }),
        }),
      );
      const { router } = renderApp(formPath);

      await writeAndSubmit('Zajímá mě krytí.');

      expect(
        await screen.findByRole('heading', {
          name: 'Nabídka již není aktivní',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'Zpět na nabídky' }),
      ).toHaveAttribute('href', '/nabidky');
      expect(screen.queryByText(/WITHDRAWN/)).not.toBeInTheDocument();
      expect(router.state.location.pathname).toBe(formPath);
    },
  );

  it('409 duplicitní poptávky (A3) nabídne návrat na detail i seznam', async () => {
    answerWith(error(409, { error: 'Inquiry is already pending' }));
    renderApp(`${formPath}?region=plzensky`);

    await writeAndSubmit('Zajímá mě krytí.');

    expect(
      await screen.findByRole('heading', {
        name: 'Poptávka už čeká na vyřízení',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/už máte odeslanou poptávku, která čeká na vyřízení/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Zpět na detail nabídky' }),
    ).toHaveAttribute('href', `/nabidky/${offerId}?region=plzensky`);
    expect(
      screen.getByRole('link', { name: 'Zpět na nabídky' }),
    ).toHaveAttribute('href', '/nabidky?region=plzensky');
  });

  it('jiný konflikt 409 ukáže chybu ve formuláři', async () => {
    answerWith(error(409, { error: 'Offer changed concurrently' }));
    renderApp(formPath);

    await writeAndSubmit('Zajímá mě krytí.');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nabídka se mezitím změnila. Zkuste to prosím znovu.',
    );
  });

  it.each([
    [
      'Offer owner is not verified',
      'Majitel této nabídky zatím nemá ověřený účet. Poptávku teď nelze odeslat.',
    ],
    [
      'Breeder is not verified',
      'Nejdřív musí být ověřen váš chovatelský účet. Poptávku zatím nelze odeslat.',
    ],
    ['Forbidden', 'K této operaci nemáte oprávnění.'],
  ])(
    '403 „%s“ ukáže chybu ve formuláři a zpráva v poli zůstane',
    async (code, text) => {
      answerWith(error(403, { error: code }));
      const { router } = renderApp(formPath);

      await writeAndSubmit('Zajímá mě krytí.');

      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(await messageField()).toHaveValue('Zajímá mě krytí.');
      expect(router.state.location.pathname).toBe(formPath);
    },
  );

  it('404 ukáže „Nabídka nebyla nalezena“', async () => {
    answerWith(error(404, { error: 'Offer not found' }));
    renderApp(formPath);

    await writeAndSubmit('Zajímá mě krytí.');

    expect(
      await screen.findByRole('heading', { name: 'Nabídka nebyla nalezena' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Nabídka neexistuje nebo už není dostupná.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('400 s příliš dlouhou zprávou označí pole; úprava textu chybu skryje', async () => {
    answerWith(
      error(400, {
        error: 'Validation failed',
        issues: [{ code: 'too_big', path: ['message'], message: 'Too big' }],
      }),
    );
    renderApp(formPath);

    await writeAndSubmit('Zajímá mě krytí.');

    const field = await messageField();
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
    expect(
      screen.getByText('Zpráva může mít nejvýše 1000 znaků.'),
    ).toBeInTheDocument();
    expect(field).toHaveFocus();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await userEvent.type(field, '!');
    expect(
      screen.queryByText('Zpráva může mít nejvýše 1000 znaků.'),
    ).not.toBeInTheDocument();
  });

  it('400 s prázdnou zprávou ze serveru označí pole jako povinné', async () => {
    answerWith(
      error(400, {
        error: 'Validation failed',
        issues: [{ code: 'too_small', path: ['message'] }],
      }),
    );
    renderApp(formPath);

    await writeAndSubmit('Zajímá mě krytí.');

    expect(
      await screen.findByText('Napište zprávu pro majitele nabídky.'),
    ).toBeInTheDocument();
  });

  it('413 označí pole zprávou o příliš dlouhé zprávě', async () => {
    answerWith(error(413, { error: 'Payload too large' }));
    renderApp(formPath);

    await writeAndSubmit('Zajímá mě krytí.');

    expect(
      await screen.findByText('Zpráva je příliš dlouhá.'),
    ).toBeInTheDocument();
  });

  it.each([
    [
      'neplatné ID v cestě',
      {
        error: 'Validation failed',
        issues: [{ code: 'invalid_format', path: ['offerId'] }],
      },
    ],
    ['Invalid JSON', { error: 'Invalid JSON' }],
  ])(
    '400 bez chyby zprávy (%s) ukáže obecnou chybu ve formuláři',
    async (_, body) => {
      answerWith(error(400, body));
      renderApp(formPath);

      await writeAndSubmit('Zajímá mě krytí.');

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Poptávku se nepodařilo odeslat. Zkontrolujte zprávu a zkuste to znovu.',
      );
      expect(await messageField()).not.toHaveAttribute('aria-invalid');
    },
  );

  it.each([500, 503])(
    'UC07-FE-2 chyba %s ponechá zprávu a umožní nové odeslání',
    async (status) => {
      let failures = 1;
      const requests = answerWith(() =>
        failures-- > 0
          ? HttpResponse.json(
              {
                error:
                  status === 503
                    ? 'Breeder verification unavailable'
                    : 'Internal server error',
              },
              { status },
            )
          : HttpResponse.json(inquiry, { status: 201 }),
      );
      renderApp(formPath);

      await writeAndSubmit('Zajímá mě krytí.');

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Služba je dočasně nedostupná, zkuste to znovu.',
      );
      expect(await messageField()).toHaveValue('Zajímá mě krytí.');
      // Žádné automatické opakování.
      await settle();
      expect(requests).toHaveLength(1);

      await userEvent.click(submitButton());
      expect(await screen.findByText('Poptávka byla odeslána.')).toBeVisible();
      expect(requests).toHaveLength(2);
    },
  );

  it('neočekávaný stav 429 ukáže obecnou chybu a zpráva v poli zůstane', async () => {
    answerWith(error(429, { error: 'Too many requests' }));
    renderApp(formPath);

    await writeAndSubmit('Zajímá mě krytí.');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Služba je dočasně nedostupná, zkuste to znovu.',
    );
    expect(await messageField()).toHaveValue('Zajímá mě krytí.');
    expect(await messageField()).not.toHaveAttribute('aria-invalid');
  });

  it('400 s chybou zprávy bez kódu označí pole jako povinné', async () => {
    answerWith(
      error(400, {
        error: 'Validation failed',
        issues: [{ path: ['message'] }],
      }),
    );
    renderApp(formPath);

    await writeAndSubmit('Zajímá mě krytí.');

    expect(
      await screen.findByText('Napište zprávu pro majitele nabídky.'),
    ).toBeInTheDocument();
    expect(await messageField()).toHaveAttribute('aria-invalid', 'true');
  });

  it('chybu ve formuláři lze zavřít', async () => {
    answerWith(() => HttpResponse.error());
    renderApp(formPath);

    await writeAndSubmit('Zajímá mě krytí.');
    await screen.findByRole('alert');
    await userEvent.click(
      screen.getByRole('button', { name: 'Zavřít zprávu' }),
    );

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(await messageField()).toHaveValue('Zajímá mě krytí.');
  });

  it('Zrušit vrátí na detail nabídky bez požadavku', async () => {
    const requests = answerWith(() =>
      HttpResponse.json(inquiry, { status: 201 }),
    );
    const { router } = renderApp(`${formPath}?region=plzensky`);

    await userEvent.type(await messageField(), 'Rozepsaná zpráva');
    await userEvent.click(screen.getByRole('button', { name: 'Zrušit' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/nabidky/${offerId}`),
    );
    expect(router.state.location.search).toBe('?region=plzensky');
    expect(requests).toHaveLength(0);
  });

  it('po přihlášení jiného účtu během odesílání nezobrazí potvrzení', async () => {
    const response = heldResponse(() =>
      HttpResponse.json(inquiry, { status: 201 }),
    );
    server.use(http.post(endpoint, response.handler));
    const client = createQueryClient();
    const { router } = renderApp(formPath, client);

    await writeAndSubmit('Zajímá mě krytí.');
    await screen.findByRole('button', { name: /Odesílám…/ });
    const base = sessionFor();
    const other = {
      ...base,
      identity: { ...base.identity, userId: crypto.randomUUID() },
    };
    server.use(http.get('/api/auth/session', () => HttpResponse.json(other)));
    client.setQueryData(['session'], other);
    response.release();
    await response.done;
    await settle();

    expect(router.state.location.pathname).toBe(formPath);
    expect(
      screen.queryByText('Poptávka byla odeslána.'),
    ).not.toBeInTheDocument();
  });

  it.each([
    ['vlastní', 'OWN_OFFER', 'Na tuto nabídku nelze odeslat poptávku'],
    ['už poptaná', 'INQUIRY_PENDING', 'Poptávka už čeká na vyřízení'],
  ] as const)(
    'u nabídky „%s“ podle detailu formulář nezobrazí',
    async (_, reason, title) => {
      respondWithOffer(
        offerFixture({
          canSendInquiry: false,
          inquiryUnavailableReason: reason,
        }),
      );
      renderApp(formPath);

      expect(
        await screen.findByRole('heading', { name: title }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    },
  );

  it('ukončená nabídka (410 detailu) oznámí, že již není aktivní, bez formuláře', async () => {
    respondWithOffer(
      { error: 'Offer is no longer active', code: 'OFFER_NOT_ACTIVE' },
      410,
    );
    renderApp(`${formPath}?regionId=praha`, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Nabídka již není aktivní' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Poptávku k této nabídce již nelze odeslat.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('nedostupná nabídka (404 detailu) ukáže „Nabídka nebyla nalezena“ bez formuláře', async () => {
    respondWithOffer({ error: 'Offer not found' }, 404);
    renderApp(formPath, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Nabídka nebyla nalezena' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('výpadek načtení nabídky nabídne opakování, které formulář ukáže', async () => {
    let failures = 1;
    server.use(
      http.get(`/api/animal/offers/${offerId}`, () =>
        failures-- > 0
          ? HttpResponse.json({ error: 'Unavailable' }, { status: 503 })
          : HttpResponse.json(offerFixture()),
      ),
    );
    renderApp(formPath, withoutRetry());

    await userEvent.click(
      await screen.findByRole('button', { name: 'Zkusit znovu' }),
    );

    expect(await messageField()).toBeInTheDocument();
  });

  it('neověřenému chovateli formulář nezobrazí', async () => {
    server.use(
      http.get('/api/breeder/breeders/me', () =>
        HttpResponse.json(unsubmittedAccount),
      ),
    );
    renderApp(formPath);

    expect(
      await screen.findByRole('heading', {
        name: 'Nejdřív ověřte chovatelský účet',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('tlačítko na detailu nabídky (US-06) vede na formulář', async () => {
    const { router } = renderApp(detailPath);

    await userEvent.click(
      await screen.findByRole('link', { name: 'Odeslat poptávku' }),
    );

    await waitFor(() => expect(router.state.location.pathname).toBe(formPath));
    expect(await messageField()).toBeInTheDocument();
  });

  it('po odeslání detail nabídky znovu načte stav a poptávku už nenabídne', async () => {
    let sent = false;
    server.use(
      http.get(`/api/animal/offers/${offerId}`, () =>
        HttpResponse.json(
          sent
            ? offerFixture({
                canSendInquiry: false,
                inquiryUnavailableReason: 'INQUIRY_PENDING',
              })
            : offerFixture(),
        ),
      ),
    );
    answerWith(() => {
      sent = true;
      return HttpResponse.json(inquiry, { status: 201 });
    });
    const { router } = renderApp(detailPath);

    await userEvent.click(
      await screen.findByRole('link', { name: 'Odeslat poptávku' }),
    );
    await writeAndSubmit('Zajímá mě krytí.');
    await screen.findByText('Poptávka byla odeslána.');
    await router.navigate(detailPath);

    expect(
      await screen.findByText(
        'Poptávku k této nabídce jste již odeslali. Čeká na vyřízení.',
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole('link', { name: 'Odeslat poptávku' }),
    ).not.toBeInTheDocument();
  });
});

describe('UC-07 odeslaná poptávka (WF 02)', () => {
  it('přímé otevření (reload) načte poptávku z API bez hlášky o odeslání a bez kontaktů', async () => {
    const requests = answerWith(() =>
      HttpResponse.json(inquiry, { status: 201 }),
    );
    let reads = 0;
    server.use(
      http.get(sentEndpoint, () => {
        reads += 1;
        return HttpResponse.json(inquiry);
      }),
    );
    renderApp(sentPath, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Odeslaná poptávka' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Luna')).toBeInTheDocument();
    expect(screen.getByText('Plzeňský kraj')).toBeInTheDocument();
    expect(screen.getByText('Čeká na vyřízení')).toBeInTheDocument();
    expect(screen.getByText(/Zajímá mě krytí\.\s+Ozvěte se/)).toBeVisible();
    expect(
      screen.queryByText('Poptávka byla odeslána.'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Kontaktní údaje zatím nejsou dostupné/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/@/)).not.toBeInTheDocument();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(document.querySelector('a[href^="tel:"]')).toBeNull();
    expect(reads).toBeGreaterThan(0);
    await settle();
    expect(requests).toHaveLength(0);
  });

  it('poptávku k ukončené nabídce ukáže jako vypršelou', async () => {
    respondWithSent({ ...inquiry, status: 'EXPIRED' });
    renderApp(sentPath, withoutRetry());

    expect(await screen.findByText('Vypršela')).toBeInTheDocument();
    expect(screen.queryByText('Čeká na vyřízení')).not.toBeInTheDocument();
  });

  it('cizí nebo neexistující poptávka (404) není dostupná', async () => {
    respondWithSent({ error: 'Inquiry not found' }, 404);
    renderApp(`${sentPath}?regionId=praha`, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Poptávka není dostupná' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Poptávka neexistuje nebo k ní nemáte přístup.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Zpět na nabídky' }),
    ).toHaveAttribute('href', '/nabidky?regionId=praha');
    expect(screen.queryByText('Luna')).not.toBeInTheDocument();
  });

  it('výpadek načtení nabídne opakování, po kterém se poptávka zobrazí', async () => {
    let failures = 1;
    server.use(
      http.get(sentEndpoint, () =>
        failures-- > 0
          ? HttpResponse.json({ error: 'Unavailable' }, { status: 503 })
          : HttpResponse.json(inquiry),
      ),
    );
    renderApp(sentPath, withoutRetry());

    const retry = await screen.findByRole('button', { name: 'Zkusit znovu' });
    expect(screen.queryByText('Luna')).not.toBeInTheDocument();
    await userEvent.click(retry);

    expect(
      await screen.findByRole('heading', { name: 'Odeslaná poptávka' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Luna')).toBeInTheDocument();
  });

  it('poptávku v cache jiného účtu nepoužije a načte ji z API pod přihlášeným účtem', async () => {
    respondWithSent({ error: 'Inquiry not found' }, 404);
    const client = withoutRetry();
    client.setQueryData(
      sentInquiryQuery(crypto.randomUUID(), offerId, inquiry.id).queryKey,
      inquiry,
    );
    renderApp(sentPath, client);

    expect(
      await screen.findByRole('heading', { name: 'Poptávka není dostupná' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Ozvěte se/)).not.toBeInTheDocument();
  });

  /** Prohlížeč (sdílená cookie) teď patří jinému účtu; vrací jeho relaci. */
  function anotherAccountSignedIn() {
    const base = sessionFor();
    const other = {
      ...base,
      identity: { ...base.identity, userId: crypto.randomUUID() },
    };
    server.use(http.get('/api/auth/session', () => HttpResponse.json(other)));
    // Jiný účet není odesílatelem: API mu poptávku nevrátí.
    respondWithSent({ error: 'Inquiry not found' }, 404);
    return other;
  }

  /** Tato záložka zjistí jiný účet (např. přepnutím testovacího účtu). */
  function switchToAnotherAccount(client: QueryClient) {
    client.setQueryData(['session'], anotherAccountSignedIn());
  }

  it.each([
    ['v téže záložce', (own: QueryClient) => switchToAnotherAccount(own)],
    [
      'v jiné záložce',
      // Druhá záložka má vlastní cache; tahle o změně ví jen z jejího oznámení.
      () => {
        anotherAccountSignedIn();
        renderApp('/', createQueryClient());
      },
    ],
  ])(
    'změna účtu %s poptávku předchozího účtu skryje a načte ji pod novým účtem',
    async (_, switchAccount) => {
      answerWith(() => HttpResponse.json(inquiry, { status: 201 }));
      const client = withoutRetry();
      const { router } = renderApp(formPath, client);
      await writeAndSubmit('Zajímá mě krytí.');
      expect(await screen.findByText(/Ozvěte se/)).toBeVisible();

      switchAccount(client);

      expect(
        await screen.findByRole('heading', {
          name: 'Poptávka není dostupná',
        }),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe(sentPath);
      expect(screen.queryByText(/Ozvěte se/)).not.toBeInTheDocument();
      expect(screen.queryByText('Luna')).not.toBeInTheDocument();
    },
  );

  it('po přepnutí na jiný účet tlačítko Zpět neukáže text poptávky předchozího účtu', async () => {
    answerWith(() => HttpResponse.json(inquiry, { status: 201 }));
    const client = withoutRetry();
    const { router } = renderApp(formPath, client);

    await writeAndSubmit('Zajímá mě krytí.');
    expect(await screen.findByText(/Ozvěte se/)).toBeVisible();
    // Historie prohlížeče nese jen příznak odeslání, ne obsah poptávky.
    expect(JSON.stringify(router.state.location.state)).not.toMatch(
      /Zajímá|Ozvěte/,
    );

    await router.navigate('/');
    switchToAnotherAccount(client);
    await router.navigate(-1);

    expect(
      await screen.findByRole('heading', {
        name: 'Poptávka není dostupná',
      }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(sentPath);
    expect(screen.queryByText(/Ozvěte se/)).not.toBeInTheDocument();
    expect(screen.queryByText('Luna')).not.toBeInTheDocument();
  });

  it('zavření hlášky o odeslání skryje jen ji, zbytek obrazovky zůstane', async () => {
    answerWith(() => HttpResponse.json(inquiry, { status: 201 }));
    renderApp(formPath);
    await writeAndSubmit('Zajímá mě krytí.');
    await screen.findByText('Poptávka byla odeslána.');

    await userEvent.click(
      screen.getByRole('button', { name: 'Zavřít zprávu' }),
    );

    expect(
      screen.queryByText('Poptávka byla odeslána.'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Odeslaná poptávka' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Luna')).toBeInTheDocument();
    expect(screen.getByText('Čeká na vyřízení')).toBeInTheDocument();
  });
});
