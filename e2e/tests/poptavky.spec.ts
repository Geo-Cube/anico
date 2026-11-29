import { expect, test } from './support/fixtures.ts';
import {
  createAnimal,
  unique,
  verifiedBreeder,
  type Breeder,
} from './support/flows.ts';

/** Nabídku zatím nejde vytvořit ve frontendu (US-04), proto přímo přes API za gateway. */
async function createOffer(breeder: Breeder, animalId: string) {
  const { page } = breeder;
  const session = await (await page.request.get('/api/auth/session')).json();
  const response = await page.request.post('/api/animal/offers', {
    headers: {
      'X-CSRF-Token': session.csrfToken,
      Origin: new URL(page.url()).origin,
    },
    data: { animalId, regionId: 'praha', message: 'Nabízím krytí.' },
  });
  expect(response.status()).toBe(201);
  const offer: unknown = await response.json();
  expect(offer).toMatchObject({ id: expect.any(String) });
  const { id } = offer as { id: string }; // ověřeno o řádek výš
  return id;
}

test.describe('UC-07 Odeslání poptávky', () => {
  test('ověřený chovatel pošle poptávku k cizí nabídce a podruhé už nemůže', async ({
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
      'Poptávající',
    );
    const name = `Rex ${unique()}`;
    const offerId = await createOffer(seller, await createAnimal(seller, name));
    const { page } = buyer;

    await page.goto(`/nabidky/${offerId}`);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await page.getByRole('link', { name: 'Odeslat poptávku' }).click();
    await expect(page).toHaveURL(`/nabidky/${offerId}/poptavka`);
    await expect(
      page.getByText('Pes · Mops · Hlavní město Praha'),
    ).toBeVisible();

    const message = `Zajímá mě krytí ${unique()}.`;
    await page.getByRole('textbox', { name: /Zpráva/ }).fill(`  ${message}  `);
    await page.getByRole('button', { name: 'Odeslat poptávku' }).click();

    await expect(page.getByText('Poptávka byla odeslána.')).toBeVisible();
    await expect(page).toHaveURL(`/nabidky/${offerId}/poptavka/odeslano`);
    await expect(page.getByText(name)).toBeVisible();
    await expect(page.getByText('Čeká na vyřízení')).toBeVisible();
    await expect(page.getByText(message, { exact: true })).toBeVisible();

    // Detail i formulář teď berou stav ze serveru: druhá poptávka nejde.
    await page.goto(`/nabidky/${offerId}`);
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

    // Vlastník vlastní nabídku nepoptává.
    await seller.page.goto(`/nabidky/${offerId}`);
    await expect(
      seller.page.getByText('Toto je vaše nabídka. Stav: Aktivní.'),
    ).toBeVisible();
    await expect(
      seller.page.getByRole('link', { name: 'Odeslat poptávku' }),
    ).toHaveCount(0);
  });
});
