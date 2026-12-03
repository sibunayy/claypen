import { expect, test, type Locator, type Page } from '@playwright/test';
import { setPaintOpacity, skipOnboarding } from './helpers';

// Real-time direct sculpting / painting: continuous drags (not just taps) on iPad Safari (WebKit),
// camera-perspective Grab, Apple-Pencil-style pointer streams, orbit on empty space, and the CPU
// cost of every brush frame.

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
const toast = (page: Page): Locator => page.getByTestId('toast-pill');
const tool = (page: Page, name: string): Locator => page.getByRole('button', { name, exact: true });

async function open3D(page: Page): Promise<void> {
  await page.getByRole('radio', { name: '3D', exact: true }).click();
  await expect(studio(page)).toHaveAttribute('data-clay-ready', 'true', { timeout: 8000 });
  await page.waitForTimeout(400);
}

/** Client position of a world point (mm). */
async function toClient(page: Page, x: number, y: number, z = 0): Promise<[number, number]> {
  return page.evaluate(([wx, wy, wz]) => {
    const dbg = window.__claypenStudio;
    if (!dbg) throw new Error('studio debug hook missing');
    return dbg.toClient([wx as number, wy as number, wz as number]);
  }, [x, y, z] as const);
}

/** Screen centre of the clay body. */
const clayCentre = (page: Page): Promise<[number, number]> => toClient(page, 0, 12, 0);

/** A drag delivered at roughly display cadence (one move per ~16 ms), like a real Pencil stream. */
async function drag(page: Page, from: [number, number], to: [number, number], steps = 20): Promise<void> {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await page.mouse.move(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
}

interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function region(page: Page): Promise<Region> {
  const [cx, cy] = await clayCentre(page);
  return { x: Math.max(0, cx - 330), y: Math.max(0, cy - 220), width: 660, height: 440 };
}

async function shot(page: Page, clip: Region): Promise<string> {
  return (await page.screenshot({ clip })).toString('base64');
}

/** Horizontal / vertical extent (px) of the pixels that differ between two screenshots. */
async function changedSpan(page: Page, a: string, b: string): Promise<{ width: number; height: number; count: number }> {
  return page.evaluate(
    async ([pa, pb]) => {
      const load = async (b64: string): Promise<ImageData> => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = document.createElement('canvas');
        c.width = bmp.width;
        c.height = bmp.height;
        const ctx = c.getContext('2d');
        if (!ctx) throw new Error('no 2d context');
        ctx.drawImage(bmp, 0, 0);
        return ctx.getImageData(0, 0, c.width, c.height);
      };
      const [ia, ib] = await Promise.all([load(pa as string), load(pb as string)]);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let count = 0;
      for (let y = 0; y < ia.height; y++) {
        for (let x = 0; x < ia.width; x++) {
          const i = (y * ia.width + x) * 4;
          const d = Math.abs(ia.data[i]! - ib.data[i]!) + Math.abs(ia.data[i + 1]! - ib.data[i + 1]!) + Math.abs(ia.data[i + 2]! - ib.data[i + 2]!);
          if (d > 24) {
            count++;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      return count === 0
        ? { width: 0, height: 0, count: 0 }
        : { width: (maxX - minX) / (ia.width / 660), height: (maxY - minY) / (ia.height / 440), count };
    },
    [a, b] as const,
  );
}

/** Blue-ish (Sky paint) pixel count per vertical band of the clay region. */
async function paintBands(page: Page, clip: Region, bands: number): Promise<number[]> {
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(
    async ([b64, n]) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d');
      if (!ctx) return [];
      ctx.drawImage(bmp, 0, 0);
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      const out = new Array<number>(n as number).fill(0);
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          const i = (y * c.width + x) * 4;
          const r = data[i] ?? 0;
          const b = data[i + 2] ?? 0;
          if (b > r + 18 && b > 50) {
            const band = Math.min((n as number) - 1, Math.floor((x / c.width) * (n as number)));
            out[band] = (out[band] ?? 0) + 1;
          }
        }
      }
      return out;
    },
    [png, bands] as const,
  );
}

