import { sdEyes3D } from './eyes';
import { sdImportedMesh3D } from './importedMesh';
import { sdLimb3D } from './limb';
import { sdPipeShape } from './pipe';
import { sdPolygon2D } from './polygon';
import { sdSmile3D } from './smile';
import type { ShapeKind, ShapeParams } from './types';

function length2(x: number, y: number): number {
  return Math.hypot(x, y);
}

/**
 * 1. Circle: centred at (0,0), radius in mm.
 */
export function sdCircle2D(px: number, py: number, radius: number): number {
  return length2(px, py) - radius;
}

/**
 * 2. Rounded Box: centred at (0,0), half-width `hw` and half-height `hh` in mm,
 *    corner radius `r` in mm (clamped to min(hw, hh)).
 */
export function sdRoundedBox2D(
  px: number,
  py: number,
  hw: number,
  hh: number,
  r: number,
): number {
  const cr = Math.min(r, hw, hh);
  const qx = Math.abs(px) - (hw - cr);
  const qy = Math.abs(py) - (hh - cr);
  const outDist = length2(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - cr;
}

/**
 * 3. Star: centred at (0,0), outer radius `outerR` in mm, `points` >= 3,
 *    inner radius ratio `innerRatio` in (0, 1).
 */
export function sdStar2D(
  px: number,
  py: number,
  outerR: number,
  points: number = 5,
  innerRatio: number = 0.48,
): number {
  const n = Math.max(3, Math.round(points));
  const an = Math.PI / n;
  const en = Math.PI / (n - innerRatio * (n - 2));
  const acsX = Math.cos(an);
  const acsY = Math.sin(an);
  const ecsX = Math.cos(en);
  const ecsY = Math.sin(en);

  const bn = (Math.atan2(px, py) % (2 * an) + 2 * an) % (2 * an) - an;
  const len = length2(px, py);
  let rx = len * Math.cos(bn);
  let ry = len * Math.abs(Math.sin(bn));

  rx -= outerR * acsX;
  ry -= outerR * acsY;

  const dot = rx * -ecsX + ry * ecsY;
  const clampDot = Math.max(0, Math.min(outerR * acsY / ecsY, -dot));
  rx += ecsX * clampDot;
  ry -= ecsY * clampDot;

  return length2(rx, ry) * (rx < 0 ? -1 : 1);
}

/**
 * 4. Heart: centred near (0,0), overall half-size `size` in mm (IQ exact heart).
 */
export function sdHeart2D(px: number, py: number, size: number): number {
  const s = size > 1e-4 ? size : 1e-4;
  const x = Math.abs(px / s);
  const y = py / s + 0.45;

  if (y + x > 1.0) {
    return (length2(x - 0.25, y - 0.75) - Math.SQRT2 / 4) * s;
  }
  const d1 = length2(x, y - 1.0);
  const m = 0.5 * Math.max(x + y, 0.0);
  const d2 = length2(x - m, y - m);
  return Math.sqrt(Math.min(d1 * d1, d2 * d2)) * Math.sign(x - y) * s;
}

/**
 * 5. Egg: centred at (0,0), width radius `rx` and height radius `ry` in mm.
 */
export function sdEgg2D(px: number, py: number, rx: number, ry: number): number {
  const k = Math.max(0.15, Math.min(0.65, (ry - rx * 0.4) / Math.max(ry, 1e-4) * 0.35));
  const x = Math.abs(px);
  const y = py + ry * 0.1;
  const ra = rx;
  const rb = rx * (1 - k);
  const r = Math.max(ra, rb);
  const b = (ra * ra - rb * rb) / Math.max(2 * r, 1e-4);
  const a = Math.sqrt(Math.max(0, r * r - b * b));

  if (y * a - x * b > 0) {
    return length2(x, y - b) - ra;
  }
  if (x * a + y * b < 0) {
    return length2(x - a, y) - r;
  }
  return length2(x, y) - ra;
}

/**
 * 6. Capsule: horizontal or vertical capsule centred at (0,0),
 *    half-segment length `halfLen` along X and cap `radius` in mm.
 */
export function sdCapsule2D(
  px: number,
  py: number,
  halfLen: number,
  radius: number,
): number {
  const cx = Math.max(-halfLen, Math.min(halfLen, px));
  return length2(px - cx, py) - radius;
}

/**
 * 7. Triangle: equilateral triangle centred at (0,0), circumradius `r` in mm.
 */
export function sdTriangle2D(px: number, py: number, r: number): number {
  const k = Math.sqrt(3);
  let x = Math.abs(px) - r;
  let y = py + r / k;
  if (x + k * y > 0) {
    const nx = (x - k * y) / 2;
    const ny = (-k * x - y) / 2;
    x = nx;
    y = ny;
  }
  x -= Math.max(-2 * r, Math.min(0, x));
  return -length2(x, y) * Math.sign(y);
}

/**
 * 8. Drop: teardrop centred near (0,0), base radius `r` and tip height `h` in mm.
 */
export function sdDrop2D(px: number, py: number, r: number, h: number): number {
  const tipY = Math.max(r * 1.1, h);
  const x = Math.abs(px);
  const y = py + tipY * 0.22;
  const b = r / tipY;
  const a = Math.sqrt(Math.max(0, 1 - b * b));
  const k = -b * x + a * y;
  if (k < 0) return length2(x, y) - r;
  if (k > a * tipY) return length2(x, y - tipY);
  return a * x + b * y - r;
}

/**
 * 9. Moon: crescent moon centred at (0,0), outer radius `outerR`, inner cutout
 *    radius `innerR`, and inner circle X offset `offset` in mm.
 */
export function sdMoon2D(
  px: number,
  py: number,
  outerR: number,
  innerR: number,
  offset: number,
): number {
  const y = Math.abs(py);
  const a = (outerR * outerR - innerR * innerR + offset * offset) / Math.max(2 * offset, 1e-4);
  const b = Math.sqrt(Math.max(outerR * outerR - a * a, 0));
  if (offset * (px * b - y * a) > offset * offset * Math.max(b - y, 0)) {
    return length2(px - a, y - b);
  }
  return Math.max(length2(px, y) - outerR, -(length2(px - offset, y) - innerR));
}

export function evaluateShape2D(
  shape: ShapeKind,
  px: number,
  py: number,
  params: ShapeParams,
): number {
  const r = params.radius;
  const h = params.height ?? r;
  switch (shape) {
    case 'circle':
      return sdCircle2D(px, py, r);
    case 'roundedBox':
      return sdRoundedBox2D(px, py, r, h, params.roundness);
    case 'star':
      return sdStar2D(px, py, r, params.points ?? 5, params.innerRatio ?? 0.48);
    case 'heart':
      return sdHeart2D(px, py, r);
    case 'egg':
      return sdEgg2D(px, py, r, h);
    case 'capsule':
      return sdCapsule2D(px, py, h, r);
    case 'triangle':
      return sdTriangle2D(px, py, r);
    case 'drop':
      return sdDrop2D(px, py, r, h);
    case 'moon':
      return sdMoon2D(px, py, r, params.innerRadius ?? r * 0.8, params.cutOffset ?? r * 0.55);
    case 'freehand':
      return params.contour && params.contour.length >= 3
        ? sdPolygon2D(px, py, params.contour)
        : sdCircle2D(px, py, r);
    // Inherently 3D kinds: their 2D field is the Z = 0 cross-section.
    case 'limb':
      return sdLimb3D(px, py, 0, params);
    case 'eyes':
      return sdEyes3D(px, py, 0, params);
    case 'smile':
      return sdSmile3D(px, py, 0, params);
    case 'pipe':
      return sdPipeShape(px, py, 0, params);
    // Imported / sculpted meshes resolve their BVH in evaluate.ts; the 2D field is the bounding-box section.
    case 'importedMesh':
    case 'sculptedMesh':
      return sdImportedMesh3D(undefined, params, px, py, 0);
  }
}

export const MAX_TAPER = 0.5;

function clampTaper(t: number | undefined): number {
  if (t === undefined) return 0;
  return t < -MAX_TAPER ? -MAX_TAPER : t > MAX_TAPER ? MAX_TAPER : t;
}

/** True when the side-profile parameters change the extrusion from the plain M2 prism. */
export function hasSideProfile(params: ShapeParams): boolean {
  return (
    params.frontThickness !== undefined ||
    params.backThickness !== undefined ||
    (params.frontTaper !== undefined && params.frontTaper !== 0) ||
    (params.backTaper !== undefined && params.backTaper !== 0)
  );
}

/**
 * Resolved side profile: +Z extent `front`, -Z extent `back`, and per-side taper.
 * The silhouette scale at height z is `1 - frontTaper * z / front` for z ≥ 0 and
 * `1 - backTaper * |z| / back` for z < 0.
 */
export interface SideProfile {
  front: number;
  back: number;
  frontTaper: number;
  backTaper: number;
}

export function resolveSideProfile(params: ShapeParams): SideProfile {
  return {
    front: Math.max(0.1, params.frontThickness ?? params.halfThickness),
    back: Math.max(0.1, params.backThickness ?? params.halfThickness),
    frontTaper: clampTaper(params.frontTaper),
    backTaper: clampTaper(params.backTaper),
  };
}

/** Silhouette scale factor at local height `z` for the given profile. */
export function profileScaleAt(profile: SideProfile, z: number): number {
  if (z >= 0) {
    const u = Math.min(1, z / profile.front);
    return 1 - profile.frontTaper * u;
  }
  const u = Math.min(1, -z / profile.back);
  return 1 - profile.backTaper * u;
}

/**
 * Side-profiled extrusion (asymmetric front/back thickness + per-side taper).
 * The 2D silhouette is scaled about the local Z axis as a function of Z; the distance is
 * divided by a conservative Lipschitz factor so it never over-estimates across the tapered wall.
 */
function extrudeProfiled(
  shape: ShapeKind,
  px: number,
  py: number,
  pz: number,
  params: ShapeParams,
): number {
  const profile = resolveSideProfile(params);
  const s = Math.max(0.05, profileScaleAt(profile, pz));
  const inv = 1 / s;
  const tz = pz >= 0 ? profile.frontTaper / profile.front : profile.backTaper / profile.back;
  const slope = (Math.abs(tz) * Math.hypot(px, py)) / s;
  const lipschitz = 1 / Math.sqrt(1 + slope * slope);
  const d2 = evaluateShape2D(shape, px * inv, py * inv, params) * s * lipschitz;

  const half = (profile.front + profile.back) * 0.5;
  const zCentre = (profile.front - profile.back) * 0.5;
  const insetBevel = shape === 'roundedBox' || shape === 'freehand';
  const rawBevel = Math.max(0, params.roundness);
  const bevel = insetBevel ? Math.min(rawBevel, half * 0.85) : rawBevel;
  const d2Adjusted = insetBevel ? d2 + bevel : d2;
  const dz = Math.abs(pz - zCentre) - Math.max(0.1, half - bevel);
  const outDist = Math.hypot(Math.max(d2Adjusted, 0), Math.max(dz, 0));
  const inDist = Math.min(Math.max(d2Adjusted, dz), 0);
  return outDist + inDist - bevel;
}

/**
 * Extrudes a 2D SDF into 3D along Z with half-thickness `halfThickness` and
 * 3D edge bevel `roundness` (in mm). 'limb' / 'eyes' / 'smile' are native 3D fields and
 * bypass extrusion; `freehand` uses an inset bevel so its contour IS the silhouette.
 * Optional side-profile params (front/back thickness + taper) switch to the profiled path;
 * without them the original M2 arithmetic runs unchanged.
 */
export function extrudeShape3D(
  shape: ShapeKind,
  px: number,
  py: number,
  pz: number,
  params: ShapeParams,
): number {
  switch (shape) {
    case 'limb':
      return sdLimb3D(px, py, pz, params);
    case 'eyes':
      return sdEyes3D(px, py, pz, params);
    case 'smile':
      return sdSmile3D(px, py, pz, params);
    case 'pipe':
      return sdPipeShape(px, py, pz, params);
    case 'importedMesh':
    case 'sculptedMesh':
      return sdImportedMesh3D(undefined, params, px, py, pz);
    default:
      break;
  }
  if (shape === 'freehand' || hasSideProfile(params)) {
    return extrudeProfiled(shape, px, py, pz, params);
  }
  const bevel = Math.max(0, params.roundness);
  const d2 = evaluateShape2D(shape, px, py, params);
  // For shapes where roundness is already baked into 2D corners (roundedBox),
  // use a gentle 3D bevel so thickness stays faithful.
  const bevel3D = shape === 'roundedBox' ? Math.min(bevel, params.halfThickness * 0.85) : bevel;
  const d2Adjusted = shape === 'roundedBox' ? d2 + bevel3D : d2;
  const dz = Math.abs(pz) - Math.max(0.1, params.halfThickness - bevel3D);
  const outDist = Math.hypot(Math.max(d2Adjusted, 0), Math.max(dz, 0));
  const inDist = Math.min(Math.max(d2Adjusted, dz), 0);
  return outDist + inDist - bevel3D;
}
