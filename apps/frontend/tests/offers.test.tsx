import { animalBreeds } from '@anico/shared-schemas';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dogBreed,
  offerFixture as offer,
  offerId,
  offerListItemFixture as listItem,
  offerPhotoIds as photoIds,
} from './fixtures';
import { chooseOption, heldResponse } from './helpers';
import { renderApp, withoutRetry } from './render-app';
import {
  anonymous,
  server,
  unsubmittedAccount,
  useApprovedBreeder,
} from './server';

const respond = (body: object, status = 200) =>
  server.use(
    http.get(`/api/animal/offers/${offerId}`, () =>
      HttpResponse.json(body, { status }),
    ),
  );

const open = () => renderApp(`/nabidky/${offerId}`, withoutRetry());

beforeEach(() => useApprovedBreeder());

describe('Detail nabídky (US-06)', () => {
  it('zobrazí nabídku podle kontraktu', async () => {
    respond(offer());
    open();

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Rex z Modrého údolí',
      }),
    ).toBeVisible();
    expect(screen.getByText(/Jihomoravský kraj/)).toBeVisible();
    expect(screen.getByText(/Bez omezení/)).toBeVisible();
    expect(screen.getByText(dogBreed.name)).toBeVisible();
    expect(screen.getByText('31 kg')).toBeVisible();
    expect(screen.getByText('CZ 123456')).toBeVisible();
    expect(screen.getByText('203098100123456')).toBeVisible();
    expect(screen.getByText('Ověřeno')).toBeVisible();
    expect(screen.getByText('Průkaz původu')).toBeVisible();
    expect(screen.getByText('Doklad o chovnosti')).toBeVisible();
    expect(screen.getByText(/Nabízím krytí\./)).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('fotografie načítá jen přes nabídku ve zmenšeninách, bez originálu', async () => {
    respond(offer());
    open();

    const main = await screen.findByRole('img', {
      name: 'Fotografie 1 ze 2 – Rex z Modrého údolí',
    });
    expect(main).toHaveAttribute(
      'src',
      `/api/animal/offers/${offerId}/photos/${photoIds[0]}/file?size=preview`,
    );
    const thumbnails = screen
      .getByRole('list', { name: 'Miniatury fotografií' })
      .querySelectorAll('img');
    expect([...thumbnails].map((img) => img.getAttribute('src'))).toEqual(
      photoIds.map(
        (id) =>
          `/api/animal/offers/${offerId}/photos/${id}/file?size=thumbnail`,
      ),
    );
    expect(
      screen.queryByRole('link', { name: 'Otevřít v plné velikosti' }),
    ).not.toBeInTheDocument();
  });

  it('UC06-FE-1 zobrazí detail bez obrázku, když zvíře nemá fotografii', async () => {
    respond(offer({ animal: { ...offer().animal, photos: [] } }));
    open();
    expect(
      await screen.findByText('Zvíře zatím nemá fotografie.'),
    ).toBeVisible();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('UC06-FE-2 nezobrazí nabídku, pokud ji API odmítne pro nedostupné ověření chovatele', async () => {
    respond({ error: 'Breeder is not verified' }, 403);
    const { router } = open();
    expect(
      await screen.findByRole('heading', { name: 'Nedostatečné oprávnění' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('link', { name: 'Odeslat poptávku' }),
    ).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/nabidky/${offerId}`);
  });

  it('bez schválených dokladů ukáže, že zvíře není ověřené', async () => {
    respond(offer({ verification: { verified: false, documentTypes: [] } }));
    open();

    expect(await screen.findAllByText('Bez ověřených dokladů')).toHaveLength(2);
    expect(screen.queryByText('Ověřeno')).not.toBeInTheDocument();
  });

  it.each([
    [
      'vlastní stažená nabídka',
      { status: 'WITHDRAWN', inquiryUnavailableReason: 'OWN_OFFER' },
      'Toto je vaše nabídka. Stav: Stažená.',
    ],
    [
      'odeslaná poptávka',
      { inquiryUnavailableReason: 'INQUIRY_PENDING' },
      'Poptávku k této nabídce jste již odeslali. Čeká na vyřízení.',
    ],
  ] as const)(
    '%s vysvětlí, proč nelze poptávat',
    async (_, overrides, text) => {
      respond(offer({ ...overrides, canSendInquiry: false }));
      open();

      expect(await screen.findByText(text)).toBeVisible();
      expect(
        screen.queryByRole('link', { name: 'Odeslat poptávku' }),
      ).not.toBeInTheDocument();
    },
  );

  it('nedostupná nabídka (404) nerozliší neexistující a cizí', async () => {
    respond({ error: 'Offer not found' }, 404);
    open();

    expect(
      await screen.findByRole('heading', { name: 'Nabídka není dostupná' }),
    ).toBeVisible();
    expect(
      screen.getByText('Nabídka neexistuje nebo k ní nemáte přístup.'),
    ).toBeVisible();
  });

  it('ukončená cizí nabídka (410) oznámí, že již není aktivní, a poptávku nenabídne', async () => {
    respond(
      { error: 'Offer is no longer active', code: 'OFFER_NOT_ACTIVE' },
      410,
    );
    renderApp(`/nabidky/${offerId}?regionId=praha`, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Nabídka již není aktivní' }),
    ).toBeVisible();
    expect(screen.getByText(/Poptávku k ní již nelze odeslat\./)).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Zpět na nabídky' }),
    ).toHaveAttribute('href', '/nabidky?regionId=praha');
    expect(
      screen.queryByRole('link', { name: 'Odeslat poptávku' }),
    ).not.toBeInTheDocument();
  });

  it('výpadek služby nabídne opakování', async () => {
    respond({ error: 'Breeder verification unavailable' }, 503);
    open();

    expect(
      await screen.findByRole('button', { name: 'Zkusit znovu' }),
    ).toBeVisible();
  });

  it('odpověď s polem mimo kontrakt nevykreslí (např. název souboru fotky)', async () => {
    const body = offer();
    respond({
      ...body,
      animal: {
        ...body.animal,
        photos: [{ id: photoIds[0], isPrimary: true, fileName: 'rex-gps.jpg' }],
      },
    });
    open();

    expect(
      await screen.findByRole('button', { name: 'Zkusit znovu' }),
    ).toBeVisible();
    expect(screen.queryByText(/rex-gps/)).not.toBeInTheDocument();
    expect(screen.queryByText('Rex z Modrého údolí')).not.toBeInTheDocument();
  });
});

describe('Detail nabídky napříč rolemi (US-06)', () => {
  it('neověřenému chovateli vysvětlí ověření a API nabídky nevolá', async () => {
    const detail = vi.fn(() => HttpResponse.json(offer()));
    server.use(
      http.get('/api/breeder/breeders/me', () =>
        HttpResponse.json(unsubmittedAccount),
      ),
      http.get(`/api/animal/offers/${offerId}`, detail),
    );
    open();

    expect(
      await screen.findByRole('heading', {
        name: 'Nejdřív ověřte chovatelský účet',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(/Nabídky ostatních chovatelů uvidíte/),
    ).toBeVisible();
    expect(detail).not.toHaveBeenCalled();
  });

  it('nepřihlášeného pošle na přihlášení a detail si zapamatuje', async () => {
    server.use(http.get('/api/auth/session', anonymous));
    const { router } = open();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/prihlaseni'),
    );
    expect(router.state.location.search).toBe(
      `?returnTo=${encodeURIComponent(`/nabidky/${offerId}`)}`,
    );
  });
});

const page = (items: object[], nextCursor: string | null = null) =>
  HttpResponse.json({ items, nextCursor });
const select = (name: string) => screen.getByRole('combobox', { name });
const radio = (name: string) => screen.getByRole('radio', { name });
const secondOfferId = '6740a1b2c3d4e5f60123abcd';

describe('Vyhledání nabídek a návrat z detailu (US-05/US-06)', () => {
  it('UC05-FE-1 zobrazí karty z API se zmenšeninou, ověřením a další stránkou', async () => {
    server.use(
      http.get('/api/animal/offers', ({ request }) =>
        new URL(request.url).searchParams.get('before') === offerId
          ? page([
              listItem({
                id: secondOfferId,
                regionId: 'praha',
                animal: {
                  ...listItem().animal,
                  name: 'Luna',
                  sex: 'female',
                  primaryPhotoId: null,
                },
                verification: { verified: false, documentTypes: [] },
              }),
            ])
          : page([listItem()], offerId),
      ),
    );
    renderApp('/nabidky', withoutRetry());

    const rex = (
      await screen.findByRole('heading', { name: 'Rex z Modrého údolí' })
    ).closest('li')!;
    expect(rex).toHaveTextContent(`Pes · ${dogBreed.name}`);
    expect(rex).toHaveTextContent('Samec · Jihomoravský kraj');
    expect(rex).toHaveTextContent('Ověřeno');
    expect(rex.querySelector('img')).toHaveAttribute(
      'src',
      `/api/animal/offers/${offerId}/photos/${photoIds[0]}/file?size=thumbnail`,
    );
    expect(
      within(rex).getByRole('link', {
        name: 'Zobrazit nabídku: Rex z Modrého údolí',
      }),
    ).toHaveAttribute('href', `/nabidky/${offerId}`);

    await userEvent.click(screen.getByRole('button', { name: 'Načíst další' }));
    const luna = (await screen.findByRole('heading', { name: 'Luna' })).closest(
      'li',
    )!;
    expect(luna).toHaveTextContent('Samice · Hlavní město Praha');
    expect(luna).toHaveTextContent('Bez fotografie');
    expect(luna).toHaveTextContent('Bez ověřených dokladů');
    expect(
      screen.queryByRole('button', { name: 'Načíst další' }),
    ).not.toBeInTheDocument();
  });

  it('UC05-FE-9 zachová první stránku při chybě další a po opakování skryje prázdné pokračování', async () => {
    let failNext = true;
    server.use(
      http.get('/api/animal/offers', ({ request }) => {
        if (!new URL(request.url).searchParams.has('before'))
          return page([listItem()], offerId);
        return failNext
          ? HttpResponse.json({ error: 'unavailable' }, { status: 503 })
          : page([]);
      }),
    );
    renderApp('/nabidky', withoutRetry());
    await userEvent.click(
      await screen.findByRole('button', { name: 'Načíst další' }),
    );
    const retry = await screen.findByRole('button', { name: 'Zkusit znovu' });
    const firstItem = screen.getByRole('heading', {
      name: 'Rex z Modrého údolí',
    });
    expect(firstItem).toBeVisible();
    failNext = false;
    await userEvent.click(retry);
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Načíst další' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Zkusit znovu' }),
      ).not.toBeInTheDocument();
    });
    expect(firstItem).toBeVisible();
  });

  it('UC05-FE-2 kritéria pošle až po Vyhledat, změna druhu zruší plemeno a Vymazat filtry vrátí výchozí seznam', async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      http.get('/api/animal/offers', ({ request }) => {
        queries.push(Object.fromEntries(new URL(request.url).searchParams));
        return page([listItem()]);
      }),
    );
    const { router } = renderApp('/nabidky', withoutRetry());
    await screen.findByRole('heading', { name: 'Rex z Modrého údolí' });
    expect(queries).toEqual([{ limit: '20' }]);
    expect(select('Plemeno')).toBeDisabled();

    const horseBreed = animalBreeds('horse')[0]!;
    await userEvent.click(radio('Kůň'));
    await userEvent.click(select('Plemeno'));
    const breeds = await screen.findByRole('listbox');
    expect(
      within(breeds).getByRole('option', { name: horseBreed.name }),
    ).toBeInTheDocument();
    expect(
      within(breeds).queryByRole('option', { name: dogBreed.name }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    // Zavírání seznamu je asynchronní; do té doby je „Plemeno“ i vyhledávací pole.
    await waitFor(() =>
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument(),
    );
    await chooseOption(select('Plemeno'), horseBreed.name);
    await chooseOption(select('Kraj'), 'Hlavní město Praha');
    await userEvent.click(radio('Samice'));
    expect(queries).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'Vyhledat' }));
    await waitFor(() =>
      expect(queries.at(-1)).toEqual({
        species: 'horse',
        breedId: horseBreed.id,
        regionId: 'praha',
        sex: 'female',
        limit: '20',
      }),
    );

    await userEvent.click(radio('Pes'));
    expect(select('Plemeno')).toHaveTextContent('Všechna plemena');

    await userEvent.click(
      screen.getByRole('button', { name: 'Vymazat filtry' }),
    );
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(radio('Všechny')).toBeChecked();
    expect(select('Kraj')).toHaveTextContent('Všechny kraje');
  });

  it('UC05-FE-3 Vymazat filtry smaže i nepotvrzený výběr, další Vyhledat ho nepoužije', async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      http.get('/api/animal/offers', ({ request }) => {
        queries.push(Object.fromEntries(new URL(request.url).searchParams));
        return page([listItem()]);
      }),
    );
    renderApp('/nabidky', withoutRetry());
    await screen.findByRole('heading', { name: 'Rex z Modrého údolí' });

    await userEvent.click(radio('Pes'));
    await chooseOption(select('Kraj'), 'Hlavní město Praha');
    await userEvent.click(
      screen.getByRole('button', { name: 'Vymazat filtry' }),
    );
    expect(radio('Všechny')).toBeChecked();
    expect(select('Kraj')).toHaveTextContent('Všechny kraje');

    await userEvent.click(screen.getByRole('button', { name: 'Vyhledat' }));
    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    expect(
      queries.every((query) => Object.keys(query).join() === 'limit'),
    ).toBe(true);
  });

  it('UC05-FE-4 prázdný výsledek oznámí a filtry ponechá', async () => {
    server.use(http.get('/api/animal/offers', () => page([])));
    renderApp('/nabidky?regionId=praha&sex=female', withoutRetry());

    expect(
      await screen.findByRole('heading', {
        name: 'Nenašli jsme žádnou nabídku',
      }),
    ).toBeVisible();
    expect(select('Kraj')).toHaveTextContent('Hlavní město Praha');
    expect(radio('Samice')).toBeChecked();
  });

  it('UC05-FE-5 výpadek vyhledávání nabídne opakování, které načte výsledky', async () => {
    let failing = true;
    server.use(
      http.get('/api/animal/offers', () =>
        failing
          ? HttpResponse.json({ error: 'unavailable' }, { status: 503 })
          : page([listItem()]),
      ),
    );
    renderApp('/nabidky', withoutRetry());

    const retry = await screen.findByRole('button', { name: 'Zkusit znovu' });
    failing = false;
    await userEvent.click(retry);
    expect(
      await screen.findByRole('heading', { name: 'Rex z Modrého údolí' }),
    ).toBeVisible();
  });

  it('UC05-FE-5 odpověď s polem mimo kontrakt nevykreslí', async () => {
    server.use(
      http.get('/api/animal/offers', () =>
        page([{ ...listItem(), ownerUserId: 'majitel-123' }]),
      ),
    );
    renderApp('/nabidky', withoutRetry());

    expect(
      await screen.findByRole('button', { name: 'Zkusit znovu' }),
    ).toBeVisible();
    expect(screen.queryByText('Rex z Modrého údolí')).not.toBeInTheDocument();
  });

  it('UC05-FE-6 neplatné nebo nesouvisející parametry adresy ignoruje', async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      http.get('/api/animal/offers', ({ request }) => {
        queries.push(Object.fromEntries(new URL(request.url).searchParams));
        return page([listItem()]);
      }),
    );
    renderApp(
      `/nabidky?species=cat&breedId=${dogBreed.id}&regionId=mars&sex=x&ownerUserId=y`,
      withoutRetry(),
    );
    await screen.findByRole('heading', { name: 'Rex z Modrého údolí' });
    expect(queries).toEqual([{ limit: '20' }]);
    expect(radio('Všechny')).toBeChecked();
    expect(select('Plemeno')).toBeDisabled();
    expect(select('Kraj')).toHaveTextContent('Všechny kraje');
  });

  it('UC05-FE-7 neověřenému chovateli vysvětlí ověření a vyhledávání nevolá', async () => {
    const list = vi.fn(() => page([listItem()]));
    server.use(
      http.get('/api/breeder/breeders/me', () =>
        HttpResponse.json(unsubmittedAccount),
      ),
      http.get('/api/animal/offers', list),
    );
    renderApp('/nabidky', withoutRetry());

    expect(
      await screen.findByRole('heading', {
        name: 'Nejdřív ověřte chovatelský účet',
      }),
    ).toBeVisible();
    expect(list).not.toHaveBeenCalled();
  });

  it('UC05-FE-7 nepřihlášeného pošle na přihlášení a zapamatuje si filtry', async () => {
    server.use(http.get('/api/auth/session', anonymous));
    const { router } = renderApp('/nabidky?regionId=praha', withoutRetry());

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/prihlaseni'),
    );
    expect(router.state.location.search).toBe(
      `?returnTo=${encodeURIComponent('/nabidky?regionId=praha')}`,
    );
  });

  it('UC05-FE-8 karta otevře detail a Zpět na nabídky vrátí výsledky se stejnými filtry', async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      http.get('/api/animal/offers', ({ request }) => {
        queries.push(Object.fromEntries(new URL(request.url).searchParams));
        return page([listItem()]);
      }),
    );
    respond(offer());
    const filters = `?species=dog&breedId=${dogBreed.id}&regionId=jihomoravsky`;
    const { router } = renderApp(`/nabidky${filters}`, withoutRetry());

    await userEvent.click(
      await screen.findByRole('link', {
        name: 'Zobrazit nabídku: Rex z Modrého údolí',
      }),
    );
    await screen.findByRole('heading', {
      level: 1,
      name: 'Rex z Modrého údolí',
    });
    expect(router.state.location.pathname).toBe(`/nabidky/${offerId}`);
    expect(
      screen.getByRole('link', { name: 'Odeslat poptávku' }),
    ).toHaveAttribute('href', `/nabidky/${offerId}/poptavka${filters}`);

    await userEvent.click(
      screen.getByRole('link', { name: 'Zpět na nabídky' }),
    );
    await screen.findByRole('link', {
      name: 'Zobrazit nabídku: Rex z Modrého údolí',
    });
    expect(router.state.location.pathname).toBe('/nabidky');
    expect(radio('Pes')).toBeChecked();
    expect(select('Plemeno')).toHaveTextContent(dogBreed.name);
    expect(select('Kraj')).toHaveTextContent('Jihomoravský kraj');
    expect(queries.at(-1)).toEqual({
      species: 'dog',
      breedId: dogBreed.id,
      regionId: 'jihomoravsky',
      limit: '20',
    });
  });

  it('UC05-FE-8 nedostupná nabídka vede zpět na výsledky se stejnými filtry', async () => {
    respond({ error: 'Offer not found' }, 404);
    renderApp(`/nabidky/${offerId}?regionId=praha`, withoutRetry());

    expect(
      await screen.findByRole('link', { name: 'Zpět na nabídky' }),
    ).toHaveAttribute('href', '/nabidky?regionId=praha');
  });
});

describe('Detail nabídky – stavy (US-06)', () => {
  it('výpadek služby po opakování nabídku zobrazí', async () => {
    let failing = true;
    server.use(
      http.get(`/api/animal/offers/${offerId}`, () =>
        failing
          ? HttpResponse.json({ error: 'unavailable' }, { status: 503 })
          : HttpResponse.json(offer()),
      ),
    );
    open();
    const retry = await screen.findByRole('button', { name: 'Zkusit znovu' });
    failing = false;
    await userEvent.click(retry);
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Rex z Modrého údolí',
      }),
    ).toBeVisible();
  });

  it('nabídka s koncem platnosti ukáže datum konce', async () => {
    respond(offer({ validTo: '2099-02-01T08:00:00.000Z' }));
    open();
    await screen.findByRole('heading', {
      level: 1,
      name: 'Rex z Modrého údolí',
    });
    expect(screen.getByText(/Platí od/)).toHaveTextContent(
      /Do:\s*1\. 2\. 2099/,
    );
    expect(screen.queryByText(/Bez omezení/)).not.toBeInTheDocument();
  });

  it.each([
    ['ACTIVE', 'Aktivní'],
    ['WITHDRAWN', 'Stažená'],
  ] as const)(
    'vlastní nabídka (%s) oznámí svůj stav a poptávku nenabídne',
    async (status, label) => {
      respond(
        offer({
          status,
          canSendInquiry: false,
          inquiryUnavailableReason: 'OWN_OFFER',
        }),
      );
      open();
      expect(
        await screen.findByText(`Toto je vaše nabídka. Stav: ${label}.`),
      ).toBeVisible();
      expect(
        screen.queryByRole('link', { name: 'Odeslat poptávku' }),
      ).not.toBeInTheDocument();
    },
  );
});

describe('Vyhledání nabídek – rušení kritérií (US-05)', () => {
  it('volby „Všechny“ kritéria zruší a Vyhledat je nepošle', async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      http.get('/api/animal/offers', ({ request }) => {
        queries.push(Object.fromEntries(new URL(request.url).searchParams));
        return page([listItem()]);
      }),
    );
    const { router } = renderApp(
      `/nabidky?species=dog&breedId=${dogBreed.id}&regionId=praha`,
      withoutRetry(),
    );
    await screen.findByRole('heading', { name: 'Rex z Modrého údolí' });
    await chooseOption(select('Kraj'), 'Všechny kraje');
    await chooseOption(select('Plemeno'), 'Všechna plemena');
    await userEvent.click(screen.getByRole('button', { name: 'Vyhledat' }));
    await waitFor(() =>
      expect(router.state.location.search).toBe('?species=dog'),
    );
    await userEvent.click(radio('Všechny'));
    expect(select('Plemeno')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Vyhledat' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await waitFor(() => expect(queries.at(-1)).toEqual({ limit: '20' }));
  });

  it('na telefonu otevře filtry ve spodním panelu a Vyhledat ho zavře', async () => {
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      const queries: Record<string, string>[] = [];
      server.use(
        http.get('/api/animal/offers', ({ request }) => {
          queries.push(Object.fromEntries(new URL(request.url).searchParams));
          return page([listItem()]);
        }),
      );
      const { router } = renderApp('/nabidky', withoutRetry());
      await screen.findByRole('heading', { name: 'Rex z Modrého údolí' });
      expect(screen.queryByRole('radio', { name: 'Pes' })).toBeNull();

      await userEvent.click(
        screen.getByRole('button', { name: 'Zobrazit filtry' }),
      );
      const sheet = await screen.findByRole('dialog', {
        name: 'Filtrovat nabídky',
      });
      await userEvent.click(within(sheet).getByRole('radio', { name: 'Pes' }));
      await userEvent.click(
        within(sheet).getByRole('button', { name: 'Vyhledat' }),
      );

      await waitFor(() =>
        expect(router.state.location.search).toBe('?species=dog'),
      );
      await waitFor(() =>
        expect(queries.at(-1)).toEqual({ species: 'dog', limit: '20' }),
      );
      await waitFor(() =>
        expect(
          screen.queryByRole('dialog', { name: 'Filtrovat nabídky' }),
        ).toBeNull(),
      );
      expect(
        screen.getByRole('button', { name: 'Zobrazit filtry (1)' }),
      ).toBeVisible();
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  it('během načítání další stránky tlačítko zablokuje', async () => {
    const next = heldResponse(() => page([]));
    server.use(
      http.get('/api/animal/offers', ({ request }) =>
        new URL(request.url).searchParams.has('before')
          ? next.handler()
          : page([listItem()], offerId),
      ),
    );
    renderApp('/nabidky', withoutRetry());
    await userEvent.click(
      await screen.findByRole('button', { name: 'Načíst další' }),
    );
    expect(
      await screen.findByRole('button', { name: 'Načítám…' }),
    ).toBeDisabled();
    next.release();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Načítám…' }),
      ).not.toBeInTheDocument(),
    );
  });
});
