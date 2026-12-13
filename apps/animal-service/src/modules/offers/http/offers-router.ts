import { Router, type Request, type RequestHandler } from 'express';
import {
  AnimalPhotoIdSchema,
  CreateInquirySchema,
  DecideInquiryResponseSchema,
  DecideInquirySchema,
  CreateOfferSchema,
  InquiryContactSchema,
  InquiryIdSchema,
  ReceivedInquiryListQuerySchema,
  SentInquiryListQuerySchema,
  ListOffersQuerySchema,
  MyOfferListSchema,
  OfferDetailSchema,
  OfferIdSchema,
  OfferListSchema,
  OfferSchema,
  ReceivedInquiryDetailSchema,
  ReceivedInquiryListSchema,
  SentInquirySchema,
  type InquiryContact,
  SentInquiryDetailSchema,
  SentInquiryListSchema,
  type Offer,
  type OfferDetail,
  type SentInquiry,
} from '@anico/shared-schemas';
import { offerUseCases } from '../application/offers.js';
import type {
  InquiryContactView,
  OfferDetailView,
  OfferView,
  InquiryView,
  InquiryDetailView,
  ReceivedInquiryView,
  ReceivedInquiryDetailView,
  SentInquiryView,
} from '../application/views.js';
import type { FileStorage } from '../../../files/file-storage.js';
import type {
  BreederVerification,
  PhotoResizer,
} from '../../animal/domain/ports.js';
import type { BreederContacts, OfferRepository } from '../domain/ports.js';
import { invalidInquiryId } from '../domain/errors.js';
import {
  PhotoFileQuerySchema,
  contract,
  sendStoredFile,
  storedFileHeaders,
} from '../../../http/files.js';
import { readJsonBody } from '../../../http/json-body.js';

/** Odpověď nese jen veřejná pole; `createdBy` a vlastník službu neopouštějí. */
function toDto({ offer, status, canWithdraw }: OfferView): Offer {
  return {
    id: offer.id,
    animalId: offer.animalId,
    regionId: offer.regionId,
    validFrom: offer.validFrom.toISOString(),
    validTo: offer.validTo?.toISOString() ?? null,
    message: offer.message,
    status,
    canWithdraw,
    createdAt: offer.createdAt.toISOString(),
  };
}

/** Poptávka pro odesílatele: bez `senderBreederId`, vlastníka a kontaktů. */
function toSentInquiryDto({
  inquiry,
  status,
  animalName,
  regionId,
}: SentInquiryView): SentInquiry {
  return {
    id: inquiry.id,
    offerId: inquiry.offerId,
    message: inquiry.message,
    status,
    submittedAt: inquiry.submittedAt.toISOString(),
    animalName,
    regionId,
  };
}

/**
 * Kontakt protistrany (UC-10): whitelist pole po poli. ID protistrany, číslo stanice, telefon,
 * adresa ani zpráva poptávky se do odpovědi nedostanou ani po rozšíření profilu či záznamu.
 */
function toContactDto({
  inquiry,
  status,
  offer,
  animalName,
  counterparty,
}: InquiryContactView): InquiryContact {
  return {
    inquiry: {
      id: inquiry.id,
      status,
      submittedAt: inquiry.submittedAt.toISOString(),
      decidedAt: inquiry.decidedAt?.toISOString() ?? null,
    },
    offer: { id: offer.id, regionId: offer.regionId },
    animal: { name: animalName },
    counterparty: {
      role: counterparty.role,
      firstName: counterparty.contact.firstName,
      lastName: counterparty.contact.lastName,
      emailAddress: counterparty.contact.emailAddress,
      breedingStationName: counterparty.contact.breedingStationName,
    },
  };
}

/** Cesta kontaktu protistrany (UC-10). */
export const INQUIRY_CONTACT_PATH = '/inquiries/:inquiryId/contact';

/** Osobní údaje: `app.ts` nastaví `no-store` na každou odpověď této cesty, i na 401 před routou. */
export const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

/**
 * Whitelist: DTO detailu se skládá pole po poli, nikdy rozbalením entity. Pole, která
 * sem nepatří (vlastník, poptávky, soubory a názvy fotek, doklady, kontakty), se tak
 * nemohou dostat do odpovědi ani po rozšíření záznamu.
 */
function toDetailDto({
  offer,
  status,
  animal,
  verification,
  canSendInquiry,
  inquiryUnavailableReason,
}: OfferDetailView): OfferDetail {
  return {
    id: offer.id,
    animalId: offer.animalId,
    regionId: offer.regionId,
    validFrom: offer.validFrom.toISOString(),
    validTo: offer.validTo?.toISOString() ?? null,
    message: offer.message,
    status,
    animal: {
      name: animal.name,
      species: animal.species,
      breedId: animal.breedId,
      sex: animal.sex,
      birthDate: animal.birthDate,
      coatColor: animal.coatColor,
      weightKg: animal.weightKg,
      city: animal.city,
      pedigreeNumber: animal.pedigreeNumber,
      microchipNumber: animal.microchipNumber,
      description: animal.description,
      photos: animal.photos.map((photo) => ({
        id: photo.id,
        isPrimary: photo.isPrimary,
      })),
    },
    verification: {
      verified: verification.verified,
      documentTypes: [...verification.documentTypes],
    },
    canSendInquiry,
    inquiryUnavailableReason,
  };
}

