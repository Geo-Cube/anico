import type { Page } from '@playwright/test';
import { expect, test, type SeededBreeder } from './support/fixtures.ts';
import { mopsId, seedOffer, unique } from './support/flows.ts';

/**
 * Vyřízení poptávky a kontakt (US-08, UC-09, UC-10). Nabídky a poptávky připravuje API
 * (odeslání v UI kryje UC-07 v `nabidky.spec.ts`), rozhodnutí a kontakt jdou přes UI.
 */

const contactApi = (inquiryId: string) =>
  `/api/animal/inquiries/${inquiryId}/contact`;

async function sendInquiry(
  sender: SeededBreeder,
  offerId: string,
  message: string,
) {
  const response = await sender.api(
    'POST',
    `/api/animal/offers/${offerId}/inquiries`,
    { message },
  );
  expect(response.status).toBe(201);
  const { id } = (await response.json()) as { id: string };
  return id;
}

/** Účastník neschválené poptávky: API vrátí jen stav, stránka žádné kontaktní údaje. */
async function expectNoContact(
  breeder: SeededBreeder,
  inquiryId: string,
  status: 'PENDING' | 'REJECTED',
) {
  const response = await breeder.api('GET', contactApi(inquiryId));
  expect(response.status).toBe(409);
  const body: unknown = await response.json();
  expect(body).toHaveProperty('status', status);
  expect(body).not.toHaveProperty('counterparty');
  await breeder.page.goto(`/moje-poptavky/${inquiryId}/kontakt`);
  await expect(
    breeder.page.getByRole('heading', {
      name:
        status === 'PENDING'
          ? 'Kontakt zatím není dostupný'
          : 'Kontakt není dostupný',
    }),
  ).toBeVisible();
  await expect(
    breeder.page.getByRole('link', { name: 'Napsat e-mail' }),
  ).toHaveCount(0);
}

/** Z otevřeného detailu schválené poptávky na kontakt; musí patřit protistraně. */
async function expectCounterpartyContact(
  reader: SeededBreeder,
  counterparty: SeededBreeder,
  inquiryId: string,
  role: 'OFFER_OWNER' | 'REQUESTER',
) {
  const { page } = reader;
  await page.getByRole('link', { name: 'Zobrazit kontakt' }).click();
  await expect(page).toHaveURL(`/moje-poptavky/${inquiryId}/kontakt`);
  await expect(
    page.getByRole('heading', {
      name:
        role === 'OFFER_OWNER'
          ? 'Kontaktní údaje majitele nabídky'
          : 'Kontaktní údaje zájemce',
    }),
  ).toBeVisible();
  const shown = page.getByRole('definition');
  await expect(shown).toHaveText([
    counterparty.fullName,
    counterparty.email,
    counterparty.stationName,
  ]);
  await expect(
    page.getByRole('link', { name: 'Napsat e-mail' }),
  ).toHaveAttribute('href', `mailto:${counterparty.email}`);

  const response = await reader.api('GET', contactApi(inquiryId));
  expect(response.status).toBe(200);
  const [firstName, ...lastName] = counterparty.fullName.split(' ');
  // `toHaveProperty` porovnává hodnotu celou: žádné další údaje protistrany.
  expect(await response.json()).toHaveProperty('counterparty', {
    role,
    firstName,
    lastName: lastName.join(' '),
    emailAddress: counterparty.email,
    breedingStationName: counterparty.stationName,
  });
}

/** Moje poptávky → záložka → detail poptávky na zvíře `animalName`. */
async function openInquiry(
  page: Page,
  tab: 'Přijaté' | 'Odeslané',
  animalName: string,
) {
  await page
    .getByRole('navigation', { name: 'Hlavní navigace' })
    .getByRole('link', { name: 'Moje poptávky' })
    .click();
  await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
  await page
    .getByRole('row')
    .filter({ hasText: animalName })
    .getByRole('link', { name: 'Zobrazit' })
    .click();
  await expect(
    page.getByRole('heading', { name: `Poptávka na nabídku ${animalName}` }),
  ).toBeVisible();
}

