import type { Page } from '@playwright/test';
import { expect, test, type SeededBreeder } from './support/fixtures.ts';
import {
  createAnimal,
  createOffer,
  unique,
  withdrawOffer,
} from './support/flows.ts';

/**
 * Nabídky po stories (US-04, US-05, US-06, UC-07). Každý test má vlastní kraj, aby
 * paralelní testy neviděly cizí výsledky. Chovatele připravuje `seedBreeder` přes API;
 * přes UI se dělá jen to, co daný test ověřuje.
 */

const unverifiedHeading = /Nejdřív ověřte chovatelský účet/;

async function mopsId(breeder: SeededBreeder) {
  const response = await breeder.api('GET', '/api/animal/breeds/dog');
  expect(response.status).toBe(200);
  const { breeds } = (await response.json()) as {
    breeds: { id: string; name: string }[];
  };
  return breeds.find((breed) => breed.name === 'Mops')!.id;
}

/** Zvíře a nabídka přes API (příprava dat, ne předmět testu). */
async function seedOffer(
  seller: SeededBreeder,
  options: { name: string; regionId: string; breedId: string },
) {
  const animal = await seller.api('POST', '/api/animal/animals', {
    name: options.name,
    species: 'dog',
    breedId: options.breedId,
    sex: 'female',
  });
  expect(animal.status).toBe(201);
  const { id: animalId } = (await animal.json()) as { id: string };
  const offer = await seller.api('POST', '/api/animal/offers', {
    animalId,
    regionId: options.regionId,
  });
  expect(offer.status).toBe(201);
  const { id: offerId } = (await offer.json()) as { id: string };
  return { animalId, offerId };
}

async function withdrawByApi(seller: SeededBreeder, offerId: string) {
  const response = await seller.api(
    'POST',
    `/api/animal/offers/${offerId}/withdraw`,
  );
  expect(response.status).toBe(200);
}

/**
 * Výsledky v kraji z čerstvého načtení adresy s filtrem. Opakované **Vyhledat** se stejnou
 * adresou nic nenačte (React Query drží výsledek), proto test nespoléhá na tlačítko.
 * Ovládání filtrů v UI ověřuje test US-05.
 */
async function searchRegion(page: Page, regionId: string) {
  const results = page.waitForResponse(
    (response) =>
      response.url().includes('/api/animal/offers?') &&
      response.url().includes(`regionId=${regionId}`) &&
      response.ok(),
  );
  await page.goto(`/nabidky?regionId=${regionId}`);
  await results;
}

