import { expect, test, type Locator, type Page } from '@playwright/test';
import { skipOnboarding } from './helpers';

// Phase 4: touch-first tool buttons, zero horizontal toolbar scrolling at every iPad size, a 2D
// Reshape that never pans, and freehand shapes that start out plump and round.

const problems = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  await skipOnboarding(page);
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

const VIEWPORTS = [
  { name: 'iPad Landscape', width: 1194, height: 834 },
  { name: 'iPad Portrait', width: 834, height: 1194 },
  { name: 'Split View', width: 768, height: 1024 },
  { name: 'Slide Over', width: 375, height: 812 },
] as const;

const studio = (page: Page): Locator => page.getByTestId('studio-pane');

async function open3D(page: Page): Promise<void> {
  await page.getByRole('radio', { name: '3D', exact: true }).click();
  await expect(studio(page)).toHaveAttribute('data-clay-ready', 'true', { timeout: 8000 });
  await page.waitForFunction(() => window.__claypenStudio !== undefined);
  await page.waitForTimeout(300);
}

/** The element and everything inside it fits its own width: nothing can be scrolled sideways. */
async function expectNoHorizontalScroll(locator: Locator, what: string): Promise<void> {
  await expect(locator.first(), `${what} is visible`).toBeVisible();
  const { scrollWidth, clientWidth } = await locator.first().evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(scrollWidth, `${what}: scrollWidth ${scrollWidth} <= clientWidth ${clientWidth}`).toBeLessThanOrEqual(clientWidth);
}

/** Every control inside `locator` is a real touch target and stays inside the screen. */
async function expectTouchTargets(page: Page, locator: Locator, what: string, min = 44): Promise<void> {
  const view = page.viewportSize();
  const count = await locator.locator('button').count();
  expect(count, `${what} has buttons`).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const box = await locator.locator('button').nth(i).boundingBox();
    expect(box, `${what} button ${i} is rendered`).not.toBeNull();
    expect(box!.height + 0.5, `${what} button ${i} height`).toBeGreaterThanOrEqual(min);
    expect(box!.width + 0.5, `${what} button ${i} width`).toBeGreaterThanOrEqual(min);
    if (view) expect(box!.x + box!.width, `${what} button ${i} inside the screen`).toBeLessThanOrEqual(view.width + 0.5);
  }
}

async function expectRailTools(page: Page, expected: readonly string[]): Promise<void> {
  const rail = page.locator('[data-tool-rail]');
  const buttons = rail.locator('[data-tool-button]');
  await expect(buttons).toHaveCount(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const btn = buttons.nth(i);
    const box = await btn.boundingBox();
    expect(box, `rail tool ${expected[i]} is rendered`).not.toBeNull();
    expect(box!.width, `${expected[i]} width`).toBeGreaterThanOrEqual(54);
    expect(box!.height, `${expected[i]} height`).toBeGreaterThanOrEqual(54);
    // The name is printed inside the button (not a hover tooltip).
    const label = btn.locator('span');
    await expect(label).toBeVisible();
    await expect(label).toHaveText(expected[i]!);
    const fontSize = await label.evaluate((el) => getComputedStyle(el).fontSize);
    expect(fontSize).toBe('10px');
  }
}

const TOOLS_2D = ['Select', 'Draw', 'Shapes', 'Reshape', 'Limb', 'Eyes', 'Smile'];
const TOOLS_3D = ['Select', 'Move', 'Pull', 'Push', 'Smooth', 'Grab', 'Crease', 'Paint', 'Slice', 'Pipe', 'Remesh'];

for (const vp of VIEWPORTS) {
  test(`${vp.name} (${vp.width}×${vp.height}): big labelled tools and zero horizontal scroll`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await expect(page.getByTestId('sketch-canvas')).toBeVisible();

    // --- 2D: rail + top bar -------------------------------------------------------------
    const rail = page.locator('[data-tool-rail]');
    await expectNoHorizontalScroll(rail, '2D tool rail');
    await expectNoHorizontalScroll(page.locator('[data-top-bar]'), 'top bar');
    await expectRailTools(page, TOOLS_2D);
    // The 2D | Split | 3D segments are 42 px tall inside a 48 px control; every other button is 48.
    await expectTouchTargets(page, page.locator('[data-top-bar]'), 'top bar', 42);
    // The wide rail never needs a hover tooltip: nothing is positioned outside it.
    const pageScroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(pageScroll, 'page does not scroll sideways').toBeLessThanOrEqual(0);

    // --- 3D: rail, every quick bar, camera pills -----------------------------------------
    await open3D(page);
    await expectNoHorizontalScroll(rail, '3D tool rail');
    await expectNoHorizontalScroll(page.locator('[data-top-bar]'), 'top bar (3D)');
    await expectRailTools(page, TOOLS_3D);

    const camera = page.getByTestId('camera-pills');
    if ((await camera.count()) === 0) {
      // Slide Over folds the pills into one "Views" button; open it, then check the full set.
      await expectTouchTargets(page, page.locator('[data-testid="camera-trigger"]').locator('xpath=..'), 'camera trigger');
      await page.getByTestId('camera-trigger').click();
    }
    await expectNoHorizontalScroll(camera, 'camera pills');
    await expectTouchTargets(page, camera, 'camera pills');

    const railBox = await rail.boundingBox();
    expect(railBox).not.toBeNull();
    const bars: Array<[string, string, string]> = [
      ['pull', 'sculpt-quick-bar', 'sculpt quick bar'],
      ['transform', 'transform-quick-bar', 'transform quick bar'],
      ['slice', 'slice-quick-bar', 'slice quick bar'],
      ['pipe', 'pipe-quick-bar', 'pipe quick bar'],
    ];
    for (const [tool, testId, what] of bars) {
      await page.getByTestId(`tool-3d-${tool}`).click();
      const bar = page.getByTestId(testId);
      await expectNoHorizontalScroll(bar, what);
      await expectTouchTargets(page, bar, what);
      // Quick bars sit clear of the (wider) tool rail and never run off the screen.
      const box = await bar.boundingBox();
      expect(box, `${what} rendered`).not.toBeNull();
      expect(box!.x, `${what} clears the rail`).toBeGreaterThanOrEqual(railBox!.x + railBox!.width);
      expect(box!.x + box!.width, `${what} inside the screen`).toBeLessThanOrEqual(vp.width + 0.5);
    }
  });
}