test.describe('Poptávky', () => {
  test('US-08 až UC-10 vlastník jednu poptávku schválí se souhlasem a druhou zamítne; kontakt protistrany vidí jen účastníci schválené', async ({
    seedBreeder,
  }) => {
    const owner = await seedBreeder({ familyName: 'Vlastník' });
    const requester = await seedBreeder({ familyName: 'Zájemce' });
    const outsider = await seedBreeder({ familyName: 'Nezúčastněný' });
    const breedId = await mopsId(owner);
    const approvedName = `Bella ${unique()}`;
    const rejectedName = `Dora ${unique()}`;
    const approvedOffer = await seedOffer(owner, {
      name: approvedName,
      regionId: 'jihocesky',
      breedId,
    });
    const rejectedOffer = await seedOffer(owner, {
      name: rejectedName,
      regionId: 'jihocesky',
      breedId,
    });
    const message = `Zajímá mě krytí ${unique()}.`;
    const approvedId = await sendInquiry(
      requester,
      approvedOffer.offerId,
      message,
    );
    const rejectedId = await sendInquiry(
      requester,
      rejectedOffer.offerId,
      'Mám zájem o krytí.',
    );

    await expectNoContact(owner, approvedId, 'PENDING');
    await expectNoContact(requester, approvedId, 'PENDING');

    // Vlastník otevře přijatou poptávku; bez souhlasu ji neschválí UI ani API.
    await openInquiry(owner.page, 'Přijaté', approvedName);
    await expect(owner.page).toHaveURL(`/moje-poptavky/prijate/${approvedId}`);
    await expect(owner.page.getByText(message, { exact: true })).toBeVisible();
    await expect(owner.page.getByText('Čeká na vyřízení')).toBeVisible();
    await expect(
      owner.page.getByRole('link', { name: 'Zobrazit kontakt' }),
    ).toHaveCount(0);

    const decisionPath = `/api/animal/offers/${approvedOffer.offerId}/inquiries/${approvedId}/decision`;
    const decisions: string[] = [];
    owner.page.on('request', (request) => {
      if (request.method() === 'PATCH') decisions.push(request.url());
    });
    await owner.page.getByRole('button', { name: 'Schválit poptávku' }).click();
    const approval = owner.page.getByRole('dialog', {
      name: 'Schválit poptávku?',
    });
    const confirm = approval.getByRole('button', { name: 'Schválit poptávku' });
    await confirm.click();
    await expect(
      approval.getByText(
        /Souhlas se zpřístupněním kontaktních údajů je povinný/,
      ),
    ).toBeVisible();
    expect(decisions).toEqual([]);
    expect(
      (await owner.api('PATCH', decisionPath, { decision: 'APPROVED' })).status,
    ).toBe(400);
    expect((await requester.api('GET', contactApi(approvedId))).status).toBe(
      409,
    );

    await approval
      .getByRole('checkbox', { name: /Souhlasím se zpřístupněním/ })
      .click();
    await confirm.click();
    await expect(approval).toBeHidden();
    await expect(
      owner.page.getByText(
        'Poptávka byla schválena. Kontaktní údaje jsou nyní dostupné oběma stranám.',
      ),
    ).toBeVisible();
    await expect(
      owner.page.getByText('Schválená', { exact: true }),
    ).toBeVisible();
    await expectCounterpartyContact(owner, requester, approvedId, 'REQUESTER');

    await openInquiry(requester.page, 'Odeslané', approvedName);
    await expect(
      requester.page.getByText('Schválená', { exact: true }),
    ).toBeVisible();
    await expectCounterpartyContact(
      requester,
      owner,
      approvedId,
      'OFFER_OWNER',
    );

    // Druhá poptávka týchž chovatelů: schválení první ji neovlivní, zamítnutí kontakt neotevře.
    await openInquiry(owner.page, 'Přijaté', rejectedName);
    await owner.page
      .getByRole('button', { name: 'Zamítnout', exact: true })
      .click();
    await owner.page
      .getByRole('dialog', { name: 'Zamítnout poptávku?' })
      .getByRole('button', { name: 'Zamítnout poptávku' })
      .click();
    await expect(
      owner.page.getByText(
        'Poptávka byla zamítnuta. Kontaktní údaje zůstávají skryté.',
      ),
    ).toBeVisible();
    await expect(
      owner.page.getByRole('link', { name: 'Zobrazit kontakt' }),
    ).toHaveCount(0);
    await expectNoContact(owner, rejectedId, 'REJECTED');
    await expectNoContact(requester, rejectedId, 'REJECTED');

    // Třetí ověřený chovatel: 404 bez rozlišení stavu poptávky.
    for (const inquiryId of [approvedId, rejectedId])
      expect((await outsider.api('GET', contactApi(inquiryId))).status).toBe(
        404,
      );
    await outsider.page.goto(`/moje-poptavky/${approvedId}/kontakt`);
    await expect(
      outsider.page.getByRole('heading', { name: 'Poptávka není dostupná' }),
    ).toBeVisible();
  });
});
