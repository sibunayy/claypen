import { expect, test, type Locator, type Page } from '@playwright/test';
import { skipOnboarding } from './helpers';

/** World millimetres → client px on the 2D sketch canvas (Front view: u = X, v = Y). */
async function toClient(page: Page, u: number, v: number): Promise<[number, number]> {
  await page.waitForFunction(() => window.__claypenSketch !== undefined);
  return page.evaluate(([a, b]) => window.__claypenSketch?.toClient(a ?? 0, b ?? 0) ?? [0, 0], [u, v] as const);
}

const layerRows = (page: Page): Locator => page.getByTestId('layer-row');

async function openLayers(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Layers' }).click();
}
async function openInspector(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Inspector' }).click();
}
async function pickTool(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).click();
}

/** Dispatches synthetic touch pointers straight at the sketch canvas (Playwright has no multi-touch). */
async function touch(
  page: Page,
  steps: Array<{ type: 'down' | 'move' | 'up'; id: number; x: number; y: number; wait?: number }>,
): Promise<void> {
  await page.evaluate(async (list) => {
    const canvas = document.querySelector('[data-testid="sketch-canvas"]');
    if (!canvas) throw new Error('no sketch canvas');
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

/** Console errors / warnings per page, collected from before the first navigation. */
const consoleProblems = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  await skipOnboarding(page);
  const problems: string[] = [];
  consoleProblems.set(page, problems);
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto('/');
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
});

test('switches the 2D pane between Front (XY) and Side (ZY) and shows side-profile controls', async ({ page }) => {
  const front = page.getByRole('radio', { name: 'Front', exact: true });
  const side = page.getByRole('radio', { name: 'Side', exact: true });
  await expect(front).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('2D Sketch · XY · 100 mm')).toBeVisible();

  await pickTool(page, 'Select');
  const [bx, by] = await toClient(page, 0, 12);
  await page.mouse.click(bx, by);
  await expect(page.getByText('Picked part')).toBeVisible();
  await expect(page.getByText('Thickness', { exact: true })).toBeVisible();

  await side.click();
  await expect(side).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('2D Sketch · ZY · 100 mm')).toBeVisible();
  await expect(page.getByText('Front Thickness')).toBeVisible();
  await expect(page.getByText('Back Taper')).toBeVisible();
  await expect(page.getByText('Depth Offset')).toBeVisible();

  await front.click();
  await expect(front).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('Front Thickness')).toHaveCount(0);
});

test('places a Star on the canvas, Layers count goes up, Undo brings back the old scene with a toast', async ({ page }) => {
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(4);

  await pickTool(page, 'Shapes');
  await openInspector(page);
  await page.getByRole('radio', { name: 'Star' }).click();

  const [x, y] = await toClient(page, 0, 82);
  await page.mouse.click(x, y);

  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(5);
  await expect(layerRows(page).first()).toContainText('Star');

  await page.getByTestId('undo-button').click();
  await expect(layerRows(page)).toHaveCount(4);
  await expect(page.getByTestId('toast-pill')).toHaveText('Undid Add Star');

  await page.getByTestId('redo-button').click();
  await expect(layerRows(page)).toHaveCount(5);
});

test('Cut Out and Mirror X toggle in the Inspector and show up in Layers', async ({ page }) => {
  await pickTool(page, 'Shapes');
  const [x, y] = await toClient(page, 0, 82);
  await page.mouse.click(x, y);
  await openInspector(page);

  const cut = page.getByRole('button', { name: 'Cut Out', exact: true });
  const mirror = page.getByRole('button', { name: 'Mirror X', exact: true });
  await expect(cut).toHaveAttribute('aria-pressed', 'false');
  await cut.click();
  await expect(cut).toHaveAttribute('aria-pressed', 'true');
  await mirror.click();
  await expect(mirror).toHaveAttribute('aria-pressed', 'true');

  await openLayers(page);
  const top = layerRows(page).first();
  await expect(top).toContainText('Cut');
  await expect(top).toContainText('Mirror');

  await page.keyboard.press('Control+z');
  await expect(top).not.toContainText('Mirror');
  await expect(top).toContainText('Cut');
});

