import { expect, test, type Locator, type Page } from '@playwright/test';
import { STARTER_PRESETS, type StarterPresetId } from '../src/core/presets/starterPresets';
import { projectToText, serializeProjectJson } from '../src/io/projectJson';
import { skipOnboarding } from './helpers';

/** Playwright's file payload wants a Node Buffer; reach it without pulling in Node typings. */
function nodeBuffer(bytes: Uint8Array): Uint8Array {
  const g = globalThis as unknown as { Buffer: { from(data: Uint8Array): Uint8Array } };
  return g.Buffer.from(bytes);
}

// Milestone 7: Quick-Start onboarding, inline title editing + autosave, the My Toys gallery with
// its Starter Presets, and the offline service worker. Every test runs in a brand-new browser
// context, so storage starts completely virgin; `skipOnboarding` is used only where the first-visit
// guide is not what is being tested.

test.describe.configure({ timeout: 90_000 });

/** Console errors / warnings / page errors per page, collected from before the first navigation. */
const problems = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const list: string[] = [];
  problems.set(page, list);
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') list.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => list.push(`pageerror: ${e.message}`));
});

test.afterEach(async ({ page }) => {
  expect(problems.get(page) ?? [], 'no console errors, warnings or page errors').toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const projectTitle = (page: Page): Locator => page.getByTestId('project-title');
const galleryModal = (page: Page): Locator => page.getByTestId('gallery-modal');
const onboarding = (page: Page): Locator => page.getByTestId('onboarding-modal');
const toyCards = (page: Page): Locator => page.getByTestId('toy-card');
const layerRows = (page: Page): Locator => page.getByTestId('layer-row');

async function openStudio(page: Page, options: { skipGuide?: boolean } = {}): Promise<void> {
  if (options.skipGuide !== false) await skipOnboarding(page);
  await page.goto('/');
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  await expect(page.getByTestId('studio-pane')).toHaveAttribute('data-clay-ready', 'true', {
    timeout: 15_000,
  });
}

async function openLayers(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Layers' }).click();
}

async function openGallery(page: Page): Promise<void> {
  await page.getByTestId('my-toys-button').click();
  await expect(galleryModal(page)).toBeVisible();
}

async function startPreset(page: Page, id: StarterPresetId): Promise<void> {
  await openGallery(page);
  await page.getByTestId(`preset-${id}`).click();
  await expect(galleryModal(page)).toBeHidden();
}

function preset(id: StarterPresetId) {
  const found = STARTER_PRESETS.find((p) => p.id === id);
  if (!found) throw new Error(`unknown preset ${id}`);
  return found;
}

/** Layer rows the Layer Shelf shows for a preset: every part plus every folder. */
function expectedRows(id: StarterPresetId): number {
  const doc = preset(id).createDocument();
  return doc.parts.length + doc.groups.length;
}

async function expectTouchTargets(scope: Locator): Promise<void> {
  const buttons = await scope.locator('button:visible').all();
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) {
    const box = await button.boundingBox();
    const name = (await button.getAttribute('aria-label')) ?? (await button.innerText());
    expect(box, `button "${name}" has a box`).not.toBeNull();
    expect(box?.height ?? 0, `"${name}" is at least 44 px tall`).toBeGreaterThanOrEqual(43.5);
    expect(box?.width ?? 0, `"${name}" is at least 44 px wide`).toBeGreaterThanOrEqual(43.5);
  }
}

// ---------------------------------------------------------------------------------------------
// Quick-Start onboarding (virgin storage)
// ---------------------------------------------------------------------------------------------

test('a first visit opens the Quick-Start guide: steps 1 → 2 → 3, Back, Start Sculpting, stays dismissed', async ({
  page,
}) => {
  await openStudio(page, { skipGuide: false });

  const guide = onboarding(page);
  await expect(guide).toBeVisible();
  await expect(guide).toHaveAttribute('aria-modal', 'true');
  await expect(guide).toHaveAttribute('data-step', '1');
  await expect(guide.getByRole('heading', { name: 'Draw flat, sculpt in 3D' })).toBeVisible();
  await expect(guide.getByText('Sketch shapes on the left and watch real clay form live on the right.')).toBeVisible();
  await expect(page.getByTestId('onboarding-back')).toHaveCount(0);
  await expect(page.getByTestId('onboarding-skip')).toBeVisible();
  await expect(page.getByTestId('onboarding-next')).toBeFocused();
  await expectTouchTargets(guide);

  await page.getByTestId('onboarding-next').click();
  await expect(guide).toHaveAttribute('data-step', '2');
  await expect(guide.getByRole('heading', { name: 'Melt, carve & paint' })).toBeVisible();
  await expect(page.getByTestId('onboarding-back')).toBeVisible();
  await expect(page.getByTestId('onboarding-skip')).toBeVisible();

  // Back returns to step 1 ...
  await page.getByTestId('onboarding-back').click();
  await expect(guide).toHaveAttribute('data-step', '1');
  // ... and forward again to the last step.
  await page.getByTestId('onboarding-next').click();
  await page.getByTestId('onboarding-next').click();
  await expect(guide).toHaveAttribute('data-step', '3');
  await expect(guide.getByRole('heading', { name: 'Check & print anywhere' })).toBeVisible();
  await expect(page.getByTestId('onboarding-next')).toHaveText('Start Sculpting');
  await expectTouchTargets(guide);

  await page.getByTestId('onboarding-next').click();
  await expect(guide).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('claypen.onboardingSeen'))).toBe('1');

  // Stays dismissed after a reload.
  await page.reload();
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  await page.waitForTimeout(400);
  await expect(onboarding(page)).toHaveCount(0);
});

