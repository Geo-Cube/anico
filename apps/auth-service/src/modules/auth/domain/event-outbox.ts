export interface OutboxClaim {
  userId: string;
  eventId: string;
  lockToken: string;
  attempts: number;
  event: unknown;
}
/** Durable events stored inside the user document they describe. */
export interface EventOutbox {
  claim(
    now: Date,
    leaseUntil: Date,
    lockToken: string,
  ): Promise<OutboxClaim | null>;
  published(claim: OutboxClaim, now: Date): Promise<boolean>;
  retry(claim: OutboxClaim, nextAttemptAt: Date): Promise<void>;
  invalid(claim: OutboxClaim): Promise<void>;
}
export interface EventPublisher<Event> {
  publish(event: Event): Promise<void>;
  close(): Promise<void>;
}
