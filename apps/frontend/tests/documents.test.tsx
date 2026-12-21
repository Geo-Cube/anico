import type {
  AnimalDocument,
  AnimalDocumentHistory,
  AnimalDocumentList,
  AnimalPhoto,
  DocumentAnimal,
  DocumentReview,
} from '@anico/shared-schemas';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/app/query-client';
import { animalFixture } from './fixtures';
import { chooseOption } from './helpers';
import { renderApp } from './render-app';
import {
  anonymous,
  server,
  sessionFor,
  switchAccount,
  useApprovedBreeder,
} from './server';

const api = '/api/animal';
const animal = animalFixture({
  sex: 'female',
  name: 'Luna',
  microchipNumber: '203098100123456',
});

const version = (
  id: string,
  overrides: Partial<AnimalDocument> = {},
): AnimalDocument => ({
  id,
  animalId: animal.id,
  documentType: 'PEDIGREE',
  versionNumber: 1,
  previousDocumentId: null,
  isCurrent: true,
  file: {
    fileName: `${id.slice(-4)}.pdf`,
    contentType: 'application/pdf',
    size: 2048,
  },
  assessmentStatus: 'PENDING',
  submittedAt: '2026-11-01T08:00:00.000Z',
  reviewedBy: null,
  reviewedAt: null,
  rejectionReason: null,
  ...overrides,
});

const reviewed = {
  reviewedBy: '7c1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b',
  reviewedAt: '2026-11-02T09:00:00.000Z',
};
const rejectedV1 = version('aaaaaaaaaaaaaaaaaaaa0001', {
  ...reviewed,
  isCurrent: false,
  assessmentStatus: 'REJECTED',
  rejectionReason: 'Nečitelné číslo čipu.',
  file: { fileName: 'pruk-v1.pdf', contentType: 'application/pdf', size: 2048 },
});
const rejectedV2 = version('aaaaaaaaaaaaaaaaaaaa0002', {
  ...reviewed,
  versionNumber: 2,
  previousDocumentId: rejectedV1.id,
  assessmentStatus: 'REJECTED',
  rejectionReason: 'Chybí razítko plemenné knihy.',
  file: { fileName: 'pruk-v2.pdf', contentType: 'application/pdf', size: 2048 },
});
const pendingHealth = version('bbbbbbbbbbbbbbbbbbbb0001', {
  documentType: 'HEALTH_RESULTS',
  file: { fileName: 'dkk.png', contentType: 'image/png', size: 4096 },
});
const approvedBreeding = version('cccccccccccccccccccc0001', {
  ...reviewed,
  documentType: 'BREEDING_APPROVAL',
  assessmentStatus: 'APPROVED',
  file: { fileName: 'chovnost.jpg', contentType: 'image/jpeg', size: 2048 },
});
const list: AnimalDocumentList = {
  animalId: animal.id,
  documentsState: 'PENDING',
  documents: [rejectedV2, pendingHealth, approvedBreeding],
};
const documentAnimal: DocumentAnimal = {
  id: animal.id,
  ownerUserId: animal.ownerUserId,
  name: animal.name,
  species: animal.species,
  breedId: animal.breedId,
  sex: animal.sex,
  birthDate: animal.birthDate,
  coatColor: 'Šedobílá',
  weightKg: animal.weightKg,
  city: animal.city,
  pedigreeNumber: animal.pedigreeNumber,
  microchipNumber: null,
};
const pedigreeHistory: AnimalDocumentHistory = {
  animalId: animal.id,
  animal: documentAnimal,
  documentType: 'PEDIGREE',
  versions: [rejectedV1, rejectedV2],
};

const pdf = (name: string) =>
  new File(['%PDF-1.7'], name, { type: 'application/pdf' });

/** Limit animal-service na jeden doklad (R5, ADR-0005). */
const MIB_10 = 10 * 1024 * 1024;
const pdfOfSize = (name: string, size: number) =>
  new File([new Uint8Array(size)], name, { type: 'application/pdf' });

/** Odpověď serveru, kterou test pustí až ve zvoleném okamžiku. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

function stubObjectUrls() {
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:document');
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }),
  );
  return createObjectURL;
}

/** Okno otevřené synchronně při kliknutí (`window.open`). */
function stubNewTab() {
  const tab = {
    opener: window as unknown,
    location: { href: '' },
    close: vi.fn(),
  };
  const open = vi
    .spyOn(window, 'open')
    .mockReturnValue(tab as unknown as Window);
  return { tab, open };
}

const fileResponse = () =>
  // Typ odpovědi souboru se ignoruje; rozhoduje typ uložený u dokladu.
  new HttpResponse('%PDF-1.7', { headers: { 'Content-Type': 'text/html' } });

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  useApprovedBreeder();
  server.use(
    http.get(`${api}/animals/:id`, () => HttpResponse.json(animal)),
    http.get(`${api}/animals/:id/documents`, () => HttpResponse.json(list)),
    http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
      HttpResponse.json(pedigreeHistory),
    ),
  );
});

