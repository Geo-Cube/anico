import type { RouteObject } from 'react-router';
import { VerifiedBreederGate } from '@/features/animals/VerifiedBreederGate';
import { InquiryDetailPage } from './InquiryDetailPage';
import { ReceivedInquiriesPage } from './ReceivedInquiriesPage';

export const inquiriesRoutes: RouteObject[] = [
  {
    path: 'poptavky',
    element: (
      <VerifiedBreederGate explanation="Poptávky k nabídkám můžete spravovat, až administrátor schválí vaši žádost o ověření chovatele." />
    ),
    children: [
      { index: true, element: <ReceivedInquiriesPage /> },
      { path: ':inquiryId', element: <InquiryDetailPage /> },
    ],
  },
];
