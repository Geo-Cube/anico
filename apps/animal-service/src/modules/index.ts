import { Router } from 'express';
import { Types, type Connection } from 'mongoose';
import { gridFsFileStorage } from '../files/gridfs-file-storage.js';
import type { WarnLogger } from './animal/application/verified-breeder.js';
import type { BreederVerification } from './animal/domain/ports.js';
import { AnimalRouter } from './animal/http/router.js';
import { mongooseAnimalRepository } from './animal/infrastructure/mongoose-repository.js';
import { sharpPhotoResizer } from './animal/infrastructure/sharp-photo-resizer.js';
import { DocumentsRouter } from './documents/http/documents-router.js';
import { mongooseDocumentsRepository } from './documents/infrastructure/mongoose-documents-repository.js';
import type { BreederContacts } from './offers/domain/ports.js';
import { OffersRouter } from './offers/http/offers-router.js';
import { mongooseOffersRepository } from './offers/infrastructure/mongoose-offers-repository.js';
// anico:module-imports

// Composition root: framework/database adapters are connected here, outside domain/use cases.
export function createModules(
  connection: Connection,
  dependencies: {
    logger: WarnLogger;
    verification: BreederVerification;
    /** Aktuální kontakty chovatelů z breeder-service (UC-10). */
    contacts: BreederContacts;
  },
) {
  const router = Router();
  const documentFiles = gridFsFileStorage(connection, 'animalDocuments');
  const photos = gridFsFileStorage(connection, 'animalPhotos');
  const photoVariants = gridFsFileStorage(connection, 'animalPhotoVariants');
  const resizer = sharpPhotoResizer();
  const newId = () => new Types.ObjectId().toString();
  router.use(
    '/',
    AnimalRouter({
      repository: mongooseAnimalRepository(connection),
      photos,
      photoVariants,
      resizer,
      documentFiles,
      verification: dependencies.verification,
      newId,
      logger: dependencies.logger,
    }),
  );
  router.use(
    '/',
    DocumentsRouter({
      repository: mongooseDocumentsRepository(connection),
      files: documentFiles,
      verification: dependencies.verification,
      newId,
      logger: dependencies.logger,
    }),
  );
  router.use(
    '/',
    OffersRouter({
      repository: mongooseOffersRepository(connection),
      photos,
      photoVariants,
      resizer,
      verification: dependencies.verification,
      contacts: dependencies.contacts,
      newId,
    }),
  );
  // anico:module-routes
  return router;
}
