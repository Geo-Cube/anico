import { readFileSync } from 'node:fs';
import { z } from 'zod';

export const environmentSchema = z.enum(['dev', 'prod']);
export type Environment = z.infer<typeof environmentSchema>;

const limitSchema = z.strictObject({
  memoryMiB: z.number().int().positive(),
  cpus: z.number().positive().max(2),
});
const resourceLimitsSchema = z.strictObject({
  note: z.string(),
  hostMemoryMiB: z.number().int().positive(),
  reservedMiB: z.strictObject({
    system: z.number().int().positive(),
    coolify: z.number().int().positive(),
  }),
  dev: z.record(z.string(), limitSchema),
  prod: z.record(z.string(), limitSchema),
});

export function resourceLimits() {
  return resourceLimitsSchema.parse(
    JSON.parse(
      readFileSync(new URL('../resource-limits.json', import.meta.url), 'utf8'),
    ),
  );
}

/** Compose zápis limitu; chybějící komponenta je chyba konfigurace. */
export function containerLimits(environment: Environment, component: string) {
  const limit = resourceLimits()[environment][component];
  if (!limit) throw new Error('Missing container resource limit');
  return { mem_limit: `${limit.memoryMiB}m`, cpus: limit.cpus };
}
