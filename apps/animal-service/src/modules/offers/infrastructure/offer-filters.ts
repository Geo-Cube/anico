/**
 * Jediné místo, kde se pravidlo „blokující nabídka“ (SCHEDULED nebo ACTIVE k `now`) překládá
 * do Mongo: nestažená a bez konce platnosti nebo s koncem v budoucnosti. Používá ho zápis
 * nabídky, stažení, poptávka i vyhledávání; odpovídá `canWithdraw(offerStatus(...))` v doméně.
 * Během přechodu je nabídka stažená, pokud je nastavený kterýkoli příznak.
 */
export function blockingOfferMatch(now: Date) {
  return {
    withdrawn: { $ne: true },
    withdrawnAt: null,
    $or: [{ validTo: null }, { validTo: { $gt: now } }],
  };
}

/**
 * Totéž pravidlo jako `blockingOfferMatch` pro `arrayFilters` (zápis do všech blokujících
 * nabídek pole najednou): každé pole podmínky dostane předponu identifikátoru.
 */
export function blockingOfferArrayFilter(identifier: string, now: Date) {
  const { $or, ...match } = blockingOfferMatch(now);
  const prefixed = (condition: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(condition).map(([key, value]) => [
        `${identifier}.${key}`,
        value,
      ]),
    );
  return {
    ...prefixed(match),
    $or: $or.map(prefixed),
  };
}
