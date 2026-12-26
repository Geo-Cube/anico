import { expect, test } from './support/fixtures.ts';

/** Pod 640 px se výběr plemene otevírá jako spodní panel (`search-select.tsx`). */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('mobilní výběr plemene se ovládá klávesnicí a vrací fokus na tlačítko', async ({
  seedBreeder,
}) => {
  const { page } = await seedBreeder({ familyName: 'Mobilní' });
  await page.goto('/zvirata/nove');
  const trigger = page.getByRole('combobox', { name: 'Plemeno', exact: true });
  await expect(trigger).toBeEnabled();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  const sheet = page.getByRole('dialog', { name: 'Plemeno' });
  await expect(sheet).toBeVisible();
  // Fokus dostane panel, ne pole (nevyskočí softwarová klávesnice); Tab vede přes Zavřít na hledání.
  await expect(sheet).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(sheet.getByRole('combobox', { name: 'Plemeno' })).toBeFocused();
  await page.keyboard.type('mops');
  await expect(sheet.getByRole('option')).toHaveText(['Mops']);
  await page.keyboard.press('Enter');

  await expect(sheet).toBeHidden();
  await expect(trigger).toHaveText('Mops');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});
