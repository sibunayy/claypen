import { expect, test, type Locator, type Page } from '@playwright/test';
import { skipOnboarding } from './helpers';

// Phase 3: Slice (Trim / Split), Pipe and Voxel Remesh on iPad Safari (WebKit).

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

interface PartInfo {
  id: string;
  shape: string;
  cutOut: boolean;
  triangles: number;
  mirrored: boolean;
}

const studio = (page: Page): Locator => page.getByTestId('studio-pane');
const undoBtn = (page: Page): Locator => page.getByTestId('undo-button');
const toast = (page: Page): Locator => page.getByTestId('toast-pill');
const toolBtn = (page: Page, id: string): Locator => page.getByTestId(`tool-3d-${id}`);

async function open3D(page: Page): Promise<void> {
  await page.getByRole('radio', { name: '3D', exact: true }).click();
  await expect(studio(page)).toHaveAttribute('data-clay-ready', 'true', { timeout: 8000 });
  await page.waitForFunction(() => window.__claypenStudio !== undefined);
  await page.waitForTimeout(400);
}

async function toClient(page: Page, x: number, y: number, z = 0): Promise<[number, number]> {
  return page.evaluate(([wx, wy, wz]) => {
    const dbg = window.__claypenStudio;
    if (!dbg) throw new Error('studio debug hook missing');
    return dbg.toClient([wx as number, wy as number, wz as number]);
  }, [x, y, z] as const);
}

const parts = (page: Page): Promise<PartInfo[]> =>
  page.evaluate(() => window.__claypenStudio?.partList() ?? []);

async function drag(page: Page, from: [number, number], to: [number, number], steps = 18): Promise<void> {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await page.mouse.move(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t);
    await page.waitForTimeout(12);
  }
  await page.mouse.up();
}

/** Taps the front face of the body with the Select tool so it becomes the selection. */
async function selectBody(page: Page): Promise<void> {
  await toolBtn(page, 'select').click();
  const [x, y] = await toClient(page, 0, 12, 14);
  await page.mouse.click(x, y);
  await expect(page.getByText('Clay Body').first()).toBeVisible();
}

async function bodyWidth(page: Page, id: string): Promise<number> {
  const b = await page.evaluate((pid) => window.__claypenStudio?.partBounds(pid) ?? null, id);
  if (!b) throw new Error(`no bounds for ${id}`);
  return b[3]! - b[0]!;
}

