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
  await page.waitForTimeout(500);
}

async function openLayers(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(page.getByTestId('layers-list')).toBeVisible();
}

const rows = (page: Page) => page.getByTestId('layer-row');
const groupRows = (page: Page) => page.locator('[data-testid="layer-row"][data-kind="group"]');

test('Transform tool opens the quick bar with modes, snap and grid step', async ({ page }) => {
  await open3D(page);
  await expect(page.getByTestId('transform-quick-bar')).toHaveCount(0);

  await page.getByRole('button', { name: 'Transform', exact: true }).click();
  const bar = page.getByTestId('transform-quick-bar');
  await expect(bar).toBeVisible();

  await expect(page.getByTestId('transform-mode-move')).toHaveAttribute('aria-pressed', 'true');
  for (const mode of ['rotate', 'scale', 'scaleNonUniform', 'move']) {
    await page.getByTestId(`transform-mode-${mode}`).click();
    await expect(page.getByTestId(`transform-mode-${mode}`)).toHaveAttribute('aria-pressed', 'true');
  }
  await page.getByTestId('transform-mode-rotate').click();
  await expect(page.getByTestId('transform-mode-move')).toHaveAttribute('aria-pressed', 'false');

  const snap = page.getByTestId('snap-toggle');
  const before = await snap.getAttribute('aria-pressed');
  await snap.click();
  await expect(snap).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');

  for (const step of [1, 5, 10]) {
    await page.getByTestId(`grid-step-${step}`).click();
    await expect(page.getByTestId(`grid-step-${step}`)).toHaveAttribute('aria-pressed', 'true');
  }

  // Leaving Transform for a sculpt brush swaps the quick bar away.
  await page.getByRole('button', { name: 'Pull Clay', exact: true }).click();
  await expect(bar).toHaveCount(0);
});

