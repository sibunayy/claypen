// Tiny decoupled hook so global keyboard shortcuts (src/ui) can talk to the imperative
// 2D canvas without importing the controller.

type VertexDeleter = () => boolean;

let vertexDeleter: VertexDeleter | null = null;

/** The sketch canvas registers while mounted; pass `null` on unmount. */
export function registerVertexDeleter(fn: VertexDeleter | null): void {
  vertexDeleter = fn;
}

/**
 * Deletes the currently selected contour point (Reshape tool) when there is one.
 * Returns `true` when the key press was consumed, so callers skip "delete part".
 */
export function tryDeleteSelectedVertex(): boolean {
  return vertexDeleter ? vertexDeleter() : false;
}
