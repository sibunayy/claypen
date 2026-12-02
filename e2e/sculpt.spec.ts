import { expect, test, type Locator, type Page } from '@playwright/test';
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

const studio = (page: Page): Locator => page.getByTestId('studio-pane');
const undoBtn = (page: Page): Locator => page.getByTestId('undo-button');
const redoBtn = (page: Page): Locator => page.getByTestId('redo-button');
const toast = (page: Page): Locator => page.getByTestId('toast-pill');
const tool = (page: Page, name: string): Locator => page.getByRole('button', { name, exact: true });

async function open3D(page: Page): Promise<void> {
  await page.getByRole('radio', { name: '3D', exact: true }).click();
  await expect(studio(page)).toHaveAttribute('data-clay-ready', 'true', { timeout: 8000 });
  await page.waitForTimeout(900); // coarse → draft → crisp ladder settles
}

/** Centre of the unobstructed 3D clear area (between the rail and the Inspector, below the bar). */
async function clayCentre(page: Page): Promise<[number, number]> {
  const pane = await studio(page).boundingBox();
  const rail = await page.locator('[data-tool-rail="true"]').boundingBox();
  const panel = await page.locator('[data-inspector-panel="true"]').boundingBox();
  const bar = await page.locator('[data-top-bar="true"]').boundingBox();
  if (!pane || !rail || !panel || !bar) throw new Error('layout not ready');
  const left = rail.x + rail.width + 20;
  const right = panel.x - 20;
  const top = bar.y + bar.height + 12;
  return [(left + right) / 2, (top + pane.y + pane.height) / 2];
}

async function drag(page: Page, from: [number, number], to: [number, number], steps = 16): Promise<void> {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps });
  await page.mouse.up();
}

async function sweep(page: Page, dy = 0): Promise<void> {
  const [cx, cy] = await clayCentre(page);
  await drag(page, [cx - 70, cy + dy], [cx + 70, cy + dy]);
}

/** Count of clearly blue-ish (paint) pixels in the clay region, decoded from a page screenshot. */
async function paintPixels(page: Page): Promise<number> {
  const [cx, cy] = await clayCentre(page);
  const png = await page.screenshot({ clip: { x: cx - 170, y: cy - 130, width: 340, height: 260 } });
  return page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 0;
    ctx.drawImage(bmp, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] ?? 0;
      const b = data[i + 2] ?? 0;
      if (b > r + 18 && b > 50) n += 1;
    }
    return n;
  }, png.toString('base64'));
}

test('3D mode offers every brush and transform tool as an enabled 44pt+ target', async ({ page }) => {
  await open3D(page);
  for (const name of ['Select', 'Pull Clay', 'Push Clay', 'Smooth', 'Grab', 'Groove', 'Paint', 'Transform']) {
    const btn = tool(page, name);
    await expect(btn, name).toBeVisible();
    await expect(btn, name).not.toHaveAttribute('aria-disabled', 'true');
    const box = await btn.boundingBox();
    expect(box?.width ?? 0, `${name} width`).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0, `${name} height`).toBeGreaterThanOrEqual(44);
  }
  // A fresh studio starts on Select so a first tap never changes the clay.
  await expect(tool(page, 'Select')).toHaveAttribute('aria-pressed', 'true');

  const transform = tool(page, 'Transform');
  await transform.click();
  await expect(transform).toHaveAttribute('aria-pressed', 'true');
  // The M5 transform gizmo exposes its four modes as touch-sized pills.
  await expect(page.getByRole('button', { name: 'Move transform' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Axis Scale transform' })).toBeVisible();
});

test('Pull sculpts the clay as ONE undo step; Undo rolls back and Redo restores', async ({ page }) => {
  await open3D(page);
  await expect(undoBtn(page)).toHaveAttribute('aria-disabled', 'true');

  await tool(page, 'Pull Clay').click();
  await expect(page.getByTestId('sculpt-section')).toContainText('Pull Clay');
  await sweep(page);

  await expect(undoBtn(page)).toHaveAttribute('aria-disabled', 'false');
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Pull Clay');

  await undoBtn(page).click();
  await expect(toast(page)).toHaveText('Undid Pull Clay');
  await expect(undoBtn(page)).toHaveAttribute('aria-disabled', 'true'); // exactly one entry
  await expect(redoBtn(page)).toHaveAttribute('aria-disabled', 'false');
  await expect(page.getByTestId('reset-sculpt')).toHaveCount(0); // sculpt is empty again

  await redoBtn(page).click();
  await expect(toast(page)).toHaveText('Redid Pull Clay');
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Pull Clay');
  await expect(page.getByTestId('reset-sculpt')).toBeVisible();

  // Reset Sculpt is itself one plain-English undo step.
  await page.getByTestId('reset-sculpt').click();
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Clear Sculpt');
});

test('Groove (V Sharp → U Soft) commits as an undoable stroke', async ({ page }) => {
  await open3D(page);
  await tool(page, 'Groove').click();

  const sharp = page.getByRole('radio', { name: 'V Sharp' });
  const soft = page.getByRole('radio', { name: 'U Soft' });
  await expect(sharp).toHaveAttribute('aria-checked', 'true');
  await soft.click();
  await expect(soft).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: /^Width:/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Depth:/ })).toBeVisible();

  await sweep(page, 10);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Groove');
  await undoBtn(page).click();
  await expect(toast(page)).toHaveText('Undid Groove');
  await redoBtn(page).click();
  await expect(toast(page)).toHaveText('Redid Groove');
});

