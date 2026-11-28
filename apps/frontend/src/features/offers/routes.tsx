import type { RouteObject } from 'react-router';
import { VerifiedBreederGate } from '@/features/animals/VerifiedBreederGate';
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
    ],
  },
];
