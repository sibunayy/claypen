import { expect, test, type Download, type Page } from '@playwright/test';
import { skipOnboarding } from './helpers';

/** Console errors / warnings / page errors per page, collected from before the first navigation. */
const problems = new WeakMap<Page, string[]>();

// Exports and Print Check run real geometry jobs; give them room when other suites share the CPU.
test.describe.configure({ timeout: 120_000 });

test.beforeEach(async ({ page }) => {
  await skipOnboarding(page);
  // Remember every Blob handed to an object URL so a test can inspect what was downloaded.
  await page.addInitScript(() => {
    const w = window as unknown as { __blobs: Blob[] };
    w.__blobs = [];
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (obj: Blob | MediaSource): string => {
      if (obj instanceof Blob) w.__blobs.push(obj);
      return original(obj);
    };
  });
  const list: string[] = [];
  problems.set(page, list);
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') list.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => list.push(`pageerror: ${e.message}`));
  await page.goto('/');
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
  // The studio (and its single geometry worker) must be up before anything uses it.
  await expect(page.getByTestId('studio-pane')).toHaveAttribute('data-clay-ready', 'true', {
    timeout: 15_000,
  });
  await page.waitForFunction(() => window.__claypenStudio !== undefined);
});

test.afterEach(async ({ page }) => {
  expect(problems.get(page) ?? [], 'no console errors, warnings or page errors').toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const printButton = (page: Page) => page.getByRole('button', { name: /^Print Check/ });
const exportButton = (page: Page) => page.getByRole('button', { name: 'Export or AR' });
const toast = (page: Page) => page.getByTestId('toast-pill');
const checkRow = (page: Page, id: string) => page.locator(`[data-check="${id}"]`);
const layerRows = (page: Page) => page.getByTestId('layer-row');

/** World millimetres → client px on the 2D sketch canvas (Front view: u = X, v = Y). */
async function toClient(page: Page, u: number, v: number): Promise<[number, number]> {
  await page.waitForFunction(() => window.__claypenSketch !== undefined);
  return page.evaluate(([a, b]) => window.__claypenSketch?.toClient(a ?? 0, b ?? 0) ?? [0, 0], [u, v] as const);
}

async function openPrintCheck(page: Page): Promise<void> {
  await printButton(page).click();
  await expect(page.getByTestId('print-check-popover')).toBeVisible();
}

async function waitForChecks(page: Page): Promise<void> {
  await expect(page.locator('[data-check]')).toHaveCount(4, { timeout: 60_000 });
  await expect(page.getByTestId('print-check-status')).not.toHaveText('Checking model…', {
    timeout: 60_000,
  });
}

/** Playwright's file payload wants a Node Buffer; reach it without pulling in Node typings. */
function nodeBuffer(bytes: Uint8Array): Uint8Array {
  const g = globalThis as unknown as { Buffer: { from(data: Uint8Array): Uint8Array } };
  return g.Buffer.from(bytes);
}

interface BlobInfo {
  readonly size: number;
  readonly type: string;
  /** First four bytes as text ("glTF", "PK\u0003\u0004" …). */
  readonly head: string;
  /** glTF version (bytes 4–7) / binary STL triangle count (bytes 80–83), little endian. */
  readonly u32at4: number;
  readonly u32at80: number;
  /** Whole payload for JSON files. */
  readonly text: string;
}

/** The most recent Blob that was turned into a download / object URL. */
async function lastBlob(page: Page): Promise<BlobInfo> {
  return page.evaluate(async () => {
    const blobs = (window as unknown as { __blobs: Blob[] }).__blobs;
    const blob = blobs[blobs.length - 1];
    if (!blob) throw new Error('no blob was created');
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const view = new DataView(buf);
    return {
      size: buf.byteLength,
      type: blob.type,
      head: String.fromCharCode(...bytes.subarray(0, 4)),
      u32at4: buf.byteLength >= 8 ? view.getUint32(4, true) : 0,
      u32at80: buf.byteLength >= 84 ? view.getUint32(80, true) : 0,
      text: blob.type === 'application/json' ? new TextDecoder().decode(bytes) : '',
    };
  });
}

/** A closed box (file axes: X = w, Y = d, Z = h) as 12 triangles. */
function boxTriangles(w: number, d: number, h: number): number[][][] {
  const quads: number[][][] = [
    [[0, 0, 0], [0, d, 0], [w, d, 0], [w, 0, 0]],
    [[0, 0, h], [w, 0, h], [w, d, h], [0, d, h]],
    [[0, 0, 0], [w, 0, 0], [w, 0, h], [0, 0, h]],
    [[0, d, 0], [0, d, h], [w, d, h], [w, d, 0]],
    [[0, 0, 0], [0, 0, h], [0, d, h], [0, d, 0]],
    [[w, 0, 0], [w, d, 0], [w, d, h], [w, 0, h]],
  ];
  return quads.flatMap((q) => [
    [q[0] ?? [], q[1] ?? [], q[2] ?? []],
    [q[0] ?? [], q[2] ?? [], q[3] ?? []],
  ]);
}

function binaryStl(tris: number[][][]): Uint8Array {
  const bytes = new Uint8Array(84 + 50 * tris.length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('ClayPen e2e box'), 0);
  view.setUint32(80, tris.length, true);
  tris.forEach((t, i) => {
    let o = 84 + i * 50 + 12;
    for (const v of t) {
      view.setFloat32(o, v[0] ?? 0, true);
      view.setFloat32(o + 4, v[1] ?? 0, true);
      view.setFloat32(o + 8, v[2] ?? 0, true);
      o += 12;
    }
  });
  return bytes;
}

function asciiStl(tris: number[][][]): Uint8Array {
  const lines = ['solid box'];
  for (const t of tris) {
    lines.push('facet normal 0 0 0', 'outer loop');
    for (const v of t) lines.push(`vertex ${v[0]} ${v[1]} ${v[2]}`);
    lines.push('endloop', 'endfacet');
  }
  lines.push('endsolid box');
  return new TextEncoder().encode(lines.join('\n'));
}

// ---------------------------------------------------------------------------------------------
// Print Check
// ---------------------------------------------------------------------------------------------

test('Print Check lists all four checks with mm dimensions; Flatten Base toggles and Undo restores it', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openPrintCheck(page);
  const dialog = page.getByRole('dialog', { name: 'Print Check' });
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(page.getByTestId('print-check-status')).toHaveText('Checking model…');

  await waitForChecks(page);
  for (const title of ['Fits build plate', 'Solid & sealed', 'Wall thickness', 'No floating pieces']) {
    await expect(dialog.getByText(title, { exact: true })).toBeVisible();
  }
  const fit = checkRow(page, 'fit');
  await expect(fit.locator('.tabular-nums')).toHaveText(/^\d+\.\d × \d+\.\d × \d+\.\d mm$/);
  await expect(fit).toContainText('Plate is 100.0 × 100.0 × 100.0 mm');
  await expect(fit).toHaveAttribute('data-ok', 'true');

  // The top-bar button now carries a quiet status dot (sage or amber, never flashing).
  await expect(printButton(page)).toHaveAttribute('data-print-status', /^(ok|attention)$/);

  const flatten = page.getByTestId('flatten-base-switch');
  await expect(flatten).toHaveAttribute('aria-checked', 'false');
  await flatten.click();
  await expect(flatten).toHaveAttribute('aria-checked', 'true');
  await expect(toast(page)).toHaveText('Base flattened');

  // Escape dismisses the popover and hands focus back to the Print Check button.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(printButton(page)).toBeFocused();

  await page.getByTestId('undo-button').click();
  await expect(toast(page)).toHaveText('Undid Flatten Base');
  await openPrintCheck(page);
  await expect(page.getByTestId('flatten-base-switch')).toHaveAttribute('aria-checked', 'false');
});

test('Melt Floating Pieces joins a loose piece in one undoable step', async ({ page }) => {
  test.setTimeout(150_000);
  // A circle high above the clay is a piece that floats free.
  await page.getByRole('button', { name: 'Shapes', exact: true }).click();
  const [x, y] = await toClient(page, 0, 82);
  await page.mouse.click(x, y);
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(layerRows(page)).toHaveCount(5);

  await openPrintCheck(page);
  await waitForChecks(page);
  await expect(checkRow(page, 'floating')).toHaveAttribute('data-ok', 'false');
  await expect(checkRow(page, 'floating')).toContainText('not attached to the rest');

  const melt = page.getByTestId('fix-melt-floating');
  await expect(melt).toBeEnabled();
  await melt.click();
  await expect(toast(page)).toHaveText('Melted floating pieces');

  // Auto re-check: the loose piece is now part of the main body.
  await expect(checkRow(page, 'floating')).toHaveAttribute('data-ok', 'true', { timeout: 60_000 });
  await expect(melt).toBeDisabled();

  await page.keyboard.press('Escape');
  await page.getByTestId('undo-button').click();
  await expect(toast(page)).toHaveText('Undid Melt Floating Pieces');
});

test('Scale to Fit shrinks an oversized toy onto a smaller build plate', async ({ page }) => {
  test.setTimeout(150_000);
  await openPrintCheck(page);
  await waitForChecks(page);
  await expect(checkRow(page, 'fit')).toHaveAttribute('data-ok', 'true');

  // Advanced is collapsed by default; open it and make the plate 40 mm on every side.
  const advanced = page.getByRole('button', { name: 'Advanced' });
  await expect(advanced).toHaveAttribute('aria-expanded', 'false');
  await advanced.click();
  for (const axis of ['X (width)', 'Y (height)', 'Z (depth)']) {
    const input = page.getByLabel(`Build plate ${axis} in millimetres`);
    await input.fill('40');
    await input.press('Enter');
  }
  await expect(checkRow(page, 'fit')).toHaveAttribute('data-ok', 'false', { timeout: 60_000 });
  await expect(checkRow(page, 'fit')).toContainText('Bigger than the 40.0 × 40.0 × 40.0 mm plate');

  await page.getByTestId('fix-scale-to-fit').click();
  await expect(toast(page)).toHaveText('Scaled to fit the build plate');
  await expect(checkRow(page, 'fit')).toHaveAttribute('data-ok', 'true', { timeout: 60_000 });
  await expect(checkRow(page, 'fit').locator('.tabular-nums')).toHaveText(/^\d+\.\d × \d+\.\d × \d+\.\d mm$/);
});

test('Print Check is a centred sheet in Slide Over and opens from Settings', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(page.getByTestId('studio-pane')).toBeAttached();
  await expect(printButton(page)).toHaveCount(0); // the 375 px bar stays uncrowded
  await page.getByRole('button', { name: 'Settings and Theme' }).click();
  await page.getByTestId('open-print-check').click();

  const dialog = page.getByTestId('print-check-popover');
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(600);
  expect(Math.abs(box.x + box.width / 2 - 300)).toBeLessThan(2);

  // Backdrop dismiss.
  await page.getByTestId('print-check-backdrop').click({ position: { x: 4, y: 4 } });
  await expect(dialog).toHaveCount(0);
});

