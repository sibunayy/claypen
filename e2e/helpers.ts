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
