import type { RouteObject } from 'react-router';
import { OfferSearchPage } from './OfferSearchPage';

export const offersRoutes: RouteObject[] = [
  {
    path: 'nabidky',
    element: <OfferSearchPage />,
  },
];