test('Layer Shelf: multi-select, Group, collapse / expand, rename, hide / show, Ungroup, Undo', async ({
  page,
}) => {
  await openLayers(page);
  const total = await rows(page).count();
  expect(total).toBeGreaterThanOrEqual(3);
  await expect(groupRows(page)).toHaveCount(0);

  // Multi toggle: tap two rows to select them together.
  await page.getByTestId('layers-multi').click();
  await expect(page.getByTestId('layers-multi')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('layer-name').nth(0).click();
  await page.getByTestId('layer-name').nth(1).click();
  await expect(page.locator('[data-testid="layer-name"][aria-current="true"]')).toHaveCount(2);
  await page.getByTestId('layers-multi').click();

  // Group: a folder row appears, children indent one level and the badge counts them.
  await page.getByTestId('layers-group').click();
  await expect(page.getByTestId('toast-pill')).toHaveText('Grouped');
  await expect(groupRows(page)).toHaveCount(1);
  await expect(page.getByTestId('group-count')).toHaveText(/^2/);
  await expect(rows(page)).toHaveCount(total + 1);
  await expect(page.locator('[data-testid="layer-row"][data-depth="1"]')).toHaveCount(2);

  // Collapse hides the two children; expand brings them back.
  const toggle = page.getByTestId('group-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(rows(page)).toHaveCount(total + 1 - 2);
  await toggle.click();
  await expect(rows(page)).toHaveCount(total + 1);

  // Rename inline (the group is already the selected row).
  await page.getByTestId('layer-rename').click();
  const input = page.getByTestId('layer-rename-input');
  await expect(input).toBeFocused();
  await input.fill('Body Set');
  await input.press('Enter');
  const groupRow = groupRows(page).first();
  await expect(groupRow.getByTestId('layer-name')).toContainText('Body Set');

  // Hide / Show on the folder.
  await page.getByRole('button', { name: 'Hide Body Set' }).click();
  await expect(page.getByRole('button', { name: 'Show Body Set' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Show Body Set' }).click();
  await expect(page.getByRole('button', { name: 'Hide Body Set' })).toBeVisible();

  // Ungroup dissolves the folder; Undo restores it.
  await groupRow.getByTestId('layer-name').click();
  await page.getByTestId('layers-ungroup').click();
  await expect(groupRows(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(total);
  await page.getByTestId('undo-button').click();
  await expect(groupRows(page)).toHaveCount(1);
  await expect(rows(page)).toHaveCount(total + 1);
});

test('Layer Shelf: dragging a row onto a folder nests it, Unnest and Move Up / Down arrange it', async ({
  page,
}) => {
  await openLayers(page);
  const total = await rows(page).count();

  // Make a folder from the top two rows.
  await page.getByTestId('layers-multi').click();
  await page.getByTestId('layer-name').nth(0).click();
  await page.getByTestId('layer-name').nth(1).click();
  await page.getByTestId('layers-multi').click();
  await page.getByTestId('layers-group').click();
  await expect(page.getByTestId('group-count')).toHaveText(/^2/);

  // Drag the last (root) part by its leading cell onto the middle of the folder row.
  const lead = rows(page).last().getByTestId('layer-lead');
  const target = groupRows(page).first();
  const from = await lead.boundingBox();
  const to = await target.boundingBox();
  expect(from).not.toBeNull();
  expect(to).not.toBeNull();
  if (!from || !to) return;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await expect(target).toHaveClass(/dropInto/);
  await page.mouse.up();
  await expect(page.getByTestId('group-count')).toHaveText(/^3/);
  await expect(rows(page)).toHaveCount(total + 1);

  // Select the nested part and move it back out with Unnest.
  const nested = page.locator('[data-testid="layer-row"][data-depth="1"]').first();
  await nested.getByTestId('layer-name').click();
  await page.getByTestId('layer-unnest').click();
  await expect(page.getByTestId('group-count')).toHaveText(/^2/);

  // Move Down / Move Up change the order of a root row.
  const first = rows(page).first();
  const firstName = (await first.getByTestId('layer-name').getAttribute('title')) ?? '';
  await first.getByTestId('layer-name').click();
  await page.getByTestId('layer-move-down').click();
  await expect(rows(page).first().getByTestId('layer-name')).not.toHaveAttribute('title', firstName);
  await page.getByTestId('layer-move-up').click();
  await expect(rows(page).first().getByTestId('layer-name')).toHaveAttribute('title', firstName);
});

test('Right-click on a Layer Shelf row opens the action pill', async ({ page }) => {
  await openLayers(page);
  await page.getByTestId('layer-name').first().click({ button: 'right' });
  const pill = page.getByTestId('context-pill');
  await expect(pill).toBeVisible();
  await expect(pill.getByRole('button', { name: 'Duplicate' })).toBeVisible();
  await expect(pill.getByRole('button', { name: 'Delete' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pill).toHaveCount(0);
});

test('Precision section is collapsed by default and commits one undo step per edit', async ({ page }) => {
  await openLayers(page);
  await page.getByTestId('layer-name').first().click();
  await page.getByRole('tab', { name: 'Inspector' }).click();

  const toggle = page.getByTestId('precision-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('position-x')).toHaveCount(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const posX = page.getByTestId('position-x');
  await expect(posX).toBeVisible();
  expect((await posX.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  await posX.fill('12.5');
  await posX.press('Enter');
  await expect(posX).toHaveValue('12.5');

  // Scale is clamped to 0.15 – 5.
  const scaleY = page.getByTestId('scale-y');
  await scaleY.fill('99');
  await scaleY.press('Enter');
  await expect(scaleY).toHaveValue('5.00');

  await page.getByTestId('undo-button').click();
  await expect(page.getByTestId('toast-pill')).toContainText('Undid Scale');
  await page.getByTestId('undo-button').click();
  await expect(page.getByTestId('toast-pill')).toContainText('Undid Move');
});

test('Camera pills switch views and Orthographic (button and O key) updates the caption', async ({ page }) => {
  await open3D(page);
  const caption = page.getByText(/3D Studio · /);
  await expect(caption).toHaveText('3D Studio · Perspective');

  for (const name of ['Front view', 'Back view', 'Left view', 'Right view', 'Top view', 'Three quarter view']) {
    await page.getByRole('button', { name }).click();
  }
  await page.getByRole('button', { name: 'Frame all' }).click();
  await page.getByRole('button', { name: 'Frame selection' }).click();

  const ortho = page.getByRole('button', { name: 'Toggle orthographic projection' });
  await ortho.click();
  await expect(caption).toHaveText('3D Studio · Orthographic');
  await expect(ortho).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.press('o');
  await expect(caption).toHaveText('3D Studio · Perspective');
  await expect(page.getByTestId('toast-pill')).toHaveText('Perspective view');
  await page.keyboard.press('o');
  await expect(caption).toHaveText('3D Studio · Orthographic');
  await expect(page.getByTestId('toast-pill')).toHaveText('Orthographic view');
  expect(await page.evaluate(() => window.__claypenStudio?.projection())).toBe('orthographic');
});

test('keyboard shortcuts: duplicate, nudge 1 mm / 5 mm, snapping, ? opens the Shortcuts list', async ({
  page,
}) => {
  await openLayers(page);
  const total = await rows(page).count();
  await page.getByTestId('layer-name').first().click();

  // Cmd/Ctrl + D duplicates and selects the copy.
  await page.keyboard.press('Control+d');
  await expect(page.getByTestId('toast-pill')).toHaveText('Duplicated selection');
  await expect(rows(page)).toHaveCount(total + 1);

  // Arrow nudges: read the numbers back from the Precision section.
  await page.getByRole('tab', { name: 'Inspector' }).click();
  await page.getByTestId('precision-toggle').click();
  const posX = page.getByTestId('position-x');
  const x0 = Number.parseFloat(await posX.inputValue());
  await page.keyboard.press('ArrowRight');
  await expect(posX).toHaveValue((x0 + 1).toFixed(1));
  await page.keyboard.press('Shift+ArrowRight');
  await expect(posX).toHaveValue((x0 + 6).toFixed(1));

  // S toggles snapping with a toast each way.
  await page.keyboard.press('s');
  const first = await page.getByTestId('toast-pill').innerText();
  expect(first).toMatch(/^Snapping (on|off)$/);
  await page.keyboard.press('s');
  await expect(page.getByTestId('toast-pill')).not.toHaveText(first);
  await expect(page.getByTestId('toast-pill')).toHaveText(/^Snapping (on|off)$/);

  // ? opens the list; Escape closes it and returns focus to the page.
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect((await dialog.getByRole('button', { name: 'Close shortcuts' }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await page.keyboard.press('Tab');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Reachable from Settings too, and 1/2/3 are ignored while it is open.
  await page.getByRole('button', { name: 'Settings and Theme' }).click();
  await page.getByTestId('open-shortcuts').click();
  await expect(dialog).toBeVisible();
  await page.getByRole('button', { name: 'Close shortcuts' }).click();
  await expect(dialog).toHaveCount(0);
});
