import { expect, test } from './support/fixtures.ts';
import {
  createAnimal,
  decideVerificationRequest,
  submitVerificationRequest,
  typeDate,
  unique,
  waitForAnimalAccess,
} from './support/flows.ts';

test.describe('UC-02 Zvířata', () => {
  test('správa zvířat se odemkne až po doručení ověření a chovatel založí zvíře', async ({
    signIn,
    seedBreeder,
  }) => {
    const breeder = await seedBreeder({
      familyName: 'Zvířecí',
      verified: false,
    });
    const admin = await signIn('admin');
    const { page } = breeder;

    await page.getByRole('link', { name: 'Moje zvířata' }).click();
    await expect(
      page.getByRole('heading', { name: 'Nejdřív ověřte chovatelský účet' }),
    ).toBeVisible();
    // Před ověřením odmítá i animal-service (vlastní projekce, ne UI).
    expect((await page.request.get('/api/animal/animals')).status()).toBe(403);

    await submitVerificationRequest(breeder);
    await decideVerificationRequest(admin, breeder.fullName, {
      decision: 'approve',
    });
    // Projekci animal-service plní jen událost breeder.verified z JetStreamu.
    await waitForAnimalAccess(breeder);

    await page.goto('/zvirata');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Moje zvířata' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Zatím nemáte žádná zvířata' }),
    ).toBeVisible();

    const name = `Bella ${unique()}`;
    const animalId = await createAnimal(breeder, name);
    await expect(page.getByText('Pes / Samice')).toBeVisible();
    await expect(page.getByText('Mops').first()).toBeVisible();

    await page.getByRole('link', { name: 'Moje zvířata' }).first().click();
    await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
    await page.getByRole('link', { name: `Zobrazit detail: ${name}` }).click();
    await expect(page).toHaveURL(`/zvirata/${animalId}`);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  });
});

test.describe('Kalendář na úzkém telefonu', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });

  test('zobrazí celý týden a dovolí vybrat neděli', async ({ seedBreeder }) => {
    const { page } = await seedBreeder({ familyName: 'Kalendář' });
    await page.goto('/zvirata/nove');
    await typeDate(page, 'Datum narození', '2024-02-15');

    const field = page.getByRole('group', { name: 'Datum narození' });
    await field.getByRole('button', { name: 'Otevřít kalendář' }).tap();
    const calendar = page.getByRole('dialog', { name: 'Kalendář' });
    const grid = calendar.getByRole('grid');
    await expect(grid).toBeVisible();

    const bounds = (await grid.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
    await grid.getByRole('button', { name: /18\. února 2024/ }).tap();

    await expect(calendar).toBeHidden();
    await expect(field.getByRole('spinbutton').first()).toHaveText('18');
  });
});
