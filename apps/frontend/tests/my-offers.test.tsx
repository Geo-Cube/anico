import type { Animal, MyOffer, Offer } from '@anico/shared-schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/app/query-client';
import { animalFixture, animalId, dogBreed, offerId } from './fixtures';
import {
  chooseOption,
  dateSegments,
  heldResponse,
  settle,
  typeDate,
} from './helpers';
import { renderApp, withoutRetry } from './render-app';
import {
  server,
  switchAccount,
  unsubmittedAccount,
  useApprovedBreeder,
} from './server';

const withdrawnId = '6740a1b2c3d4e5f60123abcd';

function myOffer(overrides: Partial<MyOffer> = {}): MyOffer {
  return {
    id: offerId,
    animalId,
    regionId: 'jihomoravsky',
    validFrom: '2026-11-18T15:30:00.000Z',
    validTo: null,
    message: null,
    status: 'ACTIVE',
    canWithdraw: true,
    createdAt: '2026-11-18T15:30:00.000Z',
    animal: {
      id: animalId,
      name: 'Argo',
      species: 'dog',
      breedId: dogBreed.id,
    },
    ...overrides,
  };
}

const created = (overrides: Partial<Offer> = {}): Offer => {
  const { animal: _animal, ...offer } = myOffer(overrides);
  return offer;
};

const mine = (items: MyOffer[]) =>
  server.use(
    http.get('/api/animal/offers/mine', () =>
      HttpResponse.json({ items, nextCursor: null }),
    ),
  );

const formPath = `/moje-nabidky/nova?animalId=${animalId}`;
const newFormPath = '/moje-nabidky/nova';
const secondAnimalId = '123456789012345678909999';

/** Vlastní zvířata pro výběr ve formuláři (jedna stránka seznamu). */
const ownAnimals = (items: Animal[]) =>
  server.use(
    http.get('/api/animal/animals', () =>
      HttpResponse.json({ items, nextCursor: null }),
    ),
  );

beforeEach(() => {
  useApprovedBreeder();
  server.use(
    http.get('/api/animal/animals', () =>
      HttpResponse.json({ items: [animalFixture()], nextCursor: null }),
    ),
    http.get(`/api/animal/animals/${animalId}`, () =>
      HttpResponse.json(animalFixture()),
    ),
    http.get(`/api/animal/animals/${animalId}/documents`, () =>
      HttpResponse.json({
        animalId,
        documentsState: 'NOT_SUBMITTED',
        documents: [],
      }),
    ),
  );
});

