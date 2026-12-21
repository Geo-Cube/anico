import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from './render-app';
import { useApprovedBreeder } from './server';

// jsdom nemá matchMedia; okno je užší než `xl`, menu je tedy rozbalovací panel.
beforeEach(() => {
  useApprovedBreeder();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function openMenu(path = '/zvirata') {
  const result = renderApp(path);
  await userEvent.click(
    await screen.findByRole('button', { name: 'Otevřít menu' }),
  );
  return result;
}

const content = () => screen.getByRole('main').parentElement!;

describe('mobilní menu', () => {
  it('po přechodu přes logo se zavře a uvolní stránku', async () => {
    const { router } = await openMenu();
    expect(content()).toHaveAttribute('inert');
    expect(document.body.style.overflow).toBe('hidden');

    await userEvent.click(
      screen.getByRole('link', { name: 'AniCo – přehled' }),
    );

    expect(router.state.location.pathname).toBe('/');
    expect(
      screen.getByRole('button', { name: 'Otevřít menu' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(content()).not.toHaveAttribute('inert');
    expect(document.body.style.overflow).toBe('');
  });

  it('se po návratu v historii znovu neotevře', async () => {
    const { router } = await openMenu();
    await userEvent.click(
      screen.getByRole('link', { name: 'AniCo – přehled' }),
    );

    await act(() => router.navigate(-1));

    expect(router.state.location.pathname).toBe('/zvirata');
    expect(
      screen.getByRole('button', { name: 'Otevřít menu' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(content()).not.toHaveAttribute('inert');
    expect(document.body.style.overflow).toBe('');
  });

  it('se zavře i po výběru odkazu na právě otevřenou stránku', async () => {
    await openMenu('/nabidky');
    const nav = screen.getByRole('navigation', { name: 'Hlavní navigace' });

    await userEvent.click(within(nav).getByRole('link', { name: 'Nabídky' }));

    expect(
      screen.getByRole('button', { name: 'Otevřít menu' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(content()).not.toHaveAttribute('inert');
  });

  it('Escape menu zavře a vrátí fokus na jeho tlačítko', async () => {
    await openMenu();

    await userEvent.keyboard('{Escape}');

    const toggle = screen.getByRole('button', { name: 'Otevřít menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();
    expect(content()).not.toHaveAttribute('inert');
  });
});