test('Skip (and Escape) dismiss the guide on a first visit and remember it', async ({ page, browser }) => {
  await openStudio(page, { skipGuide: false });
  await expect(onboarding(page)).toBeVisible();
  await page.getByTestId('onboarding-skip').click();
  await expect(onboarding(page)).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('claypen.onboardingSeen'))).toBe('1');

  // A second, separate visitor: Escape is Skip.
  const other = await browser.newContext({ viewport: { width: 1194, height: 834 }, hasTouch: true });
  const page2 = await other.newPage();
  try {
    await page2.goto('/');
    await expect(page2.getByTestId('onboarding-modal')).toBeVisible();
    // Focus lands on the main button once the dialog's keyboard handling is wired up.
    await expect(page2.getByTestId('onboarding-next')).toBeFocused();
    await page2.keyboard.press('Escape');
    await expect(page2.getByTestId('onboarding-modal')).toBeHidden();
    expect(await page2.evaluate(() => localStorage.getItem('claypen.onboardingSeen'))).toBe('1');
  } finally {
    await other.close();
  }
});

test('the guide can be reopened any time from Settings → Quick-Start Guide', async ({ page }) => {
  await openStudio(page);
  await expect(onboarding(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Settings and Theme' }).click();
  await page.getByTestId('open-onboarding').click();
  const guide = onboarding(page);
  await expect(guide).toBeVisible();
  await expect(guide).toHaveAttribute('data-step', '1');
  await expect(page.getByTestId('onboarding-next')).toBeFocused();

  // Real focus trap: Tab never leaves the dialog.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    expect(await guide.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  // Backdrop dismisses too.
  await page.getByTestId('onboarding-backdrop').click({ position: { x: 4, y: 4 } });
  await expect(guide).toBeHidden();
});

// ---------------------------------------------------------------------------------------------
// Inline title + autosave
// ---------------------------------------------------------------------------------------------

test('the project title edits inline (44 px field) and autosave restores it, plus a new part, after a reload', async ({
  page,
}) => {
  await openStudio(page);
  const title = projectTitle(page);
  await expect(title).toHaveText('Untitled Toy');
  expect((await title.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);

  // Enter commits.
  await title.click();
  const input = page.getByTestId('project-title-input');
  await expect(input).toBeFocused();
  expect((await input.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
  await input.fill('Sunny Starter');
  await input.press('Enter');
  await expect(title).toHaveText('Sunny Starter');

  // Escape cancels without losing the old title.
  await title.click();
  await page.getByTestId('project-title-input').fill('Nope');
  await page.getByTestId('project-title-input').press('Escape');
  await expect(title).toHaveText('Sunny Starter');
  await expect(page.getByTestId('project-title-input')).toHaveCount(0);

  // An empty name restores the previous one.
  await title.click();
  await page.getByTestId('project-title-input').fill('   ');
  await page.getByTestId('project-title-input').press('Enter');
  await expect(title).toHaveText('Sunny Starter');

  // Blur commits.
  await title.click();
  await page.getByTestId('project-title-input').fill('Blurry Bear');
  await page.getByTestId('project-title-input').press('Tab');
  await expect(title).toHaveText('Blurry Bear');

  // Add a part (duplicate the first layer), then let the debounced autosave land.
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(4);
  await layerRows(page).first().getByTestId('layer-name').click();
  await page.getByTestId('layers-duplicate').click();
  await expect(layerRows(page)).toHaveCount(5);
  await page.waitForTimeout(1500);

  await page.reload();
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  await expect(projectTitle(page)).toHaveText('Blurry Bear');
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(5);
});

test('leaving the page flushes a pending autosave immediately (pagehide)', async ({ page }) => {
  await openStudio(page);
  await projectTitle(page).click();
  await page.getByTestId('project-title-input').fill('Saved On Exit');
  await page.getByTestId('project-title-input').press('Enter');
  await expect(projectTitle(page)).toHaveText('Saved On Exit');

  // No waiting for the debounce: the page "goes away" right now.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'));
  });
  await page.reload();
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  await expect(projectTitle(page)).toHaveText('Saved On Exit');
});

test('every top-bar and tool-rail control is live: no disabled placeholder buttons remain', async ({ page }) => {
  await openStudio(page);

  const myToys = page.getByTestId('my-toys-button');
  await expect(myToys).toBeVisible();
  await expect(myToys).not.toHaveAttribute('aria-disabled', 'true');
  await expect(myToys).not.toHaveAttribute('title', /coming/i);

  const barButtons = await page.locator('[data-top-bar="true"] button').all();
  expect(barButtons.length).toBeGreaterThan(8);
  for (const button of barButtons) {
    const label = (await button.getAttribute('aria-label')) ?? (await button.innerText());
    const title = (await button.getAttribute('title')) ?? '';
    expect(`${label} ${title}`).not.toMatch(/coming|milestone/i);
    // (Playwright's `isDisabled` also reports aria-disabled, so read the real DOM property.)
    expect(await button.evaluate((el) => (el as HTMLButtonElement).disabled)).toBe(false);
    // Undo / Redo are quiet only while there is genuinely nothing to undo or redo.
    if ((await button.getAttribute('aria-disabled')) === 'true') {
      expect(label).toMatch(/^(Undo|Redo)$/);
    }
  }

  await expect(page.locator('[data-tool-rail="true"] button[aria-disabled="true"]')).toHaveCount(0);
  await page.getByTestId('rail-context-3d').click();
  await expect(page.locator('[data-tool-rail="true"] button[aria-disabled="true"]')).toHaveCount(0);
  await expect(page.locator('[data-tool-rail="true"] button:disabled')).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------
// My Toys gallery
// ---------------------------------------------------------------------------------------------

test('My Toys: a glass dialog with the saved-locally subtitle, the five starters and the open toy', async ({
  page,
}) => {
  await openStudio(page);
  await openGallery(page);
  const modal = galleryModal(page);

  await expect(modal).toHaveAttribute('aria-modal', 'true');
  await expect(modal.getByRole('heading', { name: 'My Toys' })).toBeVisible();
  await expect(modal.getByText('Saved on this device · no account needed')).toBeVisible();
  await expect(page.getByTestId('gallery-open-file')).toBeVisible();
  await expect(modal.getByRole('heading', { name: 'Start a New Toy' })).toBeVisible();
  await expect(modal.getByRole('heading', { name: 'Your Toys' })).toBeVisible();

  for (const p of STARTER_PRESETS) {
    await expect(page.getByTestId(`preset-${p.id}`)).toBeVisible();
    await expect(page.getByTestId(`preset-${p.id}`)).toContainText(p.name);
  }

  // The toy that is open right now carries the "Open" pill.
  await expect(toyCards(page)).toHaveCount(1);
  await expect(toyCards(page).first()).toHaveAttribute('data-active', 'true');
  await expect(page.getByTestId('toy-open-pill')).toHaveText('Open');

  await expectTouchTargets(modal);

  // Escape closes, and focus goes back to the My Toys button.
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(page.getByTestId('my-toys-button')).toBeFocused();

  // So does a tap on the backdrop.
  await openGallery(page);
  await page.getByTestId('gallery-backdrop').click({ position: { x: 4, y: 4 } });
  await expect(modal).toBeHidden();
});

test('My Toys: switch between all five starters, and 3D, Layers and the title follow', async ({ page }) => {
  await openStudio(page);
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(4);
  const studioShot = async (): Promise<string> =>
    (await page.getByTestId('studio-pane').screenshot()).toString('base64');
  const before = await studioShot();

  const order: StarterPresetId[] = ['cuteBear', 'rocketShip', 'friendlyMonster', 'deskCharm', 'blankStudio'];
  const shots = new Set<string>([before]);
  for (const id of order) {
    await startPreset(page, id);
    await expect(projectTitle(page)).toHaveText(id === 'blankStudio' ? 'Untitled Toy' : preset(id).name);
    await expect(layerRows(page)).toHaveCount(expectedRows(id));
    await page.waitForTimeout(1600); // the clay re-meshes (coarse → crisp)
    shots.add(await studioShot());
  }
  // Every non-blank toy rendered something visibly different in 3D.
  expect(shots.size).toBeGreaterThanOrEqual(5);

  // The blank plate has nothing to list.
  await expect(page.getByText('No shapes yet')).toBeVisible();

  // Six saved toys now: the starting one plus five more, the open one first.
  await openGallery(page);
  await expect(toyCards(page)).toHaveCount(6);
  await expect(toyCards(page).first()).toHaveAttribute('data-active', 'true');
  await expect(page.getByTestId('toy-open-pill')).toHaveCount(1);

  // Tap a card to switch back to it: the bear returns with its Layers.
  await toyCards(page).filter({ hasText: 'Cute Bear' }).getByTestId('toy-open').click();
  await expect(galleryModal(page)).toBeHidden();
  await expect(projectTitle(page)).toHaveText('Cute Bear');
  await expect(layerRows(page)).toHaveCount(expectedRows('cuteBear'));
});

test('My Toys: Rename, Duplicate and a two-step Delete all work right on the cards', async ({ page }) => {
  await openStudio(page);
  await startPreset(page, 'cuteBear');
  await startPreset(page, 'rocketShip');
  await openGallery(page);
  await expect(toyCards(page)).toHaveCount(3);
  // Cards are tracked by their stable id: while one is being renamed its title text is an input.
  const cardById = (id: string | null): Locator => page.locator(`[data-testid="toy-card"][data-project-id="${id}"]`);
  const bear = cardById(await toyCards(page).filter({ hasText: 'Cute Bear' }).getAttribute('data-project-id'));

  // --- Rename (inline input on the card): Escape keeps the old name, Enter commits.
  await bear.getByTestId('toy-rename').click();
  const rename = bear.getByTestId('toy-rename-input');
  await expect(rename).toBeFocused();
  expect((await rename.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
  await rename.fill('Throwaway');
  await page.keyboard.press('Escape');
  await expect(galleryModal(page)).toBeVisible(); // Escape only cancelled the rename
  await expect(bear.getByTestId('toy-title')).toHaveText('Cute Bear');

  await bear.getByTestId('toy-rename').click();
  await bear.getByTestId('toy-rename-input').fill('Honey Bear');
  await bear.getByTestId('toy-rename-input').press('Enter');
  const honey = toyCards(page).filter({ hasText: 'Honey Bear' });
  await expect(honey).toHaveCount(1);
  await expect(toyCards(page).filter({ hasText: 'Cute Bear' })).toHaveCount(0);

  // --- Duplicate: a new card appears, the open toy stays open.
  await honey.getByTestId('toy-duplicate').click();
  await expect(toyCards(page)).toHaveCount(4);
  await expect(toyCards(page).filter({ hasText: 'Honey Bear copy' })).toHaveCount(1);
  await expect(toyCards(page).filter({ hasText: 'Rocket Ship' }).first()).toHaveAttribute('data-active', 'true');

  // --- Delete needs a second, explicit tap. "Keep" backs out.
  const copy = cardById(await toyCards(page).filter({ hasText: 'Honey Bear copy' }).getAttribute('data-project-id'));
  await copy.getByTestId('toy-delete').click();
  const confirm = copy.getByTestId('toy-delete-confirm');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('Delete?');
  await expectTouchTargets(confirm);
  await confirm.getByTestId('toy-delete-no').click();
  await expect(copy).toHaveCount(1);
  await expect(toyCards(page)).toHaveCount(4);

  await copy.getByTestId('toy-delete').click();
  await copy.getByTestId('toy-delete-yes').click();
  await expect(toyCards(page)).toHaveCount(3);

  // --- Deleting the OPEN toy switches seamlessly to another saved one.
  const rocket = cardById(await toyCards(page).filter({ hasText: 'Rocket Ship' }).getAttribute('data-project-id'));
  await rocket.getByTestId('toy-delete').click();
  await rocket.getByTestId('toy-delete-yes').click();
  await expect(toyCards(page)).toHaveCount(2);
  await expect(page.getByTestId('toy-open-pill')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(galleryModal(page)).toBeHidden();
  await expect(projectTitle(page)).not.toHaveText('Rocket Ship');

  // The renamed toy survived all of that.
  await openGallery(page);
  await expect(toyCards(page).filter({ hasText: 'Honey Bear' })).toHaveCount(1);
});

test('My Toys: deleting every toy leaves a fresh Blank Studio open', async ({ page }) => {
  await openStudio(page);
  await openGallery(page);
  await expect(toyCards(page)).toHaveCount(1);
  await toyCards(page).first().getByTestId('toy-delete').click();
  await toyCards(page).first().getByTestId('toy-delete-yes').click();
  // One card again: a clean plate that is open.
  await expect(toyCards(page)).toHaveCount(1);
  await expect(toyCards(page).first()).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('Escape');
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(0);
  await expect(page.getByText('No shapes yet')).toBeVisible();
});

test('Open File: a .claypen.json becomes its own saved toy and opens', async ({ page }) => {
  await openStudio(page);
  const project = serializeProjectJson(preset('rocketShip').createDocument(), []);
  const bytes = new TextEncoder().encode(projectToText(project));

  await openGallery(page);
  await expect(toyCards(page)).toHaveCount(1);
  await page.getByTestId('gallery-file-input').setInputFiles({
    name: 'My Rocket.claypen.json',
    mimeType: 'application/json',
    buffer: nodeBuffer(bytes),
  });
  await expect(galleryModal(page)).toBeHidden();
  await expect(projectTitle(page)).toHaveText('Rocket Ship');
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(expectedRows('rocketShip'));

  // The toy that was open before is still saved, next to the new one.
  await openGallery(page);
  await expect(toyCards(page)).toHaveCount(2);
  await expect(toyCards(page).first()).toHaveAttribute('data-active', 'true');
  await expect(toyCards(page).filter({ hasText: 'Untitled Toy' })).toHaveCount(1);
});

test('the toy you were on reopens after a reload, and its card shows a real 3D thumbnail', async ({ page }) => {
  await openStudio(page);
  await startPreset(page, 'friendlyMonster');
  await page.waitForTimeout(4200); // thumbnails are captured as the clay settles

  await page.reload();
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  await expect(projectTitle(page)).toHaveText('Friendly Monster');
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(expectedRows('friendlyMonster'));

  await openGallery(page);
  const active = toyCards(page).filter({ hasText: 'Friendly Monster' });
  await expect(active).toHaveAttribute('data-active', 'true');
  const img = active.locator('img');
  await expect(img).toBeVisible();
  expect(await img.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
  const natural = await img.evaluate((el) => (el as HTMLImageElement).naturalWidth);
  expect(natural).toBeGreaterThan(40);
  expect(natural).toBeLessThanOrEqual(320);
});

// ---------------------------------------------------------------------------------------------
// Compact Slide Over (375 px)
// ---------------------------------------------------------------------------------------------

test('at 375 px, My Toys and the Quick-Start guide are reached through Settings', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openStudio(page);
  await expect(page.getByTestId('my-toys-button')).toHaveCount(0); // the compact bar stays slim

  // The title still edits inline without the field covering the 2D | 3D switch.
  await projectTitle(page).click();
  const input = page.getByTestId('project-title-input');
  await expect(input).toBeVisible();
  const inputBox = await input.boundingBox();
  const segmentBox = await page.getByRole('radio', { name: '3D', exact: true }).boundingBox();
  expect((inputBox?.x ?? 0) + (inputBox?.width ?? 0)).toBeLessThanOrEqual((segmentBox?.x ?? 0) + 1);
  await input.fill('Pocket Toy');
  await input.press('Enter');
  await expect(projectTitle(page)).toHaveText('Pocket Toy');

  // Settings → My Toys (Gallery)
  await page.getByRole('button', { name: 'Settings and Theme' }).tap();
  await expect(page.getByTestId('open-gallery')).toBeVisible();
  await page.getByTestId('open-gallery').tap();
  const modal = galleryModal(page);
  await expect(modal).toBeVisible();
  const box = await modal.boundingBox();
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375.5);
  await expect(toyCards(page).filter({ hasText: 'Pocket Toy' })).toHaveCount(1);
  await expectTouchTargets(modal);

  // Starting a preset from the narrow sheet works and closes it.
  await page.getByTestId('preset-rocketShip').tap();
  await expect(modal).toBeHidden();
  await expect(projectTitle(page)).toHaveText('Rocket Ship');

  // Settings → Quick-Start Guide
  await page.getByRole('button', { name: 'Settings and Theme' }).tap();
  await page.getByTestId('open-onboarding').tap();
  const guide = onboarding(page);
  await expect(guide).toBeVisible();
  const guideBox = await guide.boundingBox();
  expect((guideBox?.x ?? -1)).toBeGreaterThanOrEqual(0);
  expect((guideBox?.x ?? 0) + (guideBox?.width ?? 0)).toBeLessThanOrEqual(375.5);
  await expectTouchTargets(guide);
  await page.getByTestId('onboarding-skip').tap();
  await expect(guide).toBeHidden();
});

// ---------------------------------------------------------------------------------------------
// Offline PWA
// ---------------------------------------------------------------------------------------------

test('the service worker caches the whole app (relative URLs) and the studio reopens offline', async ({
  page,
  context,
}) => {
  await openStudio(page);
  await projectTitle(page).click();
  await page.getByTestId('project-title-input').fill('Works Offline');
  await page.getByTestId('project-title-input').press('Enter');
  await expect(projectTitle(page)).toHaveText('Works Offline');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'));
  });

  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));

  // Precache + bundle crawl: shell, icons, manifest, hashed scripts / styles and the geometry worker.
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const names = (await caches.keys()).filter((n) => n.startsWith('claypen-'));
          if (names.length === 0) return [];
          const cache = await caches.open(names[0] ?? '');
          return (await cache.keys()).map((r) => new URL(r.url).pathname);
        }),
      { timeout: 30_000, message: 'the service worker fills its cache' },
    )
    .toEqual(
      expect.arrayContaining([
        '/',
        '/index.html',
        '/manifest.webmanifest',
        '/icon-192.png',
        '/icon-512.png',
        '/apple-touch-icon.png',
        expect.stringMatching(/^\/assets\/index-.*\.js$/),
        expect.stringMatching(/^\/assets\/index-.*\.css$/),
        expect.stringMatching(/^\/assets\/geometryWorker-.*\.js$/),
      ]),
    );

  // Only the current cache version remains.
  expect(await page.evaluate(() => caches.keys())).toEqual(['claypen-v1']);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  await expect(page.getByTestId('studio-pane')).toHaveAttribute('data-clay-ready', 'true', { timeout: 20_000 });
  await expect(projectTitle(page)).toHaveText('Works Offline');

  // Settings says so, quietly.
  await page.getByRole('button', { name: 'Settings and Theme' }).click();
  await expect(page.getByTestId('offline-status')).toHaveAttribute('data-status', 'ready');
  await context.setOffline(false);
});
