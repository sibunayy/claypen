// Exact signed distance to a simple closed 2D polygon (freehand contours).
// Zero imports from three, react, or DOM APIs.

type Contour = readonly (readonly [number, number])[];

/** Flattened [x0,y0,x1,y1,…] copies cached per contour array identity (immutable by contract). */
const flatCache = new WeakMap<object, Float64Array>();

function flatten(contour: Contour): Float64Array {
  const hit = flatCache.get(contour);
  if (hit) return hit;
  const flat = new Float64Array(contour.length * 2);
  for (let i = 0; i < contour.length; i++) {
    const p = contour[i];
    flat[i * 2] = p ? p[0] : 0;
    flat[i * 2 + 1] = p ? p[1] : 0;
  }
  flatCache.set(contour, flat);
  return flat;
}

/**
 * Exact signed distance (negative inside) to a simple closed polygon: minimum distance to any
 * edge, with the sign from crossing-parity (equal to the winding-number sign for a simple
 * polygon). Winding direction does not matter.
 */
export function sdPolygon2D(px: number, py: number, contour: Contour): number {
  const n = contour.length;
  if (n < 3) return 1e6;
  const f = flatten(contour);
  const x0 = f[0] ?? 0;
  const y0 = f[1] ?? 0;
  let d = (px - x0) * (px - x0) + (py - y0) * (py - y0);
  let s = 1;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ix = f[i * 2] ?? 0;
    const iy = f[i * 2 + 1] ?? 0;
    const jx = f[j * 2] ?? 0;
    const jy = f[j * 2 + 1] ?? 0;
    const ex = jx - ix;
    const ey = jy - iy;
    const wx = px - ix;
    const wy = py - iy;
    const ee = ex * ex + ey * ey;
    let t = ee > 1e-18 ? (wx * ex + wy * ey) / ee : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const bx = wx - ex * t;
    const by = wy - ey * t;
    const dd = bx * bx + by * by;
    if (dd < d) d = dd;
    const c0 = py >= iy;
    const c1 = py < jy;
    const c2 = ex * wy > ey * wx;
    if ((c0 && c1 && c2) || (!c0 && !c1 && !c2)) s = -s;
  }
  return s * Math.sqrt(d);
}