describe('Zveřejnění nabídky (US-04)', () => {
  it('z detailu zvířete odešle jen podmínky nabídky a ukáže ji v Mých nabídkách', async () => {
    const requests: { csrf: string | null; body: unknown }[] = [];
    let items: MyOffer[] = [];
    server.use(
      http.get('/api/animal/offers/mine', () =>
        HttpResponse.json({ items, nextCursor: null }),
      ),
      http.post('/api/animal/offers', async ({ request }) => {
        requests.push({
          csrf: request.headers.get('X-CSRF-Token'),
          body: await request.json(),
        });
        items = [myOffer({ message: 'Krytí v Brně.' })];
        return HttpResponse.json(created({ message: 'Krytí v Brně.' }), {
          status: 201,
        });
      }),
    );
    const user = userEvent.setup();
    const { router } = renderApp(`/zvirata/${animalId}`, withoutRetry());

    await user.click(
      await screen.findByRole('link', { name: 'Zveřejnit nabídku' }),
    );
    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Jihomoravský kraj',
      user,
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Zpráva' }),
      '  Krytí v Brně.  ',
    );
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));

    expect(
      await screen.findByText('Nabídka zvířete Argo byla zveřejněna.'),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe('/moje-nabidky');
    // Historie nese jen ID nabídky, nikdy jméno zvířete ani termín.
    expect(router.state.location.state).toEqual({ createdOfferId: offerId });
    expect(requests).toEqual([
      {
        csrf: 'csrf-token',
        body: {
          animalId,
          regionId: 'jihomoravsky',
          validTo: null,
          message: 'Krytí v Brně.',
        },
      },
    ]);
    const list = await screen.findByRole('list', { name: 'Moje nabídky' });
    expect(within(list).getByRole('link', { name: 'Argo' })).toHaveAttribute(
      'href',
      `/nabidky/${offerId}`,
    );
    expect(within(list).getByText('Aktivní')).toBeVisible();
  });

  it('naplánovaná nabídka pošle začátek i konec jako okamžik', async () => {
    const body = vi.fn();
    server.use(
      http.post('/api/animal/offers', async ({ request }) => {
        body(await request.json());
        return HttpResponse.json(
          created({
            status: 'SCHEDULED',
            validFrom: '2099-01-01T08:00:00.000Z',
          }),
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());

    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(
      screen.getByRole('radio', { name: /^Od zadaného data a času/ }),
    );
    await typeDate(/Datum a čas začátku/, '2099-01-01T09:00', user);
    await typeDate(/Konec platnosti/, '2099-02-01T09:00', user);
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));

    expect(
      await screen.findByText(/Nabídka zvířete Argo je naplánovaná od/),
    ).toBeVisible();
    expect(body).toHaveBeenCalledWith({
      animalId,
      regionId: 'plzensky',
      validFrom: new Date('2099-01-01T09:00').toISOString(),
      validTo: new Date('2099-02-01T09:00').toISOString(),
      message: null,
    });
  });

  it('neúplný formulář ani konec v minulosti neodešle', async () => {
    const post = vi.fn(() => HttpResponse.json({}, { status: 201 }));
    server.use(http.post('/api/animal/offers', post));
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());

    await screen.findByRole('group', { name: /Konec platnosti/ });
    await typeDate(/Konec platnosti/, '2020-01-01T09:00', user);
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));

    expect(screen.getByText('Vyberte kraj.')).toBeVisible();
    expect(
      screen.getByText(
        'Konec platnosti musí být po začátku platnosti i po současném čase.',
      ),
    ).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });

  it('chybu pole ze serveru (400) ukáže u pole', async () => {
    server.use(
      http.post('/api/animal/offers', () =>
        HttpResponse.json(
          {
            error: 'Validation failed',
            issues: [{ code: 'custom', path: ['validFrom'], message: 'past' }],
          },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());

    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(
      screen.getByRole('radio', { name: /^Od zadaného data a času/ }),
    );
    await typeDate(/Datum a čas začátku/, '2099-01-01T09:00', user);
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));

    expect(
      await screen.findByText('Začátek platnosti nesmí být v minulosti.'),
    ).toBeVisible();
    expect(
      screen.getByRole('group', { name: /Datum a čas začátku/ }),
    ).toHaveAccessibleDescription(
      expect.stringContaining('Začátek platnosti nesmí být v minulosti.'),
    );
  });

  it.each([
    ['rozepsaný den', '{Backspace}{Backspace}'],
    ['30. února', '30'],
  ])('neodešle neplatný konec platnosti: %s', async (_case, keys) => {
    const post = vi.fn(() => HttpResponse.json(created(), { status: 201 }));
    server.use(http.post('/api/animal/offers', post));
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());

    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await typeDate(/Konec platnosti/, '2099-02-15T09:00', user);
    await user.click(dateSegments(/Konec platnosti/)[0]!);
    await user.keyboard(keys);
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));

    expect(screen.getByText('Zadejte platné datum a čas.')).toBeVisible();
    expect(
      screen.getByRole('group', { name: /Konec platnosti/ }),
    ).toHaveAccessibleDescription(
      expect.stringContaining('Zadejte platné datum a čas.'),
    );
    await settle();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    {
      body: { error: 'Validation failed' },
      text: 'Údaje nabídky nejsou platné. Zkontrolujte formulář.',
    },
    {
      body: { error: 'Validation failed', issues: [{ path: ['message'] }] },
      text: /Zpráva může mít nejvýše/,
    },
  ])(
    'UC04-FE-10 zobrazuje chybu vytvoření 400: $text',
    async ({ body, text }) => {
      server.use(
        http.post('/api/animal/offers', () =>
          HttpResponse.json(body, { status: 400 }),
        ),
      );
      const user = userEvent.setup();
      renderApp(formPath, withoutRetry());
      await chooseOption(
        await screen.findByRole('combobox', { name: /Kraj/ }),
        'Plzeňský kraj',
        user,
      );
      await user.click(
        screen.getByRole('button', { name: 'Zveřejnit nabídku' }),
      );
      expect(await screen.findByText(text)).toBeVisible();
      expect(screen.getByRole('combobox', { name: /Kraj/ })).toHaveTextContent(
        'Plzeňský kraj',
      );
    },
  );

  it('UC04-FE-13 neodešle zprávu nad limitem ani po změně mimo nativní omezení pole', async () => {
    const post = vi.fn(() => HttpResponse.json(created(), { status: 201 }));
    server.use(http.post('/api/animal/offers', post));
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());
    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Zpráva' }), {
      target: { value: 'x'.repeat(1001) },
    });
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));
    expect(
      await screen.findByText('Zpráva může mít nejvýše 1000 znaků.'),
    ).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });

  it('UC04-FE-14 při výpadku seznamu ponechá cestu ke zveřejnění z detailu zvířete', async () => {
    const request = vi.fn(() =>
      HttpResponse.json({ error: 'Unavailable' }, { status: 503 }),
    );
    server.use(http.get('/api/animal/offers/mine', request));
    renderApp(`/zvirata/${animalId}`, withoutRetry());
    await waitFor(() => expect(request).toHaveBeenCalled());
    expect(
      await screen.findByRole('link', { name: 'Zveřejnit nabídku' }),
    ).toHaveAttribute('href', formPath);
  });

  it('UC04-FE-11 u konfliktu bez ID nenabídne odkaz na neznámou nabídku', async () => {
    server.use(
      http.post('/api/animal/offers', () =>
        HttpResponse.json(
          { error: 'Animal already has an active offer' },
          { status: 409 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());
    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));
    expect(
      await screen.findByRole('heading', {
        name: 'Zvíře už má zveřejněnou nabídku',
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole('link', { name: 'Zobrazit nabídku' }),
    ).not.toBeInTheDocument();
  });

  it('souběžně vzniklá nabídka (409) odkáže na tu stávající', async () => {
    server.use(
      http.post('/api/animal/offers', () =>
        HttpResponse.json(
          {
            error: 'Animal already has an active offer',
            current: { id: offerId, status: 'SCHEDULED' },
          },
          { status: 409 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());

    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));

    expect(
      await screen.findByRole('heading', {
        name: 'Zvíře už má zveřejněnou nabídku',
      }),
    ).toBeVisible();
    expect(screen.getByText(/Stav nabídky: Naplánovaná\./)).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Zobrazit nabídku' }),
    ).toHaveAttribute('href', `/nabidky/${offerId}`);
  });

  it('zvíře s aktivní nabídkou nabídne její detail místo nové', async () => {
    mine([myOffer()]);
    renderApp(`/zvirata/${animalId}`, withoutRetry());

    expect(
      await screen.findByRole('link', { name: 'Zobrazit nabídku' }),
    ).toHaveAttribute('href', `/nabidky/${offerId}`);
    expect(
      screen.queryByRole('link', { name: 'Zveřejnit nabídku' }),
    ).not.toBeInTheDocument();
  });

  it('přímo otevřený formulář u zvířete s naplánovanou nabídkou místo formuláře odkáže na ni', async () => {
    mine([myOffer({ status: 'SCHEDULED' })]);
    renderApp(formPath, withoutRetry());

    expect(
      await screen.findByRole('heading', {
        name: 'Zvíře už má zveřejněnou nabídku',
      }),
    ).toBeVisible();
    expect(screen.getByText(/Stav nabídky: Naplánovaná\./)).toBeVisible();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('volba začátku bez data a času nic neodešle', async () => {
    const post = vi.fn(() => HttpResponse.json({}, { status: 201 }));
    server.use(http.post('/api/animal/offers', post));
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());

    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(
      screen.getByRole('radio', { name: /^Od zadaného data a času/ }),
    );
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));

    expect(screen.getByText('Zadejte začátek platnosti.')).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    [
      'neověřený chovatel (403)',
      { error: 'Breeder is not verified' },
      403,
      'Nejdřív musí být ověřen váš chovatelský účet. Nabídku zatím nelze zveřejnit.',
    ],
    [
      'výpadek (503)',
      { error: 'Breeder verification unavailable' },
      503,
      'Ověření chovatelského účtu je dočasně nedostupné. Zkuste to později.',
    ],
    [
      'zvíře mezitím smazané (404)',
      { error: 'Animal not found' },
      404,
      'Zvíře nebylo nalezeno, nebo k němu nemáte přístup.',
    ],
  ] as const)(
    '%s ohlásí nad formulářem a vyplněné údaje ponechá',
    async (_, body, status, text) => {
      server.use(
        http.post('/api/animal/offers', () =>
          HttpResponse.json(body, { status }),
        ),
      );
      const user = userEvent.setup();
      renderApp(formPath, withoutRetry());

      const region = await screen.findByRole('combobox', { name: /Kraj/ });
      await chooseOption(region, 'Plzeňský kraj', user);
      await user.click(
        screen.getByRole('button', { name: 'Zveřejnit nabídku' }),
      );

      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(region).toHaveTextContent('Plzeňský kraj');
    },
  );

  it('po přihlášení jiného účtu během zveřejňování nepřesměruje', async () => {
    const response = heldResponse(() =>
      HttpResponse.json(created(), { status: 201 }),
    );
    server.use(http.post('/api/animal/offers', response.handler));
    const client = createQueryClient();
    const user = userEvent.setup();
    const { router } = renderApp(formPath, client);

    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));
    await screen.findByRole('button', { name: /Zveřejňuji…/ });
    await switchAccount(client);
    response.release();
    await response.done;
    await settle();

    expect(router.state.location.pathname).not.toBe('/moje-nabidky');
    expect(
      screen.queryByText('Nabídka zvířete Argo byla zveřejněna.'),
    ).not.toBeInTheDocument();
  });

  it('potvrzení zveřejnění po přepnutí na jiný účet zmizí a historie ho nevrátí', async () => {
    server.use(
      http.post('/api/animal/offers', () =>
        HttpResponse.json(
          created({
            status: 'SCHEDULED',
            validFrom: '2099-01-01T08:00:00.000Z',
          }),
          { status: 201 },
        ),
      ),
    );
    const client = createQueryClient();
    const user = userEvent.setup();
    const { router } = renderApp(formPath, client);

    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));
    const confirmation = /Nabídka zvířete Argo je naplánovaná od/;
    expect(await screen.findByText(confirmation)).toBeVisible();

    await switchAccount(client);
    await waitFor(() =>
      expect(screen.queryByText(confirmation)).not.toBeInTheDocument(),
    );
    // Návrat v historii na stejný záznam (stejný `state`) potvrzení neukáže.
    await router.navigate('/zvirata');
    await router.navigate(-1);
    await screen.findByRole('heading', { level: 1, name: 'Moje nabídky' });
    expect(router.state.location.state).toEqual({ createdOfferId: offerId });
    expect(screen.queryByText(confirmation)).not.toBeInTheDocument();
  });

  it('neexistující čas při přechodu na letní čas odmítne a nic neodešle', async () => {
    // Node čte `TZ` při každém výpočtu místního času; `stubEnv` ho po testu vrátí.
    vi.stubEnv('TZ', 'Europe/Prague');
    try {
      // V Praze 28. 3. 2027 hodiny skočí z 02:00 na 03:00; 02:30 neexistuje.
      expect(new Date('2027-03-28T02:30').getHours()).toBe(3);
      const post = vi.fn(() => HttpResponse.json({}, { status: 201 }));
      server.use(http.post('/api/animal/offers', post));
      const user = userEvent.setup();
      renderApp(formPath, withoutRetry());

      await chooseOption(
        await screen.findByRole('combobox', { name: /Kraj/ }),
        'Plzeňský kraj',
        user,
      );
      await user.click(
        screen.getByRole('radio', { name: /^Od zadaného data a času/ }),
      );
      await typeDate(/Datum a čas začátku/, '2027-03-28T02:30', user);
      // 29. 3. 2099 je také den přechodu: konec se kontroluje stejně.
      await typeDate(/Konec platnosti/, '2099-03-29T02:30', user);
      await user.click(
        screen.getByRole('button', { name: 'Zveřejnit nabídku' }),
      );

      expect(
        screen.getAllByText(
          'Tento čas v daný den neexistuje (přechod na letní čas). Zvolte jiný.',
        ),
      ).toHaveLength(2);
      expect(
        screen.getByRole('group', { name: /Konec platnosti/ }),
      ).toHaveAccessibleDescription(
        expect.stringContaining('Tento čas v daný den neexistuje'),
      );
      expect(post).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('nabídne jen zvířata bez naplánované nebo aktivní nabídky a odešle vybrané', async () => {
    const body = vi.fn();
    ownAnimals([
      animalFixture(),
      animalFixture({ id: secondAnimalId, name: 'Bára' }),
      animalFixture({ id: '123456789012345678908888', name: 'Cid' }),
    ]);
    mine([
      myOffer(),
      myOffer({
        id: withdrawnId,
        animalId: '123456789012345678908888',
        status: 'WITHDRAWN',
        canWithdraw: false,
      }),
    ]);
    server.use(
      http.post('/api/animal/offers', async ({ request }) => {
        body(await request.json());
        return HttpResponse.json(created({ animalId: secondAnimalId }), {
          status: 201,
        });
      }),
    );
    const user = userEvent.setup();
    renderApp(newFormPath, withoutRetry());

    const select = await screen.findByRole('combobox', { name: /Zvíře/ });
    await user.click(select);
    const options = within(await screen.findByRole('listbox'))
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(select).toHaveTextContent('Vyberte zvíře');
    expect(options).toHaveLength(2);
    expect(options.some((text) => text?.startsWith('Bára'))).toBe(true);
    expect(options.some((text) => text?.startsWith('Cid'))).toBe(true);
    expect(options.some((text) => text?.startsWith('Argo'))).toBe(false);
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument(),
    );

    await chooseOption(select, /^Bára/, user);
    await chooseOption(
      screen.getByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));

    await waitFor(() =>
      expect(body).toHaveBeenCalledWith({
        animalId: secondAnimalId,
        regionId: 'plzensky',
        validTo: null,
        message: null,
      }),
    );
  });

  it('bez vybraného zvířete nic neodešle', async () => {
    const post = vi.fn(() => HttpResponse.json({}, { status: 201 }));
    server.use(http.post('/api/animal/offers', post));
    const user = userEvent.setup();
    renderApp(newFormPath, withoutRetry());

    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));

    expect(screen.getByText('Vyberte zvíře.')).toBeVisible();
    expect(screen.getByRole('combobox', { name: /Zvíře/ })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(post).not.toHaveBeenCalled();
  });

  it('zvíře z adresy (?animalId) je předvybrané', async () => {
    ownAnimals([
      animalFixture({ id: secondAnimalId, name: 'Bára' }),
      animalFixture(),
    ]);
    renderApp(formPath, withoutRetry());

    expect(
      await screen.findByRole('combobox', { name: /Zvíře/ }),
    ).toHaveTextContent('Argo');
  });

  it('bez zvířat odkáže na Moje zvířata', async () => {
    ownAnimals([]);
    renderApp(newFormPath, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Nemáte žádné zvíře' }),
    ).toBeVisible();
    const links = screen.getAllByRole('link', { name: 'Moje zvířata' });
    expect(links.at(-1)).toHaveAttribute('href', '/zvirata');
    expect(
      screen.queryByRole('combobox', { name: /Zvíře/ }),
    ).not.toBeInTheDocument();
  });

  it('když mají všechna zvířata blokující nabídku, nic nenabídne', async () => {
    ownAnimals([
      animalFixture(),
      animalFixture({ id: secondAnimalId, name: 'Bára' }),
    ]);
    mine([
      myOffer(),
      myOffer({
        id: withdrawnId,
        animalId: secondAnimalId,
        status: 'SCHEDULED',
      }),
    ]);
    renderApp(newFormPath, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Žádné zvíře nelze vybrat' }),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Všechna vaše zvířata už mají naplánovanou nebo aktivní/,
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole('combobox', { name: /Zvíře/ }),
    ).not.toBeInTheDocument();
  });

  it('načte všechny stránky seznamu zvířat', async () => {
    const requests: (string | null)[] = [];
    server.use(
      http.get('/api/animal/animals', ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get('limit')).toBe('100');
        const before = url.searchParams.get('before');
        requests.push(before);
        return before === animalId
          ? HttpResponse.json({
              items: [animalFixture({ id: secondAnimalId, name: 'Bára' })],
              nextCursor: null,
            })
          : HttpResponse.json({
              items: [animalFixture()],
              nextCursor: animalId,
            });
      }),
    );
    const user = userEvent.setup();
    renderApp(newFormPath, withoutRetry());

    await user.click(await screen.findByRole('combobox', { name: /Zvíře/ }));
    expect(
      within(await screen.findByRole('listbox')).getAllByRole('option'),
    ).toHaveLength(2);
    expect(requests).toEqual([null, animalId]);
  });
});

