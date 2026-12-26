import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, type SeededBreeder } from './fixtures.ts';
import { pdfFile } from './files.ts';

/** Krátký náhodný suffix – data testů se nepřekrývají ani při paralelním běhu. */
export const unique = () => randomUUID().slice(0, 8);

export interface Breeder {
  page: Page;
  fullName: string;
}

/**
 * Administrátor/vlastník založí na `/testovaci-ucty` testovací účet chovatele
 * a přepne se do něj. Stránka `actor` pak patří chovateli.
 */
export async function createTestBreeder(
  actor: Page,
  familyName: string,
): Promise<Breeder> {
  const fullName = `Jana ${familyName} ${unique()}`;
  const [givenName, ...rest] = fullName.split(' ');
  await actor.goto('/testovaci-ucty');
  // Viditelný popisek obsahuje aria-hidden „*“; přístupné jméno je čisté.
  await actor
    .getByRole('textbox', { name: 'Jméno', exact: true })
    .fill(givenName!);
  await actor
    .getByRole('textbox', { name: 'Příjmení', exact: true })
    .fill(rest.join(' '));
  await actor.getByRole('button', { name: 'Založit účet' }).click();
  await expect(
    actor.getByText(`Testovací účet ${fullName} je založený.`),
  ).toBeVisible();
  await actor.getByRole('button', { name: `Přepnout na ${fullName}` }).click();
  await expect(
    actor.getByRole('heading', { name: `Vítejte, ${fullName}` }),
  ).toBeVisible();
  await expect(
    actor.getByRole('region', { name: 'Testovací účet' }),
  ).toContainText(fullName);
  return { page: actor, fullName };
}

