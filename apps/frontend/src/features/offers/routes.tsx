import type { RouteObject } from 'react-router';
import { VerifiedBreederGate } from '@/features/animals/VerifiedBreederGate';
import { InquiryFormPage } from '@/features/inquiries/InquiryFormPage';
import { InquirySentPage } from '@/features/inquiries/InquirySentPage';
import { CreateOfferPage } from './CreateOfferPage';
import { MyOffersPage } from './MyOffersPage';
import { OfferDetailPage } from './OfferDetailPage';
import { OfferSearchPage } from './OfferSearchPage';

export const offersRoutes: RouteObject[] = [
  {
    path: 'nabidky',
    element: (
      <VerifiedBreederGate explanation="Nabídky ostatních chovatelů uvidíte, až administrátor schválí vaši žádost o ověření chovatele." />
    ),
    children: [
      { index: true, element: <OfferSearchPage /> },
      { path: ':offerId', element: <OfferDetailPage /> },
      { path: ':offerId/poptavka', element: <InquiryFormPage /> },
      { path: ':offerId/poptavka/:inquiryId', element: <InquirySentPage /> },
    ],
  },
  {
    path: 'moje-nabidky',
    element: (
      <VerifiedBreederGate explanation="Nabídky krytí svých zvířat můžete zveřejňovat, až administrátor schválí vaši žádost o ověření chovatele." />
    ),
    children: [
      { index: true, element: <MyOffersPage /> },
      { path: 'nova', element: <CreateOfferPage /> },
    ],
  },
];