describe('Moje nabídky a stažení (US-04)', () => {
  const withdrawn = myOffer({
    id: withdrawnId,
    status: 'WITHDRAWN',
    canWithdraw: false,
  });

  it('stažení po potvrzení pošle požadavek a seznam načte znovu', async () => {
    let items = [myOffer(), withdrawn];
    const csrf = vi.fn();
    server.use(
      http.get('/api/animal/offers/mine', () =>
        HttpResponse.json({ items, nextCursor: null }),
      ),
      http.post(`/api/animal/offers/${offerId}/withdraw`, ({ request }) => {
        csrf(request.headers.get('X-CSRF-Token'));
        items = [
          myOffer({ status: 'WITHDRAWN', canWithdraw: false }),
          withdrawn,
        ];
        return HttpResponse.json(
          created({ status: 'WITHDRAWN', canWithdraw: false }),
        );
      }),
    );
    const user = userEvent.setup();
    renderApp('/moje-nabidky', withoutRetry());

    const buttons = await screen.findAllByRole('button', {
      name: 'Stáhnout nabídku',
    });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0]!);
    const dialog = await screen.findByRole('dialog', {
      name: 'Stáhnout nabídku zvířete Argo?',
    });
    expect(
      within(dialog).getByText(/Nevyřízené poptávky k této nabídce vyprší\./),
    ).toBeVisible();
    await user.click(
      within(dialog).getByRole('button', { name: 'Stáhnout nabídku' }),
    );

    expect(
      await screen.findByText('Nabídka zvířete Argo byla stažena.'),
    ).toBeVisible();
    expect(csrf).toHaveBeenCalledWith('csrf-token');
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Stáhnout nabídku' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getAllByText('Stažená')).toHaveLength(2);
  });

  it('nabídku staženou mezitím jinde (409) vysvětlí v dialogu', async () => {
    mine([myOffer()]);
    server.use(
      http.post(`/api/animal/offers/${offerId}/withdraw`, () =>
        HttpResponse.json(
          {
            error: 'Offer cannot be withdrawn',
            current: { id: offerId, status: 'EXPIRED' },
          },
          { status: 409 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp('/moje-nabidky', withoutRetry());

    await user.click(
      await screen.findByRole('button', { name: 'Stáhnout nabídku' }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: 'Stáhnout nabídku' }),
    );

    expect(
      await within(dialog).findByText(
        'Nabídku už nelze stáhnout. Stav: Platnost skončila.',
      ),
    ).toBeVisible();
  });

  it.each([
    [403, 'K této operaci nemáte oprávnění.'],
    [404, 'Nabídka nebyla nalezena, nebo k ní nemáte přístup.'],
    [409, 'Nabídku už nelze stáhnout.'],
    [
      503,
      'Nabídku se nepodařilo stáhnout. Služba je dočasně nedostupná, zkuste to znovu.',
    ],
    [
      0,
      'Nabídku se nepodařilo stáhnout. Služba je dočasně nedostupná, zkuste to znovu.',
    ],
  ] as const)(
    'UC04-FE-12 nehlásí úspěch při chybě stažení %s',
    async (status, text) => {
      mine([myOffer()]);
      server.use(
        http.post(`/api/animal/offers/${offerId}/withdraw`, () =>
          status === 0
            ? HttpResponse.error()
            : HttpResponse.json({ error: 'Withdrawal failed' }, { status }),
        ),
      );
      const user = userEvent.setup();
      renderApp('/moje-nabidky', withoutRetry());
      await user.click(
        await screen.findByRole('button', { name: 'Stáhnout nabídku' }),
      );
      const dialog = await screen.findByRole('dialog');
      await user.click(
        within(dialog).getByRole('button', { name: 'Stáhnout nabídku' }),
      );
      expect(await within(dialog).findByText(text)).toBeVisible();
      expect(
        screen.queryByText('Nabídka zvířete Argo byla stažena.'),
      ).not.toBeInTheDocument();
    },
  );

  it('bez nabídek nasměruje na výběr zvířete', async () => {
    renderApp('/moje-nabidky', withoutRetry());

    expect(
      await screen.findByRole('heading', {
        name: 'Zatím nemáte žádnou nabídku',
      }),
    ).toBeVisible();
  });

  it('tlačítko Vytvořit nabídku vede na formulář s výběrem zvířete', async () => {
    mine([myOffer()]);
    ownAnimals([
      animalFixture(),
      animalFixture({ id: secondAnimalId, name: 'Bára' }),
    ]);
    const user = userEvent.setup();
    const { router } = renderApp('/moje-nabidky', withoutRetry());

    await user.click(
      await screen.findByRole('link', { name: 'Vytvořit nabídku' }),
    );

    expect(router.state.location.pathname).toBe(newFormPath);
    expect(
      await screen.findByRole('combobox', { name: /Zvíře/ }),
    ).toHaveTextContent('Vyberte zvíře');
  });

  it('stažená nabídka nezobrazuje čas stažení', async () => {
    mine([withdrawn]);
    renderApp('/moje-nabidky', withoutRetry());

    expect(await screen.findByText('Stažená')).toBeVisible();
    expect(screen.queryByText(/Stažena /)).not.toBeInTheDocument();
  });

  it('zrušení potvrzení nabídku nestáhne', async () => {
    mine([myOffer()]);
    const post = vi.fn(() => HttpResponse.json(created()));
    server.use(http.post(`/api/animal/offers/${offerId}/withdraw`, post));
    const user = userEvent.setup();
    renderApp('/moje-nabidky', withoutRetry());

    await user.click(
      await screen.findByRole('button', { name: 'Stáhnout nabídku' }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Zrušit',
      }),
    );

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText('Aktivní')).toBeVisible();
  });

  it('nenačtený seznam nabídne opakování', async () => {
    let fail = true;
    server.use(
      http.get('/api/animal/offers/mine', () =>
        fail
          ? HttpResponse.json({ error: 'unavailable' }, { status: 503 })
          : HttpResponse.json({ items: [myOffer()], nextCursor: null }),
      ),
    );
    const user = userEvent.setup();
    renderApp('/moje-nabidky', withoutRetry());

    const retry = await screen.findByRole('button', { name: 'Zkusit znovu' });
    fail = false;
    await user.click(retry);

    expect(await screen.findByRole('link', { name: 'Argo' })).toBeVisible();
  });

  it('neověřenému chovateli vysvětlí ověření a seznam nenačítá', async () => {
    const list = vi.fn(() =>
      HttpResponse.json({ items: [], nextCursor: null }),
    );
    server.use(
      http.get('/api/breeder/breeders/me', () =>
        HttpResponse.json(unsubmittedAccount),
      ),
      http.get('/api/animal/offers/mine', list),
    );
    renderApp('/moje-nabidky', withoutRetry());

    expect(
      await screen.findByRole('heading', {
        name: 'Nejdřív ověřte chovatelský účet',
      }),
    ).toBeVisible();
    expect(screen.getByText(/Nabídky krytí svých zvířat/)).toBeVisible();
    expect(list).not.toHaveBeenCalled();
  });

  it('otevřený dialog stažení se po přepnutí účtu zavře a jméno zvířete zmizí', async () => {
    mine([myOffer({ animal: { ...myOffer().animal, name: 'Rex' } })]);
    const withdraw = vi.fn(() => HttpResponse.json(created()));
    server.use(http.post(`/api/animal/offers/${offerId}/withdraw`, withdraw));
    const client = createQueryClient();
    const user = userEvent.setup();
    renderApp('/moje-nabidky', client);

    await user.click(
      await screen.findByRole('button', { name: 'Stáhnout nabídku' }),
    );
    expect(
      await screen.findByRole('dialog', {
        name: 'Stáhnout nabídku zvířete Rex?',
      }),
    ).toBeVisible();

    mine([]);
    await switchAccount(client);

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Zatím nemáte žádnou nabídku',
      }),
    ).toBeVisible();
    expect(screen.queryByText(/Rex/)).not.toBeInTheDocument();
    expect(withdraw).not.toHaveBeenCalled();
  });

  it('hláška o stažení po přepnutí účtu zmizí', async () => {
    mine([myOffer()]);
    server.use(
      http.post(`/api/animal/offers/${offerId}/withdraw`, () =>
        HttpResponse.json(created({ status: 'WITHDRAWN', canWithdraw: false })),
      ),
    );
    const client = createQueryClient();
    const user = userEvent.setup();
    renderApp('/moje-nabidky', client);

    await user.click(
      await screen.findByRole('button', { name: 'Stáhnout nabídku' }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Stáhnout nabídku',
      }),
    );
    expect(
      await screen.findByText('Nabídka zvířete Argo byla stažena.'),
    ).toBeVisible();

    mine([]);
    await switchAccount(client);

    await waitFor(() =>
      expect(
        screen.queryByText('Nabídka zvířete Argo byla stažena.'),
      ).not.toBeInTheDocument(),
    );
  });
});