const PHOTO_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png' } as const;

/** ID nabídky malými písmeny: schéma přijímá hex v obou velikostech, uložená ID jsou malá. */
const offerIdOf = (req: Request) =>
  OfferIdSchema.parse(req.params.offerId).toLowerCase();
const inquiryIdOf = (req: Request) =>
  InquiryIdSchema.parse(req.params.inquiryId).toLowerCase();

function toInquiryAnimalDto(animal: InquiryView['source']['animal']) {
  return {
    name: animal.name,
    species: animal.species,
    breedId: animal.breedId,
  };
}

function toInquiryOfferDto(view: InquiryView | InquiryDetailView) {
  const { offer, animal } = view.source;
  return {
    id: offer.id,
    animalId: animal.id,
    regionId: offer.regionId,
    validFrom: offer.validFrom.toISOString(),
    validTo: offer.validTo?.toISOString() ?? null,
    status: view.offerStatus,
  };
}

function toInquiryListFields(view: InquiryView) {
  return {
    id: view.source.inquiry.id,
    offerId: view.source.offer.id,
    status: view.status,
    submittedAt: view.source.inquiry.submittedAt.toISOString(),
    expiredReason: view.expiredReason,
  };
}

function toSentInquiryListItem(view: InquiryView) {
  return {
    ...toInquiryListFields(view),
    animal: toInquiryAnimalDto(view.source.animal),
    regionId: view.source.offer.regionId,
  };
}

function toReceivedInquiryListItem(view: ReceivedInquiryView) {
  return {
    ...toInquiryListFields(view),
    animalName: view.source.animal.name,
    regionId: view.source.offer.regionId,
    senderVerified: view.source.senderVerified,
  };
}

function toInquiryDetailFields(view: InquiryDetailView) {
  return {
    ...toInquiryListFields(view),
    message: view.source.inquiry.message,
    decidedAt: view.source.inquiry.decidedAt?.toISOString() ?? null,
    animal: toInquiryAnimalDto(view.source.animal),
    offer: toInquiryOfferDto(view),
  };
}

function toReceivedInquiryDetail(view: ReceivedInquiryDetailView) {
  return {
    ...toInquiryDetailFields(view),
    senderVerified: view.source.senderVerified,
  };
}

