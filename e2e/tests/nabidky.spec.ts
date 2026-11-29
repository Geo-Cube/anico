import { expect, test } from './support/fixtures.ts';
import {
  createAnimal,
  createOffer,
  unique,
  verifiedBreeder,
  withdrawOffer,
} from './support/flows.ts';

/**
 * Jeden průchod nabídek napříč rolemi (US-04, US-05, US-06, UC-07). Auth má limit
 * 120 požadavků/min na IP (e2e/README.md), proto jeden prodávající a jeden
 * kupující pro všechny kroky a navigace v aplikaci místo `page.goto`.
 */
test.describe('Nabídky: zveřejnění, vyhledání, detail, poptávka a stažení', () => {
  test('vlastník zveřejní nabídku, cizí chovatel ji najde, vrátí se se stejnými filtry a pošle poptávku; po stažení ji nevidí; vlastník a nepřihlášený mají svá omezení', async ({
    signIn,
    browser,
    baseURL,
  }) => {
    const admin = await signIn('admin');
    const seller = await verifiedBreeder(
      await signIn('owner'),
      admin,
      'Nabízející',
    );
    const buyer = await verifiedBreeder(
      await signIn('owner'),
      admin,
      'Poptávající',
    );
    const name = `Bella ${unique()}`;
    // Karlovarský kraj jiné E2E testy nepoužívají, výsledky jsou proto jen tohoto testu.
    await createAnimal(seller, name);
    const offerId = await createOffer(seller, name, 'karlovarsky');
    const { page } = buyer;
    const card = page.getByRole('link', { name: `Zobrazit nabídku: ${name}` });

    await page
      .getByRole('navigation', { name: 'Hlavní navigace' })
      .getByRole('link', { name: 'Nabídky', exact: true })
      .click();
    await page.getByRole('combobox', { name: 'Druh' }).selectOption('dog');
    await page
      .getByRole('combobox', { name: 'Plemeno' })
      .selectOption({ label: 'Mops' });
    await page
      .getByRole('combobox', { name: 'Kraj' })
      .selectOption('karlovarsky');
    await page
      .getByRole('combobox', { name: 'Pohlaví' })
      .selectOption('female');
    await page.getByRole('button', { name: 'Vyhledat' }).click();
    await expect(page).toHaveURL(/\/nabidky\?.*regionId=karlovarsky/);
    const filters = new URL(page.url()).search;

    await card.click();
    await expect(page).toHaveURL(`/nabidky/${offerId}${filters}`);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByText(/Karlovarský kraj/)).toBeVisible();
    await expect(page.getByText('Bez ověřených dokladů').first()).toBeVisible();
    await expect(
      page.getByText(
        'Kontaktní údaje ani soubory dokladů nejsou v nabídce dostupné.',
      ),
    ).toBeVisible();

    await page.getByRole('link', { name: 'Zpět na nabídky' }).click();
    await expect(page).toHaveURL(`/nabidky${filters}`);
    await expect(page.getByRole('combobox', { name: 'Kraj' })).toHaveValue(
      'karlovarsky',
    );

    // UC-07: poptávka z detailu; filtry zůstávají v adrese.
    await card.click();
    await page.getByRole('link', { name: 'Odeslat poptávku' }).click();
    await expect(page).toHaveURL(`/nabidky/${offerId}/poptavka${filters}`);
    await expect(page.getByText('Pes · Mops · Karlovarský kraj')).toBeVisible();
    const message = `Zajímá mě krytí ${unique()}.`;
    await page.getByRole('textbox', { name: /Zpráva/ }).fill(`  ${message}  `);
    await page.getByRole('button', { name: 'Odeslat poptávku' }).click();
    await expect(page.getByText('Poptávka byla odeslána.')).toBeVisible();
    await expect(page).toHaveURL(
      `/nabidky/${offerId}/poptavka/odeslano${filters}`,
    );
    await expect(page.getByText('Čeká na vyřízení')).toBeVisible();
    await expect(page.getByText(message, { exact: true })).toBeVisible();

    // Detail i formulář teď berou stav ze serveru: druhá poptávka nejde.
    await page.getByRole('link', { name: 'Zpět na nabídky' }).click();
    await card.click();
    await expect(
      page.getByText(
        'Poptávku k této nabídce jste již odeslali. Čeká na vyřízení.',
      ),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Odeslat poptávku' }),
    ).toHaveCount(0);
    await page.goto(`/nabidky/${offerId}/poptavka`);
    await expect(
      page.getByRole('heading', { name: 'Poptávka už čeká na vyřízení' }),
    ).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);

    // Vlastník svou nabídku nepoptává.
    await seller.page.goto(`/nabidky/${offerId}`);
    await expect(
      seller.page.getByText('Toto je vaše nabídka. Stav: Aktivní.'),
    ).toBeVisible();
    await expect(
      seller.page.getByRole('link', { name: 'Odeslat poptávku' }),
    ).toHaveCount(0);

    // Nepřihlášený návštěvník detail neuvidí. Neověřeného chovatele kryjí frontendové
    // a integrační testy: další testovací účet by sadu dostal přes limit auth.
    const context = await browser.newContext({ baseURL: baseURL! });
    try {
      const anonymous = await context.newPage();
      await anonymous.goto(`/nabidky/${offerId}`);
      await expect(anonymous).toHaveURL(/\/prihlaseni\?returnTo=/);
      expect(
        (await anonymous.request.get(`/api/animal/offers/${offerId}`)).status(),
      ).toBe(401);
    } finally {
      await context.close();
    }

    // Stažená nabídka: cizí chovatel ji nevidí (404), vlastník ano se stavem.
    await withdrawOffer(seller, name);
    await page.goto(`/nabidky/${offerId}`);
    await expect(
      page.getByRole('heading', { name: 'Nabídka není dostupná' }),
    ).toBeVisible();
    // US-05: stažená nabídka ve výsledcích vyhledávání chybí.
    await page.getByRole('link', { name: 'Zpět na nabídky' }).click();
    await page
      .getByRole('combobox', { name: 'Kraj' })
      .selectOption('karlovarsky');
    const results = page.waitForResponse(
      (response) =>
        response.url().includes('/api/animal/offers?') &&
        response.url().includes('regionId=karlovarsky') &&
        response.ok(),
    );
    await page.getByRole('button', { name: 'Vyhledat' }).click();
    await results;
    await expect(card).toHaveCount(0);
    await seller.page.getByRole('link', { name, exact: true }).click();
    await expect(seller.page).toHaveURL(`/nabidky/${offerId}`);
    await expect(
      seller.page.getByText('Toto je vaše nabídka. Stav: Stažená.'),
    ).toBeVisible();
  });
});
