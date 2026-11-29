import type { Identity } from '@anico/auth';
import { approvedDocumentTypes } from '../../documents/domain/animal-documents.js';
import type { ActiveOfferFilter } from '../domain/ports.js';
import type { ActiveOfferView } from './views.js';
import type { OfferContext } from './offers.js';

/** Vyhledávání aktivních nabídek pro ověřeného chovatele (US-05). */
export async function listActiveOffers(
  context: OfferContext,
  actor: Identity | undefined,
  filter: ActiveOfferFilter,
): Promise<{ items: ActiveOfferView[]; nextCursor: string | null }> {
  const { repository, breeder, clock } = context;
  await breeder(actor);
  const now = clock();
  const rows = await repository.findActive(filter, now);
  const items = rows.map(({ offer, animal }) => {
    const { documents, ...animalProfile } = animal;
    const documentTypes = approvedDocumentTypes(documents);
    return {
      offer,
      animal: animalProfile,
      verification: { verified: documentTypes.length > 0, documentTypes },
    };
  });
  const nextCursor =
    items.length === filter.limit
      ? (items[items.length - 1]?.offer.id ?? null)
      : null;
  return { items, nextCursor };
}
