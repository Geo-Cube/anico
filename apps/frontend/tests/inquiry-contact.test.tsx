import type { InquiryContact, SentInquiryDetail } from '@anico/shared-schemas';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { inquiryContactQuery } from '@/features/inquiry-contact/api';
import { formatDateTime } from '@/shared/lib/format';
import { animalId, dogBreed, offerId } from './fixtures';
import { heldResponse, settle } from './helpers';
import { renderApp, withoutRetry } from './render-app';
import { server, unsubmittedAccount, useApprovedBreeder } from './server';

const inquiryId = '674a1b2c3d4e5f6012345678';
const contactPath = `/moje-poptavky/${inquiryId}/kontakt`;
const endpoint = '/api/animal/inquiries/:inquiryId/contact';

// Časy z WF: odesláno 18. 11. 2026 17:10, schváleno 19. 11. 2026 08:25 (SEČ).
const submittedAt = '2026-11-18T16:10:00.000Z';
const decidedAt = '2026-11-19T07:25:00.000Z';

/** WF 01: čtenář je odesílatel, protistrana majitel nabídky. */
const ownerContact: InquiryContact = {
  inquiry: { id: inquiryId, status: 'APPROVED', submittedAt, decidedAt },
  offer: { id: '6740a1b2c3d4e5f601234567', regionId: 'jihomoravsky' },
  animal: { name: 'Rex z Modrého údolí' },
  counterparty: {
    role: 'OFFER_OWNER',
    firstName: 'Karel',
    lastName: 'Novák',
    emailAddress: 'karel.novak@example.cz',
    breedingStationName: 'Z Modrého údolí',
  },
};

/** WF 02: čtenář je majitel nabídky, protistrana zájemce. */
const requesterContact: InquiryContact = {
  ...ownerContact,
  counterparty: {
    role: 'REQUESTER',
    firstName: 'Lucie',
    lastName: 'Svobodová',
    emailAddress: 'lucie.svobodova@example.cz',
    breedingStationName: 'Od Lipové aleje',
  },
};

type Captured = { url: string; method: string; csrf: string | null };

/** Zaznamená každý dotaz na kontakt a odpoví `body` se stavem `status`. */
function respondWith(body: object, status = 200) {
  const requests: Captured[] = [];
  server.use(
    http.get(endpoint, ({ request }) => {
      requests.push({
        url: new URL(request.url).pathname,
        method: request.method,
        csrf: request.headers.get('X-CSRF-Token'),
      });
      return HttpResponse.json(body, { status });
    }),
  );
  return requests;
}

const notApproved = (status?: string) =>
  respondWith(
    {
      error: 'Inquiry is not approved',
      code: 'INQUIRY_NOT_APPROVED',
      ...(status ? { status } : {}),
    },
    409,
  );

/** Mimo 200 se nesmí objevit žádný údaj poptávky ani kontaktu. */
function expectNoInquiryData() {
  expect(screen.queryByText(/Rex z Modrého údolí/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Karel Novák/)).not.toBeInTheDocument();
  expect(screen.queryByText(/@/)).not.toBeInTheDocument();
  expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
}

beforeEach(() => {
  useApprovedBreeder();
});