async function partSpan(page: Page, ids: readonly string[]): Promise<number> {
  return page.evaluate((list) => {
    const dbg = window.__claypenStudio;
    let total = 0;
    for (const id of list) {
      const b = dbg?.partBounds(id);
      if (b) total += b[3]! - b[0]! + (b[4]! - b[1]!) + (b[5]! - b[2]!);
    }
    return total;
  }, ids as string[]);
}

const PARTS = ['parcel-body', 'parcel-lobes'];

test('a continuous Pull drag deforms the clay along the whole path (not just where you tapped)', async ({ page }) => {
  await open3D(page);
  await tool(page, 'Pull Clay').click();
  const clip = await region(page);
  const [cx, cy] = await clayCentre(page);
  const base = await shot(page, clip);

  // A single tap marks one dab-sized patch...
  await page.mouse.click(cx - 110, cy);
  await page.waitForTimeout(250);
  const tap = await changedSpan(page, base, await shot(page, clip));
  expect(tap.count).toBeGreaterThan(50);
  await undoBtn(page).click();
  await page.waitForTimeout(250);

  // ...a 20-step drag marks a long continuous strip.
  await page.evaluate(() => window.__claypenStudio?.resetStrokeStats());
  await drag(page, [cx - 110, cy], [cx + 110, cy], 20);
  await page.waitForTimeout(250);
  const strip = await changedSpan(page, base, await shot(page, clip));
  expect(strip.width).toBeGreaterThan(tap.width + 30);
  expect(strip.count).toBeGreaterThan(tap.count * 1.6);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Pull Clay');

  const stats = await page.evaluate(() => window.__claypenStudio?.strokeStats());
  console.info(`Pull stroke frames: ${JSON.stringify(stats)}`);
  expect(stats?.count ?? 0).toBeGreaterThan(3);
  expect(stats?.avgMs ?? 99).toBeLessThan(6);
  expect(stats?.maxMs ?? 99).toBeLessThan(40);

  await undoBtn(page).click();
  await expect(toast(page)).toHaveText('Undid Pull Clay');
});

test('a continuous Grab drag past the silhouette moves the clay in camera perspective', async ({ page }) => {
  await open3D(page);
  await tool(page, 'Grab').click();
  const [cx, cy] = await clayCentre(page);
  const before = await partSpan(page, PARTS);
  const clip = await region(page);
  const base = await shot(page, clip);

  // From the clay centre to well outside its silhouette, in 20 steps.
  await drag(page, [cx, cy], [cx + 300, cy - 60], 20);
  await page.waitForTimeout(250);
  const after = await partSpan(page, PARTS);
  expect(after).toBeGreaterThan(before + 8);
  const moved = await changedSpan(page, base, await shot(page, clip));
  expect(moved.width).toBeGreaterThan(150);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Grab Clay');

  await undoBtn(page).click();
  await page.waitForTimeout(250);
  expect(Math.abs((await partSpan(page, PARTS)) - before)).toBeLessThan(0.5);
});

test('a continuous Paint drag lays an unbroken colour stroke and undoes cleanly', async ({ page }) => {
  await open3D(page);
  await tool(page, 'Paint').click();
  await page.getByRole('radio', { name: 'Paint Sky Clay' }).click();
  await setPaintOpacity(page, 90);
  const clip = await region(page);
  const [cx, cy] = await clayCentre(page);
  const before = await paintBands(page, clip, 6);

  await page.evaluate(() => window.__claypenStudio?.resetStrokeStats());
  await drag(page, [cx - 150, cy + 10], [cx + 150, cy + 10], 20);
  await page.waitForTimeout(300);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Paint');

  const after = await paintBands(page, clip, 6);
  // The colour spans the path from one end to the other, not just one dot. (The translucent coral
  // Cut Out ghosts sit on the front of the body and mask a band or two, so allow a gap.)
  const gained = after.map((n, i) => n - (before[i] ?? 0));
  const coveredBands = gained.flatMap((g, i) => (g > 40 ? [i] : []));
  expect(coveredBands.length, `bands gained: ${JSON.stringify(gained)}`).toBeGreaterThanOrEqual(3);
  expect(coveredBands[coveredBands.length - 1]! - coveredBands[0]!, `bands gained: ${JSON.stringify(gained)}`).toBeGreaterThanOrEqual(3);

  const stats = await page.evaluate(() => window.__claypenStudio?.strokeStats());
  console.info(`Paint stroke frames: ${JSON.stringify(stats)}`);
  expect(stats?.avgMs ?? 99).toBeLessThan(6);

  await undoBtn(page).click();
  await expect(toast(page)).toHaveText('Undid Paint');
  await page.waitForTimeout(300);
  const cleared = await paintBands(page, clip, 6);
  expect(cleared.reduce((a, b) => a + b, 0)).toBeLessThan(before.reduce((a, b) => a + b, 0) + 150);
});

