import {
  animalBreeds,
  type Animal,
  type AnimalDocumentList,
  type MyOffer,
} from '@anico/shared-schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/app/query-client';
import { animalFixture, dogBreed as breed, primaryPhotoId } from './fixtures';
import {
  chooseOption,
  dateSegments,
  heldResponse,
  settle,
  typeDate,
} from './helpers';
import { renderApp } from './render-app';
import {
  server,
  switchAccount,
  unsubmittedAccount,
  useApprovedBreeder,
} from './server';
import { ageLabel } from '@/features/animals/api';

const horseBreed = animalBreeds('horse')[0]!;
const animal = animalFixture({
  city: 'Praha',
  photos: [
    {
      id: primaryPhotoId,
      fileName: 'argo.jpg',
      contentType: 'image/jpeg',
      size: 50,
      isPrimary: true,
    },
  ],
});
/** Zvíře se dvěma fotografiemi; hlavní je první. */
const withTwoPhotos: Animal = {
  ...animal,
  weightKg: 12.5,
  photos: [
    animal.photos[0]!,
    {
      id: '123456789012345678901236',
      fileName: 'luna.jpg',
      contentType: 'image/jpeg',
      size: 60,
      isPrimary: false,
    },
  ],
};

const field = (name: string) => screen.getByRole('textbox', { name });
const select = (name: string) => screen.getByRole('combobox', { name });
const button = (name: string) => screen.getByRole('button', { name });

/** Plemena jsou načtená, jakmile jde jejich výběr otevřít. */
const breedsLoaded = () =>
  waitFor(() => expect(select('Plemeno')).toBeEnabled());

/** Názvy nabízených plemen: otevře výběr, přečte položky a zase ho zavře. */
async function breedNames() {
  await userEvent.click(select('Plemeno'));
  const names = within(await screen.findByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent);
  await userEvent.keyboard('{Escape}');
  await waitFor(() =>
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument(),
  );
  return names;
}

/** Vyplní povinné údaje nového zvířete (WF 02). */
async function fillProfile() {
  await breedsLoaded();
  await userEvent.type(field('Jméno'), 'Argo');
  await chooseOption(select('Plemeno'), breed.name);
}

/** Rozepsané datum (jen měsíc a rok) je neúplné, nikoli prázdné. */
async function enterUnreadableDate() {
  await userEvent.click(dateSegments('Datum narození')[0]!);
  await userEvent.keyboard('{Backspace}{Backspace}');
}

const dateField = () => screen.getByRole('group', { name: 'Datum narození' });

beforeEach(() => {
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:preview'),
      revokeObjectURL: vi.fn(),
    }),
  );
  useApprovedBreeder();
  server.use(
    http.get('/api/animal/breeds/:species', ({ params }) =>
      HttpResponse.json({
        species: params.species,
        breeds: animalBreeds(params.species as 'dog' | 'horse'),
      }),
    ),
    http.get('/api/animal/animals', () =>
      HttpResponse.json({ items: [animal], nextCursor: null }),
    ),
    http.get('/api/animal/animals/:id', () => HttpResponse.json(animal)),
    http.get('/api/animal/animals/:id/documents', () =>
      HttpResponse.json({
        animalId: animal.id,
        documentsState: 'PENDING',
        documents: [
          {
            id: '123456789012345678901237',
            animalId: animal.id,
            documentType: 'PEDIGREE',
            versionNumber: 1,
            previousDocumentId: null,
            isCurrent: true,
            file: {
              fileName: 'argo-pedigree.pdf',
              contentType: 'application/pdf',
              size: 2048,
            },
            assessmentStatus: 'PENDING',
            submittedAt: '2026-01-01T00:00:00.000Z',
            reviewedBy: null,
            reviewedAt: null,
            rejectionReason: null,
          },
        ],
      } satisfies AnimalDocumentList),
    ),
    http.get(
      '/api/animal/animals/:id/photos/:photoId/file',
      () =>
        new HttpResponse(null, { headers: { 'Content-Type': 'image/jpeg' } }),
    ),
  );
});

