import type { Page } from '@playwright/test';

/**
 * Marks the Quick-Start guide as already seen so a first-visit modal never sits on top of a suite
 * that is testing something else. Runs before every navigation and reload of this page.
 * (`m7-gallery-offline.spec.ts` deliberately does NOT use this: it tests the real first visit.)
 */
export async function skipOnboarding(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('claypen.onboardingSeen', '1');
    } catch {
      // Storage unavailable: the guide is then treated as seen anyway.
    }
  });
}

/**
 * Types an exact Paint Opacity (percent) into the inspector slider's value pill. The default (45 %) is a
 * calm glaze on purpose; pixel-counting specs want clearly saturated colour, so they raise it.
 */
export async function setPaintOpacity(page: Page, percent: number): Promise<void> {
  await page.getByRole('button', { name: /^Opacity: .*Tap to type an exact value/ }).click();
  const input = page.getByLabel('Opacity exact value');
  await input.fill(String(percent));
  await input.press('Enter');
}