test('Smooth and Groove drags work cleanly on top of a Pull', async ({ page }) => {
  await open3D(page);
  const [cx, cy] = await clayCentre(page);

  await tool(page, 'Pull Clay').click();
  await drag(page, [cx - 90, cy - 20], [cx + 90, cy - 20], 16);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Pull Clay');

  await tool(page, 'Smooth').click();
  await drag(page, [cx - 90, cy - 20], [cx + 90, cy - 20], 16);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Smooth Clay');

  await tool(page, 'Groove').click();
  await drag(page, [cx - 80, cy + 30], [cx + 80, cy + 30], 16);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Groove');

  // Every stroke is its own undo step, all the way back.
  await undoBtn(page).click();
  await expect(toast(page)).toHaveText('Undid Groove');
  await undoBtn(page).click();
  await expect(toast(page)).toHaveText('Undid Smooth Clay');
  await undoBtn(page).click();
  await expect(toast(page)).toHaveText('Undid Pull Clay');
  await expect(undoBtn(page)).toHaveAttribute('aria-disabled', 'true');
});

test('dragging empty background still orbits the camera while a brush is active', async ({ page }) => {
  await open3D(page);
  await tool(page, 'Pull Clay').click();
  const pane = await studio(page).boundingBox();
  if (!pane) throw new Error('no pane');
  // (The orbit target is (0, 14, 0), so probe a point away from it: orbiting swings it across the screen.)
  const probe = await toClient(page, 30, 14, 0);
  const startX = pane.x + 180;
  const startY = pane.y + pane.height * 0.62; // empty studio floor between the rail and the clay

  await drag(page, [startX, startY], [startX + 140, startY - 30], 12);
  await page.waitForTimeout(150);
  const after = await toClient(page, 30, 14, 0);
  expect(Math.hypot(after[0] - probe[0], after[1] - probe[1])).toBeGreaterThan(8); // the view turned
  // Orbiting is never an edit.
  await expect(undoBtn(page)).toHaveAttribute('aria-disabled', 'true');
});

test('in Split view a brush sculpts the 3D pane even while the left rail shows 2D sketch tools', async ({ page }) => {
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  await page.getByTestId('rail-context-3d').click();
  await tool(page, 'Pull Clay').click();
  await page.getByTestId('rail-context-2d').click(); // rail back on the sketch tools
  await page.waitForTimeout(400);
  const [cx, cy] = await clayCentre(page);
  await drag(page, [cx - 40, cy], [cx + 40, cy], 14);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Pull Clay');
  // The rail follows the interaction so the active tool is visible.
  await expect(page.getByTestId('rail-context-3d')).toHaveAttribute('aria-pressed', 'true');
});

test('touch strokes start instantly and a quick second finger rolls them back', async ({ page }) => {
  await open3D(page);
  await tool(page, 'Pull Clay').click();
  const [cx, cy] = await clayCentre(page);
  const before = await partSpan(page, PARTS);

  // One finger drag = a stroke (fingers draw until a Pencil has been seen).
  await page.evaluate(
    ([x, y]) => {
      const canvas = document.querySelector('canvas[aria-label^="3D Studio"]') as HTMLCanvasElement;
      const fire = (type: string, id: number, px: number, py: number): void => {
        canvas.dispatchEvent(
          new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: px, clientY: py, bubbles: true, cancelable: true, pressure: 0.5 }),
        );
      };
      fire('pointerdown', 1, x as number, y as number);
      fire('pointermove', 1, (x as number) + 15, y as number);
      // Second finger lands within the 120 ms accident window: the stroke must vanish.
      fire('pointerdown', 2, (x as number) + 80, (y as number) + 40);
      fire('pointerup', 2, (x as number) + 80, (y as number) + 40);
      fire('pointerup', 1, (x as number) + 15, y as number);
    },
    [cx, cy] as const,
  );
  await page.waitForTimeout(300);
  await expect(undoBtn(page)).toHaveAttribute('aria-disabled', 'true');
  expect(Math.abs((await partSpan(page, PARTS)) - before)).toBeLessThan(0.5);
});