describe('Zveřejnění nabídky – chyby a opravy (US-04)', () => {
  /** Vyplní kraj a odešle formulář pro zvíře z adresy. */
  async function submitWithRegion(user: UserEvent) {
    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));
  }

  it('nenačtená zvířata nabídnou opakování, které formulář načte', async () => {
    let fail = true;
    server.use(
      http.get('/api/animal/animals', () =>
        fail
          ? HttpResponse.json({ error: 'unavailable' }, { status: 503 })
          : HttpResponse.json({ items: [animalFixture()], nextCursor: null }),
      ),
    );
    const user = userEvent.setup();
    renderApp(newFormPath, withoutRetry());
    const retry = await screen.findByRole('button', { name: 'Zkusit znovu' });
    expect(
      screen.queryByRole('button', { name: 'Zveřejnit nabídku' }),
    ).not.toBeInTheDocument();
    fail = false;
    await user.click(retry);
    expect(
      await screen.findByRole('combobox', { name: /Zvíře/ }),
    ).toBeVisible();
  });

  it('začátek v minulosti neodešle a návrat na Ihned chybu odstraní a odešle', async () => {
    const body = vi.fn();
    server.use(
      http.post('/api/animal/offers', async ({ request }) => {
        body(await request.json());
        return HttpResponse.json(created(), { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());
    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(
      screen.getByRole('radio', { name: /^Od zadaného data a času/ }),
    );
    await typeDate(/Datum a čas začátku/, '2020-01-01T09:00', user);
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));
    expect(
      screen.getByText('Začátek platnosti nesmí být v minulosti.'),
    ).toBeVisible();
    expect(body).not.toHaveBeenCalled();

    await user.click(screen.getByRole('radio', { name: /^Ihned/ }));
    expect(
      screen.queryByText('Začátek platnosti nesmí být v minulosti.'),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));
    expect(
      await screen.findByText('Nabídka zvířete Argo byla zveřejněna.'),
    ).toBeVisible();
    expect(body).toHaveBeenCalledWith({
      animalId,
      regionId: 'plzensky',
      validTo: null,
      message: null,
    });
  });

  it('serverem odmítnutý začátek při volbě Ihned ukáže u volby začátku', async () => {
    server.use(
      http.post('/api/animal/offers', () =>
        HttpResponse.json(
          { error: 'Validation failed', issues: [{ path: ['validFrom'] }] },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());
    await submitWithRegion(user);
    const fieldset = screen.getByRole('group', { name: 'Začátek platnosti' });
    expect(
      await within(fieldset).findByText(
        'Začátek platnosti nesmí být v minulosti.',
      ),
    ).toBeVisible();
  });

  it('chyba 400 bez rozpoznaného pole ukáže obecnou hlášku', async () => {
    server.use(
      http.post('/api/animal/offers', () =>
        HttpResponse.json(
          {
            error: 'Validation failed',
            issues: [null, 'x', { message: 'bez cesty' }, { path: ['owner'] }],
          },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());
    await submitWithRegion(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Údaje nabídky nejsou platné. Zkontrolujte formulář.',
    );
  });

  it('archivované zvíře (409) vysvětlí, že ho nejdřív musí obnovit', async () => {
    server.use(
      http.post('/api/animal/offers', () =>
        HttpResponse.json({ error: 'Animal is archived' }, { status: 409 }),
      ),
    );
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());
    await submitWithRegion(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Zvíře je archivované a nelze ho měnit. Nejdřív ho obnovte v detailu zvířete.',
    );
    expect(
      screen.queryByRole('link', { name: /Zobrazit/ }),
    ).not.toBeInTheDocument();
  });

  it('chybu zveřejnění lze zavřít a úprava formuláře ji také skryje', async () => {
    server.use(
      http.post('/api/animal/offers', () =>
        HttpResponse.json({ error: 'unavailable' }, { status: 503 }),
      ),
    );
    const user = userEvent.setup();
    renderApp(formPath, withoutRetry());
    const failure =
      'Nabídku se nepodařilo zveřejnit. Služba je dočasně nedostupná, zkuste to znovu.';

    await submitWithRegion(user);
    expect(await screen.findByText(failure)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Zavřít zprávu' }));
    expect(screen.queryByText(failure)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));
    expect(await screen.findByText(failure)).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: 'Zpráva' }), 'A');
    expect(screen.queryByText(failure)).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Kraj/ })).toHaveTextContent(
      'Plzeňský kraj',
    );
  });
});