test('Cmd/Ctrl+Z undoes and Cmd/Ctrl+Shift+Z redoes', async ({ page }) => {
  await openLayers(page);
  await page.getByRole('button', { name: 'Add Shape' }).click();
  await expect(layerRows(page)).toHaveCount(5);

  await page.keyboard.press('Control+z');
  await expect(layerRows(page)).toHaveCount(4);
  await expect(page.getByTestId('toast-pill')).toContainText('Undid');

  await page.keyboard.press('Control+Shift+z');
  await expect(layerRows(page)).toHaveCount(5);
  await expect(page.getByTestId('toast-pill')).toContainText('Redid');

  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect(layerRows(page)).toHaveCount(5);
});

test('a slider commits ONE undo step (typed value), not one per tick', async ({ page }) => {
  await pickTool(page, 'Select');
  const [bx, by] = await toClient(page, 0, 12);
  await page.mouse.click(bx, by);
  await page.getByRole('button', { name: /^Roundness:/ }).click();
  const field = page.getByRole('textbox', { name: /Roundness exact value/ });
  await field.fill('14');
  await field.press('Enter');
  await expect(page.getByRole('button', { name: /^Roundness: 14\.0 mm/ })).toBeVisible();

  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('toast-pill')).toHaveText('Undid Roundness Clay Body');
  await expect(page.getByRole('button', { name: /^Roundness: 10\.0 mm/ })).toBeVisible();
});

test('drawing a loop with the pencil tool adds a Freehand part; Limb adds a tapered limb', async ({ page }) => {
  await pickTool(page, 'Draw');
  const cx = 0;
  const cy = 80;
  const r = 12;
  const [sx, sy] = await toClient(page, cx + r, cy);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  for (let i = 1; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2 * 0.97;
    const [px, py] = await toClient(page, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    await page.mouse.move(px, py);
  }
  await page.mouse.up();
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(5);
  await expect(layerRows(page).first()).toContainText('Freehand');

  await pickTool(page, 'Limb');
  const [lx, ly] = await toClient(page, 30, 60);
  await page.mouse.move(lx, ly);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) {
    const [px, py] = await toClient(page, 30 + i * 4, 60 + i * 3);
    await page.mouse.move(px, py);
  }
  await page.mouse.up();
  await expect(layerRows(page)).toHaveCount(6);
  await expect(layerRows(page).first()).toContainText('Limb');
});

test('Eyes and Smile hug the body and appear as layers', async ({ page }) => {
  await pickTool(page, 'Eyes');
  const [ex, ey] = await toClient(page, 0, 16);
  await page.mouse.click(ex, ey);
  await pickTool(page, 'Smile');
  const [mx, my] = await toClient(page, 0, 8);
  await page.mouse.click(mx, my);
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(6);
  await expect(layerRows(page).nth(0)).toContainText('Smile');
  await expect(layerRows(page).nth(1)).toContainText('Eyes');
  await expect(layerRows(page).nth(0)).toContainText('Cut'); // carved groove by default
});

