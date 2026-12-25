import {
  PermissionViolationError,
  type NatsConnection,
} from '@nats-io/transport-node';
import type { Consumer, ConsumerMessages } from '@nats-io/jetstream';

/** Krátký výpadek brokeru nesmí vyřadit celé API; zprávy mezitím čekají ve streamu. */
const OUTAGE_TOLERANCE_MS = 10 * 60_000;
/** Po připojení se čtení ověřuje rychle, aby služba nečekala na připravenost celou minutu. */
const FIRST_PROBE_MS = 500;
/** Po tolika kontrolách bez důkazu čtení se odběr ohlásí a připojí znovu. */
const UNREADABLE_PROBES = 5;

/**
 * Připravenost odběru podle brokeru, ne podle existence objektu v klientu. Samotné
 * `consumer.info()` dokládá jen existenci odběru; důkazem čtení je žádost o zprávu,
 * kterou broker eviduje (`num_waiting`), nebo právě zpracovávaná zpráva.
 */
export function subscriptionHealth(options: {
  probeMs: number;
  /** Čekající zprávy bez posunu potvrzené pozice po tuto dobu znamenají zaseknutí. */
  stallMs: number;
  onStalled(waiting: number): void;
  /** Broker neeviduje žádné čtení, typicky kvůli chybějícímu oprávnění. */
  onUnreadable(): void;
  now?: (() => number) | undefined;
}) {
  const now = options.now ?? Date.now;
  let confirmedAt: number | undefined;
  let stalled: { position: number; since: number } | undefined;

  return {
    isReady: () =>
      confirmedAt !== undefined && now() - confirmedAt < OUTAGE_TOLERANCE_MS,

    /** Sleduje jedno připojení. Ztracený nebo nečitelný odběr ukončí přes `messages.stop()`. */
    async watch(
      connection: NatsConnection,
      consumer: Consumer,
      messages: ConsumerMessages,
    ) {
      let ended = false;
      let denied = false;
      let processing = false;
      let proven = false;
      let unread = 0;
      let timer: NodeJS.Timeout | undefined;
      // `num_waiting` sčítá i jiné instance; zákaz na tomto spojení proto rozhoduje sám.
      void (async () => {
        for await (const status of connection.status())
          if (
            status.type === 'error' &&
            status.error instanceof PermissionViolationError
          )
            denied = true;
      })();
      const { created } = await consumer.info(true);

      function schedule() {
        timer = setTimeout(
          () => void probe(),
          proven ? options.probeMs : Math.min(options.probeMs, FIRST_PROBE_MS),
        );
        timer.unref();
      }
      async function probe() {
        const info = await consumer.info().catch(() => undefined);
        if (ended) return;
        // Nedostupný nebo znovu vytvořený odběr: dosavadní čtení už zprávy nedostane.
        if (!info || info.created !== created) return messages.stop();
        const time = now();
        const waiting = info.num_pending + info.num_ack_pending;
        const position = info.ack_floor.stream_seq;
        if (waiting === 0) stalled = undefined;
        else if (stalled?.position !== position)
          stalled = { position, since: time };
        else if (time - stalled.since >= options.stallMs) {
          options.onStalled(waiting);
          stalled.since = time;
        }
        if (!denied && (processing || info.num_waiting > 0)) {
          proven = true;
          unread = 0;
          confirmedAt = time;
        } else if (++unread >= UNREADABLE_PROBES) {
          options.onUnreadable();
          return messages.stop();
        }
        schedule();
      }
      schedule();

      return {
        /** Doručená zpráva dokládá čtení; po dobu zpracování klient o další nežádá. */
        async process(handle: () => Promise<void>) {
          processing = true;
          proven = true;
          confirmedAt = now();
          try {
            await handle();
          } finally {
            processing = false;
          }
        },
        /** Ukončí sledování; `true`, pokud čtení aspoň jednou fungovalo. */
        end() {
          ended = true;
          clearTimeout(timer);
          return proven;
        },
      };
    },
  };
}
