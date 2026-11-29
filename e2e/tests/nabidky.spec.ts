import { expect, test } from './support/fixtures.ts';
import {
  createAnimal,
  createOffer,
  createTestBreeder,
  unique,
  verifiedBreeder,
  withdrawOffer,
} from './support/flows.ts';

test.describe('US-06 Detail nabídky napříč rolemi', () => {
  test('cizí chovatel najde nabídku, vidí detail bez kontaktů a vrátí se na výsledky se stejnými filtry; vlastník vidí i staženou', async ({
    signIn,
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
      'Hledající',
    );
    const name = `Bella ${unique()}`;
    // Karlovarský kraj jiné E2E testy nepoužívají, výsledky jsou proto jen tohoto testu.
    const offerId = await createOffer(
      seller,
      await createAnimal(seller, name),
      'karlovarsky',
    );
    const { page } = buyer;

    await page.goto('/nabidky');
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

    await page.getByRole('link', { name: `Zobrazit nabídku: ${name}` }).click();
    await expect(page).toHaveURL(`/nabidky/${offerId}${filters}`);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByText(/Karlovarský kraj/)).toBeVisible();
    await expect(page.getByText('Bez ověřených dokladů').first()).toBeVisible();
    await expect(
      page.getByText(
        'Kontaktní údaje ani soubory dokladů nejsou v nabídce dostupné.',
      ),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Odeslat poptávku' }),
    ).toBeVisible();

    await page.getByRole('link', { name: 'Zpět na nabídky' }).click();
    await expect(page).toHaveURL(`/nabidky${filters}`);
    await expect(page.getByRole('combobox', { name: 'Kraj' })).toHaveValue(
      'karlovarsky',
    );
    await expect(
      page.getByRole('link', { name: `Zobrazit nabídku: ${name}` }),
    ).toBeVisible();

    // Stažená nabídka: cizí chovatel ji nevidí (404), vlastník ano se stavem.
    await withdrawOffer(seller, offerId);
    await page.goto(`/nabidky/${offerId}`);
    await expect(
      page.getByRole('heading', { name: 'Nabídka není dostupná' }),
    ).toBeVisible();
    await page.goto(`/nabidky${filters}`);
    await expect(
      page.getByRole('heading', { name: 'Nenašli jsme žádnou nabídku' }),
    ).toBeVisible();

    await seller.page.goto(`/nabidky/${offerId}`);
    await expect(
      seller.page.getByText('Toto je vaše nabídka. Stav: Stažená.'),
    ).toBeVisible();
    await expect(
      seller.page.getByRole('link', { name: 'Odeslat poptávku' }),
    ).toHaveCount(0);
  });

  test('neověřený chovatel detail nevidí a nepřihlášený musí na přihlášení', async ({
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
    const offerId = await createOffer(
      seller,
      await createAnimal(seller, `Mia ${unique()}`),
    );

    const { page } = await createTestBreeder(
      await signIn('owner'),
      'Neověřený',
    );
    await page.goto(`/nabidky/${offerId}`);
    await expect(
      page.getByRole('heading', { name: 'Nejdřív ověřte chovatelský účet' }),
    ).toBeVisible();
    expect(
      (await page.request.get(`/api/animal/offers/${offerId}`)).status(),
    ).toBe(403);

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
  });
});