/** Chovatel podá žádost o ověření s certifikátem (PDF) z přehledu. */
export async function submitVerificationRequest(breeder: Breeder) {
  const { page } = breeder;
  // Navigace v aplikaci, ne `page.goto`: každé načtení stránky stojí požadavek
  // na limitovanou auth-service (120/min na IP, e2e/README.md).
  await page
    .getByRole('navigation', { name: 'Hlavní navigace' })
    .getByRole('link', { name: 'Přehled' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Zatím neověřený' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Podat žádost o ověření' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Žádost o ověření' }),
  ).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Název chovatelské stanice' })
    .fill(`Stanice ${breeder.fullName}`);
  await page
    .getByRole('textbox', { name: 'Číslo chovatelské stanice' })
    .fill(`CZ-${unique()}`);
  await page
    .getByLabel('Osvědčení chovatelské stanice')
    .setInputFiles(pdfFile('osvedceni.pdf', 'Osvedceni chovatelske stanice'));
  await page.getByRole('button', { name: 'Odeslat žádost' }).click();
  await expect(
    page.getByRole('heading', { name: 'Žádost byla odeslána' }),
  ).toBeVisible();
}

export type RequestDecision =
  | { decision: 'approve' }
  | { decision: 'return'; reason: string }
  | { decision: 'reject'; reason: string };

/** Administrátor rozhodne čekající žádost konkrétního chovatele. */
export async function decideVerificationRequest(
  admin: Page,
  breederName: string,
  outcome: RequestDecision,
) {
  await admin.goto('/administrace/chovatele/zadosti');
  await expect(
    admin.getByRole('heading', { level: 1, name: 'Žádosti chovatelů' }),
  ).toBeVisible();
  await admin
    .getByRole('link', { name: `Posoudit žádost: ${breederName}` })
    .click();
  await expect(
    admin.getByRole('heading', { name: 'Posoudit žádost chovatele' }),
  ).toBeVisible();
  const dialogs = {
    approve: ['Schválit ověření', 'Potvrdit schválení'],
    return: ['Vrátit k doplnění', 'Potvrdit vrácení'],
    reject: ['Zamítnout', 'Potvrdit zamítnutí'],
  } as const;
  const [open, confirm] = dialogs[outcome.decision];
  await admin.getByRole('button', { name: open, exact: true }).click();
  const dialog = admin.getByRole('dialog');
  await expect(dialog).toBeVisible();
  if (outcome.decision !== 'approve')
    await dialog.getByRole('textbox').fill(outcome.reason);
  await dialog.getByRole('button', { name: confirm }).click();
  const saved = {
    approve: 'Ověření účtu bylo schváleno.',
    return: 'Žádost byla vrácena chovateli k doplnění.',
    reject: 'Ověření účtu bylo zamítnuto.',
  } as const;
  await expect(admin.getByText(saved[outcome.decision])).toBeVisible();
}

/**
 * Čeká, než animal-service přijme `breeder.verified` z NATS do své projekce.
 * Polluje se API přes gateway (forwardAuth, bez reloadu stránky).
 */
export async function waitForAnimalAccess(breeder: Breeder) {
  await expect
    .poll(
      async () =>
        (await breeder.page.request.get('/api/animal/animals')).status(),
      { message: 'animal-service má přijmout breeder.verified přes NATS' },
    )
    .toBe(200);
}

export async function mopsId(breeder: SeededBreeder) {
  const response = await breeder.api('GET', '/api/animal/breeds/dog');
  expect(response.status).toBe(200);
  const { breeds } = (await response.json()) as {
    breeds: { id: string; name: string }[];
  };
  return breeds.find((breed) => breed.name === 'Mops')!.id;
}

/** Zvíře a nabídka přes API (příprava dat, ne předmět testu). */
export async function seedOffer(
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

/** Vybere položku z otevřeného seznamu zobrazeného po kliknutí na výběr. */
export async function chooseOption(
  page: Page,
  field: string,
  option: string | RegExp,
) {
  await page.getByRole('combobox', { name: field, exact: true }).click();
  const list = page.getByRole('listbox');
  await list
    .getByRole('option', { name: option, exact: typeof option === 'string' })
    .click();
  await expect(list).toBeHidden();
}

/** Napíše ISO datum (a případně čas) po segmentech v pořadí českého pole. */
export async function typeDate(page: Page, field: string, value: string) {
  const [date, time] = value.split('T');
  const [year, month, day] = date!.split('-');
  const digits = [day, month, year, ...(time ? time.split(':') : [])].join('');
  const segments = page
    .getByRole('group', { name: field, exact: true })
    .getByRole('spinbutton');
  await expect(segments).toHaveCount(time ? 5 : 3);
  for (const segment of await segments.all()) {
    await segment.click();
    for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  }
  await segments.first().pressSequentially(digits);
}

/** Ověřený chovatel založí zvíře; vrací jeho ID z URL detailu. */
export async function createAnimal(breeder: Breeder, name: string) {
  const { page } = breeder;
  await page.goto('/zvirata');
  // Odkaz je v záhlaví stránky a u prázdného seznamu ještě jednou.
  await page.getByRole('link', { name: 'Přidat zvíře' }).first().click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Přidat zvíře' }),
  ).toBeVisible();
  await page.getByRole('textbox', { name: 'Jméno', exact: true }).fill(name);
  await chooseOption(page, 'Plemeno', 'Mops');
  // Radio je vizuálně skryté (sr-only); uživatel kliká na jeho popisek.
  await page.getByText('Samice', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Samice' })).toBeChecked();
  await page.getByRole('button', { name: 'Pokračovat na fotografie' }).click();
  await page.getByRole('button', { name: 'Uložit zvíře' }).click();
  await expect(page.getByText(`Zvíře ${name} bylo přidáno.`)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  const id = /\/zvirata\/([^/]+)$/.exec(new URL(page.url()).pathname)?.[1];
  expect(id).toBeTruthy();
  return id!;
}

/**
 * US-04 ve frontendu: z detailu právě založeného zvířete (`createAnimal`) vlastník
 * zveřejní nabídku ihned a bez konce; vrací její ID z odkazu v Mých nabídkách.
 */
export async function createOffer(
  breeder: Breeder,
  animalName: string,
  regionName: string,
) {
  const { page } = breeder;
  await page.getByRole('link', { name: 'Zveřejnit nabídku' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Zveřejnit nabídku' }),
  ).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Ihned' })).toBeChecked();
  await chooseOption(page, 'Kraj', regionName);
  await page.getByRole('textbox', { name: 'Zpráva' }).fill('Nabízím krytí.');
  await page.getByRole('button', { name: 'Zveřejnit nabídku' }).click();
  await expect(
    page.getByText(`Nabídka zvířete ${animalName} byla zveřejněna.`),
  ).toBeVisible();
  await expect(page).toHaveURL('/moje-nabidky');
  const item = page.getByRole('listitem').filter({ hasText: animalName });
  await expect(item.getByText('Aktivní')).toBeVisible();
  const href = await item
    .getByRole('link', { name: animalName })
    .getAttribute('href');
  const id = /^\/nabidky\/([a-f0-9]{24})$/.exec(href ?? '')?.[1];
  expect(id).toBeTruthy();
  return id!;
}

/** US-04 ve frontendu: vlastník stáhne nabídku z Mých nabídek (navigací, bez reloadu). */
export async function withdrawOffer(breeder: Breeder, animalName: string) {
  const { page } = breeder;
  await page
    .getByRole('navigation', { name: 'Hlavní navigace' })
    .getByRole('link', { name: 'Moje nabídky' })
    .click();
  const item = page.getByRole('listitem').filter({ hasText: animalName });
  await item.getByRole('button', { name: 'Stáhnout nabídku' }).click();
  const dialog = page.getByRole('dialog', {
    name: `Stáhnout nabídku zvířete ${animalName}?`,
  });
  await dialog.getByRole('button', { name: 'Stáhnout nabídku' }).click();
  await expect(
    page.getByText(`Nabídka zvířete ${animalName} byla stažena.`),
  ).toBeVisible();
  await expect(item.getByText('Stažená')).toBeVisible();
  await expect(
    item.getByRole('button', { name: 'Stáhnout nabídku' }),
  ).toHaveCount(0);
}