test.describe('Nabídky', () => {
  test('archivace stáhne nabídku a obnovení ji nezveřejní', async ({
    seedBreeder,
  }) => {
    const seller = await seedBreeder({ familyName: 'Archivace' });
    const buyer = await seedBreeder({ familyName: 'Zájemce' });
    const name = `Argo ${unique()}`;
    const { animalId, offerId } = await seedOffer(seller, {
      name,
      regionId: 'praha',
      breedId: await mopsId(seller),
    });
    await seller.page.goto(`/zvirata/${animalId}`);
    await seller.page.getByRole('button', { name: 'Archivovat zvíře' }).click();
    await seller.page
      .getByRole('dialog')
      .getByRole('button', { name: 'Archivovat', exact: true })
      .click();
    await expect(seller.page.getByText('Archivované zvíře')).toBeVisible();
    await expect(
      seller.page.getByRole('link', { name: 'Upravit' }),
    ).toHaveCount(0);
    await buyer.page.goto(`/nabidky/${offerId}`);
    await expect(
      buyer.page.getByRole('heading', { name: 'Nabídka již není aktivní' }),
    ).toBeVisible();
    await seller.page.getByRole('button', { name: 'Obnovit zvíře' }).click();
    await seller.page
      .getByRole('dialog')
      .getByRole('button', { name: 'Obnovit', exact: true })
      .click();
    await expect(
      seller.page.getByRole('link', { name: 'Zveřejnit nabídku' }),
    ).toBeVisible();
    await buyer.page.reload();
    await expect(
      buyer.page.getByRole('heading', { name: 'Nabídka již není aktivní' }),
    ).toBeVisible();
  });

  test('US-04 vlastník zveřejní a stáhne nabídku v UI; naplánovanou nikdo nenajde, druhá záložka dostane konflikt', async ({
    seedBreeder,
  }) => {
    const seller = await seedBreeder({ familyName: 'Nabízející' });
    const buyer = await seedBreeder({ familyName: 'Hledající' });
    const name = `Bella ${unique()}`;
    await createAnimal(seller, name);
    const offerId = await createOffer(seller, name, 'zlinsky');

    const card = buyer.page.getByRole('link', {
      name: `Zobrazit nabídku: ${name}`,
    });
    await searchRegion(buyer.page, 'zlinsky');
    await expect(card).toBeVisible();

    await withdrawOffer(seller, name);
    await searchRegion(buyer.page, 'zlinsky');
    await expect(card).toHaveCount(0);
    await buyer.page.goto(`/nabidky/${offerId}`);
    await expect(
      buyer.page.getByRole('heading', { name: 'Nabídka již není aktivní' }),
    ).toBeVisible();
    await seller.page.getByRole('link', { name, exact: true }).click();
    await expect(
      seller.page.getByText('Toto je vaše nabídka. Stav: Stažená.'),
    ).toBeVisible();

    // Validace, naplánovaná nabídka a souběh dvou záložek téhož zvířete.
    const scheduledName = `Dora ${unique()}`;
    const animalId = await createAnimal(seller, scheduledName);
    const primary = seller.page;
    await primary.getByRole('link', { name: 'Zveřejnit nabídku' }).click();
    await expect(primary).toHaveURL(`/moje-nabidky/nova?animalId=${animalId}`);
    await expect(primary.getByRole('combobox', { name: 'Zvíře' })).toHaveValue(
      animalId,
    );
    // Druhá záložka jde přes Moje nabídky → Vytvořit nabídku a zvíře vybere sama.
    const second = await primary.context().newPage();
    await second.goto('/moje-nabidky');
    await second
      .getByRole('link', { name: 'Vytvořit nabídku' })
      .first()
      .click();
    await expect(second).toHaveURL('/moje-nabidky/nova');
    await second
      .getByRole('combobox', { name: 'Zvíře' })
      .selectOption({ label: `${scheduledName} · Pes · Mops` });
    const publish = (tab: Page) =>
      tab.getByRole('button', { name: 'Zveřejnit nabídku' });
    for (const tab of [primary, second])
      await tab.getByRole('combobox', { name: 'Kraj' }).selectOption('zlinsky');
    await primary
      .getByRole('radio', { name: 'Od zadaného data a času' })
      .check();
    await primary.getByLabel('Datum a čas začátku').fill('2099-01-02T10:00');
    await primary.getByLabel('Konec platnosti').fill('2099-01-01T10:00');
    await publish(primary).click();
    await expect(
      primary.getByText(/Konec platnosti musí být po začátku/),
    ).toBeVisible();
    await primary.getByLabel('Konec platnosti').fill('2099-01-03T10:00');
    await publish(primary).click();
    await expect(
      primary
        .getByRole('listitem')
        .filter({ hasText: scheduledName })
        .getByText('Naplánovaná'),
    ).toBeVisible();

    const conflict = second.waitForResponse(
      (response) =>
        response.url().endsWith('/api/animal/offers') &&
        response.request().method() === 'POST',
    );
    await publish(second).click();
    expect((await conflict).status()).toBe(409);
    await expect(
      second.getByRole('heading', { name: 'Zvíře už má zveřejněnou nabídku' }),
    ).toBeVisible();
    await expect(
      second.getByRole('link', { name: 'Zobrazit nabídku' }),
    ).toBeVisible();

    await searchRegion(buyer.page, 'zlinsky');
    await expect(
      buyer.page.getByRole('heading', { name: 'Nenašli jsme žádnou nabídku' }),
    ).toBeVisible();
  });

  test('US-05 vyhledání čtyřmi filtry, návrat z detailu, vymazání filtrů, prázdný výsledek a stránkování', async ({
    seedBreeder,
  }) => {
    const seller = await seedBreeder({ familyName: 'Nabízející' });
    const buyer = await seedBreeder({ familyName: 'Hledající' });
    const unverified = await seedBreeder({
      familyName: 'Neověřená',
      verified: false,
    });
    const breedId = await mopsId(seller);
    const name = `Bella ${unique()}`;
    const { offerId } = await seedOffer(seller, {
      name,
      regionId: 'karlovarsky',
      breedId,
    });

    await unverified.page.goto('/nabidky');
    await expect(
      unverified.page.getByRole('heading', { name: unverifiedHeading }),
    ).toBeVisible();
    expect((await unverified.api('GET', '/api/animal/offers')).status).toBe(
      403,
    );

    const { page } = buyer;
    const card = page.getByRole('link', { name: `Zobrazit nabídku: ${name}` });
    await page
      .getByRole('navigation', { name: 'Hlavní navigace' })
      .getByRole('link', { name: 'Nabídky', exact: true })
      .click();
    await expect(
      page.getByRole('combobox', { name: 'Plemeno' }),
    ).toBeDisabled();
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
    await page.getByRole('link', { name: 'Zpět na nabídky' }).click();
    await expect(page).toHaveURL(`/nabidky${filters}`);
    await expect(page.getByRole('combobox', { name: 'Kraj' })).toHaveValue(
      'karlovarsky',
    );
    await expect(card).toBeVisible();

    await page.getByRole('combobox', { name: 'Pohlaví' }).selectOption('male');
    await page.getByRole('button', { name: 'Vyhledat' }).click();
    await expect(
      page.getByRole('heading', { name: 'Nenašli jsme žádnou nabídku' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Vymazat filtry' }).click();
    await expect(page).toHaveURL('/nabidky');
    await expect(page.getByRole('combobox', { name: 'Kraj' })).toHaveValue('');

    const prefix = `Stránkování ${unique()}`;
    for (let i = 0; i < 21; i += 1)
      await seedOffer(seller, {
        name: `${prefix} ${i}`,
        regionId: 'liberecky',
        breedId,
      });
    await searchRegion(page, 'liberecky');
    const cards = page.getByRole('link', {
      name: new RegExp(`^Zobrazit nabídku: ${prefix}`),
    });
    await expect(cards).toHaveCount(20);
    const more = page.getByRole('button', { name: 'Načíst další' });
    await more.click();
    await expect(cards).toHaveCount(21);
    // Konec seznamu tu neověřujeme: opakovaný běh nad stejným stackem nechá v kraji
    // starší nabídky. Skrytí tlačítka po poslední stránce kryje UC05-FE-1 a UC05-FE-9.
    await expect(
      page.getByRole('link', { name: `Zobrazit nabídku: ${prefix} 0` }),
    ).toBeVisible();
  });

  test('US-06 detail napříč rolemi: cizí, vlastník, neověřený, nepřihlášený a po stažení', async ({
    seedBreeder,
    browser,
    baseURL,
  }) => {
    const seller = await seedBreeder({ familyName: 'Nabízející' });
    const buyer = await seedBreeder({ familyName: 'Prohlížející' });
    const unverified = await seedBreeder({
      familyName: 'Neověřená',
      verified: false,
    });
    const name = `Bella ${unique()}`;
    const { offerId } = await seedOffer(seller, {
      name,
      regionId: 'vysocina',
      breedId: await mopsId(seller),
    });
    const path = `/nabidky/${offerId}`;

    await buyer.page.goto(path);
    await expect(
      buyer.page.getByRole('heading', { level: 1, name }),
    ).toBeVisible();
    await expect(buyer.page.getByText(/Kraj Vysočina/)).toBeVisible();
    await expect(
      buyer.page.getByText('Bez ověřených dokladů').first(),
    ).toBeVisible();
    await expect(
      buyer.page.getByText(
        'Kontaktní údaje ani soubory dokladů nejsou v nabídce dostupné.',
      ),
    ).toBeVisible();
    await expect(
      buyer.page.getByRole('link', { name: 'Odeslat poptávku' }),
    ).toBeVisible();

    await seller.page.goto(path);
    await expect(
      seller.page.getByText('Toto je vaše nabídka. Stav: Aktivní.'),
    ).toBeVisible();
    await expect(
      seller.page.getByRole('link', { name: 'Odeslat poptávku' }),
    ).toHaveCount(0);

    await unverified.page.goto(path);
    await expect(
      unverified.page.getByRole('heading', { name: unverifiedHeading }),
    ).toBeVisible();
    expect(
      (await unverified.api('GET', `/api/animal/offers/${offerId}`)).status,
    ).toBe(403);

    const context = await browser.newContext({ baseURL: baseURL! });
    try {
      const anonymous = await context.newPage();
      await anonymous.goto(path);
      await expect(anonymous).toHaveURL(/\/prihlaseni\?returnTo=/);
      expect(
        (await anonymous.request.get(`/api/animal/offers/${offerId}`)).status(),
      ).toBe(401);
    } finally {
      await context.close();
    }

    await withdrawByApi(seller, offerId);
    await buyer.page.reload();
    await expect(
      buyer.page.getByRole('heading', { name: 'Nabídka již není aktivní' }),
    ).toBeVisible();
    await seller.page.reload();
    await expect(
      seller.page.getByText('Toto je vaše nabídka. Stav: Stažená.'),
    ).toBeVisible();
  });

  test('UC-07 poptávka: odeslání s filtry, blokace opakování, souběh dvou záložek, stažení během psaní a neověřený odesílatel', async ({
    seedBreeder,
  }) => {
    const seller = await seedBreeder({ familyName: 'Nabízející' });
    const buyer = await seedBreeder({ familyName: 'Poptávající' });
    const unverified = await seedBreeder({
      familyName: 'Neověřená',
      verified: false,
    });
    const breedId = await mopsId(seller);
    const name = `Bella ${unique()}`;
    const first = await seedOffer(seller, {
      name,
      regionId: 'pardubicky',
      breedId,
    });
    const { page } = buyer;

    await unverified.page.goto(`/nabidky/${first.offerId}/poptavka`);
    await expect(
      unverified.page.getByRole('heading', { name: unverifiedHeading }),
    ).toBeVisible();

    await searchRegion(page, 'pardubicky');
    const filters = new URL(page.url()).search;
    await page.getByRole('link', { name: `Zobrazit nabídku: ${name}` }).click();
    await page.getByRole('link', { name: 'Odeslat poptávku' }).click();
    await expect(page).toHaveURL(
      `/nabidky/${first.offerId}/poptavka${filters}`,
    );
    await expect(page.getByText('Pes · Mops · Pardubický kraj')).toBeVisible();
    const field = page.getByRole('textbox', { name: /Zpráva/ });
    await field.fill('x'.repeat(1001));
    await expect(field).toHaveValue('x'.repeat(1000));
    const message = `Zajímá mě krytí ${unique()}.`;
    await field.fill(`  ${message}  `);
    await page.getByRole('button', { name: 'Odeslat poptávku' }).click();
    await expect(page.getByText('Poptávka byla odeslána.')).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`/nabidky/${first.offerId}/poptavka/[a-f0-9]{24}\\?`),
    );
    const sentUrl = new URL(page.url());
    expect(sentUrl.search).toBe(filters);
    const inquiryId = sentUrl.pathname.split('/').at(-1)!;
    const inquiry = await buyer.api(
      'GET',
      `/api/animal/offers/${first.offerId}/inquiries/${inquiryId}`,
    );
    expect(inquiry.status).toBe(200);
    expect(
      (
        await seller.api(
          'GET',
          `/api/animal/offers/${first.offerId}/inquiries/${inquiryId}`,
        )
      ).status,
    ).toBe(404);
    await expect(page.getByText('Čeká na vyřízení')).toBeVisible();
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    // Reload: potvrzení se načte z API podle ID v adrese.
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Odeslaná poptávka' }),
    ).toBeVisible();
    await expect(page.getByText('Čeká na vyřízení')).toBeVisible();
    await expect(page.getByText(message, { exact: true })).toBeVisible();

    await page.getByRole('link', { name: 'Zpět na nabídky' }).click();
    await page.getByRole('link', { name: `Zobrazit nabídku: ${name}` }).click();
    await expect(
      page.getByText(
        'Poptávku k této nabídce jste již odeslali. Čeká na vyřízení.',
      ),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Odeslat poptávku' }),
    ).toHaveCount(0);

    // Dvě záložky téhož odesílatele: druhá poptávka dostane 409.
    const twoTabs = await seedOffer(seller, {
      name: `Argo ${unique()}`,
      regionId: 'pardubicky',
      breedId,
    });
    const formPath = `/nabidky/${twoTabs.offerId}/poptavka`;
    const other = await page.context().newPage();
    await page.goto(formPath);
    await other.goto(formPath);
    for (const tab of [page, other])
      await tab
        .getByRole('textbox', { name: /Zpráva/ })
        .fill('Mám zájem o krytí.');
    await page.getByRole('button', { name: 'Odeslat poptávku' }).click();
    await expect(page.getByText('Poptávka byla odeslána.')).toBeVisible();
    const duplicate = other.waitForResponse(
      (response) =>
        response.url().endsWith(`/offers/${twoTabs.offerId}/inquiries`) &&
        response.request().method() === 'POST',
    );
    await other.getByRole('button', { name: 'Odeslat poptávku' }).click();
    expect((await duplicate).status()).toBe(409);
    await expect(
      other.getByRole('heading', { name: 'Poptávka už čeká na vyřízení' }),
    ).toBeVisible();
    await other.close();

    // Vlastník stáhne nabídku, zatímco odesílatel píše zprávu.
    const withdrawn = await seedOffer(seller, {
      name: `Dora ${unique()}`,
      regionId: 'pardubicky',
      breedId,
    });
    await page.goto(`/nabidky/${withdrawn.offerId}/poptavka`);
    await page
      .getByRole('textbox', { name: /Zpráva/ })
      .fill('Mám zájem o krytí.');
    await withdrawByApi(seller, withdrawn.offerId);
    const inactive = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/offers/${withdrawn.offerId}/inquiries`) &&
        response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Odeslat poptávku' }).click();
    expect((await inactive).status()).toBe(409);
    await expect(
      page.getByRole('heading', { name: 'Nabídka již není aktivní' }),
    ).toBeVisible();
  });
});
