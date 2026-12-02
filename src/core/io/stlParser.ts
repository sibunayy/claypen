// Binary + ASCII STL parser and deterministic content hash.
// Zero imports from three, react, or DOM APIs (runs identically in a Web Worker and Vitest).

export interface StlBounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface ParsedStl {
  /** Welded, centred vertex positions in mm (3 floats per vertex). */
  readonly positions: Float32Array;
  /** Triangle vertex indices (3 per triangle). */
  readonly indices: Uint32Array;
  readonly triangleCount: number;
  /** Bounds of `positions` (centred on the origin, true mm dimensions). */
  readonly bounds: StlBounds;
  /** Bounds of the file as stored (before centring / axis conversion), in file axes. */
  readonly rawBounds: StlBounds;
  /** Translation that was subtracted to centre the mesh (in the converted axes). */
  readonly centre: readonly [number, number, number];
  /** Size in mm (bounds max - min) so the caller can offer scale-to-fit. */
  readonly sizeMm: readonly [number, number, number];
  /** Stable content id: `stl-` + hash of the exact input bytes. */
  readonly assetId: string;
  readonly format: 'binary' | 'ascii';
}

export interface ParseStlOptions {
  /**
   * Most STL files (CAD / slicers) are Z-up. `true` converts to ClayPen's Y-up
   * ((x, y, z) → (x, z, -y), a proper rotation). Default `false` keeps file axes untouched.
   */
  zUpToYUp?: boolean;
  /** Place the mesh base on Y = 0 instead of centring the Y axis. Default `false` (fully centred). */
  groundBase?: boolean;
}

const BINARY_HEADER = 80;
const BINARY_TRI = 50;

/**
 * Deterministic 64-bit-ish content hash (two independent 32-bit lanes: FNV-1a and a
 * multiply-rotate mix) over the bytes, returned as 16 hex chars. Same bytes → same string.
 */
export function hashBytes(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9 ^ bytes.length;
  const words = bytes.length >> 2;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < words; i++) {
    const w = view.getUint32(i * 4, true);
    h1 = Math.imul(h1 ^ w, 0x01000193);
    h2 = Math.imul(h2 ^ (w >>> 15 | w << 17), 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  for (let i = words * 4; i < bytes.length; i++) {
    const b = bytes[i] ?? 0;
    h1 = Math.imul(h1 ^ b, 0x01000193);
    h2 = Math.imul(h2 ^ b, 0xc2b2ae35);
  }
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x7feb352d);
  h1 ^= h1 >>> 15;
  h2 ^= h2 >>> 16;
  h2 = Math.imul(h2, 0x846ca68b);
  h2 ^= h2 >>> 16;
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

/** Stable `assetId` for an STL (or any) buffer. */
export function hashArrayBuffer(buffer: ArrayBuffer | ArrayBufferView): string {
  const bytes =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  return `stl-${hashBytes(bytes)}`;
}

/**
 * Binary STL has an exact size: 84 + 50 * triCount. That test is authoritative even when the
 * 80-byte header starts with "solid" (many exporters do exactly that).
 */
function isBinaryStl(bytes: Uint8Array): boolean {
  if (bytes.length < BINARY_HEADER + 4) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triCount = view.getUint32(BINARY_HEADER, true);
  if (BINARY_HEADER + 4 + triCount * BINARY_TRI === bytes.length) return true;
  // Not an exact binary size: treat as ASCII if it plausibly is, else still try binary.
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 512)));
  return !/^\s*solid\b/i.test(head);
}

/** Spatial hash welding by exact float32 bit patterns of the three coordinates. */
class VertexWelder {
  private readonly map = new Map<string, number>();
  readonly positions: number[] = [];

  add(x: number, y: number, z: number): number {
    const key = `${x},${y},${z}`;
    const hit = this.map.get(key);
    if (hit !== undefined) return hit;
    const id = this.positions.length / 3;
    this.map.set(key, id);
    this.positions.push(x, y, z);
    return id;
  }
}

