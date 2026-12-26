import type { AnimalDocument } from '@anico/shared-schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, FileX } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { animalKey, animalQuery } from '@/features/animals/api';
import type { ResultState } from '@/features/animals/ResultMessage';
import { sessionGuard, useCurrentSession } from '@/features/auth';
import { cn } from '@/shared/lib/cn';
import { Alert } from '@/shared/ui/alert';
import { actionsClassName, Button, buttonVariants } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { DateTime } from '@/shared/ui/date-time';
import { PageHeader } from '@/shared/ui/page-header';
import {
  InlineQueryError,
  LoadingText,
  StatePanel,
} from '@/shared/ui/state-panel';
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_TYPE_LABEL,
  documentConflict,
  documentErrorText,
  documentsKey,
  fileProblem,
  historyQuery,
  replaceDocument,
} from './api';
import { DetailBackLink } from './DocumentHistoryPage';
import { AssessmentChip, FileActions, RejectionReason } from './DocumentParts';

const FILE_INPUT_ID = 'replacement-file';
const REPLACED_MEANWHILE =
  'Doklad už byl mezitím doplněn. Zobrazuji aktuální stav.';

/** WF 09: nová verze jen nad aktuální zamítnutou verzí (UC-03/4, A3). */
export function DocumentReplacePage() {
  const { animalId = '', documentId = '' } = useParams();
  const query = useQuery(historyQuery(animalId, documentId));
  const animal = useQuery(animalQuery(animalId));
  const [changedDocumentId, setChangedDocumentId] = useState<string | null>(
    null,
  );
  const target = query.data?.versions.find(({ id }) => id === documentId);
  if (animal.data?.active === false)
    return <Navigate to={`/zvirata/${animalId}`} replace />;
  return (
    <section className="mx-auto max-w-3xl space-y-8">
      <div className="space-y-4">
        <DetailBackLink animalId={animalId} />
        <PageHeader
          eyebrow="Doplnění dokladu"
          title={
            target
              ? `Doplnit doklad: ${DOCUMENT_TYPE_LABEL[target.documentType]}`
              : 'Doplnit doklad'
          }
          description="Nahrajte opravený soubor. Vznikne nová verze dokladu, původní verze i její výsledek zůstanou v historii."
        />
      </div>
      {changedDocumentId === documentId && (
        <Alert variant="error">{REPLACED_MEANWHILE}</Alert>
      )}
      {query.isPending ? (
        <LoadingText>Načítám doklad…</LoadingText>
      ) : query.isError ? (
        <InlineQueryError
          message={documentErrorText(query.error)}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !target ? (
        <InlineQueryError message="Doklad nebyl nalezen." />
      ) : target.isCurrent && target.assessmentStatus === 'REJECTED' ? (
        <ReplaceForm
          key={documentId}
          animalId={animalId}
          rejected={target}
          onReplaced={() => setChangedDocumentId(documentId)}
        />
      ) : (
        <StatePanel
          icon={<FileX />}
          title="Tento doklad už nelze doplnit"
          action={
            <Link
              to={`/zvirata/${animalId}/doklady/${documentId}`}
              className={buttonVariants({ variant: 'outline' })}
            >
              Zobrazit historii verzí
            </Link>
          }
        >
          {target.isCurrent
            ? 'Doplnit lze jen zamítnutý doklad. Tento doklad čeká na posouzení nebo byl schválen.'
            : 'Tato verze už byla nahrazena novější verzí. Doplnit lze jen aktuální zamítnutou verzi.'}
        </StatePanel>
      )}
    </section>
  );
}

function ReplaceForm({
  animalId,
  rejected,
  onReplaced,
}: {
  animalId: string;
  rejected: AnimalDocument;
  onReplaced: () => void;
}) {
  const session = useCurrentSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const detail = `/zvirata/${animalId}`;
  const problem = file
    ? fileProblem(file)
    : submitted
      ? 'Vyberte soubor s opraveným dokladem.'
      : null;

  const mutation = useMutation({
    mutationFn: async (selected: File) => {
      const guard = sessionGuard(client);
      await replaceDocument(animalId, rejected.id, selected, session.csrfToken);
      return guard;
    },
    onSuccess: async (guard) => {
      if (!guard.isCurrent()) return;
      await client.invalidateQueries({ queryKey: animalKey });
      if (!guard.isCurrent()) return;
      void navigate(detail, {
        state: {
          result: `Nová verze dokladu ${DOCUMENT_TYPE_LABEL[rejected.documentType]} byla odeslána k posouzení.`,
        } satisfies ResultState,
      });
    },
    // Zachovej oznámení i po odmontování formuláře po obnovení historie.
    onError: async (error) => {
      const conflict = documentConflict(error);
      if (!conflict) return;
      const current = conflict.current;
      if (
        current &&
        (current.id !== rejected.id || current.assessmentStatus !== 'REJECTED')
      )
        onReplaced();
      await client.invalidateQueries({ queryKey: documentsKey(animalId) });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (!file || fileProblem(file)) return;
    mutation.mutate(file);
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <fieldset disabled={mutation.isPending} className="space-y-6">
        <legend className="sr-only">Nová verze dokladu</legend>
        <Card className="space-y-4 rounded-2xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-brand">
              Zamítnutá verze {rejected.versionNumber}
            </h2>
            <AssessmentChip status={rejected.assessmentStatus} />
          </div>
          <p className="text-sm">
            <span className="break-all">{rejected.file.fileName}</span>
            {rejected.reviewedAt && (
              <span className="text-muted-foreground">
                {' '}
                · posouzeno <DateTime value={rejected.reviewedAt} />
              </span>
            )}
          </p>
          <RejectionReason reason={rejected.rejectionReason} />
          <FileActions document={rejected} />
        </Card>
        <Card className="space-y-4 rounded-2xl p-6">
          <div className="space-y-1.5">
            <p
              id={`${FILE_INPUT_ID}-label`}
              className="block text-sm font-medium"
            >
              Opravený soubor
              <span className="text-destructive" aria-hidden>
                {' '}
                *
              </span>
            </p>
            <label
              className={cn(
                'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed bg-muted/50 px-4 py-6 text-center text-sm transition hover:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
                problem ? 'border-destructive' : 'border-input',
              )}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                setFile(event.dataTransfer.files[0] ?? null);
              }}
            >
              <FileUp className="size-6 text-muted-foreground" aria-hidden />
              <span className="font-medium break-all">
                {file ? file.name : 'Vybrat soubor'}
              </span>
              <span
                id={`${FILE_INPUT_ID}-hint`}
                className="text-xs text-muted-foreground"
              >
                PDF, JPEG nebo PNG, nejvýše 10 MiB
              </span>
              <input
                id={FILE_INPUT_ID}
                type="file"
                accept={DOCUMENT_ACCEPT}
                className="sr-only"
                aria-labelledby={`${FILE_INPUT_ID}-label`}
                aria-required
                aria-invalid={problem ? true : undefined}
                aria-describedby={
                  problem
                    ? `${FILE_INPUT_ID}-hint ${FILE_INPUT_ID}-error`
                    : `${FILE_INPUT_ID}-hint`
                }
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  event.target.value = '';
                }}
              />
            </label>
            {problem && (
              <p
                id={`${FILE_INPUT_ID}-error`}
                className="text-xs font-medium text-destructive"
              >
                {problem}
              </p>
            )}
          </div>
        </Card>
        {mutation.isError && (
          <Alert variant="error" onDismiss={() => mutation.reset()}>
            {documentErrorText(mutation.error)}
          </Alert>
        )}
        <div className={actionsClassName}>
          <Button variant="outline" onClick={() => void navigate(detail)}>
            Zrušit
          </Button>
          <Button type="submit">
            {mutation.isPending ? 'Odesílám…' : 'Odeslat novou verzi'}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
