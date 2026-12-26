import type { BreederDataEraser, FileStorage } from '../domain/ports.js';

/**
 * Smazání údajů zaniklého účtu. Vrátí se až po smazání všech souborů, volající pak smí událost
 * potvrdit. Po pádu kdekoli uprostřed stačí volání zopakovat: seznam zbývajících souborů
 * zůstává v náhrobku, dokud nejsou prokazatelně pryč.
 */
export function deleteBreederData(dependencies: {
  eraser: BreederDataEraser;
  files: Pick<FileStorage, 'delete'>;
  now?: () => Date;
}) {
  const { eraser, files } = dependencies;
  const now = dependencies.now ?? (() => new Date());
  return async (breederId: string): Promise<void> => {
    const remaining = await eraser.erase(breederId, now());
    for (const fileReference of remaining) await files.delete(fileReference);
    await eraser.filesErased(breederId);
  };
}