function readBinary(bytes: Uint8Array): { welder: VertexWelder; indices: number[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declared = view.getUint32(BINARY_HEADER, true);
  const available = Math.floor((bytes.length - BINARY_HEADER - 4) / BINARY_TRI);
  const triCount = Math.min(declared, available);
  const welder = new VertexWelder();
  const indices: number[] = [];
  let o = BINARY_HEADER + 4;
  for (let t = 0; t < triCount; t++) {
    o += 12; // skip the stored normal
    const ids: number[] = [];
    for (let v = 0; v < 3; v++) {
      const x = view.getFloat32(o, true);
      const y = view.getFloat32(o + 4, true);
      const z = view.getFloat32(o + 8, true);
      o += 12;
      ids.push(welder.add(x, y, z));
    }
    o += 2; // attribute byte count
    pushTriangle(indices, ids);
  }
  return { welder, indices };
}

function readAscii(bytes: Uint8Array): { welder: VertexWelder; indices: number[] } {
  const text = new TextDecoder().decode(bytes);
  const welder = new VertexWelder();
  const indices: number[] = [];
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  let pending: number[] = [];
  let match: RegExpExecArray | null = re.exec(text);
  while (match !== null) {
    const x = Math.fround(Number(match[1]));
    const y = Math.fround(Number(match[2]));
    const z = Math.fround(Number(match[3]));
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      pending.push(welder.add(x, y, z));
      if (pending.length === 3) {
        pushTriangle(indices, pending);
        pending = [];
      }
    }
    match = re.exec(text);
  }
  return { welder, indices };
}

/** Drops triangles that collapsed onto fewer than 3 distinct welded vertices. */
function pushTriangle(indices: number[], ids: readonly number[]): void {
  const a = ids[0] ?? 0;
  const b = ids[1] ?? 0;
  const c = ids[2] ?? 0;
  if (a === b || b === c || a === c) return;
  indices.push(a, b, c);
}

function boundsOf(positions: Float32Array): StlBounds {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] ?? 0;
    const y = positions[i + 1] ?? 0;
    const z = positions[i + 2] ?? 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/**
 * Parses a binary or ASCII STL into a welded indexed mesh centred on the origin (true mm size
 * preserved). Throws a friendly `Error` for unreadable / empty files.
 */
export function parseStl(buffer: ArrayBuffer | ArrayBufferView, options: ParseStlOptions = {}): ParsedStl {
  const bytes =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (bytes.length < 15) throw new Error('That file is too small to be an STL model');

  const binary = isBinaryStl(bytes);
  const { welder, indices } = binary ? readBinary(bytes) : readAscii(bytes);
  if (indices.length === 0) throw new Error('No triangles found in this STL file');

  const raw = Float32Array.from(welder.positions);
  const rawBounds = boundsOf(raw);

  const positions = new Float32Array(raw.length);
  if (options.zUpToYUp) {
    for (let i = 0; i < raw.length; i += 3) {
      positions[i] = raw[i] ?? 0;
      positions[i + 1] = raw[i + 2] ?? 0;
      positions[i + 2] = -(raw[i + 1] ?? 0);
    }
  } else {
    positions.set(raw);
  }
  const converted = boundsOf(positions);
  const cx = (converted.min[0] + converted.max[0]) * 0.5;
  const cy = options.groundBase ? converted.min[1] : (converted.min[1] + converted.max[1]) * 0.5;
  const cz = (converted.min[2] + converted.max[2]) * 0.5;
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] ?? 0) - cx;
    positions[i + 1] = (positions[i + 1] ?? 0) - cy;
    positions[i + 2] = (positions[i + 2] ?? 0) - cz;
  }
  const bounds = boundsOf(positions);

  return {
    positions,
    indices: Uint32Array.from(indices),
    triangleCount: indices.length / 3,
    bounds,
    rawBounds,
    centre: [cx, cy, cz],
    sizeMm: [
      bounds.max[0] - bounds.min[0],
      bounds.max[1] - bounds.min[1],
      bounds.max[2] - bounds.min[2],
    ],
    assetId: hashArrayBuffer(bytes),
    format: binary ? 'binary' : 'ascii',
  };
}
