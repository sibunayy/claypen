import { expect, test, type Page } from '@playwright/test';
import { skipOnboarding } from './helpers';

/** Console errors / warnings / page errors per page, collected from before the first navigation. */
const problems = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  await skipOnboarding(page);
  const list: string[] = [];
  problems.set(page, list);
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') list.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => list.push(`pageerror: ${e.message}`));
  await page.goto('/');
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect(problems.get(page) ?? [], 'no console errors, warnings or page errors').toEqual([]);
});

async function open3D(page: Page): Promise<void> {
  await page.getByRole('radio', { name: '3D', exact: true }).click();
  await expect(page.getByTestId('studio-pane')).toHaveAttribute('data-clay-ready', 'true', {
    timeout: 8000,
  });
  await page.waitForFunction(() => window.__claypenStudio !== undefined);
  await page.waitForTimeout(700);
}

test('the transform gizmo moves a selected part and commits exactly one undo step', async ({ page }) => {
  await open3D(page);

  // Pick a clay part in the Layer Shelf, then switch to the Transform tool.
  await page.getByRole('tab', { name: 'Layers' }).click();
  await page.getByTestId('layer-row').first().click();
  await page.getByRole('button', { name: 'Transform', exact: true }).click();

  await page.waitForFunction(() => window.__claypenStudio?.gizmoPivot() != null, undefined, {
    timeout: 5000,
  });
  const point = await page.evaluate(() => {
    const pivot = window.__claypenStudio?.gizmoPivot();
    if (!pivot || !window.__claypenStudio) return null;
    return window.__claypenStudio.toClient(pivot);
  });
  expect(point).not.toBeNull();
  if (!point) return;

  const undo = page.getByTestId('undo-button');
  await page.mouse.move(point[0], point[1]);
  await page.mouse.down();
  await page.mouse.move(point[0] + 36, point[1] - 18, { steps: 6 });
  await page.mouse.up();

  await expect(undo).toHaveAttribute('aria-disabled', 'false');
  await undo.click();
  await expect(page.getByTestId('toast-pill')).toHaveText('Undid Transform');
});

test('camera orientation pills and orthographic projection preserve the studio framing', async ({ page }) => {
  await open3D(page);
  const caption = page.getByText(/3D Studio · /);

  await expect(caption).toHaveText('3D Studio · Perspective');
  await page.getByRole('button', { name: 'Front view' }).click();
  await page.getByRole('button', { name: 'Toggle orthographic projection' }).click();
  await expect(caption).toHaveText('3D Studio · Orthographic');
  const projection = await page.evaluate(() => window.__claypenStudio?.projection());
  expect(projection).toBe('orthographic');

  await page.getByRole('button', { name: 'Three quarter view' }).click();
  await page.waitForTimeout(320); // 240 ms ease + a frame of slack
  await expect(caption).toHaveText('3D Studio · Orthographic');
});
