import { describe, expect, it } from 'vitest';
import { InquiryUnavailableReasonSchema } from '@anico/shared-schemas';
import { OfferError } from '../../src/modules/offers/domain/errors.js';
import {
  OFFER_START_TOLERANCE_MS,
  canWithdraw,
  hasPendingInquiry,
  inquiryAvailability,
  inquiryStatus,
  offerStatus,
  offerVisibility,
  planValidity,
} from '../../src/modules/offers/domain/offer.js';
import {
  NOW,
  at,
  HOUR,
  record,
  STATUS_FIELDS,
  STATUSES,
} from '../support/offer-fakes.js';

describe('UC04-STS-1..3 offerStatus', () => {
  it('derives all four statuses from times and withdrawal', () => {
    expect(
      offerStatus(
        { validFrom: at(HOUR), validTo: null, withdrawn: false },
        NOW,
      ),
    ).toBe('SCHEDULED');
    expect(
      offerStatus(
        { validFrom: at(-HOUR), validTo: at(HOUR), withdrawn: false },
        NOW,
      ),
    ).toBe('ACTIVE');
    expect(
      offerStatus(
        { validFrom: at(-HOUR), validTo: null, withdrawn: false },
        NOW,
      ),
    ).toBe('ACTIVE');
    expect(
      offerStatus(
        { validFrom: at(-HOUR), validTo: at(-1), withdrawn: false },
        NOW,
      ),
    ).toBe('EXPIRED');
    expect(
      offerStatus(
        { validFrom: at(-HOUR), validTo: null, withdrawn: true },
        NOW,
      ),
    ).toBe('WITHDRAWN');
  });

  it('treats the boundaries: validFrom == now is ACTIVE, validFrom = now + 1 ms is SCHEDULED', () => {
    const noEnd = { validTo: null, withdrawn: false };
    expect(offerStatus({ ...noEnd, validFrom: at(0) }, NOW)).toBe('ACTIVE');
    expect(offerStatus({ ...noEnd, validFrom: at(1) }, NOW)).toBe('SCHEDULED');
    expect(offerStatus({ ...noEnd, validFrom: at(-1) }, NOW)).toBe('ACTIVE');
  });

  it('treats the boundaries: validTo == now is EXPIRED, validTo = now + 1 ms is ACTIVE', () => {
    const base = { validFrom: at(-HOUR), withdrawn: false };
    expect(offerStatus({ ...base, validTo: at(0) }, NOW)).toBe('EXPIRED');
    expect(offerStatus({ ...base, validTo: at(1) }, NOW)).toBe('ACTIVE');
    expect(offerStatus({ ...base, validTo: at(-1) }, NOW)).toBe('EXPIRED');
  });

  it('lets withdrawal win over expiry and over a future start', () => {
    expect(
      offerStatus(
        {
          validFrom: at(-2 * HOUR),
          validTo: at(-HOUR),
          withdrawn: true,
        },
        NOW,
      ),
    ).toBe('WITHDRAWN');
    expect(
      offerStatus({ validFrom: at(HOUR), validTo: null, withdrawn: true }, NOW),
    ).toBe('WITHDRAWN');
  });

  it('lets an elapsed end win over a validFrom in the future (EXPIRED before SCHEDULED)', () => {
    expect(
      offerStatus(
        { validFrom: at(HOUR), validTo: at(-1), withdrawn: false },
        NOW,
      ),
    ).toBe('EXPIRED');
  });
});

describe('UC04-STS-4 canWithdraw', () => {
  it.each([
    ['SCHEDULED', true],
    ['ACTIVE', true],
    ['WITHDRAWN', false],
    ['EXPIRED', false],
  ] as const)('%s → %s', (status, expected) => {
    expect(canWithdraw(status)).toBe(expected);
  });
});

