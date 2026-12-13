import type { FileStorage } from '../../../files/file-storage.js';
import { verifiedBreeder } from '../../animal/application/verified-breeder.js';
import type {
  BreederVerification,
  PhotoResizer,
} from '../../animal/domain/ports.js';
import type { BreederContacts, OfferRepository } from '../domain/ports.js';
import { createOffer } from './create-offer.js';
import { getInquiryContact } from './get-inquiry-contact.js';
import { getOfferDetail } from './get-offer-detail.js';
import { getSentInquiry } from './get-sent-inquiry.js';
import {
  getReceivedInquiryDetail,
  getSentInquiryDetail,
  listReceivedInquiries,
  listSentInquiries,
} from './inquiries.js';
import { listActiveOffers } from './list-active-offers.js';
import { listMyOffers } from './list-my-offers.js';
import { openOfferPhoto } from './open-offer-photo.js';
import { submitInquiry } from './submit-inquiry.js';
import { withdrawOffer } from './withdraw-offer.js';

interface OfferDependencies {
  repository: OfferRepository;
  verification: BreederVerification;
  newId: () => string;
  photos: FileStorage;
  photoVariants: FileStorage;
  resizer: PhotoResizer;
  contacts: BreederContacts;
}

export interface OfferContext extends OfferDependencies {
  breeder: ReturnType<typeof verifiedBreeder>;
  clock: () => Date;
}

/** Složí operace jednou při vytvoření routeru; závislosti se nemění mezi požadavky. */
export function offerUseCases(
  dependencies: OfferDependencies & { now?: () => Date },
) {
  const context: OfferContext = {
    ...dependencies,
    clock: dependencies.now ?? (() => new Date()),
    breeder: verifiedBreeder(dependencies.verification),
  };
  return {
    create: createOffer.bind(undefined, context),
    listMine: listMyOffers.bind(undefined, context),
    listActive: listActiveOffers.bind(undefined, context),
    withdraw: withdrawOffer.bind(undefined, context),
    detail: getOfferDetail.bind(undefined, context),
    openPhoto: openOfferPhoto.bind(undefined, context),
    submitInquiry: submitInquiry.bind(undefined, context),
    sentInquiry: getSentInquiry.bind(undefined, context),
    inquiryContact: getInquiryContact.bind(undefined, context),
    listReceivedInquiries: listReceivedInquiries.bind(undefined, context),
    listSentInquiries: listSentInquiries.bind(undefined, context),
    receivedInquiryDetail: getReceivedInquiryDetail.bind(undefined, context),
    sentInquiryDetail: getSentInquiryDetail.bind(undefined, context),
  };
}