// --------------------------------------------------------------------------------------------
// 2D Reshape never pans
// --------------------------------------------------------------------------------------------

async function toClient2D(page: Page, u: number, v: number): Promise<[number, number]> {
  await page.waitForFunction(() => window.__claypenSketch !== undefined);
  return page.evaluate(([a, b]) => window.__claypenSketch?.toClient(a ?? 0, b ?? 0) ?? [0, 0], [u, v] as const);
}

async function drawLoop(page: Page, cx: number, cy: number, r: number): Promise<void> {
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  const [sx, sy] = await toClient2D(page, cx + r, cy);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  for (let i = 1; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2 * 0.97;
    const [px, py] = await toClient2D(page, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    await page.mouse.move(px, py);
  }
  await page.mouse.up();
}

async function dragAcross(page: Page, from: [number, number], dx: number, dy: number): Promise<void> {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(from[0] + (dx * i) / 12, from[1] + (dy * i) / 12);
  }
  await page.mouse.up();
}

test('2D Reshape: dragging empty canvas never pans (0 px drift); Select still pans', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();

  await drawLoop(page, 30, 82, 10);
  await page.getByRole('button', { name: 'Reshape', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reshape', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const canvas = await page.getByTestId('sketch-canvas').boundingBox();
  expect(canvas).not.toBeNull();
  // Empty canvas near the top-right corner: well clear of every part.
  const start: [number, number] = [canvas!.x + canvas!.width - 260, canvas!.y + 150];
  const before = await toClient2D(page, 0, 50);

  await dragAcross(page, start, 150, 0);
  await dragAcross(page, [start[0] + 150, start[1]], -150, 150);
  await dragAcross(page, [start[0], start[1] + 150], 0, -100);

  const after = await toClient2D(page, 0, 50);
  expect(Math.abs(after[0] - before[0]), 'no horizontal drift').toBeLessThan(0.01);
  expect(Math.abs(after[1] - before[1]), 'no vertical drift').toBeLessThan(0.01);

  // The same drag with Select pans the canvas, so the test above is not passing by accident.
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await dragAcross(page, start, 150, 0);
  const panned = await toClient2D(page, 0, 50);
  expect(Math.abs(panned[0] - before[0]), 'Select pans').toBeGreaterThan(50);
});

test('2D Reshape: a vertex handle still drags its point, with the canvas held still', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  await drawLoop(page, 30, 82, 10);
  await page.getByRole('button', { name: 'Reshape', exact: true }).click();

  const before = await toClient2D(page, 0, 50);
  // The loop's right-most point sits at (40, 82): grab it and pull it outwards.
  const [hx, hy] = await toClient2D(page, 40, 82);
  await dragAcross(page, [hx, hy], 60, -30);
  const after = await toClient2D(page, 0, 50);
  expect(Math.abs(after[0] - before[0])).toBeLessThan(0.01);
  expect(Math.abs(after[1] - before[1])).toBeLessThan(0.01);
  // The drag edited the loop (a Reshape undo step on top of the drawing), it did not pan.
  await expect(page.getByTestId('undo-button')).toHaveAttribute('title', /^Undo .*(Reshape|Move|point)/i);
});

// --------------------------------------------------------------------------------------------
// A freehand loop is plump and round by default
// --------------------------------------------------------------------------------------------

test('a freehand loop becomes a plump, rounded 3D shape (not a flat slab)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  await drawLoop(page, -30, 82, 12);
  await open3D(page);

  const handle = await page.waitForFunction(() => {
    const parts = window.__claypenStudio?.partList() ?? [];
    const free = parts.find((p) => p.shape === 'freehand' && p.triangles > 0);
    return free ? free.id : false;
  });
  const id = (await handle.jsonValue()) as string;
  const b = await page.evaluate((pid) => window.__claypenStudio?.partBounds(pid) ?? null, id);
  expect(b).not.toBeNull();
  const xSpan = b![3]! - b![0]!;
  const ySpan = b![4]! - b![1]!;
  const zSpan = b![5]! - b![2]!;
  const xySpan = Math.max(xSpan, ySpan);
  expect(xySpan).toBeGreaterThan(15);
  expect(zSpan / xySpan, `zSpan ${zSpan.toFixed(1)} / xySpan ${xySpan.toFixed(1)}`).toBeGreaterThan(0.55);
});