describe('UC04-TIM-1..3 planValidity', () => {
  const errorOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return error as OfferError;
    }
    throw new Error('expected planValidity to throw');
  };

  it('uses now when validFrom is missing and keeps validTo null', () => {
    expect(planValidity({}, NOW)).toEqual({ validFrom: NOW, validTo: null });
    expect(planValidity({ validTo: null }, NOW)).toEqual({
      validFrom: NOW,
      validTo: null,
    });
  });

  it('accepts validFrom exactly now − 60 s and rejects one millisecond earlier', () => {
    expect(OFFER_START_TOLERANCE_MS).toBe(60_000);
    const edge = at(-60_000);
    expect(planValidity({ validFrom: edge }, NOW).validFrom).toBe(edge);

    const error = errorOf(() => planValidity({ validFrom: at(-60_001) }, NOW));
    expect(error).toBeInstanceOf(OfferError);
    expect(error.code).toBe('INVALID_VALIDITY');
    expect(error.details?.issues?.map((issue) => issue.path)).toEqual([
      ['validFrom'],
    ]);
  });

  it('accepts a future validFrom and a validTo one millisecond after validFrom', () => {
    const validFrom = at(HOUR);
    const validTo = new Date(validFrom.getTime() + 1);
    expect(planValidity({ validFrom, validTo }, NOW)).toEqual({
      validFrom,
      validTo,
    });
  });

  it('rejects validTo equal to or before the effective validFrom with path validTo', () => {
    const validFrom = at(HOUR);
    for (const validTo of [validFrom, new Date(validFrom.getTime() - 1)]) {
      const error = errorOf(() => planValidity({ validFrom, validTo }, NOW));
      expect(error.code).toBe('INVALID_VALIDITY');
      expect(error.details?.issues?.map((issue) => issue.path)).toEqual([
        ['validTo'],
      ]);
    }
    // validFrom chybí → efektivní validFrom je now
    const error = errorOf(() => planValidity({ validTo: NOW }, NOW));
    expect(error.details?.issues?.map((issue) => issue.path)).toEqual([
      ['validTo'],
    ]);
  });

  it('reports both errors together', () => {
    const validFrom = at(-5 * 60_000);
    const error = errorOf(() =>
      planValidity(
        { validFrom, validTo: new Date(validFrom.getTime() - 1) },
        NOW,
      ),
    );
    expect(error.code).toBe('INVALID_VALIDITY');
    expect(error.message).toBe('Validation failed');
    expect(error.details?.issues?.map((issue) => issue.path)).toEqual([
      ['validFrom'],
      ['validTo'],
    ]);
    for (const issue of error.details!.issues!)
      expect(issue.code).toBe('custom');
  });

  it('rejects validTo that is not after now even when it is after validFrom (never creates an already ended offer)', () => {
    const validFrom = at(-30_000);
    for (const validTo of [at(-10_000), NOW]) {
      const error = errorOf(() => planValidity({ validFrom, validTo }, NOW));
      expect(error.code).toBe('INVALID_VALIDITY');
      expect(error.details?.issues?.map((issue) => issue.path)).toEqual([
        ['validTo'],
      ]);
    }
    const validTo = at(1);
    expect(planValidity({ validFrom, validTo }, NOW)).toEqual({
      validFrom,
      validTo,
    });
  });
});

describe('UC06 fixtures', () => {
  it.each(STATUSES)('STATUS_FIELDS yields %s at NOW', (status) => {
    expect(offerStatus(record(STATUS_FIELDS[status]), NOW)).toBe(status);
  });
});

