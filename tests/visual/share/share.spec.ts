import { expect, test, type Page } from '@playwright/test';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('sheet motion follows input and reduced motion, and keyboard focus stays in the dialog', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const trigger = button(page, 'Share');
  const dialog = page.getByRole('dialog', { name: 'Share this conversation' });
  await trigger.click();
  await expect(dialog).toHaveCSS('transition-property', 'transform');
  await expect(dialog).toHaveCSS('transition-duration', '0.2s');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  await trigger.press('Enter');
  await expect(dialog).toHaveCSS('transition-duration', '0s');
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, 'Share and copy link')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(page, 'Close share panel')).toBeFocused();
  await page.keyboard.press('Escape');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await trigger.click();
  await expect(dialog).toHaveCSS('transition-duration', '0s');
});
async function open(page: Page, scenario: string) {
  await page.goto('/');
  await page.getByRole('combobox').selectOption(scenario);
  await button(page, 'Share').click();
}

test('retry keeps expiry, confirmed stops retire the link, re-sharing requires a fresh opt-in', async ({ page }) => {
  await open(page, 'Reject first share');
  await expect(button(page, 'Until I stop sharing')).toHaveAttribute('aria-pressed', 'true');
  await button(page, '7 days').click();
  await button(page, 'Share and copy link').click();
  await expect(page.getByRole('alert')).toContainText('Nothing was uploaded');
  await expect(button(page, '7 days')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Share and copy link').click();
  await expect(page.getByRole('heading', { name:'This conversation is shared' })).toBeVisible();
  await expect(page.getByRole('textbox', {name:'Shared link'})).toHaveValue(/example\.invalid/);
  await open(page, 'Shared');
  await button(page, 'Stop sharing').click();
  await expect(page.getByText('3 replies from other people will be deleted too')).toBeVisible();
  await button(page, 'Keep sharing').click();
  await button(page, 'Stop sharing').click();
  await button(page, 'Stop sharing').click();
  await expect(page.getByText('Open · No longer shared')).toBeVisible();
  await button(page, 'Share').click();
  await expect(page.getByRole('heading', {name:'Share again'})).toBeVisible();
  await expect(page.getByRole('checkbox')).not.toBeChecked();
});

test('first share requires a name and Escape returns focus to Share', async ({ page }) => {
  await open(page, 'First name');
  await expect(button(page, 'Share and copy link')).toBeDisabled();
  await page.getByRole('textbox', {name:'Sharing as'}).fill('Ada L.');
  await page.getByRole('textbox', {name:'Sharing as'}).press('Enter');
  await expect(button(page, 'Share and copy link')).toBeEnabled();
  await button(page, 'Change name').click();
  await expect(page.getByRole('textbox', {name:'Sharing as'})).toHaveValue('Ada L.');
  await page.keyboard.press('Escape');
  await expect(button(page, 'Share')).toBeFocused();
});

test('guest returns to the conversation and unavailable sharing stays local', async ({ page }) => {
  await open(page, 'Guest');
  await button(page, 'Email me a code').click();
  await expect(page.getByText(/Open Blob from the Chrome toolbar/)).toBeVisible();
  await button(page, 'Continue with Google').click();
  await expect(page.getByRole('heading', {name:'Sign in to share'})).toBeHidden();
  await expect(page.getByText('Open · Saved on this device')).toBeVisible();
  await open(page, 'Integration unavailable');
  await expect(button(page, 'Share and copy link')).toBeDisabled();
  await expect(page.getByText('Sharing is unavailable in this build.')).toBeVisible();
});
