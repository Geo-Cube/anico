import type { Identity } from '@anico/auth';
import type { AnimalPhotoSize } from '@anico/shared-schemas';
import { openStoredPhoto } from '../../animal/application/photo-files.js';
import { OfferError, offerNotFound } from '../domain/errors.js';
import { offerStatus, offerVisibility } from '../domain/offer.js';
import { breederVerified } from './breeder-verification.js';
import type { OfferContext } from './offers.js';

/**
 * Soubor fotografie zvířete u nabídky; ověřuje se při každém čtení. Jen viditelná nabídka
 * (`VISIBLE`): fotografie cizí ukončené, naplánované i nabídky neověřeného vlastníka jsou
 * 404 jako neexistující. Vždy zmenšenina (výchozí `preview`): originál nese původní
 * rozlišení a metadata EXIF (např. polohu GPS), která ostatním chovatelům nepatří.
 */
export async function openOfferPhoto(
  context: OfferContext,
  actor: Identity | undefined,
  offerId: string,
  photoId: string,
  size: AnimalPhotoSize = 'preview',
) {
  const { repository, breeder, clock, photos, photoVariants, resizer } =
    context;
  const identity = await breeder(actor);
  const now = clock();
  const found = await repository.findPhoto(offerId, photoId);
  if (!found) throw offerNotFound();
  const isOwner = found.offer.ownerUserId === identity.userId;
  const visibility = offerVisibility({
    status: offerStatus(found.offer, now),
    isOwner,
    ownerVerified:
      isOwner || (await breederVerified(context, found.offer.ownerUserId)),
  });
  if (visibility !== 'VISIBLE') throw offerNotFound();
  if (!found.photo) throw new OfferError('NOT_FOUND', 'Photo not found');
  return openStoredPhoto({ photos, photoVariants, resizer }, found.photo, size);
}