test('Paint shows on the clay and survives Melt changes (non-destructive colour)', async ({ page }) => {
  await open3D(page);
  const before = await paintPixels(page);

  await tool(page, 'Paint').click();
  await expect(page.getByTestId('paint-section')).toBeVisible();
  await page.getByRole('radio', { name: 'Paint Sky Clay' }).click();
  await sweep(page, -12);
  await sweep(page, 14);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Paint');

  await expect.poll(() => paintPixels(page), { timeout: 8000 }).toBeGreaterThan(before + 300);
  const painted = await paintPixels(page);

  // Switch to Select, pick the body, then change its Melt: the shape re-meshes, the paint stays.
  await tool(page, 'Select').click();
  const [cx, cy] = await clayCentre(page);
  await page.mouse.click(cx, cy);
  await expect(page.getByText('Picked part')).toBeVisible();
  await page.getByRole('button', { name: /^Melt:/ }).click();
  const field = page.getByRole('textbox', { name: /Melt exact value/ });
  await field.fill('10');
  await field.press('Enter');
  await expect(page.getByRole('button', { name: /^Melt: 10\.0 mm/ })).toBeVisible();
  await page.waitForTimeout(1200);

  await expect.poll(() => paintPixels(page), { timeout: 8000 }).toBeGreaterThan(Math.max(before + 300, painted * 0.5));

  // Clear Paint is its own undo step and removes the colour again.
  await tool(page, 'Paint').click();
  await page.getByTestId('clear-paint').click();
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Clear Paint');
  await expect.poll(() => paintPixels(page), { timeout: 8000 }).toBeLessThan(before + 120);
});

test('[ and ] resize the brush; Mirror X and Quick Smooth toggles work', async ({ page }) => {
  await open3D(page);
  await tool(page, 'Pull Clay').click();
  const sizePill = (mm: string): Locator => page.getByRole('button', { name: new RegExp(`^Size: ${mm}\\.0 mm`) });
  await expect(sizePill('10')).toBeVisible();

  await page.keyboard.press(']');
  await expect(toast(page)).toHaveText('Brush size 12 mm');
  await expect(sizePill('12')).toBeVisible();
  await page.keyboard.press('[');
  await page.keyboard.press('[');
  await expect(toast(page)).toHaveText('Brush size 8 mm');
  await expect(sizePill('8')).toBeVisible();

  // Mirror X: the quick bar and the Inspector stay in step.
  const quickMirror = page.getByTestId('quick-mirror');
  const inspectorMirror = page.getByTestId('inspector-mirror-x');
  await expect(quickMirror).toHaveAttribute('aria-pressed', 'true');
  await quickMirror.click();
  await expect(quickMirror).toHaveAttribute('aria-pressed', 'false');
  await expect(inspectorMirror).toHaveAttribute('aria-pressed', 'false');
  await inspectorMirror.click();
  await expect(quickMirror).toHaveAttribute('aria-pressed', 'true');
  const barBox = await quickMirror.boundingBox();
  expect(barBox?.height ?? 0).toBeGreaterThanOrEqual(44);

  // Quick Smooth flips the brush to Smooth and back.
  await page.getByTestId('quick-smooth').click();
  await expect(tool(page, 'Smooth')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('sculpt-section')).toContainText('Smooth Clay');
  await page.getByTestId('quick-smooth').click();
  await expect(tool(page, 'Pull Clay')).toHaveAttribute('aria-pressed', 'true');
});

