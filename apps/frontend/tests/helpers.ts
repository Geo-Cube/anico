import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

/** Odpověď API čeká na `release`; `done` se splní, až ji MSW odešle. */
export function heldResponse(response: () => Response) {
  let release!: () => void;
  let sent!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const done = new Promise<void>((resolve) => (sent = resolve));
  return {
    release,
    done,
    handler: async () => {
      await gate;
      sent();
      return response();
    },
  };
}

/** Doběhnutí zpožděné odpovědi včetně jejích callbacků. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

type User = {
  click: UserEvent['click'];
  keyboard: (text: string) => Promise<unknown>;
};

/**
 * Vybere položku z `Select`/`SearchSelect` (Base UI): otevře seznam, klikne na
 * položku a počká, až se seznam zavře. Klik během zavírání předchozího seznamu
 * (výběr, Escape) by Base UI spolklo, proto se na zavření čeká i předem.
 */
export async function chooseOption(
  control: HTMLElement,
  option: string | RegExp,
  user: User = userEvent,
) {
  await waitFor(() => {
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(control).toHaveAttribute('aria-expanded', 'false');
  });
  await user.click(control);
  const listbox = await screen.findByRole('listbox');
  const item = within(listbox).getByRole('option', { name: option });
  // Base UI chvíli po otevření blokuje klepnutí (`pointer-events: none`) proti
  // náhodnému výběru dokončením otevíracího kliku.
  await waitFor(() => expect(acceptsPointer(item)).toBe(true));
  await user.click(item);
  await waitFor(() =>
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument(),
  );
}

function acceptsPointer(element: Element) {
  for (let node: Element | null = element; node; node = node.parentElement)
    if (getComputedStyle(node).pointerEvents === 'none') return false;
  return true;
}

/** Segmenty pole `DatePicker`/`DateTimePicker` podle jeho názvu (skupina). */
export const dateSegments = (name: string | RegExp) =>
  within(screen.getByRole('group', { name })).getAllByRole('spinbutton');

/**
 * Vyplní datum (`YYYY-MM-DD`) nebo datum a čas (`YYYY-MM-DDTHH:mm`) po segmentech
 * jako uživatel: den, měsíc, rok, hodina, minuta.
 */
export async function typeDate(
  name: string | RegExp,
  value: string,
  user: User = userEvent,
) {
  const [date, time] = value.split('T');
  const [year, month, day] = date!.split('-');
  const parts = [day, month, year, ...(time ? time.split(':') : [])];
  // Pole se načítá líně. Prázdné segmenty není potřeba klikat ani mazat.
  const field = await screen.findByRole('group', { name });
  const segments = within(field).getAllByRole('spinbutton');
  for (const segment of segments) {
    if (segment.hasAttribute('data-placeholder')) continue;
    const digits = segment.textContent.length;
    await user.click(segment);
    await user.keyboard('{Backspace}'.repeat(digits));
  }
  await user.click(segments[0]!);
  await user.keyboard(parts.join(''));
}