test('the three new tools are in the rail with plain-English names', async ({ page }) => {
  await open3D(page);
  for (const [id, label] of [
    ['slice', 'Slice'],
    ['pipe', 'Pipe'],
    ['remesh', 'Voxel Remesh'],
  ] as const) {
    const btn = toolBtn(page, id);
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute('aria-label', label);
    const box = await btn.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  // No developer jargon leaks into the visible UI.
  await toolBtn(page, 'slice').click();
  const text = (await page.locator('body').innerText()).toLowerCase();
  for (const jargon of ['csg', 'sdf', 'boolean', 'manifold', 'bvh']) expect(text).not.toContain(jargon);
});

test('Slice Split: a dragged line makes one more part; Undo restores it cleanly', async ({ page }) => {
  await open3D(page);
  await selectBody(page);
  const before = await parts(page);
  expect(before).toHaveLength(4);

  await toolBtn(page, 'slice').click();
  await expect(page.getByTestId('slice-quick-bar')).toBeVisible();
  await page.getByTestId('slice-mode-split').click();
  await expect(page.getByTestId('slice-mode-split')).toHaveAttribute('aria-checked', 'true');

  // The live preview line + shaded sides appear while dragging, and never intercept input.
  const [cx, cy] = await toClient(page, 0, 12, 0);
  await page.mouse.move(cx, cy - 170);
  await page.mouse.down();
  await page.mouse.move(cx + 3, cy - 40, { steps: 6 });
  await page.mouse.move(cx + 4, cy + 120, { steps: 6 });
  const overlay = page.getByTestId('slice-overlay');
  await expect(overlay.locator('line')).toHaveCount(2);
  await expect(overlay.locator('circle')).toHaveCount(2);
  await expect(overlay.locator('polygon')).toHaveCount(2); // Split shades both sides
  expect(await overlay.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
  await page.mouse.up();
  await expect(overlay.locator('line')).toHaveCount(0);

  await expect(toast(page)).toContainText('Split into 2 pieces');
  const after = await parts(page);
  expect(after).toHaveLength(5);
  expect(after.filter((p) => p.shape === 'sculptedMesh')).toHaveLength(2);
  for (const p of after.filter((x) => x.shape === 'sculptedMesh')) expect(p.triangles).toBeGreaterThan(100);

  await undoBtn(page).click();
  const undone = await parts(page);
  expect(undone).toHaveLength(4);
  expect(undone.find((p) => p.id === 'parcel-body')?.shape).toBe('roundedBox');
});

test('Slice Trim: cuts the clay away on one side, caps it, and Undo restores it', async ({ page }) => {
  await open3D(page);
  await selectBody(page);
  const widthBefore = await bodyWidth(page, 'parcel-body');

  await toolBtn(page, 'slice').click();
  await expect(page.getByTestId('slice-mode-trim')).toHaveAttribute('aria-checked', 'true'); // default
  const [cx, cy] = await toClient(page, 0, 12, 0);
  await drag(page, [cx, cy - 170], [cx, cy + 150]);

  await expect(toast(page)).toContainText('Trimmed');
  const after = await parts(page);
  expect(after).toHaveLength(4);
  const body = after.find((p) => p.id === 'parcel-body')!;
  expect(body.shape).toBe('sculptedMesh');
  expect(await bodyWidth(page, 'parcel-body')).toBeLessThan(widthBefore * 0.85);

  await undoBtn(page).click();
  expect((await parts(page)).find((p) => p.id === 'parcel-body')?.shape).toBe('roundedBox');
  expect(await bodyWidth(page, 'parcel-body')).toBeCloseTo(widthBefore, 1);
});

test('Slice: Flip Side keeps the other half, short drags and Escape cut nothing', async ({ page }) => {
  await open3D(page);
  await selectBody(page);
  await toolBtn(page, 'slice').click();
  const [cx, cy] = await toClient(page, 0, 12, 0);

  // A drag under 12 px is just a tap.
  await drag(page, [cx, cy], [cx + 7, cy + 5], 4);
  expect((await parts(page)).find((p) => p.id === 'parcel-body')?.shape).toBe('roundedBox');

  // Escape mid-drag cancels cleanly.
  await page.mouse.move(cx, cy - 150);
  await page.mouse.down();
  await page.mouse.move(cx, cy + 100, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await parts(page)).find((p) => p.id === 'parcel-body')?.shape).toBe('roundedBox');
  await expect(page.getByTestId('slice-overlay').locator('line')).toHaveCount(0);

  // Same line, both orientations: the kept halves sit on opposite sides.
  await drag(page, [cx, cy - 170], [cx, cy + 150]);
  const keptA = await page.evaluate(() => window.__claypenStudio?.partBounds('parcel-body') ?? null);
  await undoBtn(page).click();
  await page.getByTestId('slice-flip').click();
  await expect(page.getByTestId('slice-flip')).toHaveAttribute('aria-pressed', 'true');
  await drag(page, [cx, cy - 170], [cx, cy + 150]);
  const keptB = await page.evaluate(() => window.__claypenStudio?.partBounds('parcel-body') ?? null);
  expect(keptA && keptB).toBeTruthy();
  const midA = (keptA![0]! + keptA![3]!) / 2;
  const midB = (keptB![0]! + keptB![3]!) / 2;
  expect(Math.abs(midA - midB)).toBeGreaterThan(5);
});

/** Fires real pointer events (two touch contacts) on the 3D canvas, like fingers on the iPad. */
async function twoFingerDrag(page: Page, a: [number, number], b: [number, number], dx: number): Promise<void> {
  await page.evaluate(
    async ([ax, ay, bx, by, shift]) => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[aria-label^="3D Studio"]');
      if (!canvas) throw new Error('no canvas');
      const fire = (type: string, id: number, x: number, y: number): void => {
        canvas.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: 'touch',
            isPrimary: id === 1,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
            bubbles: true,
            cancelable: true,
          }),
        );
      };
      const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
      fire('pointerdown', 1, ax as number, ay as number);
      await wait(30);
      fire('pointerdown', 2, bx as number, by as number);
      for (let i = 1; i <= 8; i++) {
        const s = ((shift as number) * i) / 8;
        fire('pointermove', 1, (ax as number) + s, ay as number);
        fire('pointermove', 2, (bx as number) + s, by as number);
        await wait(24);
      }
      await wait(260); // not a quick tap: no undo
      fire('pointerup', 1, (ax as number) + (shift as number), ay as number);
      fire('pointerup', 2, (bx as number) + (shift as number), by as number);
    },
    [a[0], a[1], b[0], b[1], dx] as const,
  );
}

