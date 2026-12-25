import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AccountDeletion, Session } from '@anico/shared-schemas';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { formatDateTime } from '@/shared/lib/format';
import { renderApp } from './render-app';
import { server, sessionFor } from './server';

const deletion: AccountDeletion = {
  requestedAt: '2026-12-25T10:00:00.000Z',
  scheduledFor: '2027-01-01T10:00:00.000Z',
};

/** Auth API, které si žádost pamatuje; mutace bez CSRF tokenu odmítne. */
function accountApi(overrides: Partial<Session> = {}) {
  const calls: string[] = [];
  let pending = overrides.accountDeletion;
  const guarded = (request: Request, change: () => Response) => {
    calls.push(request.method);
    return request.headers.get('X-CSRF-Token') === 'csrf-token'
      ? change()
      : HttpResponse.json({ error: 'CSRF_REJECTED' }, { status: 403 });
  };
  server.use(
    http.get('/api/auth/session', () => {
      const { accountDeletion: _initial, ...session } = sessionFor(
        overrides.identity?.roles,
        overrides,
      );
      return HttpResponse.json({
        ...session,
        ...(pending ? { accountDeletion: pending } : {}),
      });
    }),
    http.post('/api/auth/account/deletion', ({ request }) =>
      guarded(request, () => {
        pending = deletion;
        return HttpResponse.json(deletion);
      }),
    ),
    http.delete('/api/auth/account/deletion', ({ request }) =>
      guarded(request, () => {
        pending = undefined;
        return new HttpResponse(null, { status: 204 });
      }),
    ),
  );
  return calls;
}

const openDialog = async () => {
  await userEvent.click(
    await screen.findByRole('button', { name: 'Smazat účet' }),
  );
  return screen.findByRole('dialog', { name: 'Smazat účet?' });
};

describe('smazání účtu', () => {
  it('požádá až po potvrzení s důsledky a ukáže termín', async () => {
    const calls = accountApi();
    renderApp('/ucet');
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('potom už data obnovit nejde');
    expect(dialog).toHaveTextContent('Smažou se vaše zvířata');
    expect(calls).toEqual([]);

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Požádat o smazání' }),
    );

    expect(
      await screen.findByText(formatDateTime(deletion.scheduledFor)),
    ).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole('button', { name: 'Smazat účet' }),
    ).not.toBeInTheDocument();
    expect(calls).toEqual(['POST']);
  });

  it('zavření dialogu nic neodešle', async () => {
    const calls = accountApi();
    renderApp('/ucet');
    const dialog = await openDialog();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Zrušit' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(calls).toEqual([]);
  });

  it('podanou žádost jde zrušit a účet zůstane', async () => {
    const calls = accountApi({ accountDeletion: deletion });
    renderApp('/ucet');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Ponechat účet' }),
    );
    expect(
      await screen.findByRole('button', { name: 'Smazat účet' }),
    ).toBeVisible();
    expect(calls).toEqual(['DELETE']);
  });

  it('bez čerstvého přihlášení poradí a uživatele neodhlásí', async () => {
    accountApi();
    server.use(
      http.post('/api/auth/account/deletion', () =>
        HttpResponse.json({ error: 'RECENT_LOGIN_REQUIRED' }, { status: 401 }),
      ),
    );
    const { router } = renderApp('/ucet');
    const dialog = await openDialog();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Požádat o smazání' }),
    );
    expect(
      await within(dialog).findByText(/nejdřív odhlaste a znovu přihlaste/),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe('/ucet');
  });

  it('neúspěšné zrušení ohlásí a termín nechá zobrazený', async () => {
    accountApi({ accountDeletion: deletion });
    server.use(
      http.delete('/api/auth/account/deletion', () => HttpResponse.error()),
    );
    renderApp('/ucet');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Ponechat účet' }),
    );
    expect(await screen.findByText(/Změnu se nepodařilo uložit/)).toBeVisible();
    expect(
      screen.getByText(formatDateTime(deletion.scheduledFor)),
    ).toBeVisible();
  });

  it('vlastníkovi smazání nenabídne', async () => {
    accountApi({ identity: sessionFor(['breeder', 'owner']).identity });
    renderApp('/ucet');
    expect(
      await screen.findByText('Účet vlastníka AniCo takto smazat nejde.'),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Smazat účet' }),
    ).not.toBeInTheDocument();
  });

  it('místní vývojové relaci smazání nenabídne', async () => {
    accountApi({ canManageAccounts: false });
    renderApp('/ucet');
    await screen.findByText(/Při místním vývoji se propojení nespravuje/);
    expect(
      screen.queryByRole('heading', { name: 'Smazání účtu' }),
    ).not.toBeInTheDocument();
  });
});