export function OffersRouter(dependencies: {
  repository: OfferRepository;
  photos: FileStorage;
  photoVariants: FileStorage;
  resizer: PhotoResizer;
  verification: BreederVerification;
  contacts: BreederContacts;
  newId: () => string;
  now?: () => Date;
}) {
  const router = Router();
  const offers = offerUseCases(dependencies);

  router.post('/offers', async (req, res) => {
    const created = await offers.create(req.auth, async () => {
      await readJsonBody(req, res);
      return CreateOfferSchema.parse(req.body);
    });
    req.log.info(
      {
        event: 'offer.created',
        offerId: created.offer.id,
        animalId: created.offer.animalId,
      },
      'Offer created',
    );
    res.status(201).json(contract(OfferSchema, toDto(created)));
  });

  router.get('/offers', async (req, res) => {
    const query = ListOffersQuerySchema.parse(req.query);
    const result = await offers.listActive(req.auth, query);
    res.json(
      contract(OfferListSchema, {
        items: result.items.map(({ offer, animal, verification }) => ({
          id: offer.id,
          animalId: offer.animalId,
          regionId: offer.regionId,
          validFrom: offer.validFrom.toISOString(),
          validTo: offer.validTo?.toISOString() ?? null,
          message: offer.message,
          animal,
          verification,
        })),
        nextCursor: result.nextCursor,
      }),
    );
  });

  router.get('/offers/mine', async (req, res) => {
    const mine = await offers.listMine(req.auth);
    res.json(
      contract(MyOfferListSchema, {
        items: mine.map((view) => ({
          ...toDto(view),
          animal: view.animal,
        })),
        nextCursor: null,
      }),
    );
  });

  router.get('/inquiries/received', async (req, res) => {
    const query = ReceivedInquiryListQuerySchema.parse(req.query);
    const result = await offers.listReceivedInquiries(req.auth, query);
    res.json(
      contract(ReceivedInquiryListSchema, {
        items: result.items.map(toReceivedInquiryListItem),
        pendingCount: result.pendingCount,
        nextCursor: result.nextCursor,
      }),
    );
  });

  router.get('/inquiries/sent', async (req, res) => {
    const query = SentInquiryListQuerySchema.parse(req.query);
    const result = await offers.listSentInquiries(req.auth, query);
    res.json(
      contract(SentInquiryListSchema, {
        items: result.items.map(toSentInquiryListItem),
        nextCursor: result.nextCursor,
      }),
    );
  });

  router.get('/inquiries/received/:inquiryId', async (req, res) => {
    const view = await offers.receivedInquiryDetail(req.auth, inquiryIdOf(req));
    res.json(
      contract(ReceivedInquiryDetailSchema, toReceivedInquiryDetail(view)),
    );
  });

  router.get('/inquiries/sent/:inquiryId', async (req, res) => {
    const view = await offers.sentInquiryDetail(req.auth, inquiryIdOf(req));
    res.json(contract(SentInquiryDetailSchema, toInquiryDetailFields(view)));
  });

  // čtení se nelogují (jako ostatní GET routy)
  router.get('/offers/:offerId', async (req, res) => {
    const view = await offers.detail(req.auth, offerIdOf(req));
    res.json(contract(OfferDetailSchema, toDetailDto(view)));
  });

  router.get('/offers/:offerId/photos/:photoId/file', async (req, res) => {
    const offerId = offerIdOf(req);
    const photoId = AnimalPhotoIdSchema.parse(req.params.photoId).toLowerCase();
    const { size } = PhotoFileQuerySchema.parse(req.query);
    const opened = await offers.openPhoto(req.auth, offerId, photoId, size);
    // Původní název souboru patří vlastníkovi zvířete; cizímu chovateli se neprozrazuje.
    res.set(
      storedFileHeaders(
        {
          fileName: `${photoId}.${PHOTO_EXTENSIONS[opened.file.contentType]}`,
          contentType: opened.file.contentType,
        },
        opened.size,
        'inline',
      ),
    );
    await sendStoredFile(req, res, opened.stream, opened.size);
  });

  // tělo se nečte: stažení nemá jiné vstupy než ID v cestě
  router.post('/offers/:offerId/withdraw', async (req, res) => {
    const withdrawn = await offers.withdraw(req.auth, offerIdOf(req));
    req.log.info(
      {
        event: 'offer.withdrawn',
        offerId: withdrawn.offer.id,
        animalId: withdrawn.offer.animalId,
      },
      'Offer withdrawn',
    );
    res.json(contract(OfferSchema, toDto(withdrawn)));
  });

  router.post('/offers/:offerId/inquiries', async (req, res) => {
    const offerId = offerIdOf(req);
    const submitted = await offers.submitInquiry(
      req.auth,
      offerId,
      async () => {
        await readJsonBody(req, res);
        return CreateInquirySchema.parse(req.body);
      },
    );
    req.log.info(
      {
        event: 'inquiry.created',
        inquiryId: submitted.inquiry.id,
        offerId: submitted.inquiry.offerId,
      },
      'Inquiry created',
    );
    res
      .status(201)
      .json(contract(SentInquirySchema, toSentInquiryDto(submitted)));
  });

  // jen odesílatel; cizí i neexistující poptávka je 404 (čtení se nelogují)
  router.get('/offers/:offerId/inquiries/:inquiryId', async (req, res) => {
    const inquiryId = InquiryIdSchema.parse(req.params.inquiryId).toLowerCase();
    const sent = await offers.sentInquiry(req.auth, offerIdOf(req), inquiryId);
    res.json(contract(SentInquirySchema, toSentInquiryDto(sent)));
  });

  router.patch(
    '/offers/:offerId/inquiries/:inquiryId/decision',
    async (req, res) => {
      const offerId = offerIdOf(req);
      const inquiryId = InquiryIdSchema.parse(
        req.params.inquiryId,
      ).toLowerCase();
      const decided = await offers.decideInquiry(
        req.auth,
        offerId,
        inquiryId,
        async () => {
          await readJsonBody(req, res);
          return DecideInquirySchema.parse(req.body);
        },
      );
      req.log.info(
        {
          event: 'inquiry.decided',
          inquiryId: decided.id,
          offerId: decided.offerId,
          status: decided.status,
        },
        'Inquiry decided',
      );
      res.json(contract(DecideInquiryResponseSchema, decided));
    },
  );

  // jen účastník schválené poptávky; ID se čte až po ověření účtu (403 má přednost před 400),
  // čtení se nelogují a kontakt nikdy
  router.get(INQUIRY_CONTACT_PATH, async (req, res) => {
    const view = await offers.inquiryContact(req.auth, () => {
      const parsed = InquiryIdSchema.safeParse(req.params.inquiryId);
      if (!parsed.success) throw invalidInquiryId();
      return parsed.data.toLowerCase();
    });
    res.json(contract(InquiryContactSchema, toContactDto(view)));
  });

  return router;
}
