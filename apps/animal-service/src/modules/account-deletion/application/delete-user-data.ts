import type { FileStorage } from '../../../files/file-storage.js';
import type { DeletedUserRegistry, UserAnimalData } from '../domain/ports.js';

/**
 * Požadavek ověřený těsně před smazáním projekce může ještě dopsat zvíře nebo poptávku (ověření
 * předchází nahrávání souborů). Konečný je proto až průchod, který začne po této době; je delší
 * než limit příjmu požadavku v Node (5 minut).
 */
export const SETTLE_MS = 10 * 60_000;

type Files = Pick<FileStorage, 'delete'>;

/**
 * Smazání údajů zaniklého účtu. `{ done: false }` = data jsou smazaná, ale volající musí
 * zpracování za `retryInMs` zopakovat. Soubory se mažou před zvířetem, které na ně odkazuje,
 * takže po pádu kdekoli uprostřed opakování najde vše, co ještě zbývá.
 */
export function deleteUserData(dependencies: {
  registry: DeletedUserRegistry;
  data: UserAnimalData;
  documentFiles: Files;
  photos: Files;
  photoVariants: Files;
  now?: () => Date;
}) {
  const { registry, data } = dependencies;
  const now = dependencies.now ?? (() => new Date());
  async function removeAll(storage: Files, fileReferences: readonly string[]) {
    for (const fileReference of fileReferences)
      await storage.delete(fileReference);
  }
  return async (
    userId: string,
  ): Promise<{ done: true } | { done: false; retryInMs: number }> => {
    const startedAt = now();
    const deletedAt = await registry.forget(userId, startedAt);
    for (
      let animal = await data.nextOwnedAnimal(userId);
      animal;
      animal = await data.nextOwnedAnimal(userId)
    ) {
      await removeAll(dependencies.documentFiles, animal.documentFiles);
      await removeAll(dependencies.photos, animal.photoFiles);
      await removeAll(dependencies.photoVariants, animal.photoVariantFiles);
      await data.removeAnimal(animal);
    }
    await data.removeSentInquiries(userId);
    const settlesInMs = deletedAt.getTime() + SETTLE_MS - startedAt.getTime();
    if (settlesInMs > 0) return { done: false, retryInMs: settlesInMs };
    await data.complete(userId, now());
    return { done: true };
  };
}
