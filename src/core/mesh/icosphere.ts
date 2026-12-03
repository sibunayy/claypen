// Welded, subdivided icosphere (unit radius, CCW outward). Cached per subdivision level.
// Zero imports from three, react, or DOM APIs.

export interface UnitMeshData {
  /** Unit-sphere positions (3 floats per vertex). */
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

const PHI = (1 + Math.sqrt(5)) / 2;

const BASE_VERTS: ReadonlyArray<readonly [number, number, number]> = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
];

const BASE_FACES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

const cache = new Map<number, UnitMeshData>();

/** `subdiv = 4` → 2,562 vertices / 5,120 triangles. Shared read-only: copy before editing. */
export function unitIcosphere(subdiv: number): UnitMeshData {
  const level = Math.max(0, Math.min(6, Math.floor(subdiv)));
  const hit = cache.get(level);
  if (hit) return hit;

  const vertCount = 10 * 4 ** level + 2;
  const pos = new Float32Array(vertCount * 3);
  let count = 0;
  const push = (x: number, y: number, z: number): number => {
    const l = Math.hypot(x, y, z);
    pos[count * 3] = x / l;
    pos[count * 3 + 1] = y / l;
    pos[count * 3 + 2] = z / l;
    return count++;
  };
  for (const v of BASE_VERTS) push(v[0], v[1], v[2]);

  let faces: number[] = [];
  for (const f of BASE_FACES) faces.push(f[0], f[1], f[2]);

  for (let s = 0; s < level; s++) {
    const mid = new Map<number, number>();
    const midpoint = (a: number, b: number): number => {
      const key = a < b ? a * 1_000_003 + b : b * 1_000_003 + a;
      const found = mid.get(key);
      if (found !== undefined) return found;
      const id = push(
        pos[a * 3]! + pos[b * 3]!,
        pos[a * 3 + 1]! + pos[b * 3 + 1]!,
        pos[a * 3 + 2]! + pos[b * 3 + 2]!,
      );
      mid.set(key, id);
      return id;
    };
    const next: number[] = [];
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i]!;
      const b = faces[i + 1]!;
      const c = faces[i + 2]!;
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    faces = next;
  }

  const data: UnitMeshData = { positions: pos.slice(0, count * 3), indices: Uint32Array.from(faces) };
  cache.set(level, data);
  return data;
}
