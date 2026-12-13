import { Link } from 'react-router';
import { apiErrorText } from '@/shared/lib/error-text';
import { isApiError } from '@/shared/lib/http';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';

const INQUIRY_ERROR_TEXTS = {
  codes: {
    'Breeder is not verified':
      'Nejdřív musí být ověřen váš chovatelský účet. Bez ověření nelze poptávky spravovat.',
    'Not offer owner':
      'O této poptávce může rozhodnout pouze vlastník příslušné nabídky.',
    'Inquiry already decided':
      'Tato poptávka už byla vyřízena. Rozhodnutí nelze změnit.',
    'Offer is not active': 'Nabídka již není aktivní. Poptávku nelze vyřídit.',
    'Consent required':
      'Pro schválení poptávky je povinný souhlas se zpřístupněním kontaktních údajů.',
  },
  statuses: {
    400: 'Požadavek není platný. Zkontrolujte povinný souhlas a zkuste to znovu.',
    401: 'Přihlášení vypršelo. Přihlaste se prosím znovu.',
    403: 'K této operaci nemáte oprávnění nebo nejste vlastníkem nabídky.',
    404: 'Poptávka nebo nabídka nebyla nalezena.',
    409: 'Poptávka už byla mezitím vyřízena nebo nabídka již není aktivní.',
  },
  fallback:
    'Operaci se nepodařilo uložit. Nic nebylo částečně uloženo; zkuste to prosím znovu.',
};

export function InquiryError({
  error,
  onRetry,
  retrying = false,
  onDismiss,
}: {
  error: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  onDismiss?: () => void;
}) {
  const showAccountLink =
    isApiError(error) &&
    error.status === 403 &&
    error.code === 'Breeder is not verified';

  return (
    <Alert variant="error" {...(onDismiss ? { onDismiss } : {})}>
      <div className="space-y-2">
        <p>{apiErrorText(error, INQUIRY_ERROR_TEXTS)}</p>
        {(onRetry || showAccountLink) && (
          <div className="flex flex-wrap items-center gap-3">
            {onRetry && (
              <Button
                variant="outline"
                size="sm"
                onClick={onRetry}
                disabled={retrying}
              >
                Zkusit znovu
              </Button>
            )}
            {showAccountLink && (
              <Link to="/ucet" className="font-medium underline">
                Přejít na účet
              </Link>
            )}
          </div>
        )}
      </div>
    </Alert>
  );
}
