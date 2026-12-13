import { breederContact, type BreederContact } from '../domain/breeder.js';
import type { BreederRepository } from '../domain/ports.js';

/**
 * Aktuální kontakt chovatele pro animal-service (UC-10). Kdo kontakt smí vidět, rozhoduje
 * animal-service (účast ve schválené poptávce); tady se čte vždy z uloženého profilu a výstup
 * se omezí na ověřeného chovatele a čtyři pole. Nic se nezapisuje ani necachuje.
 */
export function getBreederContact(repository: BreederRepository) {
  return async (breederId: string): Promise<BreederContact | null> => {
    const breeder = await repository.findByBreederId(breederId);
    return breeder ? breederContact(breeder) : null;
  };
}
