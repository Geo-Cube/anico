import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { animalBreeds } from '@anico/shared-schemas';
import { offerPhotoUrl, saveAnimal } from '@/features/animals/api';
import { inquiryOutcome, submitInquiry } from '@/features/inquiries/api';
import {
  createOffer,
  createOfferOutcome,
  isOfferNotActive,
  listOffers,
  myOffersQuery,
  offerQuery,
  withdrawErrorText,
  withdrawOffer,
} from '@/features/offers/api';
import { currentSession, run } from '../support/frontend.js';
import {
  startStack,
  type SignedInBrowser,
  type Stack,
} from '../support/stack.js';

let stack: Stack;
let owner: SignedInBrowser;
let buyer: SignedInBrowser;
const breedId = animalBreeds('dog')[0]!.id;
const dog = { species: 'dog', breedId, sex: 'female' } as const;

beforeAll(async () => {
  stack = await startStack();
  vi.stubGlobal('fetch', stack.fetch);
  owner = await stack.login('majitelka-nabidky');
  buyer = await stack.login('zajemce-o-nabidku');
  const now = new Date().toISOString();
  for (const browser of [owner, buyer]) {
    await stack.animal.verification.project({
      eventId: randomUUID(),
      type: 'breeder.verified',
      schemaVersion: 1,
      producer: 'breeder-service',
      occurredAt: now,
      data: { breederId: browser.userId, verifiedAt: now },
    });
  }
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await stack?.close();
});

async function use(browser: SignedInBrowser) {
  stack.use(browser);
  return (await currentSession()).csrfToken;
}

it('UC04/06/07: klient přečte publikovanou nabídku, fotografii, poptávku a konflikty', async () => {
  const csrf = await use(owner);
  const png = await sharp({
    create: { width: 64, height: 48, channels: 3, background: '#3f8c5b' },
  })
    .png()
    .toBuffer();
  const animal = await saveAnimal(
    { ...dog, name: 'Luna' },
    [new File([new Uint8Array(png)], 'luna.png', { type: 'image/png' })],
    csrf,
  );
  const input = { animalId: animal.id, regionId: 'praha' } as const;
  const offer = await createOffer(input, csrf);
  const conflict = await createOffer(input, csrf).catch(
    (error: unknown) => error,
  );
  expect(createOfferOutcome(conflict)).toEqual({
    kind: 'conflict',
    offerId: offer.id,
    status: 'ACTIVE',
  });
  expect((await run(myOffersQuery)).items).toEqual([
    expect.objectContaining({
      id: offer.id,
      status: 'ACTIVE',
      animal: { id: animal.id, name: animal.name, species: 'dog', breedId },
    }),
  ]);
  expect(await run(offerQuery(offer.id))).toMatchObject({
    canSendInquiry: false,
    inquiryUnavailableReason: 'OWN_OFFER',
  });

  const buyerCsrf = await use(buyer);
  expect((await run(myOffersQuery)).items).toEqual([]);
  const detail = await run(offerQuery(offer.id));
  expect(detail).toMatchObject({
    canSendInquiry: true,
    inquiryUnavailableReason: null,
  });
  const photo = await fetch(
    offerPhotoUrl(offer.id, detail.animal.photos[0]!.id, 'thumbnail'),
  );
  expect(photo.status).toBe(200);
  expect(photo.headers.get('content-type')).toBe('image/jpeg');
  expect(
    (await sharp(Buffer.from(await photo.arrayBuffer())).metadata()).width,
  ).toBeGreaterThan(0);
  const message = { message: 'Mám zájem o krytí' };
  expect(await submitInquiry(offer.id, message, buyerCsrf)).toMatchObject({
    offerId: offer.id,
    animalName: animal.name,
    regionId: 'praha',
    status: 'PENDING',
    ...message,
  });
  const duplicate = await submitInquiry(offer.id, message, buyerCsrf).catch(
    (error: unknown) => error,
  );
  expect(inquiryOutcome(duplicate)).toEqual({
    kind: 'blocked',
    state: 'pending',
  });
  expect(await run(offerQuery(offer.id))).toMatchObject({
    canSendInquiry: false,
    inquiryUnavailableReason: 'INQUIRY_PENDING',
  });

  stack.use(owner);
  expect(await withdrawOffer(offer.id, csrf)).toMatchObject({
    status: 'WITHDRAWN',
  });
  const withdrawnAgain = await withdrawOffer(offer.id, csrf).catch(
    (error: unknown) => error,
  );
  expect(withdrawErrorText(withdrawnAgain)).toBe(
    'Nabídku už nelze stáhnout. Stav: Stažená.',
  );
  stack.use(buyer);
  const ended = await run(offerQuery(offer.id)).catch(
    (error: unknown) => error,
  );
  expect(ended).toMatchObject({ status: 410 });
  expect(isOfferNotActive(ended)).toBe(true);
  const inactive = await submitInquiry(offer.id, message, buyerCsrf).catch(
    (error: unknown) => error,
  );
  expect(inquiryOutcome(inactive)).toEqual({
    kind: 'blocked',
    state: 'inactive',
  });
});

it('UC05: klient přenese všechny filtry a kurzor z první na druhou stránku', async () => {
  const csrf = await use(owner);
  const offers: string[] = [];
  for (let i = 0; i < 21; i += 1) {
    const animal = await saveAnimal({ ...dog, name: `Nabídka ${i}` }, [], csrf);
    const offer = await createOffer(
      { animalId: animal.id, regionId: 'zlinsky' },
      csrf,
    );
    offers.push(offer.id);
  }
  const excluded = await saveAnimal({ ...dog, name: 'Jiný kraj' }, [], csrf);
  await createOffer({ animalId: excluded.id, regionId: 'plzensky' }, csrf);
  stack.use(buyer);
  const filter = { ...dog, regionId: 'zlinsky' } as const;
  const signal = new AbortController().signal;
  const first = await listOffers(filter, null, signal);
  expect(first.items).toHaveLength(20);
  expect(first.nextCursor).toEqual(first.items.at(-1)?.id);
  const next = await listOffers(filter, first.nextCursor, signal);
  expect(next.items).toHaveLength(1);
  expect(next.nextCursor).toBeNull();
  expect([...first.items, ...next.items].map(({ id }) => id).sort()).toEqual(
    offers.sort(),
  );
});