describe('Moje nabídky – zprávy a dialog (US-04)', () => {
  it('potvrzení zveřejnění lze zavřít a z historie se nevrátí', async () => {
    let items: MyOffer[] = [];
    server.use(
      http.get('/api/animal/offers/mine', () =>
        HttpResponse.json({ items, nextCursor: null }),
      ),
      http.post('/api/animal/offers', () => {
        items = [myOffer()];
        return HttpResponse.json(created(), { status: 201 });
      }),
    );
    const user = userEvent.setup();
    const { router } = renderApp(formPath, withoutRetry());
    await chooseOption(
      await screen.findByRole('combobox', { name: /Kraj/ }),
      'Plzeňský kraj',
      user,
    );
    await user.click(screen.getByRole('button', { name: 'Zveřejnit nabídku' }));
    expect(
      await screen.findByText('Nabídka zvířete Argo byla zveřejněna.'),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Zavřít zprávu' }));
    await waitFor(() =>
      expect(
        screen.queryByText('Nabídka zvířete Argo byla zveřejněna.'),
      ).not.toBeInTheDocument(),
    );
    expect(router.state.location.pathname).toBe('/moje-nabidky');
    expect(router.state.location.state).toBeNull();
  });

  it('hlášku o stažení lze zavřít', async () => {
    mine([myOffer()]);
    server.use(
      http.post(`/api/animal/offers/${offerId}/withdraw`, () =>
        HttpResponse.json(created({ status: 'WITHDRAWN', canWithdraw: false })),
      ),
    );
    const user = userEvent.setup();
    renderApp('/moje-nabidky', withoutRetry());
    await user.click(
      await screen.findByRole('button', { name: 'Stáhnout nabídku' }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Stáhnout nabídku',
      }),
    );
    expect(
      await screen.findByText('Nabídka zvířete Argo byla stažena.'),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Zavřít zprávu' }));
    expect(
      screen.queryByText('Nabídka zvířete Argo byla stažena.'),
    ).not.toBeInTheDocument();
  });

  it('nabídka s koncem platnosti ukáže datum konce místo „Bez omezení“', async () => {
    mine([myOffer({ validTo: '2099-02-01T08:00:00.000Z' })]);
    renderApp('/moje-nabidky', withoutRetry());
    const list = await screen.findByRole('list', { name: 'Moje nabídky' });
    expect(list).toHaveTextContent(/Do:\s*1\. 2\. 2099/);
    expect(list).not.toHaveTextContent('Bez omezení');
  });

  it('Escape zavře potvrzení stažení bez stažení, během stahování ne', async () => {
    mine([myOffer()]);
    const withdraw = heldResponse(() =>
      HttpResponse.json(created({ status: 'WITHDRAWN', canWithdraw: false })),
    );
    const calls = vi.fn();
    server.use(
      http.post(`/api/animal/offers/${offerId}/withdraw`, () => {
        calls();
        return withdraw.handler();
      }),
    );
    const user = userEvent.setup();
    renderApp('/moje-nabidky', withoutRetry());

    await user.click(
      await screen.findByRole('button', { name: 'Stáhnout nabídku' }),
    );
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(calls).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Stáhnout nabídku' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Stáhnout nabídku',
      }),
    );
    await waitFor(() => expect(calls).toHaveBeenCalledOnce());
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    withdraw.release();
    expect(
      await screen.findByText('Nabídka zvířete Argo byla stažena.'),
    ).toBeVisible();
  });
});
