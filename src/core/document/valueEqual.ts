// Structural value equality for plain document data (numbers, strings, booleans, arrays,
// plain objects, typed arrays). Used so no-op edits keep the SAME reference. Zero DOM imports.

/**
 * The subset of `patch` whose values actually differ (by VALUE) from `target`, or `null` when
 * the patch is a no-op. Value-equal fields are dropped so the target keeps its original nested
 * references (structural sharing) even when a drag handler rebuilt an identical object.
 */
export function changedFields<T extends object>(target: T, patch: Partial<T>): Partial<T> | null {
  let changed: Partial<T> | null = null;
  for (const key of Object.keys(patch) as Array<keyof T>) {
    if (!valueEqual(patch[key], target[key])) {
      changed = changed ?? {};
      changed[key] = patch[key];
    }
  }
  return changed;
}

export function valueEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (typeof a === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (typeof a !== 'object' || a === null || b === null || typeof b !== 'object') return false;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!valueEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) return false; // distinct typed arrays: identity only

  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const aKeys = Object.keys(ao);
  const bKeys = Object.keys(bo);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!(key in bo) || !valueEqual(ao[key], bo[key])) return false;
  }
  return true;
}