describe('doklady zvířete – chovatel', () => {
  it('profil ukazuje doklady se stavy, důvod zamítnutí a doplnění jen u zamítnutého (WF 01, 08)', async () => {
    renderApp(`/zvirata/${animal.id}`);
    const rejected = await screen.findByRole('listitem', {
      name: 'Průkaz původu: pruk-v2.pdf',
    });
    expect(rejected).toHaveTextContent('Zamítnuto');
    expect(rejected).toHaveTextContent(
      'Důvod zamítnutí: Chybí razítko plemenné knihy.',
    );
    expect(
      within(rejected).getByRole('link', { name: /^Doplnit doklad/ }),
    ).toHaveAttribute(
      'href',
      `/zvirata/${animal.id}/doklady/${rejectedV2.id}/doplnit`,
    );
    for (const name of [
      'Výsledky zdravotních vyšetření: dkk.png',
      'Doklad o chovnosti: chovnost.jpg',
    ]) {
      const item = screen.getByRole('listitem', { name });
      expect(
        within(item).queryByRole('link', { name: /^Doplnit doklad/ }),
      ).not.toBeInTheDocument();
    }
    expect(
      screen.getByRole('listitem', {
        name: 'Doklad o chovnosti: chovnost.jpg',
      }),
    ).toHaveTextContent('Schváleno');
  });

  it('nedovolí odeslat bez souboru, bez typu ani s nepodporovaným formátem (WF 02)', async () => {
    const submit = vi.fn();
    server.use(http.post(`${api}/animals/:id/documents`, submit));
    const user = userEvent.setup({ applyAccept: false });
    renderApp(`/zvirata/${animal.id}/doklady/nahrat`);
    const send = await screen.findByRole('button', {
      name: 'Odeslat k posouzení',
    });

    await user.click(send);
    expect(
      screen.getByText('Vyberte alespoň jeden soubor.'),
    ).toBeInTheDocument();

    await user.upload(screen.getByLabelText('Soubory dokladů'), [
      pdf('pruk.pdf'),
      new File(['x'], 'scan.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    ]);
    const unsupported = screen.getByRole('listitem', { name: 'scan.docx' });
    expect(unsupported).toHaveTextContent('Nepodporovaný formát');
    await user.click(send);
    expect(
      screen.getByText('Ke každému souboru vyberte typ dokladu.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Odeberte soubory, které nelze nahrát (označené červeně).',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('combobox', { name: 'Typ dokladu pro pruk.pdf' }),
    ).toHaveAccessibleDescription('Vyberte typ dokladu.');
    expect(submit).not.toHaveBeenCalled();
  });

  it('odešle více dokladů s typy jedním požadavkem a ukáže zavíratelnou zprávu (WF 02, 03, 08)', async () => {
    let body: FormData | undefined;
    server.use(
      http.post(`${api}/animals/:id/documents`, async ({ request }) => {
        expect(request.headers.get('X-CSRF-Token')).toBe('csrf-token');
        body = await request.formData();
        return HttpResponse.json(
          {
            animalId: animal.id,
            documentsState: 'PENDING',
            documents: [pendingHealth, pendingHealth],
          },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup({ applyAccept: false });
    const { router } = renderApp(`/zvirata/${animal.id}/doklady/nahrat`);
    await user.upload(await screen.findByLabelText('Soubory dokladů'), [
      pdf('pruk.pdf'),
      new File(['x'], 'scan.docx', { type: 'application/msword' }),
      new File(['png'], 'dkk.png', { type: 'image/png' }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Odebrat scan.docx' }));
    await chooseOption(
      screen.getByRole('combobox', { name: 'Typ dokladu pro pruk.pdf' }),
      'Průkaz původu',
      user,
    );
    await chooseOption(
      screen.getByRole('combobox', { name: 'Typ dokladu pro dkk.png' }),
      'Výsledky zdravotních vyšetření',
      user,
    );
    await user.click(
      screen.getByRole('button', { name: 'Odeslat k posouzení' }),
    );

    const message = await screen.findByText(
      '2 doklady byly odeslány k posouzení. Výsledek uvidíte u dokladů.',
    );
    expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`);
    expect(body?.getAll('documentTypes')).toEqual([
      'PEDIGREE',
      'HEALTH_RESULTS',
    ]);
    // jsdom `File` projde do MSW bez názvu a obsahu; pořadí nesou typy výše.
    expect(body?.getAll('files')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Zavřít zprávu' }));
    expect(message).not.toBeInTheDocument();
  });

  it('historie ukazuje všechny verze a doplnění jen u aktuální zamítnuté verze', async () => {
    renderApp(`/zvirata/${animal.id}/doklady/${rejectedV1.id}`);
    const history = await screen.findByRole('list', { name: 'Historie verzí' });
    const [newest, oldest] = within(history).getAllByRole('listitem');
    expect(newest).toHaveTextContent('Verze 2aktuální');
    expect(oldest).toHaveTextContent('Důvod zamítnutí: Nečitelné číslo čipu.');
    expect(
      within(history).getAllByRole('link', { name: /^Doplnit doklad/ }),
    ).toHaveLength(1);
    expect(
      within(newest!).getByRole('link', { name: /^Doplnit doklad/ }),
    ).toBeInTheDocument();
  });

  it('nahrazenou verzi doplnit nelze', async () => {
    renderApp(`/zvirata/${animal.id}/doklady/${rejectedV1.id}/doplnit`);
    expect(
      await screen.findByRole('heading', {
        name: 'Tento doklad už nelze doplnit',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Odeslat novou verzi' }),
    ).not.toBeInTheDocument();
  });

  it('aktuální zamítnutou verzi doplní nová verze a výsledek je zavíratelná zpráva (WF 09)', async () => {
    let uploaded: File | undefined;
    server.use(
      http.post(
        `${api}/animals/:id/documents/:documentId/versions`,
        async ({ request, params }) => {
          expect(params.documentId).toBe(rejectedV2.id);
          uploaded = (await request.formData()).get('file') as File;
          return HttpResponse.json(
            version('aaaaaaaaaaaaaaaaaaaa0003', {
              versionNumber: 3,
              previousDocumentId: rejectedV2.id,
            }),
            { status: 201 },
          );
        },
      ),
    );
    const user = userEvent.setup({ applyAccept: false });
    renderApp(`/zvirata/${animal.id}/doklady/${rejectedV2.id}/doplnit`);

    expect(
      await screen.findByText(/Chybí razítko plemenné knihy\./),
    ).toHaveTextContent('Důvod zamítnutí: Chybí razítko plemenné knihy.');
    const send = screen.getByRole('button', { name: 'Odeslat novou verzi' });
    await user.click(send);
    const input = screen.getByLabelText(/Opravený soubor/);
    expect(input).toHaveAccessibleDescription(
      'PDF, JPEG nebo PNG, nejvýše 10 MiB Vyberte soubor s opraveným dokladem.',
    );
    await user.upload(
      input,
      new File(['x'], 'pruk.txt', { type: 'text/plain' }),
    );
    expect(
      screen.getByText('Nepodporovaný formát. Nahrajte PDF, JPEG nebo PNG.'),
    ).toBeInTheDocument();
    await user.click(send);
    expect(uploaded).toBeUndefined();

    await user.upload(input, pdf('pruk-v3.pdf'));
    await user.click(send);
    expect(
      await screen.findByText(
        'Nová verze dokladu Průkaz původu byla odeslána k posouzení.',
      ),
    ).toBeInTheDocument();
    expect(uploaded).toBeDefined();
  });

  it('stáhne doklad pod uloženým názvem a chybu stažení zobrazí', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: vi.fn(() => 'blob:document'),
        revokeObjectURL: vi.fn(),
      }),
    );
    let fail = true;
    server.use(
      http.get(`${api}/animals/:id/documents/:documentId/file`, () =>
        fail
          ? HttpResponse.json({ error: 'Document not found' }, { status: 404 })
          : new HttpResponse('%PDF-1.7', {
              headers: { 'Content-Type': 'application/pdf' },
            }),
      ),
    );
    renderApp(`/zvirata/${animal.id}`);
    const download = await screen.findByRole('button', {
      name: 'Stáhnout pruk-v2.pdf',
    });
    await userEvent.click(download);
    expect(
      await screen.findByText('Soubor nebyl nalezen.'),
    ).toBeInTheDocument();

    fail = false;
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    await userEvent.click(download);
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(click.mock.contexts[0]).toMatchObject({
      download: 'pruk-v2.pdf',
      href: 'blob:document',
    });
    click.mockRestore();
  });

  it('otevře doklad v novém okně bez odkazu zpět na aplikaci a s typem z dokladu; zablokované okno soubor stáhne', async () => {
    const createObjectURL = stubObjectUrls();
    server.use(
      http.get(`${api}/animals/:id/documents/:documentId/file`, fileResponse),
    );
    const { tab, open } = stubNewTab();
    renderApp(`/zvirata/${animal.id}`);
    const openButton = await screen.findByRole('button', {
      name: 'Otevřít pruk-v2.pdf',
    });
    await userEvent.click(openButton);

    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(tab.opener).toBeNull();
    await waitFor(() => expect(tab.location.href).toBe('blob:document'));
    expect(createObjectURL.mock.calls[0]![0].type).toBe('application/pdf');
    expect(tab.close).not.toHaveBeenCalled();

    open.mockReturnValue(null);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    await waitFor(() => expect(openButton).toBeEnabled());
    await userEvent.click(openButton);
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(click.mock.contexts[0]).toMatchObject({ download: 'pruk-v2.pdf' });
  });

  it('neúspěšné otevření zavře předem otevřené okno a ukáže důvod', async () => {
    const createObjectURL = stubObjectUrls();
    server.use(
      http.get(`${api}/animals/:id/documents/:documentId/file`, () =>
        HttpResponse.json({ error: 'Forbidden' }, { status: 403 }),
      ),
    );
    const { tab } = stubNewTab();
    renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Otevřít pruk-v2.pdf' }),
    );
    expect(
      await screen.findByText('K souboru nemáte oprávnění.'),
    ).toBeInTheDocument();
    expect(tab.close).toHaveBeenCalledOnce();
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('soubor, který dorazí až po odhlášení, se nezobrazí a předem otevřené okno se zavře', async () => {
    const createObjectURL = stubObjectUrls();
    const requested = gate();
    const response = gate();
    server.use(
      http.get(`${api}/animals/:id/documents/:documentId/file`, async () => {
        requested.open();
        await response.opened;
        return fileResponse();
      }),
      http.post(
        '/api/auth/logout',
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const { tab } = stubNewTab();
    const { router } = renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Otevřít pruk-v2.pdf' }),
    );
    await requested.opened;

    server.use(http.get('/api/auth/session', anonymous));
    await userEvent.click(
      screen.getByRole('button', { name: /Uživatelská nabídka/ }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Odhlásit se' }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/prihlaseni'),
    );
    response.open();

    await waitFor(() => expect(tab.close).toHaveBeenCalledOnce());
    expect(tab.location.href).toBe('');
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('soubor nad 10 MiB a prázdný soubor odmítne už při přetažení; soubor přesně 10 MiB projde (R5)', async () => {
    let body: FormData | undefined;
    server.use(
      http.post(`${api}/animals/:id/documents`, async ({ request }) => {
        body = await request.formData();
        return HttpResponse.json(
          {
            animalId: animal.id,
            documentsState: 'PENDING',
            documents: [pendingHealth],
          },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    renderApp(`/zvirata/${animal.id}/doklady/nahrat`);
    const dropZone = (await screen.findByLabelText('Soubory dokladů')).closest(
      'label',
    )!;
    // Bez zrušení výchozí akce by prohlížeč přetažený soubor otevřel místo aplikace.
    expect(fireEvent.dragOver(dropZone)).toBe(false);
    fireEvent.drop(dropZone, {
      dataTransfer: {
        files: [
          pdfOfSize('velky.pdf', MIB_10 + 1),
          pdfOfSize('prazdny.pdf', 0),
          pdfOfSize('hranice.pdf', MIB_10),
        ],
      },
    });
    expect(
      screen.getByRole('listitem', { name: 'velky.pdf' }),
    ).toHaveTextContent('Soubor je větší než 10 MiB.');
    expect(
      screen.getByRole('listitem', { name: 'prazdny.pdf' }),
    ).toHaveTextContent('Soubor je prázdný.');
    await chooseOption(
      screen.getByRole('combobox', { name: 'Typ dokladu pro hranice.pdf' }),
      'Průkaz původu',
      user,
    );
    const send = screen.getByRole('button', { name: 'Odeslat k posouzení' });
    await user.click(send);
    expect(
      screen.getByText(
        'Odeberte soubory, které nelze nahrát (označené červeně).',
      ),
    ).toBeInTheDocument();
    expect(body).toBeUndefined();

    await user.click(screen.getByRole('button', { name: 'Odebrat velky.pdf' }));
    await user.click(
      screen.getByRole('button', { name: 'Odebrat prazdny.pdf' }),
    );
    await user.click(send);
    expect(
      await screen.findByText(
        '1 doklad byl odeslán k posouzení. Výsledek uvidíte u dokladů.',
      ),
    ).toBeInTheDocument();
    expect(body?.getAll('documentTypes')).toEqual(['PEDIGREE']);
  });

  it('nad 10 souborů v jednom podání další nepřidá; upozornění lze zavřít a Zrušit nic neodešle', async () => {
    const submit = vi.fn();
    server.use(http.post(`${api}/animals/:id/documents`, submit));
    const user = userEvent.setup();
    const { router } = renderApp(`/zvirata/${animal.id}/doklady/nahrat`);
    await user.upload(
      await screen.findByLabelText('Soubory dokladů'),
      Array.from({ length: 11 }, (_, index) => pdf(`doklad-${index + 1}.pdf`)),
    );
    const limit = screen.getByText(
      'Jedno podání může mít nejvýše 10 dokladů. Další soubory nebyly přidány.',
    );
    expect(
      within(
        screen.getByRole('list', { name: 'Vybrané soubory' }),
      ).getAllByRole('listitem'),
    ).toHaveLength(10);
    expect(
      screen.queryByRole('listitem', { name: 'doklad-11.pdf' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zavřít zprávu' }));
    expect(limit).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: 'Odeslat k posouzení' }),
    );
    const problems = screen.getByText(
      'Ke každému souboru vyberte typ dokladu.',
    );
    await user.click(screen.getByRole('button', { name: 'Zavřít zprávu' }));
    expect(problems).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Zrušit' }));
    expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`);
    expect(submit).not.toHaveBeenCalled();
  });

  it('obsah souboru odmítnutý serverem nic neuloží a výběr zůstane k opravě', async () => {
    server.use(
      http.post(`${api}/animals/:id/documents`, () =>
        HttpResponse.json(
          { error: 'Unsupported document content' },
          { status: 415 },
        ),
      ),
    );
    const user = userEvent.setup();
    const path = `/zvirata/${animal.id}/doklady/nahrat`;
    const { router } = renderApp(path);
    await user.upload(
      await screen.findByLabelText('Soubory dokladů'),
      pdf('pruk.pdf'),
    );
    const type = screen.getByRole('combobox', {
      name: 'Typ dokladu pro pruk.pdf',
    });
    await chooseOption(type, 'Průkaz původu', user);
    await user.click(
      screen.getByRole('button', { name: 'Odeslat k posouzení' }),
    );

    const error = await screen.findByText(
      'Doklad musí být soubor PDF, JPEG nebo PNG. Nic nebylo uloženo.',
    );
    expect(router.state.location.pathname).toBe(path);
    expect(type).toHaveTextContent('Průkaz původu');
    await user.click(screen.getByRole('button', { name: 'Zavřít zprávu' }));
    expect(error).not.toBeInTheDocument();
  });

  it('neověřenému chovateli vysvětlí, proč doklady nahrát nejde', async () => {
    server.use(
      http.post(`${api}/animals/:id/documents`, () =>
        HttpResponse.json(
          { error: 'Breeder is not verified' },
          { status: 403 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp(`/zvirata/${animal.id}/doklady/nahrat`);
    await user.upload(
      await screen.findByLabelText('Soubory dokladů'),
      pdf('pruk.pdf'),
    );
    await chooseOption(
      screen.getByRole('combobox', { name: 'Typ dokladu pro pruk.pdf' }),
      'Průkaz původu',
      user,
    );
    await user.click(
      screen.getByRole('button', { name: 'Odeslat k posouzení' }),
    );
    expect(
      await screen.findByText(/Nejdřív musí být ověřen váš chovatelský účet\./),
    ).toBeInTheDocument();
  });

  it('odpověď na podání doručená po přihlášení jiného účtu nepřesměruje ani neohlásí úspěch', async () => {
    const requested = gate();
    const response = gate();
    server.use(
      http.post(`${api}/animals/:id/documents`, async () => {
        requested.open();
        await response.opened;
        return HttpResponse.json(
          {
            animalId: animal.id,
            documentsState: 'PENDING',
            documents: [pendingHealth],
          },
          { status: 201 },
        );
      }),
    );
    const client = createQueryClient();
    const path = `/zvirata/${animal.id}/doklady/nahrat`;
    const { router } = renderApp(path, client);
    const user = userEvent.setup();
    await user.upload(
      await screen.findByLabelText('Soubory dokladů'),
      pdf('pruk.pdf'),
    );
    await chooseOption(
      screen.getByRole('combobox', { name: 'Typ dokladu pro pruk.pdf' }),
      'Průkaz původu',
      user,
    );
    await user.click(
      screen.getByRole('button', { name: 'Odeslat k posouzení' }),
    );
    await requested.opened;
    await switchAccount(client, ['breeder']);
    response.open();

    // Formulář zůstal (výběr je v něm) a odeslání skončilo.
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Odeslat k posouzení' }),
      ).toBeEnabled(),
    );
    expect(
      screen.getByRole('listitem', { name: 'pruk.pdf' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(path);
    expect(screen.queryByText(/odeslán k posouzení/)).not.toBeInTheDocument();
  });

  it('výpadek při načtení doplnění nabídne opakování, které formulář načte', async () => {
    // Výpadek dotaz jednou sám zopakuje; až ruční opakování uspěje.
    let failures = 2;
    server.use(
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        failures-- > 0
          ? HttpResponse.json({ error: 'Unavailable' }, { status: 503 })
          : HttpResponse.json(pedigreeHistory),
      ),
    );
    renderApp(`/zvirata/${animal.id}/doklady/${rejectedV2.id}/doplnit`);
    expect(
      await screen.findByText(
        'Služba je dočasně nedostupná. Zkuste to prosím znovu.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Zkusit znovu' }));
    expect(
      await screen.findByRole('button', { name: 'Odeslat novou verzi' }),
    ).toBeInTheDocument();
  });

  it('doklad mimo historii řady doplnit nelze a opakování nenabízí', async () => {
    renderApp(`/zvirata/${animal.id}/doklady/${pendingHealth.id}/doplnit`);
    expect(
      await screen.findByText('Doklad nebyl nalezen.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Zkusit znovu' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Odeslat novou verzi' }),
    ).not.toBeInTheDocument();
  });

  it('přetažený prázdný nebo příliš velký soubor neodešle; Zrušit vrátí na detail', async () => {
    const submit = vi.fn();
    server.use(
      http.post(`${api}/animals/:id/documents/:documentId/versions`, submit),
    );
    const user = userEvent.setup();
    const { router } = renderApp(
      `/zvirata/${animal.id}/doklady/${rejectedV2.id}/doplnit`,
    );
    const input = await screen.findByLabelText(/Opravený soubor/);
    const dropZone = input.closest('label')!;
    const send = screen.getByRole('button', { name: 'Odeslat novou verzi' });

    expect(fireEvent.dragOver(dropZone)).toBe(false);
    fireEvent.drop(dropZone, {
      dataTransfer: { files: [pdfOfSize('prazdny.pdf', 0)] },
    });
    expect(input).toHaveAccessibleDescription(/Soubor je prázdný\.$/);
    await user.click(send);
    fireEvent.drop(dropZone, {
      dataTransfer: { files: [pdfOfSize('velky.pdf', MIB_10 + 1)] },
    });
    expect(input).toHaveAccessibleDescription(/Soubor je větší než 10 MiB\.$/);
    await user.click(send);
    expect(submit).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Zrušit' }));
    expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`);
    expect(submit).not.toHaveBeenCalled();
  });

  it('doklad doplněný mezitím jinde (409 s aktuální verzí) ukáže aktuální stav místo formuláře (A3)', async () => {
    const newer = version('aaaaaaaaaaaaaaaaaaaa0003', {
      versionNumber: 3,
      previousDocumentId: rejectedV2.id,
    });
    let replaced = false;
    server.use(
      http.post(`${api}/animals/:id/documents/:documentId/versions`, () => {
        replaced = true;
        return HttpResponse.json(
          { error: 'Document is not current', current: newer },
          { status: 409 },
        );
      }),
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        HttpResponse.json(
          replaced
            ? {
                ...pedigreeHistory,
                versions: [
                  rejectedV1,
                  { ...rejectedV2, isCurrent: false },
                  newer,
                ],
              }
            : pedigreeHistory,
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp(`/zvirata/${animal.id}/doklady/${rejectedV2.id}/doplnit`);
    await user.upload(
      await screen.findByLabelText(/Opravený soubor/),
      pdf('pruk-v3.pdf'),
    );
    await user.click(
      screen.getByRole('button', { name: 'Odeslat novou verzi' }),
    );

    expect(
      await screen.findByRole('heading', {
        name: 'Tento doklad už nelze doplnit',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Doklad už byl mezitím doplněn. Zobrazuji aktuální stav.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Tato verze už byla nahrazena novější verzí. Doplnit lze jen aktuální zamítnutou verzi.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Odeslat novou verzi' }),
    ).not.toBeInTheDocument();
  });

  it('souběžný zápis bez platné aktuální verze (409) nechá soubor vybraný a podání lze zopakovat', async () => {
    let attempts = 0;
    server.use(
      http.post(`${api}/animals/:id/documents/:documentId/versions`, () =>
        ++attempts === 1
          ? HttpResponse.json(
              {
                error: 'Documents changed concurrently',
                current: { id: rejectedV2.id },
              },
              { status: 409 },
            )
          : HttpResponse.json(
              version('aaaaaaaaaaaaaaaaaaaa0003', {
                versionNumber: 3,
                previousDocumentId: rejectedV2.id,
              }),
              { status: 201 },
            ),
      ),
    );
    const user = userEvent.setup();
    renderApp(`/zvirata/${animal.id}/doklady/${rejectedV2.id}/doplnit`);
    await user.upload(
      await screen.findByLabelText(/Opravený soubor/),
      pdf('pruk-v3.pdf'),
    );
    const send = screen.getByRole('button', { name: 'Odeslat novou verzi' });
    await user.click(send);

    const error = await screen.findByText(
      'Doklady se mezitím změnily. Načtěte aktuální stav a zkuste to znovu.',
    );
    expect(screen.getByText('pruk-v3.pdf')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zavřít zprávu' }));
    expect(error).not.toBeInTheDocument();

    await user.click(send);
    expect(
      await screen.findByText(
        'Nová verze dokladu Průkaz původu byla odeslána k posouzení.',
      ),
    ).toBeInTheDocument();
    expect(attempts).toBe(2);
  });
});

describe('doklady zvířete – administrátor', () => {
  const pendingV3 = version('aaaaaaaaaaaaaaaaaaaa0003', {
    versionNumber: 3,
    previousDocumentId: rejectedV2.id,
    file: {
      fileName: 'pruk-v3.pdf',
      contentType: 'application/pdf',
      size: 2048,
    },
  });
  // posuzovatel dostává u zvířete i jméno chovatele
  const reviewedAnimal: DocumentAnimal = {
    ...documentAnimal,
    owner: { firstName: 'Jana', lastName: 'Nováková' },
  };
  const review: DocumentReview = {
    document: pendingV3,
    animal: reviewedAnimal,
  };
  const history: AnimalDocumentHistory = {
    ...pedigreeHistory,
    animal: reviewedAnimal,
    versions: [rejectedV1, { ...rejectedV2, isCurrent: false }, pendingV3],
  };

  beforeEach(() => {
    server.use(
      http.get('/api/auth/session', () =>
        HttpResponse.json(sessionFor(['breeder', 'admin'])),
      ),
      http.get('/api/breeder/verification-requests/summary', () =>
        HttpResponse.json({
          pending: 0,
          returned: 0,
          approved: 0,
          rejected: 0,
        }),
      ),
      http.get(`${api}/document-reviews`, () =>
        HttpResponse.json({ items: [review] }),
      ),
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        HttpResponse.json(history),
      ),
    );
  });

  it('z přehledu přes frontu posoudí a zamítne doklad s důvodem a vrátí se do fronty (WF 04–07)', async () => {
    let decision: unknown;
    server.use(
      http.post(
        `${api}/animals/:id/documents/:documentId/decision`,
        async ({ request }) => {
          decision = await request.json();
          return HttpResponse.json({
            ...pendingV3,
            ...reviewed,
            assessmentStatus: 'REJECTED',
            rejectionReason: 'Razítko chybí i ve verzi 3.',
          });
        },
      ),
    );
    const { router } = renderApp('/administrace/chovatele');
    await userEvent.click(
      await screen.findByRole('link', { name: 'Zobrazit doklady' }),
    );
    const row = (await screen.findByText('Luna')).closest('tr')!;
    expect(row).toHaveTextContent('Neuvedeno');
    expect(row).toHaveTextContent('Jana Nováková');
    expect(row).toHaveTextContent('verze 3');
    await userEvent.click(
      within(row).getByRole('link', {
        name: 'Posoudit doklad: Luna, Průkaz původu',
      }),
    );

    expect(await screen.findByText('Šedobílá')).toBeInTheDocument();
    expect(screen.getByText('Chovatel').nextElementSibling).toHaveTextContent(
      `Jana NovákováID účtu: ${animal.ownerUserId}`,
    );
    expect(screen.getByText('Číslo průkazu původu')).toBeInTheDocument();
    expect(screen.queryByText(/nelze doklad ověřit/)).not.toBeInTheDocument();
    const versions = screen.getByRole('list', { name: 'Historie verzí' });
    expect(within(versions).getAllByRole('listitem')).toHaveLength(3);
    expect(versions).toHaveTextContent('Chybí razítko plemenné knihy.');

    await userEvent.click(screen.getByRole('button', { name: 'Zamítnout' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Potvrdit zamítnutí' }),
    );
    expect(
      within(dialog).getByText('Důvod zamítnutí je povinný.'),
    ).toBeInTheDocument();
    expect(decision).toBeUndefined();
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /Důvod zamítnutí/ }),
      'Razítko chybí i ve verzi 3.',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Potvrdit zamítnutí' }),
    );

    const notice = await screen.findByText(
      'Doklad Průkaz původu zvířete Luna byl zamítnut. Chovatel uvidí důvod u dokladu.',
    );
    expect(decision).toEqual({
      decision: 'REJECTED',
      rejectionReason: 'Razítko chybí i ve verzi 3.',
    });
    expect(router.state.location.pathname).toBe(
      '/administrace/chovatele/doklady',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Zavřít zprávu' }),
    );
    expect(notice).not.toBeInTheDocument();
  });

  it('posouzený doklad mimo frontu ukáže údaje o zvířeti z historie bez tlačítek posouzení', async () => {
    server.use(
      http.get(`${api}/document-reviews`, () =>
        HttpResponse.json({ items: [] }),
      ),
      // projekce jméno chovatele nezná (událost ověření verze 1)
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        HttpResponse.json({
          ...history,
          animal: { ...reviewedAnimal, owner: null },
        }),
      ),
    );
    renderApp(`/administrace/chovatele/doklady/${animal.id}/${rejectedV1.id}`);
    expect(
      await screen.findByRole('heading', { name: 'Luna' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Šedobílá')).toBeInTheDocument();
    expect(screen.getByText('Chovatel').nextElementSibling).toHaveTextContent(
      `Neznámý chovatelID účtu: ${animal.ownerUserId}`,
    );
    expect(
      screen.queryByRole('button', { name: 'Schválit doklad' }),
    ).not.toBeInTheDocument();
  });

  it('schválení se uloží až po potvrzení; souběžné rozhodnutí (409) ukáže uložený výsledek', async () => {
    const approved = {
      ...pendingV3,
      ...reviewed,
      assessmentStatus: 'APPROVED' as const,
    };
    let decided = false;
    server.use(
      http.post(`${api}/animals/:id/documents/:documentId/decision`, () => {
        decided = true;
        return HttpResponse.json(
          { error: 'Document already decided', current: approved },
          { status: 409 },
        );
      }),
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        HttpResponse.json(
          decided
            ? {
                ...history,
                versions: [...history.versions.slice(0, 2), approved],
              }
            : history,
        ),
      ),
    );
    renderApp(`/administrace/chovatele/doklady/${animal.id}/${pendingV3.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Schválit doklad' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(
      'Opravdu chcete schválit doklad Průkaz původu zvířete Luna?',
    );
    expect(decided).toBe(false);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Potvrdit schválení' }),
    );
    expect(
      await screen.findByText(
        'Jiný administrátor už o tomto dokladu rozhodl. Zobrazuji uložený výsledek.',
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Schválit doklad' }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole('button', { name: 'Zamítnout' }),
    ).not.toBeInTheDocument();
  });

  it.each([
    [
      'historie řady neexistuje (404)',
      () => HttpResponse.json({ error: 'Document not found' }, { status: 404 }),
    ],
    ['doklad v historii řady chybí', () => HttpResponse.json(pedigreeHistory)],
  ])(
    '%s → stránka „Doklad nebyl nalezen“ s cestou zpět do fronty',
    async (_case, respond) => {
      server.use(
        http.get(`${api}/animals/:id/documents/:documentId/history`, respond),
      );
      const { router } = renderApp(
        `/administrace/chovatele/doklady/${animal.id}/${pendingV3.id}`,
      );
      expect(
        await screen.findByRole('heading', { name: 'Doklad nebyl nalezen' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Schválit doklad' }),
      ).not.toBeInTheDocument();
      await userEvent.click(
        screen.getByRole('link', { name: 'Zpět na doklady' }),
      );
      expect(router.state.location.pathname).toBe(
        '/administrace/chovatele/doklady',
      );
    },
  );

  it('výpadek načtení detailu nabídne opakování, které doklad načte; Zpět vrátí do fronty', async () => {
    // Výpadek dotaz jednou sám zopakuje; až ruční opakování uspěje.
    let failures = 2;
    server.use(
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        failures-- > 0
          ? HttpResponse.json({ error: 'Unavailable' }, { status: 503 })
          : HttpResponse.json(history),
      ),
    );
    const { router } = renderApp(
      `/administrace/chovatele/doklady/${animal.id}/${pendingV3.id}`,
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Služba je dočasně nedostupná',
      }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Zkusit znovu' }));
    expect(
      await screen.findByRole('button', { name: 'Schválit doklad' }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Zpět na doklady' }),
    );
    expect(router.state.location.pathname).toBe(
      '/administrace/chovatele/doklady',
    );
  });

  it.each([
    {
      failure: 'chybějící oprávnění (403)',
      decision: 'approve',
      respond: () => HttpResponse.json({ error: 'Forbidden' }, { status: 403 }),
      message: 'K posuzování dokladů nemáte oprávnění.',
    },
    {
      failure: 'smazaný doklad (404)',
      decision: 'approve',
      respond: () =>
        HttpResponse.json({ error: 'Document not found' }, { status: 404 }),
      message: 'Doklad už neexistuje (zvíře mohlo být smazáno).',
    },
    {
      failure: 'neplatné rozhodnutí (400)',
      decision: 'reject',
      respond: () =>
        HttpResponse.json({ error: 'Invalid decision' }, { status: 400 }),
      message:
        'Rozhodnutí není platné. Zkontrolujte důvod zamítnutí (nejvýše 500 znaků).',
    },
    {
      failure: 'výpadek spojení',
      decision: 'reject',
      respond: () => HttpResponse.error(),
      message:
        'Rozhodnutí se nepodařilo uložit kvůli chybě spojení. Zkuste to znovu.',
    },
  ] as const)(
    'rozhodnutí odmítnuté kvůli: $failure zůstane neuložené a chyba je vidět v dialogu i po jeho zavření',
    async ({ decision, respond, message }) => {
      server.use(
        http.post(`${api}/animals/:id/documents/:documentId/decision`, respond),
      );
      renderApp(`/administrace/chovatele/doklady/${animal.id}/${pendingV3.id}`);
      if (decision === 'approve') {
        await userEvent.click(
          await screen.findByRole('button', { name: 'Schválit doklad' }),
        );
        await userEvent.click(
          within(await screen.findByRole('dialog')).getByRole('button', {
            name: 'Potvrdit schválení',
          }),
        );
      } else {
        await userEvent.click(
          await screen.findByRole('button', { name: 'Zamítnout' }),
        );
        const dialog = await screen.findByRole('dialog');
        await userEvent.type(
          within(dialog).getByRole('textbox', { name: /Důvod zamítnutí/ }),
          'Razítko chybí.',
        );
        await userEvent.click(
          within(dialog).getByRole('button', { name: 'Potvrdit zamítnutí' }),
        );
      }
      const dialog = screen.getByRole('dialog');
      expect(await within(dialog).findByText(message)).toBeInTheDocument();

      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Zrušit' }),
      );
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Schválit doklad' }),
      ).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Zamítnout' })).toBeEnabled();
    },
  );

  it('souběžné rozhodnutí (409) bez uloženého stavu v odpovědi zavře dialog a obnoví detail', async () => {
    const approved = {
      ...pendingV3,
      ...reviewed,
      assessmentStatus: 'APPROVED' as const,
    };
    let decided = false;
    server.use(
      http.post(`${api}/animals/:id/documents/:documentId/decision`, () => {
        decided = true;
        return HttpResponse.json(
          { error: 'Document already decided' },
          { status: 409 },
        );
      }),
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        HttpResponse.json(
          decided
            ? {
                ...history,
                versions: [...history.versions.slice(0, 2), approved],
              }
            : history,
        ),
      ),
    );
    renderApp(`/administrace/chovatele/doklady/${animal.id}/${pendingV3.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Zamítnout' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /Důvod zamítnutí/ }),
      'Razítko chybí.',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Potvrdit zamítnutí' }),
    );

    expect(
      await screen.findByText(
        'Jiný administrátor už o tomto dokladu rozhodl. Zobrazuji uložený výsledek.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Zamítnout' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('schválení s potvrzením vrátí do fronty se zprávou o schválení', async () => {
    const adminId = sessionFor().identity.userId;
    let decision: unknown;
    server.use(
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        HttpResponse.json({
          ...history,
          animal: {
            ...reviewedAnimal,
            birthDate: '2022-05-14',
            microchipNumber: '203098100123456',
          },
          // první verzi zamítl přihlášený administrátor
          versions: [
            { ...rejectedV1, reviewedBy: adminId },
            ...history.versions.slice(1),
          ],
        }),
      ),
      http.post(
        `${api}/animals/:id/documents/:documentId/decision`,
        async ({ request }) => {
          decision = await request.json();
          return HttpResponse.json({
            ...pendingV3,
            ...reviewed,
            assessmentStatus: 'APPROVED',
          });
        },
      ),
    );
    const { router } = renderApp(
      `/administrace/chovatele/doklady/${animal.id}/${pendingV3.id}`,
    );
    expect(await screen.findByText('14. května 2022')).toBeInTheDocument();
    expect(screen.getByText('203098100123456')).toHaveTextContent(
      'Shodu lze ověřit na cmku.cz.',
    );
    const versions = within(
      screen.getByRole('list', { name: 'Historie verzí' }),
    ).getAllByRole('listitem');
    expect(versions.at(-1)).toHaveTextContent(`${adminId} (vy)`);
    expect(versions[1]).not.toHaveTextContent('(vy)');
    await userEvent.click(
      screen.getByRole('button', { name: 'Schválit doklad' }),
    );
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Potvrdit schválení',
      }),
    );
    expect(
      await screen.findByText(
        'Doklad Průkaz původu zvířete Luna byl schválen.',
      ),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(
      '/administrace/chovatele/doklady',
    );
    expect(decision).toMatchObject({ decision: 'APPROVED' });
  });

  it('výpadek fronty dokladů nabídne opakování, které frontu načte', async () => {
    let failures = 2;
    server.use(
      http.get(`${api}/document-reviews`, () =>
        failures-- > 0
          ? HttpResponse.json({ error: 'Unavailable' }, { status: 503 })
          : HttpResponse.json({ items: [review] }),
      ),
    );
    renderApp('/administrace/chovatele/doklady');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Zkusit znovu' }),
    );
    expect(
      await screen.findByRole('rowheader', { name: /Luna/ }),
    ).toBeInTheDocument();
  });

  it('frontu bez jména chovatele označí neznámým chovatelem s ID účtu', async () => {
    server.use(
      http.get(`${api}/document-reviews`, () =>
        HttpResponse.json({
          items: [{ ...review, animal: { ...reviewedAnimal, owner: null } }],
        }),
      ),
    );
    renderApp('/administrace/chovatele/doklady');
    const row = (
      await screen.findByRole('rowheader', { name: /Luna/ })
    ).closest('tr')!;
    expect(row).toHaveTextContent(`Neznámý chovatel${animal.ownerUserId}`);
  });

  it('při plné frontě (500) přehled ukáže „500+“ a fronta vysvětlí omezení', async () => {
    const items = Array.from({ length: 500 }, (_, index) => ({
      ...review,
      document: {
        ...pendingV3,
        id: index.toString(16).padStart(24, 'e'),
      },
    }));
    server.use(
      http.get(`${api}/document-reviews`, () => HttpResponse.json({ items })),
    );
    renderApp('/administrace/chovatele');
    expect(
      await screen.findByText('500+ dokladů čeká na posouzení'),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('link', { name: 'Zobrazit doklady' }),
    );
    expect(
      await screen.findByText(/Zobrazuji 500 nejdéle čekajících dokladů/),
    ).toBeInTheDocument();
  });

  describe('náhled fotografií (UC-03-10)', () => {
    const detailPath = `/administrace/chovatele/doklady/${animal.id}/${pendingV3.id}`;
    const previewPath = `${detailPath}/fotografie`;
    const photo = (n: number, isPrimary = false): AnimalPhoto => ({
      id: `dddddddddddddddddddd000${n}`,
      fileName: `luna-${n}.jpg`,
      contentType: 'image/jpeg',
      size: 1024,
      isPrimary,
    });
    // Hlavní fotografie je záměrně druhá v pořadí galerie.
    const photos = [photo(1), photo(2, true), photo(3)];
    const respondWith = (items: AnimalPhoto[]) =>
      server.use(
        http.get(`${api}/animals/:id/photos`, () =>
          HttpResponse.json({ items }),
        ),
      );
    const thumbnails = () =>
      within(screen.getByRole('list', { name: 'Miniatury fotografií' }));
    const bigImage = (index: number, total = 3) =>
      screen.findByRole('img', {
        name: `Fotografie ${index} ze ${total} – Luna`,
      });

    beforeEach(() => respondWith(photos));

    it('z detailu otevře náhled, zaostří nadpis a předvybere hlavní fotografii', async () => {
      const { router } = renderApp(detailPath);
      await userEvent.click(
        await screen.findByRole('link', { name: 'Zobrazit fotografie' }),
      );

      const heading = await screen.findByRole('heading', {
        name: 'Fotografie zvířete',
        level: 1,
      });
      expect(router.state.location.pathname).toBe(previewPath);
      await waitFor(() => expect(heading).toHaveFocus());
      expect(
        screen.queryByRole('heading', { name: 'Posoudit doklad' }),
      ).not.toBeInTheDocument();
      const image = await bigImage(2);
      expect(image.getAttribute('src')).toContain(
        `/photos/${photos[1]!.id}/file?size=preview`,
      );
      expect(screen.getByText('Fotografie 2 ze 3')).toBeInTheDocument();
      expect(screen.getByText('Hlavní fotografie')).toBeInTheDocument();
      expect(
        thumbnails().getByRole('button', {
          name: 'Fotografie 2 ze 3 (hlavní)',
        }),
      ).toHaveAttribute('aria-pressed', 'true');
      expect(
        thumbnails().getByRole('button', { name: 'Fotografie 1 ze 3' }),
      ).toHaveAttribute('aria-pressed', 'false');
    });

    it('kliknutí na miniaturu přepne fotografii, skryje štítek hlavní a uloží výběr do ?foto', async () => {
      const { router } = renderApp(previewPath);
      await bigImage(2);
      await userEvent.click(
        thumbnails().getByRole('button', { name: 'Fotografie 1 ze 3' }),
      );

      const image = await bigImage(1);
      expect(image.getAttribute('src')).toContain(
        `/photos/${photos[0]!.id}/file?size=preview`,
      );
      expect(screen.getByText('Fotografie 1 ze 3')).toBeInTheDocument();
      expect(screen.queryByText('Hlavní fotografie')).not.toBeInTheDocument();
      expect(router.state.location.search).toBe('?foto=1');
      expect(
        thumbnails().getByRole('button', { name: 'Fotografie 1 ze 3' }),
      ).toHaveAttribute('aria-pressed', 'true');
    });

    it('miniaturu lze vybrat klávesnicí (Tab + Enter)', async () => {
      const user = userEvent.setup();
      renderApp(previewPath);
      await bigImage(2);
      const target = thumbnails().getByRole('button', {
        name: 'Fotografie 3 ze 3',
      });
      for (let i = 0; i < 40 && document.activeElement !== target; i++) {
        await user.tab();
      }
      expect(target).toHaveFocus();
      await user.keyboard('{Enter}');

      await bigImage(3);
      expect(screen.getByText('Fotografie 3 ze 3')).toBeInTheDocument();
      expect(target).toHaveAttribute('aria-pressed', 'true');
    });

    it.each([
      ['?foto=3', 3],
      ['?foto=9', 2],
    ])(
      'přímý odkaz %s vybere fotografii č. %i (neplatná hodnota → hlavní)',
      async (search, selected) => {
        renderApp(`${previewPath}${search}`);
        expect(await bigImage(selected)).toBeInTheDocument();
        expect(
          screen.getByText(`Fotografie ${selected} ze 3`),
        ).toBeInTheDocument();
      },
    );

    it('jedna fotografie ukáže počítadlo „Fotografie 1 ze 1“', async () => {
      respondWith([photo(1, true)]);
      renderApp(previewPath);
      expect(await bigImage(1, 1)).toBeInTheDocument();
      expect(screen.getByText('Fotografie 1 ze 1')).toBeInTheDocument();
    });

    it('zvíře bez fotografií ukáže prázdný stav bez galerie', async () => {
      respondWith([]);
      renderApp(previewPath);
      expect(
        await screen.findByText('Zvíře nemá žádné fotografie.'),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('list', { name: 'Miniatury fotografií' }),
      ).not.toBeInTheDocument();
    });

    it('výpadek načtení nabídne opakování, které galerii načte', async () => {
      // Výpadek dotaz jednou sám zopakuje; až ruční opakování uspěje.
      let failures = 2;
      server.use(
        http.get(`${api}/animals/:id/photos`, () =>
          failures-- > 0
            ? HttpResponse.json({ error: 'Unavailable' }, { status: 500 })
            : HttpResponse.json({ items: photos }),
        ),
      );
      renderApp(previewPath);
      expect(
        await screen.findByText('Fotografie se nepodařilo načíst.'),
      ).toBeInTheDocument();
      await userEvent.click(
        screen.getByRole('button', { name: 'Zkusit znovu' }),
      );
      expect(await bigImage(2)).toBeInTheDocument();
      expect(
        screen.queryByText('Fotografie se nepodařilo načíst.'),
      ).not.toBeInTheDocument();
    });

    it('chybějící oprávnění (403) ukáže hlášku bez opakování', async () => {
      server.use(
        http.get(`${api}/animals/:id/photos`, () =>
          HttpResponse.json({ error: 'Forbidden' }, { status: 403 }),
        ),
      );
      renderApp(previewPath);
      expect(
        await screen.findByText('K fotografiím zvířete nemáte oprávnění.'),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Zkusit znovu' }),
      ).not.toBeInTheDocument();
    });

    it('nezobrazitelný obrázek ukáže náhradní text jen u dané fotografie', async () => {
      renderApp(previewPath);
      fireEvent.error(await bigImage(2));
      expect(
        await screen.findByText('Fotografii se nepodařilo zobrazit.'),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('img', { name: 'Fotografie 2 ze 3 – Luna' }),
      ).not.toBeInTheDocument();

      await userEvent.click(
        thumbnails().getByRole('button', { name: 'Fotografie 3 ze 3' }),
      );
      expect(await bigImage(3)).toBeInTheDocument();
      expect(
        screen.queryByText('Fotografii se nepodařilo zobrazit.'),
      ).not.toBeInTheDocument();
    });

    it.each([0, 1])(
      'odkaz „Zavřít náhled“ č. %i vrátí k posouzení dokladu a zaostří „Zobrazit fotografie“',
      async (index) => {
        const { router } = renderApp(previewPath);
        await bigImage(2);
        const closers = screen.getAllByRole('link', { name: 'Zavřít náhled' });
        expect(closers).toHaveLength(2);
        await userEvent.click(closers[index]!);

        expect(router.state.location.pathname).toBe(detailPath);
        expect(
          screen.getByRole('heading', { name: 'Posoudit doklad', level: 1 }),
        ).toBeVisible();
        const link = await screen.findByRole('link', {
          name: 'Zobrazit fotografie',
        });
        await waitFor(() => expect(link).toHaveFocus());
      },
    );

    it('rozepsaný důvod zamítnutí přežije otevření náhledu a návrat', async () => {
      renderApp(detailPath);
      await userEvent.click(
        await screen.findByRole('button', { name: 'Zamítnout' }),
      );
      const dialog = await screen.findByRole('dialog');
      await userEvent.type(
        within(dialog).getByRole('textbox', { name: /Důvod zamítnutí/ }),
        'Razítko chybí.',
      );
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Zrušit' }),
      );
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );

      await userEvent.click(
        screen.getByRole('link', { name: 'Zobrazit fotografie' }),
      );
      await bigImage(2);
      await userEvent.click(
        screen.getAllByRole('link', { name: 'Zavřít náhled' })[0]!,
      );
      await userEvent.click(
        await screen.findByRole('button', { name: 'Zamítnout' }),
      );

      expect(
        within(await screen.findByRole('dialog')).getByRole('textbox', {
          name: /Důvod zamítnutí/,
        }),
      ).toHaveValue('Razítko chybí.');
    });

    it('otevřený dialog rozhodnutí se při přechodu na náhled (Vpřed) skryje a po návratu vrátí i s textem', async () => {
      const { router } = renderApp(detailPath);
      await userEvent.click(
        await screen.findByRole('button', { name: 'Zamítnout' }),
      );
      await userEvent.type(
        within(await screen.findByRole('dialog')).getByRole('textbox', {
          name: /Důvod zamítnutí/,
        }),
        'Razítko chybí.',
      );

      await act(() => router.navigate(previewPath));
      await bigImage(2);
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );

      await act(() => router.navigate(-1));
      expect(
        within(await screen.findByRole('dialog')).getByRole('textbox', {
          name: /Důvod zamítnutí/,
        }),
      ).toHaveValue('Razítko chybí.');
    });

    it('neexistující historie dokladu na adrese náhledu ukáže „Doklad nebyl nalezen“', async () => {
      server.use(
        http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
          HttpResponse.json({ error: 'Document not found' }, { status: 404 }),
        ),
      );
      renderApp(previewPath);
      expect(
        await screen.findByRole('heading', { name: 'Doklad nebyl nalezen' }),
      ).toBeInTheDocument();
    });

    it('uživatel bez role administrátora na adrese náhledu uvidí nedostatečné oprávnění', async () => {
      server.use(
        http.get('/api/auth/session', () =>
          HttpResponse.json(sessionFor(['breeder'])),
        ),
      );
      renderApp(previewPath);
      expect(
        await screen.findByRole('heading', { name: 'Nedostatečné oprávnění' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'Fotografie zvířete' }),
      ).not.toBeInTheDocument();
    });
  });
});

describe('doklady zvířete – chovatel, chyby a archivace', () => {
  it('výpadek seznamu dokladů na detailu zvířete nabídne opakování', async () => {
    let failures = 2;
    server.use(
      http.get(`${api}/animals/:id/documents`, () =>
        failures-- > 0
          ? HttpResponse.json({ error: 'Unavailable' }, { status: 503 })
          : HttpResponse.json(list),
      ),
    );
    renderApp(`/zvirata/${animal.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Zkusit znovu' }),
    );
    expect(
      await screen.findByRole('listitem', {
        name: 'Průkaz původu: pruk-v2.pdf',
      }),
    ).toBeInTheDocument();
  });

  it('výpadek historie dokladu nabídne opakování, které historii načte', async () => {
    let failures = 2;
    server.use(
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        failures-- > 0
          ? HttpResponse.json({ error: 'Unavailable' }, { status: 503 })
          : HttpResponse.json(pedigreeHistory),
      ),
    );
    renderApp(`/zvirata/${animal.id}/doklady/${rejectedV1.id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Zkusit znovu' }),
    );
    expect(
      await screen.findByRole('list', { name: 'Historie verzí' }),
    ).toBeInTheDocument();
  });

  it('historie archivovaného zvířete doplnění nenabízí', async () => {
    server.use(
      http.get(`${api}/animals/:id`, () =>
        HttpResponse.json({ ...animal, active: false }),
      ),
    );
    renderApp(`/zvirata/${animal.id}/doklady/${rejectedV1.id}`);
    const history = await screen.findByRole('list', { name: 'Historie verzí' });
    expect(within(history).getAllByRole('listitem')).toHaveLength(2);
    expect(
      within(history).queryByRole('link', { name: /^Doplnit doklad/ }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ['nahrání', 'doklady/nahrat'],
    ['doplnění', `doklady/${rejectedV2.id}/doplnit`],
  ])(
    'stránka %s archivovaného zvířete vrátí na jeho detail',
    async (_case, path) => {
      server.use(
        http.get(`${api}/animals/:id`, () =>
          HttpResponse.json({ ...animal, active: false }),
        ),
      );
      const { router } = renderApp(`/zvirata/${animal.id}/${path}`);
      await waitFor(() =>
        expect(router.state.location.pathname).toBe(`/zvirata/${animal.id}`),
      );
      expect(await screen.findByText('Archivované zvíře')).toBeInTheDocument();
    },
  );

  it('doklad čekající na posouzení doplnit nelze a vysvětlí proč', async () => {
    server.use(
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        HttpResponse.json({
          ...pedigreeHistory,
          documentType: 'HEALTH_RESULTS',
          versions: [pendingHealth],
        }),
      ),
    );
    renderApp(`/zvirata/${animal.id}/doklady/${pendingHealth.id}/doplnit`);
    expect(
      await screen.findByText(
        'Doplnit lze jen zamítnutý doklad. Tento doklad čeká na posouzení nebo byl schválen.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Odeslat novou verzi' }),
    ).not.toBeInTheDocument();
  });

  it('velikost souboru od 1 MiB uvede v MB, menší v kB', async () => {
    server.use(
      http.get(`${api}/animals/:id/documents/:documentId/history`, () =>
        HttpResponse.json({
          ...pedigreeHistory,
          versions: [
            {
              ...rejectedV1,
              file: { ...rejectedV1.file, size: 1.5 * 1024 * 1024 },
            },
            rejectedV2,
          ],
        }),
      ),
    );
    renderApp(`/zvirata/${animal.id}/doklady/${rejectedV1.id}`);
    const history = await screen.findByRole('list', { name: 'Historie verzí' });
    const [newest, oldest] = within(history).getAllByRole('listitem');
    expect(oldest).toHaveTextContent('pruk-v1.pdf (PDF · 1,5 MB)');
    expect(newest).toHaveTextContent('pruk-v2.pdf (PDF · 2 kB)');
  });
});
