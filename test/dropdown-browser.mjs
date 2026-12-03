import assert from 'node:assert/strict';

export async function chooseDropdown(trigger, choice) {
  const page = trigger.page();
  trigger = trigger.and(page.locator('button[data-agentic-select="true"]'));
  await trigger.click();
  const id = await trigger.getAttribute('aria-controls');
  assert.ok(id, 'The shared trigger exposes its open menu');
  const menu = page.locator('#' + id);
  const options = menu.getByRole('menuitemradio');
  const value = typeof choice === 'string' ? choice : choice.value;
  const option = value !== undefined ? options.and(page.locator('[value=' + JSON.stringify(value) + ']'))
    : choice.label !== undefined ? menu.getByRole('menuitemradio', { name: choice.label, exact: true })
    : options.nth(choice.index);
  await option.click();
  await menu.waitFor({ state: 'hidden' });
}