test('Split view: the 2D | 3D rail switch reaches the brushes without leaving Split', async ({ page }) => {
  await expect(page.getByRole('radio', { name: 'Split', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(tool(page, 'Draw')).toBeVisible(); // 2D tools by default
  await expect(page.getByTestId('sculpt-quick-bar')).toHaveCount(0);

  await page.getByTestId('rail-context-3d').click();
  await expect(tool(page, 'Pull Clay')).toBeVisible();
  await expect(tool(page, 'Draw')).toHaveCount(0);
  await tool(page, 'Groove').click();
  await expect(page.getByTestId('sculpt-section')).toContainText('Groove');
  await expect(page.getByTestId('sculpt-quick-bar')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Split', exact: true })).toHaveAttribute('aria-checked', 'true');

  await page.getByTestId('rail-context-2d').click();
  await expect(tool(page, 'Draw')).toBeVisible();
  await expect(page.getByTestId('sculpt-section')).toHaveCount(0);
  await expect(page.getByTestId('sculpt-quick-bar')).toHaveCount(0);
});

test('the Context Pill disables Cut Out and Mirror for a locked part', async ({ page }) => {
  await open3D(page);
  const [cx, cy] = await clayCentre(page);
  const longPress = async (): Promise<void> => {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.waitForTimeout(650);
    await page.mouse.up();
  };

  await longPress();
  const pill = page.getByRole('toolbar', { name: /Actions for/ });
  await expect(pill).toBeVisible();
  const label = (await pill.getAttribute('aria-label')) ?? '';
  const name = label.replace('Actions for ', '');
  await expect(pill.getByRole('button', { name: /Cut Out/ })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(pill).toBeHidden();

  await page.getByRole('tab', { name: 'Layers' }).click();
  await page.getByRole('button', { name: `Lock ${name}`, exact: true }).click();

  await longPress();
  await expect(pill).toBeVisible();
  await expect(pill.getByRole('button', { name: /Cut Out/ })).toBeDisabled();
  await expect(pill.getByRole('button', { name: /Mirror/ })).toBeDisabled();
  await expect(pill.getByRole('button', { name: /Duplicate/ })).toBeEnabled();
  await page.keyboard.press('Escape');
});

test('Settings exposes "Pencil draws, fingers navigate" as one shared switch', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings and Theme' }).click();
  const sw = page.getByRole('switch', { name: 'Pencil draws, fingers navigate' });
  await expect(sw).toBeVisible();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
});

/** Touch contacts dispatched straight at the 3D canvas (Playwright has no multi-touch). */
async function touch3D(
  page: Page,
  steps: Array<{ type: 'down' | 'move' | 'up'; id: number; x: number; y: number; wait?: number }>,
): Promise<void> {
  await page.evaluate(async (list) => {
    const canvas = document.querySelector('canvas[aria-label^="3D Studio"]');
    if (!canvas) throw new Error('no 3D canvas');
    for (const s of list) {
      if (s.wait) await new Promise((r) => setTimeout(r, s.wait));
      canvas.dispatchEvent(
        new PointerEvent(`pointer${s.type}`, {
          pointerId: s.id,
          pointerType: 'touch',
          isPrimary: s.id === 1,
          clientX: s.x,
          clientY: s.y,
          pressure: s.type === 'up' ? 0 : 0.5,
          bubbles: true,
          cancelable: true,
        }),
      );
    }
  }, steps);
}

test('a second finger within 120 ms rolls back a tentative sculpt stroke; later it keeps it', async ({ page }) => {
  await open3D(page);
  await tool(page, 'Pull Clay').click();
  const [cx, cy] = await clayCentre(page);

  // Second finger lands straight after the first (well inside 120 ms): accidental → rolled back,
  // nothing to undo. (Same tick, so a busy main thread can't stretch the gap in CI.)
  await touch3D(page, [
    { type: 'down', id: 1, x: cx, y: cy },
    { type: 'down', id: 2, x: cx + 90, y: cy + 50 },
    { type: 'up', id: 2, x: cx + 90, y: cy + 50, wait: 400 },
    { type: 'up', id: 1, x: cx, y: cy },
  ]);
  await expect(undoBtn(page)).toHaveAttribute('aria-disabled', 'true');

  // Second finger lands 400 ms in: a real stroke, kept as one undo step, then navigation.
  await touch3D(page, [
    { type: 'down', id: 3, x: cx, y: cy },
    { type: 'move', id: 3, x: cx + 14, y: cy, wait: 10 },
    { type: 'down', id: 4, x: cx + 90, y: cy + 50, wait: 400 },
    { type: 'up', id: 4, x: cx + 90, y: cy + 50, wait: 400 },
    { type: 'up', id: 3, x: cx + 14, y: cy },
  ]);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Pull Clay');
});

test('2-finger tap undoes and 3-finger tap redoes in 3D, each with a toast', async ({ page }) => {
  await open3D(page);
  await tool(page, 'Pull Clay').click();
  await sweep(page);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Pull Clay');

  const [cx, cy] = await clayCentre(page);
  const tap = (n: number): Array<{ type: 'down' | 'up'; id: number; x: number; y: number; wait?: number }> => [
    ...Array.from({ length: n }, (_, i) => ({ type: 'down' as const, id: 10 + i, x: cx + i * 70, y: cy - 120 })),
    ...Array.from({ length: n }, (_, i) => ({ type: 'up' as const, id: 10 + i, x: cx + i * 70, y: cy - 120, wait: i === 0 ? 40 : 0 })),
  ];

  await touch3D(page, tap(2));
  await expect(toast(page)).toHaveText('Undid Pull Clay');
  await expect(undoBtn(page)).toHaveAttribute('aria-disabled', 'true');

  await touch3D(page, tap(3));
  await expect(toast(page)).toHaveText('Redid Pull Clay');
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Pull Clay');
});
