import {
  JetStreamApiError,
  type JetStreamManager,
  type StreamConfig,
} from '@nats-io/jetstream';
import type { eventStreams } from './dev-events.js';

const missing = (error: unknown) =>
  error instanceof JetStreamApiError && error.status === 404;

const differences = (current: object, desired: object) =>
  Object.entries(desired)
    .filter(
      ([key, value]) =>
        JSON.stringify((current as Record<string, unknown>)[key]) !==
        JSON.stringify(value),
    )
    .map(([key]) => key);

/**
 * Založí chybějící streamy a consumery. Existující upraví v jediném případě: stream dříve
 * neměl časovou expiraci (`max_age: 0`). Jakýkoli jiný rozdíl vyžaduje review správce.
 * `verify` nic nemění a každý rozdíl hlásí jako chybu.
 */
export async function reconcileEventStreams(
  manager: JetStreamManager,
  definitions: typeof eventStreams,
  { verify = false } = {},
) {
  let changed = false;
  for (const { stream, consumers } of definitions) {
    const desired = stream as Partial<StreamConfig> & { name: string };
    const current = await manager.streams.info(stream.name).catch((error) => {
      if (missing(error)) return undefined;
      throw error;
    });
    if (!current) {
      if (verify) throw new Error('Stream missing');
      await manager.streams.add(desired);
      changed = true;
    } else {
      const different = differences(current.config, stream);
      if (different.length) {
        const expirationOnly =
          different.length === 1 &&
          different[0] === 'max_age' &&
          current.config.max_age === 0;
        if (verify || !expirationOnly)
          throw new Error('Existing stream differs; review required');
        await manager.streams.update(stream.name, {
          ...current.config,
          max_age: stream.max_age,
        });
        changed = true;
      }
    }
    for (const consumer of consumers) {
      const existing = await manager.consumers
        .info(stream.name, consumer.durable_name)
        .catch((error) => {
          if (missing(error)) return undefined;
          throw error;
        });
      if (!existing) {
        if (verify) throw new Error('Consumer missing');
        await manager.consumers.add(stream.name, consumer);
        changed = true;
      } else if (
        existing.config.deliver_subject ||
        differences(existing.config, consumer).length
      )
        throw new Error('Existing consumer differs; review required');
    }
  }
  return {
    changed,
    streams: definitions.map(({ stream }) => stream.name),
    consumers: definitions.flatMap(({ consumers }) =>
      consumers.map((consumer) => consumer.durable_name),
    ),
  };
}
