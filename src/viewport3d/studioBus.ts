// Imperative command bus for the 3D studio camera / framing / projection.
//
// React chrome (orientation pills, keyboard shortcuts) calls these functions without re-rendering
// the WebGL canvas. `StudioViewport3D` registers the live controller sink on mount and clears it
// on unmount, so late calls are harmless no-ops.

import type { CameraProjection, GizmoMode } from '../store/uiStore';
import type { ViewPreset } from './cameraPresets';

export interface StudioCommands {
  frameAll(): void;
  frameSelected(): void;
  setViewPreset(preset: ViewPreset): void;
  setProjectionMode(mode: CameraProjection): void;
  toggleProjection(): void;
  setGizmoMode(mode: GizmoMode): void;
  /** Aborts an in-flight gizmo drag (Escape / context loss). */
  cancelTransform(): void;
}

const NOOP_COMMANDS: StudioCommands = {
  frameAll: () => undefined,
  frameSelected: () => undefined,
  setViewPreset: () => undefined,
  setProjectionMode: () => undefined,
  toggleProjection: () => undefined,
  setGizmoMode: () => undefined,
  cancelTransform: () => undefined,
};

let active: StudioCommands | null = null;

/** Registers the live controller. Returns a cleanup that only clears its own registration. */
export function registerStudioCommands(commands: StudioCommands): () => void {
  active = commands;
  return () => {
    if (active === commands) active = null;
  };
}

/** Always-safe imperative entry points. */
export const studioBus: StudioCommands = {
  frameAll: () => active?.frameAll(),
  frameSelected: () => active?.frameSelected(),
  setViewPreset: (preset) => active?.setViewPreset(preset),
  setProjectionMode: (mode) => active?.setProjectionMode(mode),
  toggleProjection: () => active?.toggleProjection(),
  setGizmoMode: (mode) => active?.setGizmoMode(mode),
  cancelTransform: () => active?.cancelTransform(),
};

export { NOOP_COMMANDS };
