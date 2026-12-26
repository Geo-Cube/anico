import type { RouteObject } from 'react-router';
import { VerifiedBreederGate } from '@/features/animals/VerifiedBreederGate';
import { InquiryContactPage } from './InquiryContactPage';

/**
 * Vlastní route objekt s celou cestou: nezasahuje do rout seznamu a detailu poptávek
 * (US-08), router vybere delší cestu.
 */
export const inquiryContactRoutes: RouteObject[] = [
  {
    path: 'moje-poptavky/:inquiryId/kontakt',
    element: (
      <VerifiedBreederGate explanation="Kontakty uvidíte, až administrátor schválí vaši žádost o ověření chovatele." />
    ),
    children: [{ index: true, element: <InquiryContactPage /> }],
  },
];
