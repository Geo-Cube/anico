import { randomUUID } from 'node:crypto';

/**
 * Doplní jméno schválených chovatelů do projekce animal-service: každému schválenému
 * chovateli, jehož outbox ještě nenese událost verze 2, zařadí novou `breeder.verified`
 * verze 2 (nové `eventId`, jinak by ji JetStream deduplikoval). Nahrazuje se jen slot
 * `verificationEvent`; událost verze 1 už je ve streamu, nebo by po nahrazení byla
 * nadbytečná (verze 2 nese totéž a navíc jméno). Zápis je podmíněný stejným filtrem,
 * takže opakovaný i souběžný běh nic nezmění. Jméno se po schválení nemění.
 *
 * @param {import('mongoose').Connection} connection
 */
export async function up(connection) {
  const breeders = connection.db.collection('breeders');
  const name = { $type: 'string', $ne: '' };
  const filter = {
    isVerified: true,
    fixture: { $ne: true },
    'verificationRequest.status': 'APPROVED',
    'verificationRequest.reviewedAt': { $type: 'date' },
    firstName: name,
    lastName: name,
    'verificationEvent.event.schemaVersion': { $ne: 2 },
  };
  for await (const breeder of breeders.find(filter)) {
    const eventId = randomUUID();
    const verifiedAt = breeder.verificationRequest.reviewedAt;
    await breeders.updateOne(
      { _id: breeder._id, ...filter },
      {
        $set: {
          verificationEvent: {
            id: eventId,
            status: 'pending',
            createdAt: verifiedAt,
            delivery: { attempts: 0 },
            event: {
              eventId,
              type: 'breeder.verified',
              schemaVersion: 2,
              producer: 'breeder-service',
              occurredAt: verifiedAt.toISOString(),
              data: {
                breederId: breeder.breederId,
                verifiedAt: verifiedAt.toISOString(),
                firstName: breeder.firstName,
                lastName: breeder.lastName,
              },
            },
          },
        },
      },
    );
  }
}