/** Dispatches a pointer stream straight onto the 3D canvas (Apple Pencil / finger style). */
async function pointerStream(
  page: Page,
  type: 'pen' | 'touch' | 'mouse',
  from: [number, number],
  to: [number, number],
  steps: number,
): Promise<void> {
  await page.evaluate(
    async ([kind, a, b, n]) => {
      const canvas = document.querySelector('canvas[aria-label^="3D Studio"]') as HTMLCanvasElement;
      const fire = (name: string, x: number, y: number, pressure: number): void => {
        canvas.dispatchEvent(
          new PointerEvent(name, {
            pointerId: 7,
            pointerType: kind as string,
            isPrimary: true,
            clientX: x,
            clientY: y,
            pressure,
            tiltX: 20,
            tiltY: 10,
            buttons: name === 'pointerup' ? 0 : 1,
            bubbles: true,
            cancelable: true,
          }),
        );
      };
      const [ax, ay] = a as [number, number];
      const [bx, by] = b as [number, number];
      fire('pointerdown', ax, ay, 0.3);
      for (let i = 1; i <= (n as number); i++) {
        const t = i / (n as number);
        fire('pointermove', ax + (bx - ax) * t, ay + (by - ay) * t, 0.3 + 0.6 * t);
        await new Promise((r) => setTimeout(r, 16));
      }
      fire('pointerup', bx, by, 0);
    },
    [type, from, to, steps] as const,
  );
}

test('Apple Pencil and a finger can both paint a continuous stroke (pressure-modulated for the Pencil)', async ({ page }) => {
  await open3D(page);
  await tool(page, 'Paint').click();
  await page.getByRole('radio', { name: 'Paint Sky Clay' }).click();
  await setPaintOpacity(page, 90);
  const clip = await region(page);
  const [cx, cy] = await clayCentre(page);
  const before = (await paintBands(page, clip, 6)).reduce((a, b) => a + b, 0);

  await pointerStream(page, 'touch', [cx - 140, cy + 20], [cx + 140, cy + 20], 18);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Paint');
  await page.waitForTimeout(300);
  const finger = (await paintBands(page, clip, 6)).reduce((a, b) => a + b, 0);
  expect(finger).toBeGreaterThan(before + 800);
  await undoBtn(page).click();
  await page.waitForTimeout(250);

  // A Pencil is seen: strokes now come from the pen. Light pressure glazes a softer, less saturated
  // colour (so compare against the unpainted clay rather than counting strongly blue pixels).
  const clean = await shot(page, clip);
  await pointerStream(page, 'pen', [cx - 140, cy + 20], [cx + 140, cy + 20], 18);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Paint');
  await page.waitForTimeout(300);
  const pen = await changedSpan(page, clean, await shot(page, clip));
  expect(pen.count).toBeGreaterThan(800);
  expect(pen.width).toBeGreaterThan(150);
});

test('a sculpted and painted toy survives a reload', async ({ page }) => {
  await open3D(page);
  const [cx, cy] = await clayCentre(page);
  await tool(page, 'Pull Clay').click();
  await drag(page, [cx - 100, cy - 10], [cx + 100, cy - 10], 18);
  await expect(undoBtn(page)).toHaveAttribute('title', 'Undo Pull Clay');
  const sculpted = await partSpan(page, PARTS);
  await page.waitForTimeout(1600); // autosave (debounced ~900 ms)

  await page.reload();
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  await open3D(page);
  await expect.poll(() => partSpan(page, PARTS), { timeout: 8000 }).toBeCloseTo(sculpted, 0);
});