describe('UC-10 kontakt protistrany schválené poptávky', () => {
  it('WF 01: odesílatel vidí kontakt majitele nabídky', async () => {
    respondWith(ownerContact);
    renderApp(contactPath, withoutRetry());

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Poptávka na nabídku Rex z Modrého údolí',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Odeslaná poptávka')).toBeInTheDocument();
    expect(screen.getByText('Rex z Modrého údolí')).toBeInTheDocument();
    expect(screen.getByText('Jihomoravský kraj')).toBeInTheDocument();
    expect(
      screen.getByText(formatDateTime(submittedAt)).closest('p'),
    ).toHaveTextContent(
      `Odesláno: ${formatDateTime(submittedAt)} · Schváleno: ${formatDateTime(decidedAt)}`,
    );
    expect(screen.getByText('Schválená')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Kontaktní údaje majitele nabídky' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Karel Novák')).toBeInTheDocument();
    expect(screen.getByText('karel.novak@example.cz')).toBeInTheDocument();
    expect(screen.getByText('Z Modrého údolí')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Kontakt vidíte, protože oba chovatelé souhlasili s jeho zpřístupněním.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Další domluva o krytí probíhá mimo aplikaci AniCo.'),
    ).toBeInTheDocument();

    const breadcrumb = screen.getByRole('navigation', {
      name: 'Drobečková navigace',
    });
    expect(
      within(breadcrumb).getByRole('link', { name: 'Moje poptávky' }),
    ).toHaveAttribute('href', '/moje-poptavky');
    expect(
      within(breadcrumb).getByRole('link', { name: 'Odeslané' }),
    ).toHaveAttribute('href', '/moje-poptavky?tab=odeslane');
    expect(
      within(breadcrumb).getByRole('link', { name: 'Detail poptávky' }),
    ).toHaveAttribute('href', `/moje-poptavky/odeslane/${inquiryId}`);
    expect(within(breadcrumb).getByText('Kontakt')).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(
      screen.getByRole('link', { name: 'Zpět na poptávky' }),
    ).toHaveAttribute('href', '/moje-poptavky?tab=odeslane');
  });

  it('WF 02: majitel nabídky vidí kontakt zájemce a odkazy na Přijaté', async () => {
    respondWith(requesterContact);
    renderApp(contactPath, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Kontaktní údaje zájemce' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Přijatá poptávka')).toBeInTheDocument();
    expect(screen.getByText('Lucie Svobodová')).toBeInTheDocument();
    expect(screen.getByText('lucie.svobodova@example.cz')).toBeInTheDocument();
    expect(screen.getByText('Od Lipové aleje')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Přijaté' })).toHaveAttribute(
      'href',
      '/moje-poptavky',
    );
    expect(
      screen.getByRole('link', { name: 'Detail poptávky' }),
    ).toHaveAttribute('href', `/moje-poptavky/prijate/${inquiryId}`);
    expect(
      screen.getByRole('link', { name: 'Zpět na poptávky' }),
    ).toHaveAttribute('href', '/moje-poptavky');
    expect(
      screen.queryByText('Kontaktní údaje majitele nabídky'),
    ).not.toBeInTheDocument();
  });

  it('bez času vyřízení ukáže jen „Odesláno“', async () => {
    respondWith({
      ...ownerContact,
      inquiry: { ...ownerContact.inquiry, decidedAt: null },
    });
    renderApp(contactPath, withoutRetry());

    const sent = await screen.findByText(formatDateTime(submittedAt));
    expect(sent.closest('p')).toHaveTextContent(
      `Odesláno: ${formatDateTime(submittedAt)}`,
    );
    expect(screen.queryByText(/Schváleno/)).not.toBeInTheDocument();
  });

  it('načte kontakt GETem z ID v adrese bez CSRF a nic dalšího nezobrazí', async () => {
    const requests = respondWith(ownerContact);
    renderApp(contactPath, withoutRetry());

    expect(await screen.findByText('Karel Novák')).toBeInTheDocument();
    expect(requests[0]).toEqual({
      url: `/api/animal/inquiries/${inquiryId}/contact`,
      method: 'GET',
      csrf: null,
    });
    expect(document.querySelector('a[href^="tel:"]')).toBeNull();
    expect(screen.queryByText(/Registrační|číslo stanice/)).toBeNull();
  });

  it('Kopírovat e-mail zkopíruje adresu a potvrdí to', async () => {
    const user = userEvent.setup();
    respondWith(ownerContact);
    renderApp(contactPath, withoutRetry());

    await user.click(
      await screen.findByRole('button', { name: 'Kopírovat e-mail' }),
    );

    expect(await navigator.clipboard.readText()).toBe('karel.novak@example.cz');
    expect(screen.getByRole('status')).toHaveTextContent(
      'E-mail byl zkopírován.',
    );
    expect(
      screen.getByRole('button', { name: 'Zkopírováno' }),
    ).toBeInTheDocument();
    // Po chvíli se tlačítko vrátí do původního stavu.
    expect(
      await screen.findByRole(
        'button',
        { name: 'Kopírovat e-mail' },
        { timeout: 3000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('nepovedené kopírování poradí zkopírovat e-mail ručně', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
      new Error('denied'),
    );
    respondWith(ownerContact);
    renderApp(contactPath, withoutRetry());

    await user.click(
      await screen.findByRole('button', { name: 'Kopírovat e-mail' }),
    );

    expect(await screen.findByRole('status')).toHaveTextContent(
      'E-mail se nepodařilo zkopírovat. Označte ho a zkopírujte ručně.',
    );
    expect(
      screen.getByRole('button', { name: 'Kopírovat e-mail' }),
    ).toBeInTheDocument();
  });

  it('Napsat e-mail otevře poštovní klient jen s holou adresou', async () => {
    respondWith(ownerContact);
    renderApp(contactPath, withoutRetry());

    expect(
      await screen.findByRole('link', { name: 'Napsat e-mail' }),
    ).toHaveAttribute('href', 'mailto:karel.novak@example.cz');
    // E-mail v textu je obyčejný text, ne odkaz.
    expect(screen.getByText('karel.novak@example.cz').closest('a')).toBeNull();
  });

  it.each([
    [
      'PENDING',
      'Kontakt zatím není dostupný',
      'Poptávka čeká na vyřízení. Kontakt se zpřístupní po jejím schválení.',
    ],
    [
      'REJECTED',
      'Kontakt není dostupný',
      'Poptávka byla zamítnuta, kontaktní údaje se nezpřístupňují.',
    ],
    [
      'EXPIRED',
      'Kontakt není dostupný',
      'Poptávka vypršela, kontaktní údaje se nezpřístupňují.',
    ],
    ['UNKNOWN', 'Kontakt není dostupný', 'Poptávka není schválená.'],
    [undefined, 'Kontakt není dostupný', 'Poptávka není schválená.'],
  ])(
    '409 se stavem %s (A1) ukáže jen stav poptávky',
    async (status, title, text) => {
      notApproved(status);
      renderApp(contactPath, withoutRetry());

      expect(
        await screen.findByRole('heading', { name: title }),
      ).toBeInTheDocument();
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'Zpět na poptávky' }),
      ).toHaveAttribute('href', '/moje-poptavky');
      expectNoInquiryData();
    },
  );

  it('409 bez těla JSON (A1) ukáže obecný stav neschválené poptávky', async () => {
    server.use(
      http.get(endpoint, () => new HttpResponse('Conflict', { status: 409 })),
    );
    renderApp(contactPath, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Kontakt není dostupný' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Poptávka není schválená.')).toBeInTheDocument();
    expectNoInquiryData();
  });

  it.each([
    [404, { error: 'Inquiry not found', code: 'INQUIRY_NOT_FOUND' }],
    [400, { error: 'Invalid inquiry id', code: 'INVALID_INQUIRY_ID' }],
  ])('%i (A2) ukáže „Poptávka není dostupná“ bez dat', async (status, body) => {
    respondWith(body, status);
    renderApp(contactPath, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Poptávka není dostupná' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Poptávka neexistuje nebo k ní nemáte přístup.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Zpět na poptávky' }),
    ).toHaveAttribute('href', '/moje-poptavky');
    expectNoInquiryData();
  });

  it('403 ukáže nedostatečné oprávnění', async () => {
    respondWith(
      { error: 'Breeder is not verified', code: 'ACCOUNT_NOT_VERIFIED' },
      403,
    );
    renderApp(contactPath, withoutRetry());

    expect(
      await screen.findByRole('heading', { name: 'Nedostatečné oprávnění' }),
    ).toBeInTheDocument();
    expectNoInquiryData();
  });

  it('výpadek (503) nabídne opakování, po kterém se kontakt zobrazí', async () => {
    respondWith(
      { error: 'Contact unavailable', code: 'CONTACT_UNAVAILABLE' },
      503,
    );
    renderApp(contactPath, withoutRetry());

    const retry = await screen.findByRole('button', { name: 'Zkusit znovu' });
    expect(
      screen.getByRole('heading', { name: 'Služba je dočasně nedostupná' }),
    ).toBeInTheDocument();
    expectNoInquiryData();

    respondWith(ownerContact);
    await userEvent.click(retry);

    expect(await screen.findByText('Karel Novák')).toBeInTheDocument();
  });

  it('odpověď s polem navíc (telefon) neprojde schématem a nic nezobrazí', async () => {
    respondWith({
      ...ownerContact,
      counterparty: { ...ownerContact.counterparty, phone: '+420 777 123 456' },
    });
    renderApp(contactPath, withoutRetry());

    expect(
      await screen.findByRole('heading', {
        name: 'Služba je dočasně nedostupná',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/777/)).not.toBeInTheDocument();
    expectNoInquiryData();
  });

  it('kontakt v cache jiného účtu nepoužije a načte ho pod přihlášeným účtem', async () => {
    respondWith({ error: 'Inquiry not found' }, 404);
    const client = withoutRetry();
    client.setQueryData(
      inquiryContactQuery(crypto.randomUUID(), inquiryId).queryKey,
      ownerContact,
    );
    renderApp(contactPath, client);

    expect(
      await screen.findByRole('heading', { name: 'Poptávka není dostupná' }),
    ).toBeInTheDocument();
    expectNoInquiryData();
  });

  it('neověřenému chovateli vysvětlí ověření a na kontakt se neptá', async () => {
    const requests = respondWith(ownerContact);
    server.use(
      http.get('/api/breeder/breeders/me', () =>
        HttpResponse.json(unsubmittedAccount),
      ),
    );
    renderApp(contactPath, withoutRetry());

    expect(
      await screen.findByRole('heading', {
        name: 'Nejdřív ověřte chovatelský účet',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Kontakty uvidíte, až administrátor schválí vaši žádost o ověření chovatele.',
      ),
    ).toBeInTheDocument();
    await settle();
    expect(requests).toHaveLength(0);
    expectNoInquiryData();
  });

  it('během načítání ukáže průběh', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get(endpoint, async () => {
        await gate;
        return HttpResponse.json(ownerContact);
      }),
    );
    renderApp(contactPath, withoutRetry());

    expect(await screen.findByText('Načítám kontakt…')).toBeInTheDocument();
    release();
    await waitFor(() =>
      expect(screen.getByText('Karel Novák')).toBeInTheDocument(),
    );
  });

  it('po návratu na stránku nezobrazí kontakt z cache, dokud nedorazí aktuální', async () => {
    const user = userEvent.setup();
    const detail: SentInquiryDetail = {
      id: inquiryId,
      offerId,
      status: 'APPROVED',
      submittedAt,
      decidedAt,
      expiredReason: null,
      message: 'Hledáme krycího psa.',
      animal: {
        name: 'Rex z Modrého údolí',
        species: 'dog',
        breedId: dogBreed.id,
      },
      offer: {
        id: offerId,
        animalId,
        regionId: 'jihomoravsky',
        validFrom: '2026-11-01T08:00:00.000Z',
        validTo: null,
        status: 'ACTIVE',
      },
    };
    server.use(
      http.get(`/api/animal/inquiries/sent/${inquiryId}`, () =>
        HttpResponse.json(detail),
      ),
    );
    respondWith(ownerContact);
    renderApp(contactPath, withoutRetry());
    expect(await screen.findByText('karel.novak@example.cz')).toBeVisible();

    const updated = heldResponse(() =>
      HttpResponse.json({
        ...ownerContact,
        counterparty: {
          ...ownerContact.counterparty,
          emailAddress: 'karel.novy@example.cz',
        },
      }),
    );
    server.use(http.get(endpoint, updated.handler));
    await user.click(screen.getByRole('link', { name: 'Detail poptávky' }));
    await user.click(
      await screen.findByRole('link', { name: 'Zobrazit kontakt' }),
    );

    expect(await screen.findByText('Načítám kontakt…')).toBeVisible();
    expect(screen.queryByText(/karel\.novak@/)).not.toBeInTheDocument();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Kopírovat e-mail' }),
    ).not.toBeInTheDocument();

    updated.release();
    expect(await screen.findByText('karel.novy@example.cz')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Napsat e-mail' })).toHaveAttribute(
      'href',
      'mailto:karel.novy@example.cz',
    );
  });
});
