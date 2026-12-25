import { Dialog } from '@base-ui/react/dialog';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { apiErrorText } from '@/shared/lib/error-text';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { DateTime } from '@/shared/ui/date-time';
import { ConfirmDialog } from '@/shared/ui/dialog';
import { FieldError } from '@/shared/ui/field';
import { cancelAccountDeletion, requestAccountDeletion } from './api';
import { useCurrentSession } from './guards';
import { sessionQueryKey } from './session';

const errorText = (error: unknown) =>
  apiErrorText(error, {
    codes: {
      RECENT_LOGIN_REQUIRED:
        'Pro smazání účtu se nejdřív odhlaste a znovu přihlaste; žádost pak odešlete do pěti minut.',
      OWNER_ACCOUNT_DELETION_FORBIDDEN:
        'Účet vlastníka AniCo takto smazat nejde.',
    },
    fallback: 'Změnu se nepodařilo uložit. Zkuste to prosím znovu.',
  });

/** Request to delete the account, its schedule and the way back. */
export function AccountDeletionCard() {
  const session = useCurrentSession();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  // The server decides; the session carries the current state of the request.
  const refresh = () =>
    client.invalidateQueries({ queryKey: sessionQueryKey, exact: true });
  const request = useMutation({
    mutationFn: () => requestAccountDeletion(session),
    onSuccess: async () => {
      await refresh();
      setConfirming(false);
    },
  });
  const cancel = useMutation({
    mutationFn: () => cancelAccountDeletion(session),
    onSuccess: refresh,
  });
  const pending = session.accountDeletion;

  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-secondary-foreground">
        Smazání účtu
      </h2>
      {session.identity.roles.includes('owner') ? (
        <p className="mt-1 text-sm text-muted-foreground">
          Účet vlastníka AniCo takto smazat nejde.
        </p>
      ) : pending ? (
        <div className="mt-4 flex flex-col items-start gap-4">
          <Alert variant="warning">
            <TriangleAlert aria-hidden />
            <p>
              Účet se nevratně smaže po{' '}
              <strong>
                <DateTime value={pending.scheduledFor} />
              </strong>
              . Požádali jste o to <DateTime value={pending.requestedAt} />. Do
              té doby můžete AniCo dál používat a žádost zrušit.
            </p>
          </Alert>
          {cancel.error && <FieldError>{errorText(cancel.error)}</FieldError>}
          <Button
            variant="outline"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            {cancel.isPending ? 'Ruším žádost…' : 'Ponechat účet'}
          </Button>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            Smaže váš účet a všechna vaše data v AniCo. Na rozmyšlenou máte sedm
            dní.
          </p>
          <Button
            variant="destructive"
            className="mt-4"
            onClick={() => {
              request.reset();
              setConfirming(true);
            }}
          >
            Smazat účet
          </Button>
        </>
      )}

      <ConfirmDialog
        open={confirming}
        isSaving={request.isPending}
        title="Smazat účet?"
        confirmLabel="Požádat o smazání"
        confirmVariant="destructive"
        onClose={() => setConfirming(false)}
        onConfirm={() => request.mutate()}
        bodyClassName="gap-3 text-sm"
      >
        <Dialog.Description>
          Účet se smaže za sedm dní. Do té doby můžete žádost tady zrušit, potom
          už data obnovit nejde.
        </Dialog.Description>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Smaže se profil chovatele, žádost o ověření a doklad o chovatelské
            stanici.
          </li>
          <li>
            Smažou se vaše zvířata, jejich fotografie, doklady, nabídky a
            poptávky, které k nim přišly.
          </li>
          <li>Poptávky, které jste poslali, zmizí i jejich příjemcům.</li>
          <li>
            Zruší se všechna propojená přihlášení. Příští přihlášení založí nový
            prázdný účet a ověření chovatele začne znovu.
          </li>
        </ul>
        {request.error && <FieldError>{errorText(request.error)}</FieldError>}
      </ConfirmDialog>
    </Card>
  );
}