test('Reshape offers Convert to Free Edit for a parametric shape', async ({ page }) => {
  await pickTool(page, 'Reshape');
  const [bx, by] = await toClient(page, 0, 12);
  await page.mouse.click(bx, by);
  const convert = page.getByRole('button', { name: 'Convert to Free Edit' });
  await expect(convert).toBeVisible();
  await convert.click();
  await expect(page.getByText('Smooth Falloff')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', { name: 'Convert to Free Edit' })).toBeVisible();
});

test('long-press on a part opens the Context Pill; Escape closes it', async ({ page }) => {
  await pickTool(page, 'Select');
  const [bx, by] = await toClient(page, -10, 12);
  await page.mouse.move(bx, by);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  const pill = page.getByRole('toolbar', { name: /Actions for/ });
  await expect(pill).toBeVisible();
  for (const name of ['Duplicate', 'Group', 'Cut Out', 'Mirror', 'Hide', 'Delete']) {
    await expect(pill.getByRole('button', { name })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(pill).toBeHidden();

  await page.mouse.move(bx, by);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await pill.getByRole('button', { name: 'Duplicate' }).click();
  await expect(pill).toBeHidden();
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(5);
});

test('a second finger within 120 ms rolls back a tentative drag; later it does not', async ({ page }) => {
  await pickTool(page, 'Select');
  const [bx, by] = await toClient(page, 0, 12);
  const undo = page.getByTestId('undo-button');
  await expect(undo).toHaveAttribute('aria-disabled', 'true');

  // Finger 1 drags the body, finger 2 lands right away (< 120 ms): nothing is committed.
  await touch(page, [
    { type: 'down', id: 1, x: bx, y: by },
    { type: 'move', id: 1, x: bx + 30, y: by - 20 },
    { type: 'move', id: 1, x: bx + 60, y: by - 40 },
    { type: 'down', id: 2, x: bx + 200, y: by - 100 },
    { type: 'up', id: 2, x: bx + 200, y: by - 100, wait: 400 },
    { type: 'up', id: 1, x: bx + 60, y: by - 40 },
  ]);
  await expect(undo).toHaveAttribute('aria-disabled', 'true');

  // Control: the same drag with a single finger commits one undo step.
  await touch(page, [
    { type: 'down', id: 1, x: bx, y: by },
    { type: 'move', id: 1, x: bx + 30, y: by - 20 },
    { type: 'move', id: 1, x: bx + 60, y: by - 40 },
    { type: 'up', id: 1, x: bx + 60, y: by - 40 },
  ]);
  await expect(undo).toHaveAttribute('aria-disabled', 'false');
});

test('2-finger tap undoes and 3-finger tap redoes, each with a toast', async ({ page }) => {
  await openLayers(page);
  await page.getByRole('button', { name: 'Add Shape' }).click();
  await expect(layerRows(page)).toHaveCount(5);

  const [cx, cy] = await toClient(page, 0, 90);
  await touch(page, [
    { type: 'down', id: 1, x: cx - 30, y: cy },
    { type: 'down', id: 2, x: cx + 30, y: cy },
    { type: 'up', id: 1, x: cx - 30, y: cy, wait: 60 },
    { type: 'up', id: 2, x: cx + 30, y: cy },
  ]);
  await expect(layerRows(page)).toHaveCount(4);
  await expect(page.getByTestId('toast-pill')).toContainText('Undid');

  await touch(page, [
    { type: 'down', id: 1, x: cx - 40, y: cy },
    { type: 'down', id: 2, x: cx, y: cy + 10 },
    { type: 'down', id: 3, x: cx + 40, y: cy },
    { type: 'up', id: 1, x: cx - 40, y: cy, wait: 60 },
    { type: 'up', id: 2, x: cx, y: cy + 10 },
    { type: 'up', id: 3, x: cx + 40, y: cy },
  ]);
  await expect(layerRows(page)).toHaveCount(5);
  await expect(page.getByTestId('toast-pill')).toContainText('Redid');
});

test('two-finger pinch zooms the 2D canvas', async ({ page }) => {
  const [x0, y0] = await toClient(page, 0, 50);
  const [x1] = await toClient(page, 50, 50);
  const before = x1 - x0;
  await touch(page, [
    { type: 'down', id: 1, x: x0 - 40, y: y0 },
    { type: 'down', id: 2, x: x0 + 40, y: y0 },
    { type: 'move', id: 1, x: x0 - 80, y: y0, wait: 150 },
    { type: 'move', id: 2, x: x0 + 80, y: y0 },
    { type: 'up', id: 1, x: x0 - 80, y: y0 },
    { type: 'up', id: 2, x: x0 + 80, y: y0 },
  ]);
  const [a0] = await toClient(page, 0, 50);
  const [a1] = await toClient(page, 50, 50);
  expect(a1 - a0).toBeGreaterThan(before * 1.5);
});

/** Pointer events with an explicit pointerType (pen / touch), dispatched at the sketch canvas. */
async function pointers(
  page: Page,
  steps: Array<{ type: 'down' | 'move' | 'up'; kind: 'pen' | 'touch'; id: number; x: number; y: number; pressure?: number }>,
): Promise<void> {
  await page.evaluate((list) => {
    const canvas = document.querySelector('[data-testid="sketch-canvas"]');
    if (!canvas) throw new Error('no sketch canvas');
    for (const s of list) {
      canvas.dispatchEvent(
        new PointerEvent(`pointer${s.type}`, {
          pointerId: s.id,
          pointerType: s.kind,
          isPrimary: true,
          clientX: s.x,
          clientY: s.y,
          pressure: s.type === 'up' ? 0 : (s.pressure ?? 0.5),
          bubbles: true,
          cancelable: true,
        }),
      );
    }
  }, steps);
}

test('Apple Pencil draws while a resting palm is ignored; afterwards fingers navigate instead of drawing', async ({ page }) => {
  await pickTool(page, 'Draw');
  const cx = 0;
  const cy = 78;
  const r = 12;
  const ring: Array<{ type: 'down' | 'move' | 'up'; kind: 'pen' | 'touch'; id: number; x: number; y: number; pressure?: number }> = [];
  for (let i = 0; i <= 28; i++) {
    const a = (i / 28) * Math.PI * 2 * 0.98;
    const [x, y] = await toClient(page, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    ring.push({ type: i === 0 ? 'down' : 'move', kind: 'pen', id: 7, x, y, pressure: 0.2 + (i % 5) * 0.15 });
  }
  const last = ring[ring.length - 1];
  const [palmX, palmY] = await toClient(page, 40, 30);
  // Pen starts, palm lands mid-stroke (touch within the 120 ms window would normally cancel), pen finishes.
  await pointers(page, ring.slice(0, 10));
  await pointers(page, [{ type: 'down', kind: 'touch', id: 2, x: palmX, y: palmY }]);
  await pointers(page, ring.slice(10));
  await pointers(page, [
    { type: 'up', kind: 'pen', id: 7, x: last?.x ?? 0, y: last?.y ?? 0 },
    { type: 'up', kind: 'touch', id: 2, x: palmX, y: palmY },
  ]);
  await openLayers(page);
  await expect(layerRows(page)).toHaveCount(5);
  await expect(layerRows(page).first()).toContainText('Freehand');

  // Pencil seen: a one-finger drag with a drawing tool now pans the canvas instead of drawing.
  await page.waitForTimeout(700);
  const [bx0] = await toClient(page, 0, 50);
  await pointers(page, [
    { type: 'down', kind: 'touch', id: 3, x: palmX, y: palmY },
    { type: 'move', kind: 'touch', id: 3, x: palmX + 60, y: palmY + 10 },
    { type: 'move', kind: 'touch', id: 3, x: palmX + 120, y: palmY + 20 },
    { type: 'up', kind: 'touch', id: 3, x: palmX + 120, y: palmY + 20 },
  ]);
  const [bx1] = await toClient(page, 0, 50);
  expect(bx1 - bx0).toBeGreaterThan(80);
  await expect(layerRows(page)).toHaveCount(5);
});

test('a full editing session logs no console errors or warnings', async ({ page }) => {
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();

  await pickTool(page, 'Shapes');
  const [x, y] = await toClient(page, -30, 78);
  await page.mouse.click(x, y);
  await page.getByRole('button', { name: 'Cut Out', exact: true }).click();
  await page.getByRole('radio', { name: 'Side', exact: true }).click();
  await page.getByRole('radio', { name: 'Front', exact: true }).click();
  await page.getByRole('radio', { name: 'Glossy Toy' }).click();
  await openLayers(page);
  await page.getByRole('button', { name: /^Hide / }).first().click();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Delete');
  await page.waitForTimeout(900);
  expect(consoleProblems.get(page) ?? []).toEqual([]);
});

test('long-press on the clay in 3D opens the same Context Pill', async ({ page }) => {
  await page.getByRole('radio', { name: '3D', exact: true }).click();
  await expect(page.getByTestId('studio-pane')).toHaveAttribute('data-clay-ready', 'true', { timeout: 8000 });
  await page.waitForTimeout(500);
  const studio = page.getByTestId('studio-pane');
  const box = await studio.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  // The clear centre (clay is framed left of the Inspector panel).
  await page.mouse.move(box.x + (box.width - 280) / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  const pill = page.getByRole('toolbar', { name: /Actions for/ });
  await expect(pill).toBeVisible();
  await expect(page.getByText('Picked part')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pill).toBeHidden();
});
