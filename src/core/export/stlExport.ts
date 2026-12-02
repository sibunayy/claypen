// Binary STL exporter. Zero imports from three, react, or DOM APIs.

import { mapUpAxis, type ExportMesh, type UpAxis } from './exportTypes';

export const STL_HEADER_TEXT = 'ClayPen Binary STL';
const HEADER_BYTES = 80;
const BYTES_PER_TRIANGLE = 50;

export interface StlExportOptions {
  /** `'y'` keeps ClayPen axes (centred X/Z, grounded Y = 0). `'z'` rotates for slicers (Z up). */
  readonly upAxis?: UpAxis;
}

/** Exact file size for a binary STL with `triangleCount` triangles. */
export function binaryStlByteLength(triangleCount: number): number {
  return 84 + BYTES_PER_TRIANGLE * triangleCount;
}

/**
 * 80-byte header ("ClayPen Binary STL"), uint32 triangle count, then per triangle:
 * facet normal (3 × f32), three vertices in mm (9 × f32) and a uint16 attribute of 0.
 */
export function exportBinaryStl(mesh: ExportMesh, options: StlExportOptions = {}): Uint8Array {
  const upAxis = options.upAxis ?? 'y';
  const triCount = Math.floor(mesh.indices.length / 3);
  const out = new Uint8Array(binaryStlByteLength(triCount));
  const view = new DataView(out.buffer);

  const header = new TextEncoder().encode(STL_HEADER_TEXT);
  out.set(header.subarray(0, HEADER_BYTES), 0);
  view.setUint32(HEADER_BYTES, triCount, true);

  const p = mesh.positions;
  let o = HEADER_BYTES + 4;
  for (let t = 0; t < triCount; t++) {
    const i0 = (mesh.indices[t * 3] ?? 0) * 3;
    const i1 = (mesh.indices[t * 3 + 1] ?? 0) * 3;
    const i2 = (mesh.indices[t * 3 + 2] ?? 0) * 3;
    const a = mapUpAxis(p[i0] ?? 0, p[i0 + 1] ?? 0, p[i0 + 2] ?? 0, upAxis);
    const b = mapUpAxis(p[i1] ?? 0, p[i1 + 1] ?? 0, p[i1 + 2] ?? 0, upAxis);
    const c = mapUpAxis(p[i2] ?? 0, p[i2 + 1] ?? 0, p[i2 + 2] ?? 0, upAxis);

    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-20) {
      nx /= len;
      ny /= len;
      nz /= len;
    } else {
      nx = 0;
      ny = 0;
      nz = 0;
    }

    view.setFloat32(o, nx, true);
    view.setFloat32(o + 4, ny, true);
    view.setFloat32(o + 8, nz, true);
    view.setFloat32(o + 12, a[0], true);
    view.setFloat32(o + 16, a[1], true);
    view.setFloat32(o + 20, a[2], true);
    view.setFloat32(o + 24, b[0], true);
    view.setFloat32(o + 28, b[1], true);
    view.setFloat32(o + 32, b[2], true);
    view.setFloat32(o + 36, c[0], true);
    view.setFloat32(o + 40, c[1], true);
    view.setFloat32(o + 44, c[2], true);
    view.setUint16(o + 48, 0, true);
    o += BYTES_PER_TRIANGLE;
  }
  return out;
}
