import { expect, test } from '@playwright/test';
import { skipOnboarding } from './helpers';

test.beforeEach(async ({ page }) => {
  await skipOnboarding(page);
});

test('loads Live Split View, switches 2D|Split|3D, drags divider, and picks clay', async ({ page }) => {
  await page.goto('/');

  // 3D pane must never be blank: warm-up silhouette or live clay must be visible within 800 ms
  await expect(
    page.locator('[data-testid="warmup-silhouette"], [data-testid="studio-pane"][data-clay-ready="true"]').first(),
  ).toBeVisible({ timeout: 800 });

  const seg2d = page.getByRole('radio', { name: '2D', exact: true });
  const segSplit = page.getByRole('radio', { name: 'Split', exact: true });
  const seg3d = page.getByRole('radio', { name: '3D', exact: true });

  await expect(seg2d).toBeVisible();
  await expect(segSplit).toBeVisible();
  await expect(seg3d).toBeVisible();
  await expect(segSplit).toHaveAttribute('aria-checked', 'true');

  const divider = page.getByTestId('split-divider');
  await expect(divider).toBeVisible();

  const box = await divider.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 180, startY, { steps: 10 });
    await page.mouse.up();
  }

  // Switch to 2D and back to Split; canvas remains mounted
  await seg2d.click();
  await expect(seg2d).toHaveAttribute('aria-checked', 'true');
  await segSplit.click();
  await expect(segSplit).toHaveAttribute('aria-checked', 'true');

  // Wait for split transition and worker mesh build, then tap clay's unobstructed centre
  await page.waitForTimeout(450);
  const studio = page.getByTestId('studio-pane');
  const sBox = await studio.boundingBox();
  expect(sBox).not.toBeNull();
  if (sBox) {
    await page.mouse.click(sBox.x + (sBox.width - 280) / 2, sBox.y + sBox.height / 2);
  }
  await expect(page.getByText('Picked part')).toBeVisible();
});

test('fits clay and picks part at 375px Slide Over width', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');

  const seg3d = page.getByRole('radio', { name: '3D', exact: true });
  await seg3d.tap();
  await page.waitForTimeout(900);

  const studio = page.getByTestId('studio-pane');
  const sBox = await studio.boundingBox();
  expect(sBox).not.toBeNull();
  if (sBox) {
    // Unobstructed clear centre (88px left rail, 80px top bar, 20px right gutter)
    await page.touchscreen.tap(
      sBox.x + 88 + (sBox.width - 88 - 20) / 2,
      sBox.y + 80 + (sBox.height - 80) / 2,
    );
  }

  await page.getByRole('button', { name: 'Show Inspector' }).tap();
  await expect(page.getByText('Picked part')).toBeVisible();
});