test('every control in Print Check and Export is at least 44 × 44 px', async ({ page }) => {
  const tooSmall = async (rootTestId: string): Promise<string[]> =>
    page.getByTestId(rootTestId).evaluate((root) => {
      const bad: string[] = [];
      for (const el of root.querySelectorAll<HTMLElement>('button, a, input:not([type="file"])')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.width < 43.5 || r.height < 43.5) {
          bad.push(`${el.tagName} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
        }
      }
      return bad;
    });

  await openPrintCheck(page);
  await page.getByRole('button', { name: 'Advanced' }).click();
  expect(await tooSmall('print-check-popover')).toEqual([]);
  await page.keyboard.press('Escape');

  await exportButton(page).click();
  await expect(page.getByTestId('export-modal')).toBeVisible();
  expect(await tooSmall('export-modal')).toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

test('Export saves STL, 3MF, GLB, a USDZ for AR Quick Look, and a .claypen.json project', async ({ page }) => {
  test.setTimeout(240_000);
  await exportButton(page).click();
  const modal = page.getByRole('dialog', { name: 'Export & Import' });
  await expect(modal).toBeVisible();
  await expect(modal).toHaveAttribute('aria-modal', 'true');

  const save = async (testId: string): Promise<{ download: Download; blob: BlobInfo }> => {
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 120_000 }),
      page.getByTestId(testId).click(),
    ]);
    return { download, blob: await lastBlob(page) };
  };

  // STL: binary, 84-byte header + 50 bytes per triangle.
  const stl = await save('export-stl');
  expect(stl.download.suggestedFilename()).toBe('untitled-toy.stl');
  const triangles = stl.blob.u32at80;
  expect(triangles).toBeGreaterThan(1000);
  expect(stl.blob.size).toBe(84 + 50 * triangles);
  await expect(toast(page)).toHaveText('Saved untitled-toy.stl');

  // 3MF: a ZIP package.
  const mf = await save('export-3mf');
  expect(mf.download.suggestedFilename()).toBe('untitled-toy.3mf');
  expect(mf.blob.head.slice(0, 2)).toBe('PK');

  // GLB: glTF 2.0 binary.
  const glb = await save('export-glb');
  expect(glb.download.suggestedFilename()).toBe('untitled-toy.glb');
  expect(glb.blob.head).toBe('glTF');
  expect(glb.blob.u32at4).toBe(2);

  // AR: one tap prepares a USDZ; the result is a real <a rel="ar"> with an embedded preview image.
  await page.getByTestId('export-ar').click();
  const link = page.locator('a[rel="ar"]');
  await expect(link).toBeVisible({ timeout: 120_000 });
  expect(await link.getAttribute('href')).toMatch(/^blob:/);
  await expect(link).toHaveAttribute('download', 'untitled-toy.usdz');
  const preview = link.locator('img[src^="data:image/png"]');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('alt', 'Preview of Untitled Toy for AR');

  const usdz = await page.evaluate(async (href) => {
    const buf = await (await fetch(href)).arrayBuffer();
    return { size: buf.byteLength, magic: String.fromCharCode(...new Uint8Array(buf).subarray(0, 2)) };
  }, (await link.getAttribute('href')) ?? '');
  expect(usdz.magic).toBe('PK');
  expect(usdz.size).toBeGreaterThan(1000);

  // The preview was captured from a freshly rendered frame: terracotta clay is in it, so it is
  // not just the blank ground a cleared WebGL buffer would give.
  const hasClay = await preview.evaluate(async (img) => {
    const image = img as HTMLImageElement;
    await image.decode();
    const c = document.createElement('canvas');
    c.width = image.naturalWidth;
    c.height = image.naturalHeight;
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let clay = 0;
    for (let i = 0; i < data.length; i += 4) {
      if ((data[i] ?? 0) > (data[i + 1] ?? 0) + 25 && (data[i] ?? 0) > (data[i + 2] ?? 0) + 45) clay++;
    }
    return clay > 200;
  });
  expect(hasClay).toBe(true);

  // Project save: versioned JSON with the document inside.
  const project = await save('save-project');
  expect(project.download.suggestedFilename()).toBe('untitled-toy.claypen.json');
  const json = JSON.parse(project.blob.text) as {
    format: string;
    schemaVersion: number;
    document: { parts: unknown[]; title: string };
    assets: Record<string, unknown>;
  };
  expect(json.format).toBe('claypen');
  expect(json.schemaVersion).toBe(1);
  expect(json.document.parts).toHaveLength(4);
  expect(json.document.title).toBe('Untitled Toy');
  expect(json.assets).toEqual({});
});

// ---------------------------------------------------------------------------------------------
// STL import
// ---------------------------------------------------------------------------------------------

test('imports a real STL: it joins the Layers shelf selected, moves, cuts out, and re-imports dedupe', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const tris = boxTriangles(30, 20, 10);
  const binary = binaryStl(tris);

  await exportButton(page).click();
  await page.getByTestId('import-file-input').setInputFiles({
    name: 'Little Box.stl',
    mimeType: 'model/stl',
    buffer: nodeBuffer(binary),
  });
  await expect(toast(page)).toHaveText('Imported Little Box');
  await expect(page.getByTestId('export-modal')).toHaveCount(0); // the sheet steps aside

  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(layerRows(page)).toHaveCount(5);
  await expect(layerRows(page).first()).toContainText('Little Box');

  // Selected straight away: the Inspector shows the picked part.
  await page.getByRole('tab', { name: 'Inspector' }).click();
  await expect(page.getByText('Picked part')).toBeVisible();

  // Move: a nudge is one undo step.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('undo-button')).toHaveAttribute('title', 'Undo Nudge');

  // Cut Out works like on any other part (the arrow key also stepped the focused tab: come back).
  await page.getByRole('tab', { name: 'Inspector' }).click();
  const cut = page.getByRole('button', { name: 'Cut Out', exact: true });
  await cut.click();
  await expect(cut).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(layerRows(page).first()).toContainText('Cut');
  await page.keyboard.press('Control+z');
  await expect(layerRows(page).first()).not.toContainText('Cut');

  // Identical bytes a second time: another part, but the mesh is stored once.
  expect(await page.evaluate(() => window.__claypenAssets?.count())).toBe(1);
  await exportButton(page).click();
  await page.getByTestId('import-file-input').setInputFiles({
    name: 'Little Box copy.stl',
    mimeType: 'model/stl',
    buffer: nodeBuffer(binary),
  });
  await expect(toast(page)).toHaveText('Imported Little Box copy');
  await expect(layerRows(page)).toHaveCount(6);
  expect(await page.evaluate(() => window.__claypenAssets?.count())).toBe(1);

  // The same box as ASCII STL is different bytes, so it is a second stored mesh.
  await exportButton(page).click();
  await page.getByTestId('import-file-input').setInputFiles({
    name: 'ascii.stl',
    mimeType: 'model/stl',
    buffer: nodeBuffer(asciiStl(tris)),
  });
  await expect(toast(page)).toHaveText('Imported ascii');
  await expect(layerRows(page)).toHaveCount(7);
  expect(await page.evaluate(() => window.__claypenAssets?.count())).toBe(2);
});

test('an unsupported file gets a friendly nudge and nothing is added', async ({ page }) => {
  await exportButton(page).click();
  await page.getByTestId('import-file-input').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: nodeBuffer(new TextEncoder().encode('hello')),
  });
  await expect(toast(page)).toHaveText('Drop a .stl or .claypen.json file');
  // The sheet stays open so another file can be picked; close it to look at the shelf.
  await expect(page.getByTestId('export-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(layerRows(page)).toHaveCount(4);
});

test('a saved .claypen.json bundles its imported mesh and opens back with it', async ({ page }) => {
  test.setTimeout(120_000);
  await exportButton(page).click();
  await page.getByTestId('import-file-input').setInputFiles({
    name: 'Roundtrip.stl',
    mimeType: 'model/stl',
    buffer: nodeBuffer(binaryStl(boxTriangles(24, 18, 12))),
  });
  await expect(toast(page)).toHaveText('Imported Roundtrip');

  await exportButton(page).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('save-project').click(),
  ]);
  const text = (await lastBlob(page)).text;
  expect(download.suggestedFilename()).toBe('untitled-toy.claypen.json');
  const saved = JSON.parse(text) as { assets: Record<string, { name: string; triangleCount: number }> };
  const ids = Object.keys(saved.assets);
  expect(ids).toHaveLength(1);
  expect(saved.assets[ids[0] ?? '']?.triangleCount).toBe(12);
  // Triangles live under `assets`, never inside the document block.
  const doc = JSON.stringify((JSON.parse(text) as { document: unknown }).document);
  expect(doc.length).toBeLessThan(20_000);

  // Open it again from the same dialog: the document is replaced by the saved one.
  await page.getByTestId('import-file-input').setInputFiles({
    name: 'untitled-toy.claypen.json',
    mimeType: 'application/json',
    buffer: nodeBuffer(new TextEncoder().encode(text)),
  });
  await expect(toast(page)).toHaveText('Opened Untitled Toy');
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(layerRows(page)).toHaveCount(5);
  await expect(layerRows(page).first()).toContainText('Roundtrip');
});

test('dropping a file on the window shows a calm overlay and imports it', async ({ page }) => {
  test.setTimeout(60_000);
  const bytes = [...binaryStl(boxTriangles(20, 20, 20))];

  const fire = (type: 'dragenter' | 'dragleave' | 'drop'): Promise<void> =>
    page.evaluate(
      ([kind, data]) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(data as number[])], 'Dropped Cube.stl', { type: 'model/stl' }));
        const target = document.querySelector('main') ?? document.body;
        target.dispatchEvent(new DragEvent(kind as string, { dataTransfer: dt, bubbles: true, cancelable: true }));
      },
      [type, bytes] as const,
    );

  const overlay = page.getByTestId('drop-overlay');
  await expect(overlay).toHaveCount(0);
  await fire('dragenter');
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText('Drop to import STL or ClayPen project');
  await fire('dragenter'); // entering a child element: still one steady overlay
  await fire('dragleave');
  await expect(overlay).toBeVisible();
  await fire('drop');
  await expect(overlay).toHaveCount(0);
  await expect(toast(page)).toHaveText('Imported Dropped Cube');
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(layerRows(page)).toHaveCount(5);
});