describe('Moje zvířata (WF 01)', () => {
  it('zobrazuje kartu s hlavní fotografií, stavem dokladů a další stránku', async () => {
    server.use(
      http.get('/api/animal/animals', ({ request }) =>
        new URL(request.url).searchParams.has('before')
          ? HttpResponse.json({
              items: [
                {
                  ...animal,
                  id: '123456789012345678abcdef',
                  name: 'Luna',
                  photos: [],
                  documentsState: 'NOT_SUBMITTED',
                },
              ],
              nextCursor: null,
            })
          : HttpResponse.json({ items: [animal], nextCursor: animal.id }),
      ),
    );
    renderApp('/zvirata');
    const card = (await screen.findByRole('heading', { name: 'Argo' })).closest(
      'li',
    )!;
    expect(
      within(card).getByRole('link', { name: 'Zobrazit detail: Argo' }),
    ).toHaveAttribute('href', `/zvirata/${animal.id}`);
    // karta stahuje zmenšeninu, ne originál
    expect(card.querySelector('img')).toHaveAttribute(
      'src',
      `/api/animal/animals/${animal.id}/photos/${animal.photos[0]!.id}/file?size=thumbnail`,
    );
    expect(card).toHaveTextContent('K posouzení');
    await userEvent.click(button('Načíst další'));
    const luna = (await screen.findByRole('heading', { name: 'Luna' })).closest(
      'li',
    )!;
    expect(luna).toHaveTextContent('Bez fotografie');
    expect(luna).toHaveTextContent('Nedoložená');
  });

  it('filtruje podle druhu, plemene daného druhu a pohlaví', async () => {
    const queries: URLSearchParams[] = [];
    server.use(
      http.get('/api/animal/animals', ({ request }) => {
        queries.push(new URL(request.url).searchParams);
        return HttpResponse.json({ items: [animal], nextCursor: null });
      }),
    );
    const { router } = renderApp('/zvirata');
    await screen.findByRole('heading', { name: 'Argo' });
    expect(select('Plemeno')).toBeDisabled();

    await userEvent.click(screen.getByRole('radio', { name: 'Kůň' }));
    await breedsLoaded();
    const names = await breedNames();
    expect(names).toContain(horseBreed.name);
    expect(names).not.toContain(breed.name);
    await chooseOption(select('Plemeno'), horseBreed.name);
    await userEvent.click(screen.getByRole('radio', { name: 'Samice' }));
    await waitFor(() =>
      expect(Object.fromEntries(queries.at(-1)!)).toEqual({
        species: 'horse',
        breedId: horseBreed.id,
        sex: 'female',
        limit: '20',
      }),
    );

    // změna druhu zruší plemeno, které k novému druhu nepatří
    await userEvent.click(screen.getByRole('radio', { name: 'Pes' }));
    await waitFor(() =>
      expect(router.state.location.search).toBe('?sex=female&species=dog'),
    );
    expect(select('Plemeno')).toHaveTextContent('Všechna plemena');
    await userEvent.click(button('Vymazat filtry'));
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('filtruje podle stavu dokladů a stav drží v adrese', async () => {
    const queries: URLSearchParams[] = [];
    server.use(
      http.get('/api/animal/animals', ({ request }) => {
        queries.push(new URL(request.url).searchParams);
        return HttpResponse.json({ items: [animal], nextCursor: null });
      }),
    );
    const { router } = renderApp('/zvirata?documentsState=NOT_SUBMITTED');
    await screen.findByRole('heading', { name: 'Argo' });
    expect(screen.getByRole('radio', { name: 'Nedoložená' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(queries.at(-1)!.get('documentsState')).toBe('NOT_SUBMITTED');

    await userEvent.click(screen.getByRole('radio', { name: 'Zamítnutá' }));
    await waitFor(() =>
      expect(router.state.location.search).toBe('?documentsState=REJECTED'),
    );
    await waitFor(() =>
      expect(Object.fromEntries(queries.at(-1)!)).toEqual({
        documentsState: 'REJECTED',
        limit: '20',
      }),
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Všechna' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('rozlišuje prázdný seznam a filtr bez výsledku', async () => {
    server.use(
      http.get('/api/animal/animals', () =>
        HttpResponse.json({ items: [], nextCursor: null }),
      ),
    );
    renderApp('/zvirata?species=horse');
    expect(
      await screen.findByRole('heading', {
        name: 'Filtru neodpovídá žádné zvíře',
      }),
    ).toBeVisible();
    await userEvent.click(
      within(screen.getByRole('main')).getAllByRole('button', {
        name: 'Vymazat filtry',
      })[1]!,
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Zatím nemáte žádná zvířata',
      }),
    ).toBeVisible();
  });
});

describe('ověřený chovatel', () => {
  it('neověřenému chovateli vysvětlí ověření a API zvířat nevolá', async () => {
    const list = vi.fn(() =>
      HttpResponse.json({ items: [animal], nextCursor: null }),
    );
    server.use(
      http.get('/api/breeder/breeders/me', () =>
        HttpResponse.json(unsubmittedAccount),
      ),
      http.get('/api/animal/animals', list),
    );
    renderApp('/zvirata/nove');
    expect(
      await screen.findByRole('heading', {
        name: 'Nejdřív ověřte chovatelský účet',
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Podat žádost o ověření' }),
    ).toHaveAttribute('href', '/overeni-chovatele');
    expect(list).not.toHaveBeenCalled();
  });

  it('vysvětlí 403 animal-service (projekce ještě nedorazila) bez odhlášení', async () => {
    server.use(
      http.get('/api/animal/animals', () =>
        HttpResponse.json(
          { error: 'Breeder is not verified' },
          { status: 403 },
        ),
      ),
    );
    const { router } = renderApp('/zvirata');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Nejdřív musí být ověřen váš chovatelský účet',
    );
    expect(router.state.location.pathname).toBe('/zvirata');
    // cesta dál: stav ověření na účtu
    await userEvent.click(
      within(alert).getByRole('link', { name: 'Přejít na účet' }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/ucet'));
  });

  it('výpadek ověření chovatele vysvětlí a opakování seznam načte', async () => {
    let calls = 0;
    server.use(
      http.get('/api/animal/animals', () =>
        ++calls <= 2
          ? HttpResponse.json(
              { error: 'Breeder verification unavailable' },
              { status: 503 },
            )
          : HttpResponse.json({ items: [animal], nextCursor: null }),
      ),
    );
    renderApp('/zvirata');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Ověření chovatelského účtu je dočasně nedostupné.',
    );
    // výpadek nevyžaduje nové ověření účtu
    expect(
      within(alert).queryByRole('link', { name: 'Přejít na účet' }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      within(alert).getByRole('button', { name: 'Zkusit znovu' }),
    );
    expect(await screen.findByRole('heading', { name: 'Argo' })).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('nedostupná plemena ve filtru lze načíst znovu', async () => {
    let calls = 0;
    server.use(
      http.get('/api/animal/breeds/:species', () =>
        ++calls <= 2
          ? new HttpResponse(null, { status: 503 })
          : HttpResponse.json({
              species: 'horse',
              breeds: animalBreeds('horse'),
            }),
      ),
    );
    renderApp('/zvirata?species=horse');
    await screen.findByRole('heading', { name: 'Argo' });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Služba je dočasně nedostupná');
    expect(select('Plemeno')).toBeDisabled();
    await userEvent.click(
      within(alert).getByRole('button', { name: 'Zkusit znovu' }),
    );
    await breedsLoaded();
  });
});

describe('Přidání zvířete (WF 02, 03)', () => {
  it('nabízí plemena jen vybraného druhu a změna druhu plemeno zruší', async () => {
    renderApp('/zvirata/nove');
    await breedsLoaded();
    expect(await breedNames()).not.toContain(horseBreed.name);
    await chooseOption(select('Plemeno'), breed.name);
    await userEvent.click(screen.getByRole('radio', { name: 'Kůň' }));
    await breedsLoaded();
    const names = await breedNames();
    expect(names).toContain(horseBreed.name);
    expect(names).not.toContain(breed.name);
    expect(select('Plemeno')).toHaveTextContent('Vyberte plemeno');
  });

  it('nepustí dál bez povinných údajů a ukáže české chyby u polí', async () => {
    const submit = vi.fn(() => HttpResponse.json(animal, { status: 201 }));
    server.use(http.post('/api/animal/animals', submit));
    renderApp('/zvirata/nove');
    await breedsLoaded();
    await userEvent.click(button('Pokračovat na fotografie'));
    expect(field('Jméno')).toHaveAccessibleDescription(
      'Vyplňte jméno zvířete.',
    );
    expect(select('Plemeno')).toHaveAccessibleDescription('Vyberte plemeno.');
    await waitFor(() => expect(field('Jméno')).toHaveFocus());
    expect(
      screen.queryByRole('heading', { name: 'Fotografie' }),
    ).not.toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });

  it('odmítne budoucí datum narození podle českého dne a nekladnou hmotnost', async () => {
    // 23:30 UTC 6. 11. je v Česku už 7. 11. (00:30 SEČ): „dnes“ i „zítra“ se liší od UTC.
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date('2026-11-06T23:30:00Z'),
    });
    try {
      renderApp('/zvirata/nove');
      await fillProfile();
      await userEvent.type(field('Hmotnost (kg)'), '0');
      await typeDate('Datum narození', '2026-11-07');
      await userEvent.click(button('Pokračovat na fotografie'));
      expect(dateField()).not.toHaveAccessibleDescription(
        expect.stringContaining('Datum narození nesmí být v budoucnosti.'),
      );
      expect(field('Hmotnost (kg)')).toHaveAccessibleDescription(
        'Hmotnost musí být větší než 0 kg.',
      );

      await typeDate('Datum narození', '2026-11-08');
      await userEvent.click(button('Pokračovat na fotografie'));
      expect(dateField()).toHaveAccessibleDescription(
        expect.stringContaining('Datum narození nesmí být v budoucnosti.'),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('nepustí dál nepřevoditelné datum narození místo jeho tichého zahození', async () => {
    renderApp('/zvirata/nove');
    await fillProfile();
    await typeDate('Datum narození', '2024-02-15');
    await enterUnreadableDate();
    await userEvent.click(button('Pokračovat na fotografie'));
    expect(dateField()).toHaveAccessibleDescription(
      expect.stringContaining(
        'Zadejte platné a úplné datum, nebo pole vymažte.',
      ),
    );
    await waitFor(() =>
      expect(dateSegments('Datum narození')[0]).toHaveFocus(),
    );
    expect(
      screen.queryByRole('heading', { name: 'Fotografie' }),
    ).not.toBeInTheDocument();
  });

  it('ukládá údaje i fotografie jedním multipart požadavkem a potvrdí výsledek', async () => {
    const requests: Request[] = [];
    let payload: unknown;
    let uploads: FormDataEntryValue[] = [];
    server.use(
      http.post('/api/animal/animals', async ({ request }) => {
        requests.push(request);
        const data = await request.formData();
        payload = JSON.parse(String(data.get('animal')));
        uploads = data.getAll('photos');
        return HttpResponse.json(animal, { status: 201 });
      }),
    );
    const { router } = renderApp('/zvirata/nove');
    await fillProfile();
    await userEvent.type(field('Hmotnost (kg)'), '12,5');
    await userEvent.click(screen.getByRole('radio', { name: 'Samice' }));
    await userEvent.click(button('Pokračovat na fotografie'));
    const photosHeading = await screen.findByRole('heading', {
      name: 'Fotografie',
    });
    await waitFor(() => expect(photosHeading).toHaveFocus());
    expect(requests).toHaveLength(0);
    await userEvent.upload(screen.getByLabelText(/Přidat fotografie/), [
      new File(['one'], 'one.jpg', { type: 'image/jpeg' }),
      new File(['two'], 'two.png', { type: 'image/png' }),
    ]);
    expect(
      screen.getByRole('radio', { name: 'Hlavní fotografie: one.jpg' }),
    ).toBeChecked();
    await userEvent.click(
      screen.getByRole('radio', { name: 'Hlavní fotografie: two.png' }),
    );
    await userEvent.click(button('Uložit zvíře'));
    expect(await screen.findByRole('heading', { name: 'Argo' })).toBeVisible();
    expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.headers.get('x-csrf-token')).toBe('csrf-token');
    expect(payload).toMatchObject({
      name: 'Argo',
      species: 'dog',
      breedId: breed.id,
      sex: 'female',
      weightKg: 12.5,
      primaryUploadIndex: 1,
    });
    expect(uploads).toHaveLength(2);

    const result = screen.getByText('Zvíře Argo bylo přidáno.');
    await userEvent.click(button('Zavřít zprávu'));
    expect(result).not.toBeInTheDocument();
  });

  it('odmítne jiný formát než JPEG/PNG už při výběru', async () => {
    renderApp('/zvirata/nove');
    await fillProfile();
    await userEvent.click(button('Pokračovat na fotografie'));
    await userEvent.upload(
      screen.getByLabelText(/Přidat fotografie/),
      [
        new File(['gif'], 'anim.gif', { type: 'image/gif' }),
        new File(['ok'], 'ok.png', { type: 'image/png' }),
      ],
      { applyAccept: false },
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'anim.gif: fotografie musí být JPEG nebo PNG.',
    );
    expect(
      screen.queryByRole('radio', { name: 'Hlavní fotografie: anim.gif' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('radio', { name: 'Hlavní fotografie: ok.png' }),
    ).toBeChecked();
    await userEvent.click(button('Zavřít zprávu'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('zrušení v kroku fotografií nic neuloží', async () => {
    const submit = vi.fn(() => HttpResponse.json(animal, { status: 201 }));
    server.use(http.post('/api/animal/animals', submit));
    const { router } = renderApp('/zvirata/nove');
    await fillProfile();
    await userEvent.click(button('Pokračovat na fotografie'));
    await userEvent.click(button('Zrušit'));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/zvirata'),
    );
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([413, 415])(
    'zobrazí zavíratelnou chybu uploadu %s',
    async (status) => {
      server.use(
        http.post('/api/animal/animals', () =>
          HttpResponse.json({ error: 'Photo rejected' }, { status }),
        ),
      );
      renderApp('/zvirata/nove');
      await fillProfile();
      await userEvent.click(button('Pokračovat na fotografie'));
      await userEvent.click(button('Uložit zvíře'));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        status === 413 ? 'příliš velké' : 'JPEG nebo PNG',
      );
      await userEvent.click(button('Zavřít zprávu'));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    },
  );

  it('uložení odeslané pod předchozím účtem nezapíše cache ani nepřesměruje', async () => {
    const save = heldResponse(() => HttpResponse.json(animal, { status: 201 }));
    server.use(http.post('/api/animal/animals', save.handler));
    const client = createQueryClient();
    const { router } = renderApp('/zvirata/nove', client);
    await fillProfile();
    await userEvent.click(button('Pokračovat na fotografie'));
    await userEvent.click(button('Uložit zvíře'));
    await switchAccount(client);
    save.release();
    await save.done;
    await settle();
    expect(client.getQueryData(['animals', animal.id])).toBeUndefined();
    expect(router.state.location.pathname).toBe('/zvirata/nove');
  });

  it('odmítne nečíselnou a příliš velkou hmotnost a hranici 2000 kg přijme', async () => {
    renderApp('/zvirata/nove');
    await fillProfile();
    const weight = field('Hmotnost (kg)');
    await userEvent.type(weight, 'dvanáct');
    await userEvent.click(button('Pokračovat na fotografie'));
    expect(weight).toHaveAccessibleDescription(
      'Zadejte hmotnost číslem, například 12,5.',
    );
    await userEvent.clear(weight);
    await userEvent.type(weight, '2000,5');
    await userEvent.click(button('Pokračovat na fotografie'));
    expect(weight).toHaveAccessibleDescription(
      'Hmotnost může být nejvýše 2000 kg.',
    );
    await userEvent.clear(weight);
    await userEvent.type(weight, '2000');
    await userEvent.click(button('Pokračovat na fotografie'));
    expect(
      await screen.findByRole('heading', { name: 'Fotografie' }),
    ).toBeVisible();
  });

  it('krok Fotografie nepustí bez povinných údajů a návrat zachová vyplněné', async () => {
    renderApp('/zvirata/nove');
    await breedsLoaded();
    await userEvent.click(button('Fotografie'));
    expect(field('Jméno')).toHaveAccessibleDescription(
      'Vyplňte jméno zvířete.',
    );
    expect(
      screen.queryByRole('heading', { name: 'Fotografie' }),
    ).not.toBeInTheDocument();

    await fillProfile();
    await userEvent.click(button('Fotografie'));
    await screen.findByRole('heading', { name: 'Fotografie' });
    await userEvent.click(button('Zpět na údaje'));
    await screen.findByRole('heading', { name: 'Údaje zvířete' });
    expect(field('Jméno')).toHaveValue('Argo');
    expect(select('Plemeno')).toHaveTextContent(breed.name);
  });

  it('odmítne fotografii nad 10 MiB a fotografie nad limit 10 na zvíře', async () => {
    renderApp('/zvirata/nove');
    await fillProfile();
    await userEvent.click(button('Pokračovat na fotografie'));
    const big = new File(['big'], 'velka.jpg', { type: 'image/jpeg' });
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    const photos = Array.from(
      { length: 11 },
      (_, index) =>
        new File([String(index)], `foto-${index}.png`, { type: 'image/png' }),
    );
    await userEvent.upload(screen.getByLabelText(/Přidat fotografie/), [
      big,
      ...photos,
    ]);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('velka.jpg: soubor je větší než 10 MiB.');
    expect(alert).toHaveTextContent(
      'foto-10.png: zvíře může mít nejvýše 10 fotografií.',
    );
    expect(
      screen.getAllByRole('radio', { name: /^Hlavní fotografie:/ }),
    ).toHaveLength(10);
    expect(screen.getByText(/přetáhněte \(10\/10\)/)).toBeVisible();
    expect(
      screen.queryByRole('radio', { name: 'Hlavní fotografie: velka.jpg' }),
    ).not.toBeInTheDocument();
  });

  it('přetažené soubory kontroluje stejně jako vybrané', async () => {
    renderApp('/zvirata/nove');
    await fillProfile();
    await userEvent.click(button('Pokračovat na fotografie'));
    const dropZone = screen.getByText('Přidat fotografie').closest('label')!;
    fireEvent.dragOver(dropZone);
    fireEvent.drop(dropZone, {
      dataTransfer: {
        files: [
          new File(['gif'], 'anim.gif', { type: 'image/gif' }),
          new File(['ok'], 'pretazena.png', { type: 'image/png' }),
        ],
      },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'anim.gif: fotografie musí být JPEG nebo PNG.',
    );
    expect(
      screen.getByRole('radio', { name: 'Hlavní fotografie: pretazena.png' }),
    ).toBeChecked();
  });

  it('odebrání nahrané fotografie zachová zvolenou hlavní, po odebrání hlavní je hlavní první', async () => {
    let payload: unknown;
    let uploads: FormDataEntryValue[] = [];
    server.use(
      http.post('/api/animal/animals', async ({ request }) => {
        const data = await request.formData();
        payload = JSON.parse(String(data.get('animal')));
        uploads = data.getAll('photos');
        return HttpResponse.json(animal, { status: 201 });
      }),
    );
    renderApp('/zvirata/nove');
    await fillProfile();
    await userEvent.click(button('Pokračovat na fotografie'));
    await userEvent.upload(
      screen.getByLabelText(/Přidat fotografie/),
      ['a.jpg', 'b.jpg', 'c.jpg'].map(
        (name) => new File([name], name, { type: 'image/jpeg' }),
      ),
    );
    const primary = (name: string) =>
      screen.getByRole('radio', { name: `Hlavní fotografie: ${name}` });
    await userEvent.click(primary('c.jpg'));
    await userEvent.click(button('Odebrat a.jpg'));
    expect(primary('c.jpg')).toBeChecked();
    await userEvent.click(button('Odebrat c.jpg'));
    expect(primary('b.jpg')).toBeChecked();
    expect(
      screen.getAllByRole('radio', { name: /^Hlavní fotografie:/ }),
    ).toHaveLength(1);

    await userEvent.click(button('Uložit zvíře'));
    await screen.findByText('Zvíře Argo bylo přidáno.');
    expect(uploads).toHaveLength(1);
    expect(payload).toMatchObject({ primaryUploadIndex: 0 });
  });

  it('plemeno, které sdílený katalog nezná, neodešle a vysvětlí to', async () => {
    const submit = vi.fn(() => HttpResponse.json(animal, { status: 201 }));
    server.use(
      http.get('/api/animal/breeds/:species', () =>
        HttpResponse.json({
          species: 'dog',
          breeds: [
            ...animalBreeds('dog'),
            { id: 'nove-plemeno', name: 'Nové' },
          ],
        }),
      ),
      http.post('/api/animal/animals', submit),
    );
    renderApp('/zvirata/nove');
    await breedsLoaded();
    await userEvent.type(field('Jméno'), 'Argo');
    await chooseOption(select('Plemeno'), 'Nové');
    await userEvent.click(button('Pokračovat na fotografie'));
    await userEvent.click(button('Uložit zvíře'));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Údaje nejsou platné. Zkontrolujte formulář.',
    );
    expect(submit).not.toHaveBeenCalled();
    await userEvent.click(button('Zavřít zprávu'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('serverem odmítnutá pole vyjmenuje česky a bez duplicit', async () => {
    server.use(
      http.post('/api/animal/animals', () =>
        HttpResponse.json(
          {
            error: 'Validation failed',
            issues: [
              { path: ['name'], message: 'Too long' },
              { path: ['name'], message: 'Invalid' },
              { path: ['photos', 1], message: 'Too big' },
              { path: ['primaryUploadIndex'], message: 'Out of range' },
              // neznámé nebo poškozené položky se nevypisují
              { path: ['ownerUserId'], message: 'Unrecognized' },
              { path: [0], message: 'Index' },
              { path: 'name', message: 'Not an array' },
              { message: 'No path' },
              null,
            ],
          },
          { status: 400 },
        ),
      ),
    );
    const { router } = renderApp('/zvirata/nove');
    await fillProfile();
    await userEvent.click(button('Pokračovat na fotografie'));
    await userEvent.click(button('Uložit zvíře'));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Údaje nejsou platné. Zkontrolujte formulář.',
    );
    expect(within(alert).getByText(/^Zkontrolujte:/)).toHaveTextContent(
      /^Zkontrolujte: Jméno, Fotografie\.$/,
    );
    expect(router.state.location.pathname).toBe('/zvirata/nove');
  });

  it('nedostupná plemena ve formuláři nepustí dál, dokud se nenačtou', async () => {
    let calls = 0;
    server.use(
      http.get('/api/animal/breeds/:species', () =>
        ++calls <= 2
          ? new HttpResponse(null, { status: 503 })
          : HttpResponse.json({ species: 'dog', breeds: animalBreeds('dog') }),
      ),
    );
    renderApp('/zvirata/nove');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Služba je dočasně nedostupná');
    expect(button('Pokračovat na fotografie')).toBeDisabled();
    await userEvent.click(
      within(alert).getByRole('button', { name: 'Zkusit znovu' }),
    );
    await breedsLoaded();
    expect(button('Pokračovat na fotografie')).toBeEnabled();
  });
});

describe('Úprava zvířete (WF 05, 06)', () => {
  it('maže prázdný údaj na null a odstraňuje fotografii přes JSON', async () => {
    let payload: unknown;
    server.use(
      http.patch('/api/animal/animals/:id', async ({ request }) => {
        expect(request.headers.get('content-type')).toBe('application/json');
        payload = await request.json();
        return HttpResponse.json({ ...animal, city: null, photos: [] });
      }),
    );
    renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    await userEvent.clear(field('Obec'));
    await userEvent.click(button('Fotografie'));
    await userEvent.click(button('Odebrat argo.jpg'));
    await userEvent.click(button('Uložit změny'));
    expect(
      await screen.findByText('Změny zvířete Argo byly uloženy.'),
    ).toBeVisible();
    expect(payload).toEqual({
      city: null,
      removePhotoIds: [animal.photos[0]!.id],
    });
  });

  it('posílá jen změněný údaj a nesahá na hlavní fotografii', async () => {
    let payload: unknown;
    server.use(
      http.patch('/api/animal/animals/:id', async ({ request }) => {
        payload = await request.json();
        return HttpResponse.json({ ...animal, city: 'Brno' });
      }),
    );
    renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    await userEvent.clear(field('Obec'));
    await userEvent.type(field('Obec'), 'Brno');
    await userEvent.click(button('Uložit změny'));
    expect(await screen.findByRole('heading', { name: 'Argo' })).toBeVisible();
    expect(payload).toEqual({ city: 'Brno' });
  });

  it('posílá při změně plemene současně druh i plemeno', async () => {
    const nextBreed = animalBreeds('dog')[1]!;
    let payload: unknown;
    server.use(
      http.patch('/api/animal/animals/:id', async ({ request }) => {
        payload = await request.json();
        return HttpResponse.json({ ...animal, breedId: nextBreed.id });
      }),
    );
    renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    await chooseOption(select('Plemeno'), nextBreed.name);
    await userEvent.click(button('Uložit změny'));
    expect(await screen.findByRole('heading', { name: 'Argo' })).toBeVisible();
    expect(payload).toEqual({ species: 'dog', breedId: nextBreed.id });
  });

  it('bez změn se vrátí na detail bez PATCH požadavku', async () => {
    const patch = vi.fn(() => HttpResponse.json(animal));
    server.use(http.patch('/api/animal/animals/:id', patch));
    const { router } = renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    await userEvent.click(button('Uložit změny'));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`),
    );
    expect(patch).not.toHaveBeenCalled();
  });

  it('zrušení zahodí změny a nic neuloží', async () => {
    const patch = vi.fn(() => HttpResponse.json(animal));
    server.use(http.patch('/api/animal/animals/:id', patch));
    const client = createQueryClient();
    const { router } = renderApp(`/zvirata/${animal.id}/upravit`, client);
    await breedsLoaded();
    await userEvent.clear(field('Jméno'));
    await userEvent.type(field('Jméno'), 'Jiné jméno');
    await userEvent.click(button('Zrušit'));
    expect(await screen.findByRole('heading', { name: 'Argo' })).toBeVisible();
    expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`);
    expect(patch).not.toHaveBeenCalled();
  });

  it('nenačtené zvíře formulář nenabídne a opakování ho načte', async () => {
    let calls = 0;
    server.use(
      http.get('/api/animal/animals/:id', () =>
        ++calls === 1
          ? HttpResponse.json({ error: 'Animal not found' }, { status: 404 })
          : HttpResponse.json(animal),
      ),
    );
    renderApp(`/zvirata/${animal.id}/upravit`);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Zvíře nebo fotografie nebyly nalezeny');
    expect(
      screen.queryByRole('button', { name: 'Uložit změny' }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      within(alert).getByRole('button', { name: 'Zkusit znovu' }),
    );
    expect(await screen.findByRole('textbox', { name: 'Jméno' })).toHaveValue(
      'Argo',
    );
  });

  it('nepustí uložení s vymazaným jménem', async () => {
    const patch = vi.fn(() => HttpResponse.json(animal));
    server.use(http.patch('/api/animal/animals/:id', patch));
    renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    await userEvent.clear(field('Jméno'));
    await userEvent.click(button('Uložit změny'));
    expect(field('Jméno')).toHaveAccessibleDescription(
      'Vyplňte jméno zvířete.',
    );
    expect(patch).not.toHaveBeenCalled();
  });

  it.each([
    ['neúplný den', '{Backspace}{Backspace}'],
    ['31. února', '31'],
  ])('odmítne přepsat datum narození: %s', async (entry, keys) => {
    const patch = vi.fn(() => HttpResponse.json(animal));
    server.use(
      http.get('/api/animal/animals/:id', () =>
        HttpResponse.json({ ...animal, birthDate: '2024-02-15' }),
      ),
      http.patch('/api/animal/animals/:id', patch),
    );
    renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    await screen.findByRole('group', { name: 'Datum narození' });
    expect(dateSegments('Datum narození').map((s) => s.textContent)).toEqual([
      '15',
      '2',
      '2024',
    ]);
    await userEvent.click(screen.getByText('Datum narození', { exact: true }));
    expect(dateSegments('Datum narození')[0]).toHaveFocus();
    await userEvent.click(dateSegments('Datum narození')[0]!);
    await userEvent.keyboard(keys);
    if (entry === '31. února') {
      expect(dateSegments('Datum narození').map((s) => s.textContent)).toEqual([
        '31',
        '2',
        '2024',
      ]);
    }
    await userEvent.click(button('Uložit změny'));
    expect(dateField()).toHaveAccessibleDescription(
      expect.stringContaining(
        'Zadejte platné a úplné datum, nebo pole vymažte.',
      ),
    );
    await waitFor(() =>
      expect(dateSegments('Datum narození')[0]).toHaveFocus(),
    );
    expect(patch).not.toHaveBeenCalled();
  });

  it('hmotnost s desetinnou čárkou nepovažuje za změnu a uloží jen popis', async () => {
    let payload: unknown;
    server.use(
      http.get('/api/animal/animals/:id', () =>
        HttpResponse.json(withTwoPhotos),
      ),
      http.patch('/api/animal/animals/:id', async ({ request }) => {
        payload = await request.json();
        return HttpResponse.json({ ...withTwoPhotos, description: 'Klidný' });
      }),
    );
    renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    expect(field('Hmotnost (kg)')).toHaveValue('12,5');
    await userEvent.type(field('Popis'), 'Klidný');
    await userEvent.click(button('Uložit změny'));
    await screen.findByText('Změny zvířete Argo byly uloženy.');
    expect(payload).toEqual({ description: 'Klidný' });
  });

  it('změní hlavní fotografii na jinou uloženou', async () => {
    let payload: unknown;
    server.use(
      http.get('/api/animal/animals/:id', () =>
        HttpResponse.json(withTwoPhotos),
      ),
      http.patch('/api/animal/animals/:id', async ({ request }) => {
        payload = await request.json();
        return HttpResponse.json(withTwoPhotos);
      }),
    );
    renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    await userEvent.click(button('Fotografie'));
    await userEvent.click(
      screen.getByRole('radio', { name: 'Hlavní fotografie: luna.jpg' }),
    );
    await userEvent.click(button('Uložit změny'));
    await screen.findByText('Změny zvířete Argo byly uloženy.');
    expect(payload).toEqual({ primaryPhotoId: withTwoPhotos.photos[1]!.id });
  });

  it('při souběžné změně (409) ponechá rozpracované údaje', async () => {
    server.use(
      http.patch('/api/animal/animals/:id', () =>
        HttpResponse.json({ error: 'Animal changed' }, { status: 409 }),
      ),
    );
    const { router } = renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    await userEvent.clear(field('Obec'));
    await userEvent.type(field('Obec'), 'Brno');
    await userEvent.click(button('Uložit změny'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Zvíře mezitím změnil jiný požadavek.',
    );
    expect(router.state.location.pathname).toBe(
      `/zvirata/${animal.id}/upravit`,
    );
    expect(field('Obec')).toHaveValue('Brno');
    await userEvent.click(button('Zavřít zprávu'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('uložení potvrzené až po přepnutí účtu nepřesměruje nový účet', async () => {
    let reads = 0;
    const reload = heldResponse(() => HttpResponse.json(animal));
    server.use(
      http.get('/api/animal/animals/:id', () =>
        ++reads === 1 ? HttpResponse.json(animal) : reload.handler(),
      ),
      http.patch('/api/animal/animals/:id', () =>
        HttpResponse.json({ ...animal, city: 'Brno' }),
      ),
    );
    const client = createQueryClient();
    const { router } = renderApp(`/zvirata/${animal.id}/upravit`, client);
    await breedsLoaded();
    await userEvent.clear(field('Obec'));
    await userEvent.type(field('Obec'), 'Brno');
    await userEvent.click(button('Uložit změny'));
    // PATCH prošel, aplikace právě obnovuje uložené zvíře
    await waitFor(() => expect(reads).toBe(2));
    await switchAccount(client);
    reload.release();
    await reload.done;
    await settle();
    expect(router.state.location.pathname).toBe(
      `/zvirata/${animal.id}/upravit`,
    );
    expect(client.getQueryData<Animal>(['animals', animal.id])?.city).not.toBe(
      'Brno',
    );
  });
});

describe('Odstranění zvířete (WF 07, 08)', () => {
  it('maže až po potvrzení a na seznamu potvrdí výsledek', async () => {
    let calls = 0;
    server.use(
      http.delete('/api/animal/animals/:id', ({ request }) => {
        expect(request.headers.get('x-csrf-token')).toBe('csrf-token');
        calls++;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { router } = renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Smazat zvíře' }),
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('všechny verze dokladů');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Zrušit' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls).toBe(0);
    await userEvent.click(button('Smazat zvíře'));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Nenávratně smazat',
      }),
    );
    expect(await screen.findByText('Zvíře Argo bylo smazáno.')).toBeVisible();
    expect(router.state.location.pathname).toBe('/zvirata');
    expect(calls).toBe(1);
  });

  it('smazání odeslané pod předchozím účtem nepřesměruje nový účet', async () => {
    const remove = heldResponse(() => new HttpResponse(null, { status: 204 }));
    server.use(http.delete('/api/animal/animals/:id', remove.handler));
    const client = createQueryClient();
    const { router } = renderApp(`/zvirata/${animal.id}`, client);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Smazat zvíře' }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Nenávratně smazat',
      }),
    );
    await switchAccount(client);
    remove.release();
    await remove.done;
    await settle();
    expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`);
  });

  it('Escape zavře potvrzení bez smazání a vrátí focus na spouštěč', async () => {
    const remove = vi.fn(() => new HttpResponse(null, { status: 204 }));
    server.use(http.delete('/api/animal/animals/:id', remove));
    renderApp(`/zvirata/${animal.id}`);
    const trigger = await screen.findByRole('button', { name: 'Smazat zvíře' });
    await userEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    await waitFor(() =>
      expect(dialog).toContainElement(document.activeElement as HTMLElement),
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(remove).not.toHaveBeenCalled();
  });

  it('neúspěšné smazání vysvětlí v dialogu a zvíře ponechá', async () => {
    server.use(
      http.delete('/api/animal/animals/:id', () =>
        HttpResponse.json({ error: 'Internal error' }, { status: 500 }),
      ),
    );
    const { router } = renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Smazat zvíře' }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Nenávratně smazat',
      }),
    );
    expect(
      await within(screen.getByRole('dialog')).findByText(
        'Služba je dočasně nedostupná. Zkuste to prosím znovu.',
      ),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`);

    // po zavření a novém otevření se stará chyba neukazuje
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Zrušit',
      }),
    );
    await userEvent.click(button('Smazat zvíře'));
    expect(
      within(screen.getByRole('dialog')).queryByText(
        /Služba je dočasně nedostupná/,
      ),
    ).not.toBeInTheDocument();
  });

  it('zvíře s jakoukoli nabídkou (i staženou) smazat nenabídne', async () => {
    const withdrawn: MyOffer = {
      id: '6740a1b2c3d4e5f60123abcd',
      animalId: animal.id,
      regionId: 'praha',
      validFrom: '2026-11-18T15:30:00.000Z',
      validTo: null,
      message: null,
      status: 'WITHDRAWN',
      canWithdraw: false,
      createdAt: '2026-11-18T15:30:00.000Z',
      animal: {
        id: animal.id,
        name: animal.name,
        species: animal.species,
        breedId: animal.breedId,
      },
    };
    const remove = vi.fn(() => new HttpResponse(null, { status: 204 }));
    server.use(
      http.get('/api/animal/offers/mine', () =>
        HttpResponse.json({ items: [withdrawn], nextCursor: null }),
      ),
      http.delete('/api/animal/animals/:id', remove),
    );
    renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Smazat zvíře' }),
    );
    const dialog = screen.getByRole('dialog');
    expect(
      await within(dialog).findByText(/Zvíře s existující nabídkou nelze/),
    ).toBeVisible();
    expect(
      within(dialog).queryByRole('button', { name: 'Nenávratně smazat' }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'Místo smazání archivovat' }),
    ).toBeVisible();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Zavřít' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(remove).not.toHaveBeenCalled();
  });

  it('archivuje zvíře, skryje změny a umožní obnovení', async () => {
    let active = true;
    server.use(
      http.get(`/api/animal/animals/${animal.id}`, () =>
        HttpResponse.json({ ...animal, active }),
      ),
      http.post(`/api/animal/animals/${animal.id}/archive`, () => {
        active = false;
        return HttpResponse.json({ ...animal, active });
      }),
      http.post(`/api/animal/animals/${animal.id}/restore`, () => {
        active = true;
        return HttpResponse.json({ ...animal, active });
      }),
    );
    renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Archivovat zvíře' }),
    );
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/nevyřízené poptávky vyprší/)).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Archivovat' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Archivované zvíře')).toBeVisible();
    expect(
      screen.queryByRole('link', { name: 'Upravit' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Zveřejnit nabídku' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Nahrát doklady' }),
    ).not.toBeInTheDocument();
    await userEvent.click(button('Obnovit zvíře'));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Obnovit',
      }),
    );
    expect(await screen.findByRole('link', { name: 'Upravit' })).toBeVisible();
  });

  it('odmítnutí kvůli souběžně vzniklé nabídce (409) vysvětlí v dialogu', async () => {
    server.use(
      http.delete('/api/animal/animals/:id', () =>
        HttpResponse.json({ error: 'Animal has offers' }, { status: 409 }),
      ),
    );
    const { router } = renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Smazat zvíře' }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Nenávratně smazat',
      }),
    );
    expect(
      await within(screen.getByRole('dialog')).findByText(
        'Zvíře s existující nabídkou nelze odstranit.',
      ),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`);
  });
});

describe('Detail zvířete (WF 04)', () => {
  it('nenalezené zvíře nabídne cestu zpět i opakování', async () => {
    let calls = 0;
    server.use(
      http.get('/api/animal/animals/:id', () =>
        ++calls === 1
          ? HttpResponse.json({ error: 'Animal not found' }, { status: 404 })
          : HttpResponse.json(animal),
      ),
    );
    renderApp(`/zvirata/${animal.id}`);
    expect(
      await screen.findByText(
        'Zvíře nebo fotografie nebyly nalezeny, nebo k nim nemáte přístup.',
      ),
    ).toBeVisible();
    expect(
      within(screen.getByRole('main')).getByRole('link', {
        name: 'Moje zvířata',
      }),
    ).toHaveAttribute('href', '/zvirata');
    await userEvent.click(button('Zkusit znovu'));
    expect(await screen.findByRole('heading', { name: 'Argo' })).toBeVisible();
  });

  it('přepíná mezi fotografiemi a ukáže vyplněnou hmotnost', async () => {
    server.use(
      http.get('/api/animal/animals/:id', () =>
        HttpResponse.json(withTwoPhotos),
      ),
    );
    renderApp(`/zvirata/${animal.id}`);
    const main = await screen.findByRole('img', {
      name: 'Fotografie 1 ze 2 – Argo',
    });
    expect(main).toHaveAttribute(
      'src',
      `/api/animal/animals/${animal.id}/photos/${withTwoPhotos.photos[0]!.id}/file?size=preview`,
    );
    expect(screen.getByText('Hlavní fotografie')).toBeVisible();
    expect(screen.getByText('12,5 kg')).toBeVisible();

    const luna = button('Fotografie 2 ze 2');
    await userEvent.click(luna);
    expect(luna).toHaveAttribute('aria-pressed', 'true');
    expect(button('Fotografie 1 ze 2 (hlavní)')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(
      screen.getByRole('img', { name: 'Fotografie 2 ze 2 – Argo' }),
    ).toHaveAttribute(
      'src',
      `/api/animal/animals/${animal.id}/photos/${withTwoPhotos.photos[1]!.id}/file?size=preview`,
    );
    expect(screen.queryByText('Hlavní fotografie')).not.toBeInTheDocument();
  });
});

describe('věk na kartě', () => {
  it.each([
    ['2026-11-06', '2026-11-20', 'méně než měsíc'],
    ['2026-05-07', '2026-11-06', '5 měsíců'],
    ['2025-11-07', '2026-11-06', '11 měsíců'],
    ['2025-11-06', '2026-11-06', '1 rok'],
    ['2023-11-06', '2026-11-06', '3 roky'],
    ['2021-11-06', '2026-11-06', '5 let'],
  ])('%s k %s je „%s“', (birthDate, today, label) => {
    expect(ageLabel(birthDate, today)).toBe(label);
  });
});

describe('Moje zvířata – další filtry a karta', () => {
  it('filtr Archivovaná posílá archived=true a Aktivní ho z adresy i dotazu odebere', async () => {
    const queries: URLSearchParams[] = [];
    server.use(
      http.get('/api/animal/animals', ({ request }) => {
        queries.push(new URL(request.url).searchParams);
        return HttpResponse.json({ items: [animal], nextCursor: null });
      }),
    );
    const { router } = renderApp('/zvirata');
    await screen.findByRole('heading', { name: 'Argo' });
    await userEvent.click(screen.getByRole('radio', { name: 'Archivovaná' }));
    await waitFor(() =>
      expect(router.state.location.search).toBe('?archived=true'),
    );
    await waitFor(() =>
      expect(Object.fromEntries(queries.at(-1)!)).toEqual({
        archived: 'true',
        limit: '20',
      }),
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Aktivní' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await waitFor(() =>
      expect(Object.fromEntries(queries.at(-1)!)).toEqual({ limit: '20' }),
    );
  });

  it('volby Všechny, Všechna plemena a Obě filtr zase zruší', async () => {
    const { router } = renderApp(
      `/zvirata?species=dog&breedId=${breed.id}&sex=male`,
    );
    await screen.findByRole('heading', { name: 'Argo' });
    await breedsLoaded();
    expect(select('Plemeno')).toHaveTextContent(breed.name);

    await chooseOption(select('Plemeno'), 'Všechna plemena');
    await waitFor(() =>
      expect(router.state.location.search).toBe('?species=dog&sex=male'),
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Obě' }));
    await waitFor(() =>
      expect(router.state.location.search).toBe('?species=dog'),
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Všechny' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(select('Plemeno')).toBeDisabled();
    expect(screen.getByText('Nejdřív vyberte druh.')).toBeVisible();
  });

  it('karta ukáže plemeno s věkem, hmotnost s barvou i obec', async () => {
    server.use(
      http.get('/api/animal/animals', () =>
        HttpResponse.json({
          items: [
            {
              ...animal,
              birthDate: '2020-01-01',
              weightKg: 31,
              coatColor: 'černá',
            },
          ],
          nextCursor: null,
        }),
      ),
    );
    renderApp('/zvirata');
    const card = (await screen.findByRole('heading', { name: 'Argo' })).closest(
      'li',
    )!;
    expect(card).toHaveTextContent(`${breed.name} · ${ageLabel('2020-01-01')}`);
    expect(card).toHaveTextContent('31 kg · černá');
    expect(card).toHaveTextContent('Praha');
  });
});

describe('ověřený chovatel – žádost čeká na posouzení', () => {
  it('chovatele s odeslanou žádostí pošle na účet, ne k nové žádosti', async () => {
    const list = vi.fn(() =>
      HttpResponse.json({ items: [animal], nextCursor: null }),
    );
    server.use(
      http.get('/api/breeder/breeders/me', () =>
        HttpResponse.json({ ...unsubmittedAccount, accountState: 'PENDING' }),
      ),
      http.get('/api/animal/animals', list),
    );
    renderApp('/zvirata');
    expect(
      await screen.findByRole('heading', {
        name: 'Nejdřív ověřte chovatelský účet',
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Přejít na účet' }),
    ).toHaveAttribute('href', '/ucet');
    expect(
      screen.queryByRole('link', { name: 'Podat žádost o ověření' }),
    ).not.toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
});

describe('Úprava zvířete – další změny', () => {
  it('posílá změněné jméno a pohlaví', async () => {
    let payload: unknown;
    server.use(
      http.patch('/api/animal/animals/:id', async ({ request }) => {
        payload = await request.json();
        return HttpResponse.json({ ...animal, name: 'Bora', sex: 'female' });
      }),
    );
    renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    await userEvent.clear(field('Jméno'));
    await userEvent.type(field('Jméno'), 'Bora');
    await userEvent.click(screen.getByRole('radio', { name: 'Samice' }));
    await userEvent.click(button('Uložit změny'));
    expect(
      await screen.findByText('Změny zvířete Bora byly uloženy.'),
    ).toBeVisible();
    expect(payload).toEqual({ name: 'Bora', sex: 'female' });
  });

  it('odebranou fotografii zvolenou za hlavní neodešle jako hlavní', async () => {
    let payload: unknown;
    server.use(
      http.get('/api/animal/animals/:id', () =>
        HttpResponse.json(withTwoPhotos),
      ),
      http.patch('/api/animal/animals/:id', async ({ request }) => {
        payload = await request.json();
        return HttpResponse.json(animal);
      }),
    );
    renderApp(`/zvirata/${animal.id}/upravit`);
    await breedsLoaded();
    await userEvent.click(button('Fotografie'));
    await userEvent.click(
      screen.getByRole('radio', { name: 'Hlavní fotografie: luna.jpg' }),
    );
    await userEvent.click(button('Odebrat luna.jpg'));
    expect(
      screen.getByRole('radio', { name: 'Hlavní fotografie: argo.jpg' }),
    ).toBeChecked();
    await userEvent.click(button('Uložit změny'));
    await screen.findByText('Změny zvířete Argo byly uloženy.');
    expect(payload).toEqual({ removePhotoIds: [withTwoPhotos.photos[1]!.id] });
  });

  it('archivované zvíře upravit nedovolí a vrátí na jeho detail', async () => {
    server.use(
      http.get('/api/animal/animals/:id', () =>
        HttpResponse.json({ ...animal, active: false }),
      ),
    );
    const { router } = renderApp(`/zvirata/${animal.id}/upravit`);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`),
    );
    expect(await screen.findByText('Archivované zvíře')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Uložit změny' }),
    ).not.toBeInTheDocument();
  });
});

describe('Archivace zvířete', () => {
  it('zvíře s nabídkou lze z potvrzení smazání rovnou archivovat', async () => {
    const offer: MyOffer = {
      id: '6740a1b2c3d4e5f60123abcd',
      animalId: animal.id,
      regionId: 'praha',
      validFrom: '2026-11-18T15:30:00.000Z',
      validTo: null,
      message: null,
      status: 'WITHDRAWN',
      canWithdraw: false,
      createdAt: '2026-11-18T15:30:00.000Z',
      animal: {
        id: animal.id,
        name: animal.name,
        species: animal.species,
        breedId: animal.breedId,
      },
    };
    let active = true;
    const remove = vi.fn(() => new HttpResponse(null, { status: 204 }));
    server.use(
      http.get('/api/animal/offers/mine', () =>
        HttpResponse.json({ items: [offer], nextCursor: null }),
      ),
      http.get(`/api/animal/animals/${animal.id}`, () =>
        HttpResponse.json({ ...animal, active }),
      ),
      http.post(`/api/animal/animals/${animal.id}/archive`, () => {
        active = false;
        return HttpResponse.json({ ...animal, active });
      }),
      http.delete('/api/animal/animals/:id', remove),
    );
    renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Smazat zvíře' }),
    );
    await userEvent.click(
      await within(screen.getByRole('dialog')).findByRole('button', {
        name: 'Místo smazání archivovat',
      }),
    );
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/nevyřízené poptávky vyprší/)).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Archivovat' }));
    expect(await screen.findByText('Archivované zvíře')).toBeVisible();
    expect(remove).not.toHaveBeenCalled();
  });

  it('neúspěšnou archivaci vysvětlí v dialogu a zvíře zůstane aktivní', async () => {
    server.use(
      http.post(`/api/animal/animals/${animal.id}/archive`, () =>
        HttpResponse.json({ error: 'Forbidden' }, { status: 403 }),
      ),
    );
    renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Archivovat zvíře' }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Archivovat',
      }),
    );
    expect(
      await within(screen.getByRole('dialog')).findByText(
        'K této operaci nemáte oprávnění.',
      ),
    ).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(screen.queryByText('Archivované zvíře')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upravit' })).toBeVisible();
  });

  it('během archivace dialog Escape nezavře', async () => {
    const archive = heldResponse(() =>
      HttpResponse.json({ ...animal, active: false }),
    );
    server.use(
      http.post(`/api/animal/animals/${animal.id}/archive`, archive.handler),
    );
    renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Archivovat zvíře' }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Archivovat',
      }),
    );
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    archive.release();
    await archive.done;
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });
});