describe('UC06-VIS-4 offerVisibility', () => {
  const expected = (
    status: (typeof STATUSES)[number],
    isOwner: boolean,
    ownerVerified: boolean,
  ) => {
    if (isOwner) return 'VISIBLE';
    if (!ownerVerified || status === 'SCHEDULED') return 'HIDDEN';
    return status === 'ACTIVE' ? 'VISIBLE' : 'NOT_ACTIVE';
  };
  const combinations = STATUSES.flatMap((status) =>
    [true, false].flatMap((isOwner) =>
      [true, false].map(
        (ownerVerified) =>
          [
            status,
            isOwner,
            ownerVerified,
            expected(status, isOwner, ownerVerified),
          ] as const,
      ),
    ),
  );

  it.each(combinations)(
    '%s, vlastník=%s, vlastník ověřen=%s → %s',
    (status, isOwner, ownerVerified, visibility) => {
      expect(offerVisibility({ status, isOwner, ownerVerified })).toBe(
        visibility,
      );
    },
  );

  it('pokrývá všech 16 kombinací a cizímu čtenáři ukáže jen ACTIVE nabídku ověřeného vlastníka', () => {
    expect(combinations).toHaveLength(16);
    expect(
      combinations.filter(
        ([, isOwner, , visibility]) => !isOwner && visibility === 'VISIBLE',
      ),
    ).toEqual([['ACTIVE', false, true, 'VISIBLE']]);
    expect(
      combinations.filter(([, , , visibility]) => visibility === 'NOT_ACTIVE'),
    ).toEqual([
      ['WITHDRAWN', false, true, 'NOT_ACTIVE'],
      ['EXPIRED', false, true, 'NOT_ACTIVE'],
    ]);
  });
});

describe('UC06-INQ-7 hasPendingInquiry', () => {
  it('is false for no inquiries and for expired ones only', () => {
    expect(hasPendingInquiry([], 'ACTIVE')).toBe(false);
    expect(hasPendingInquiry([{ status: 'EXPIRED' }], 'ACTIVE')).toBe(false);
    expect(
      hasPendingInquiry(
        [{ status: 'EXPIRED' }, { status: 'EXPIRED' }],
        'ACTIVE',
      ),
    ).toBe(false);
  });

  it('is true when at least one inquiry is pending', () => {
    expect(hasPendingInquiry([{ status: 'PENDING' }], 'ACTIVE')).toBe(true);
    expect(
      hasPendingInquiry(
        [{ status: 'EXPIRED' }, { status: 'PENDING' }],
        'ACTIVE',
      ),
    ).toBe(true);
  });
});

describe('UC-07 inquiryStatus', () => {
  it.each([
    ['ACTIVE', 'PENDING'],
    ['SCHEDULED', 'PENDING'],
    ['WITHDRAWN', 'EXPIRED'],
    ['EXPIRED', 'EXPIRED'],
  ] as const)(
    'a PENDING inquiry of a %s offer reads as %s, without a write',
    (offer, expected) => {
      expect(inquiryStatus('PENDING', offer)).toBe(expected);
      expect(hasPendingInquiry([{ status: 'PENDING' }], offer)).toBe(
        expected === 'PENDING',
      );
    },
  );

  it('keeps a stored EXPIRED inquiry expired whatever the offer state', () => {
    expect(inquiryStatus('EXPIRED', 'ACTIVE')).toBe('EXPIRED');
  });
});

describe('UC06-INQ-1/2/6 inquiryAvailability', () => {
  it('lets only a foreign reader without a pending inquiry send one', () => {
    expect(
      inquiryAvailability({ isOwner: false, pendingInquiry: false }),
    ).toEqual({ canSendInquiry: true, reason: null });
  });

  it('applies the priority OWN_OFFER > INQUIRY_PENDING', () => {
    expect(
      inquiryAvailability({ isOwner: true, pendingInquiry: true }),
    ).toEqual({ canSendInquiry: false, reason: 'OWN_OFFER' });
    expect(
      inquiryAvailability({ isOwner: true, pendingInquiry: false }),
    ).toEqual({ canSendInquiry: false, reason: 'OWN_OFFER' });
    expect(
      inquiryAvailability({ isOwner: false, pendingInquiry: true }),
    ).toEqual({ canSendInquiry: false, reason: 'INQUIRY_PENDING' });
  });

  it('keeps canSendInquiry === (reason === null) in all 4 combinations and allows exactly one', () => {
    let allowed = 0;
    for (const isOwner of [false, true])
      for (const pendingInquiry of [false, true]) {
        const result = inquiryAvailability({ isOwner, pendingInquiry });
        expect(result.canSendInquiry).toBe(result.reason === null);
        if (result.reason !== null)
          expect(
            InquiryUnavailableReasonSchema.safeParse(result.reason),
          ).toHaveProperty('success', true);
        if (result.canSendInquiry) allowed += 1;
      }
    expect(allowed).toBe(1);
  });
});