test('Slice: a two-finger drag pans the view and never draws or cuts', async ({ page }) => {
  await open3D(page);
  await toolBtn(page, 'slice').click();
  const [cx, cy] = await toClient(page, 0, 12, 0);
  const before = await toClient(page, 30, 12, 0);
  await twoFingerDrag(page, [cx - 40, cy], [cx + 40, cy], 70);
  await page.waitForTimeout(150);
  const after = await toClient(page, 30, 12, 0);
  expect(Math.abs(after[0] - before[0])).toBeGreaterThan(30); // the camera panned
  expect(await parts(page)).toHaveLength(4);
  await expect(page.getByTestId('slice-overlay').locator('line')).toHaveCount(0);
  expect((await page.getByTestId('undo-button').isDisabled())).toBe(true); // nothing was committed
});

test('Pipe: drag across the clay draws a pipe with knot handles; knots and Radius edit it; Undo works', async ({ page }) => {
  await open3D(page);
  await toolBtn(page, 'pipe').click();
  await expect(page.getByTestId('pipe-quick-bar')).toBeVisible();
  await expect(page.getByTestId('pipe-section')).toBeVisible();

  const from = await toClient(page, -22, 16, 16);
  const mid = await toClient(page, 0, 24, 18);
  const to = await toClient(page, 22, 14, 16);
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    const t = i / 12;
    const p = t < 0.5 ? [from[0] + (mid[0] - from[0]) * (t * 2), from[1] + (mid[1] - from[1]) * (t * 2)] : [mid[0] + (to[0] - mid[0]) * ((t - 0.5) * 2), mid[1] + (to[1] - mid[1]) * ((t - 0.5) * 2)];
    await page.mouse.move(p[0]!, p[1]!);
    await page.waitForTimeout(14);
  }
  await page.mouse.up();

  const list = await parts(page);
  expect(list).toHaveLength(5);
  const pipe = list.find((p) => p.shape === 'pipe')!;
  expect(pipe).toBeTruthy();
  expect(pipe.triangles).toBeGreaterThan(100); // rendered as a real tube mesh
  expect(pipe.mirrored).toBe(true); // Mirror X is on by default

  // Knot handles for the freshly selected pipe.
  await expect.poll(() => page.evaluate(() => window.__claypenStudio?.pipeHandleKnots() ?? 0)).toBeGreaterThanOrEqual(2);
  const knotsBefore = await page.evaluate(() => window.__claypenStudio?.pipeKnotClientPositions() ?? []);
  expect(knotsBefore.length).toBeGreaterThanOrEqual(2);
  const widthBefore = await bodyWidth(page, pipe.id);

  // Drag the last knot: the pipe re-shapes live and the release is ONE undo step.
  const undoCountBefore = await page.getByTestId('undo-button').isEnabled();
  expect(undoCountBefore).toBe(true);
  const k = knotsBefore[knotsBefore.length - 1]!;
  await drag(page, [k[0], k[1]], [k[0] + 36, k[1] - 40], 10);
  const knotsAfter = await page.evaluate(() => window.__claypenStudio?.pipeKnotClientPositions() ?? []);
  const moved = knotsAfter[knotsAfter.length - 1]!;
  expect(Math.hypot(moved[0] - k[0], moved[1] - k[1])).toBeGreaterThan(20);
  expect(await parts(page)).toHaveLength(5); // dragging a knot never draws a second pipe
  await undoBtn(page).click();
  const knotsUndone = await page.evaluate(() => window.__claypenStudio?.pipeKnotClientPositions() ?? []);
  const back = knotsUndone[knotsUndone.length - 1]!;
  expect(Math.hypot(back[0] - k[0], back[1] - k[1])).toBeLessThan(3);
  expect((await parts(page)).find((p) => p.id === pipe.id)?.shape).toBe('pipe');

  // Radius slider updates the selected pipe live; Undo shrinks it back.
  const radius = page.getByRole('slider', { name: 'Radius' });
  await radius.fill('12');
  await radius.blur();
  await expect.poll(() => bodyWidth(page, pipe.id)).toBeGreaterThan(widthBefore + 2);
  await undoBtn(page).click();
  expect(await bodyWidth(page, pipe.id)).toBeCloseTo(widthBefore, 1);

  // Bake for Sculpting: becomes a real sculpted mesh, one undo step.
  await page.getByTestId('pipe-bake').click();
  await expect.poll(async () => (await parts(page)).find((p) => p.id === pipe.id)?.shape).toBe('sculptedMesh');
  await undoBtn(page).click();
  expect((await parts(page)).find((p) => p.id === pipe.id)?.shape).toBe('pipe');
});

