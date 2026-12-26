import type { RouteObject } from 'react-router';
import { VerifiedBreederGate } from '@/features/animals/VerifiedBreederGate';
import { InquiryDetailPage } from './InquiryDetailPage';
import { MyInquiriesPage } from './MyInquiriesPage';

export const inquiriesRoutes: RouteObject[] = [
  {
    path: 'moje-poptavky',
    element: (
      <VerifiedBreederGate explanation="Poptávky krytí uvidíte, až administrátor schválí vaši žádost o ověření chovatele." />
    ),
    children: [
      { index: true, element: <MyInquiriesPage /> },
      {
        path: 'prijate/:inquiryId',
        element: <InquiryDetailPage direction="prijate" />,
      },
      {
        path: 'odeslane/:inquiryId',
        element: <InquiryDetailPage direction="odeslane" />,
      },
    ],
  },
];
