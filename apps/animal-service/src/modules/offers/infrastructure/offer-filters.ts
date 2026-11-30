/**
 * Jediné místo, kde se pravidlo „blokující nabídka“ (SCHEDULED nebo ACTIVE k `now`) překládá
 * do Mongo: nestažená a bez konce platnosti nebo s koncem v budoucnosti. Používá ho zápis
 * nabídky, stažení i budoucí tržiště; odpovídá `canWithdraw(offerStatus(...))` v doméně.
 */
export function blockingOfferMatch(now: Date) {
  return {
    withdrawnAt: null,
    $or: [{ validTo: null }, { validTo: { $gt: now } }],
  };
}

/** Nabídka je ACTIVE, pokud již začala a ještě nebyla stažena ani nevypršela. */
export function activeOfferMatch(now: Date) {
  return {
    ...blockingOfferMatch(now),
    validFrom: { $lte: now },
  };
}