test('Pipe: a tap never draws a pipe but still picks the part; two fingers navigate', async ({ page }) => {
  await open3D(page);
  await toolBtn(page, 'pipe').click();
  const [cx, cy] = await toClient(page, 0, 12, 14);
  await page.mouse.click(cx, cy);
  expect(await parts(page)).toHaveLength(4);
  await expect.poll(() => page.evaluate(() => window.__claypenStudio?.selection() ?? [])).toEqual(['parcel-body']);

  const before = await toClient(page, 30, 12, 0);
  await twoFingerDrag(page, [cx - 40, cy + 60], [cx + 40, cy + 60], 70);
  await page.waitForTimeout(150);
  const after = await toClient(page, 30, 12, 0);
  expect(Math.abs(after[0] - before[0])).toBeGreaterThan(30);
  expect(await parts(page)).toHaveLength(4);
  await expect(page.getByTestId('pipe-section')).toBeVisible();
});

test('Voxel Remesh: fuses everything into ONE watertight sculptable piece; Undo restores the scene', async ({ page }) => {
  test.setTimeout(90_000);
  await open3D(page);
  await toolBtn(page, 'remesh').click();
  const section = page.getByTestId('remesh-section');
  await expect(section).toBeVisible();
  await expect(page.getByTestId('remesh-scope-all')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('remesh-scope-selected')).toBeDisabled(); // nothing selected
  await expect(section.getByText('Detail')).toBeVisible();
  await expect(section.getByText('Smooth Join')).toBeVisible();
  const bake = page.getByTestId('remesh-bake');
  const box = await bake.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);

  await bake.click();
  await expect(bake).toHaveAttribute('aria-busy', 'true');
  await expect(toast(page)).toContainText('Remeshed into 1 piece', { timeout: 45_000 });

  const after = await parts(page);
  expect(after).toHaveLength(1);
  expect(after[0]!.shape).toBe('sculptedMesh');
  expect(after[0]!.cutOut).toBe(false);
  expect(after[0]!.triangles).toBeGreaterThan(1000);

  // Sculptable afterwards: a Pull stroke on the fused piece changes its bounds.
  const id = after[0]!.id;
  await toolBtn(page, 'pull').click();
  const [cx, cy] = await toClient(page, 0, 20, 18);
  const b0 = await page.evaluate((pid) => window.__claypenStudio?.partBounds(pid) ?? null, id);
  await page.evaluate(() => window.__claypenStudio?.resetStrokeStats());
  await drag(page, [cx - 60, cy], [cx + 60, cy], 24);
  const stats = await page.evaluate(() => window.__claypenStudio?.strokeStats());
  expect(stats?.count ?? 0).toBeGreaterThan(0);
  const b1 = await page.evaluate((pid) => window.__claypenStudio?.partBounds(pid) ?? null, id);
  expect(b0 && b1).toBeTruthy();
  expect(b1!.some((v, i) => Math.abs(v - b0![i]!) > 0.05)).toBe(true);

  await undoBtn(page).click(); // the stroke
  await undoBtn(page).click(); // the remesh
  const restored = await parts(page);
  expect(restored).toHaveLength(4);
  expect(restored.filter((p) => p.cutOut)).toHaveLength(2);
});

test('Voxel Remesh from the Inspector: Selected scope fuses just that part', async ({ page }) => {
  test.setTimeout(90_000);
  await open3D(page);
  await selectBody(page);
  const action = page.getByTestId('inspector-voxel-remesh');
  await expect(action).toBeVisible();
  await action.click();
  await expect(page.getByTestId('remesh-section')).toBeVisible();
  await expect(page.getByTestId('remesh-scope-selected')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('remesh-bake').click();
  await expect(toast(page)).toContainText('Remeshed into 1 piece', { timeout: 45_000 });
  const list = await parts(page);
  expect(list).toHaveLength(4);
  expect(list.some((p) => p.id === 'parcel-body')).toBe(false);
  expect(list.filter((p) => p.shape === 'sculptedMesh')).toHaveLength(1);
  await undoBtn(page).click();
  expect((await parts(page)).some((p) => p.id === 'parcel-body')).toBe(true);
});

test('new tools never overflow the layout horizontally', async ({ page }) => {
  await open3D(page);
  for (const id of ['slice', 'pipe', 'remesh']) {
    await toolBtn(page, id).click();
    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      const wide = [...document.querySelectorAll<HTMLElement>('[data-testid="slice-quick-bar"], [data-testid="pipe-quick-bar"], [data-testid="remesh-section"], [data-testid="slice-section"], [data-testid="pipe-section"]')].filter(
        (el) => el.scrollWidth > el.clientWidth + 1,
      );
      return { page: root.scrollWidth - root.clientWidth, wide: wide.length };
    });
    expect(overflow.page).toBeLessThanOrEqual(0);
    expect(overflow.wide).toBe(0);
  }
});
