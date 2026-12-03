import type { ReactElement, SVGProps } from 'react';
import type { ParametricShapeKind } from '../core/sdf/types';

type IconProps = SVGProps<SVGSVGElement>;

const baseProps: IconProps = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

export function IconGallery(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
    </svg>
  );
}

export function IconUndo(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  );
}

export function IconRedo(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </svg>
  );
}

export function IconPrintCheck(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 3 4.5 7.2v9.6L12 21l7.5-4.2V7.2L12 3Z" />
      <path d="m9.2 12.2 2 2 3.8-4" />
    </svg>
  );
}

export function IconExport(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 15V4" />
      <path d="m8 8 4-4 4 4" />
      <path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
    </svg>
  );
}

export function IconSettings(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4 7h2.75M11.25 7H20" />
      <path d="M4 17h8.75M17.25 17H20" />
      <circle cx="9" cy="7" r="2.25" />
      <circle cx="15" cy="17" r="2.25" />
    </svg>
  );
}

export function IconPanelRight(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <line x1="14.5" y1="4.5" x2="14.5" y2="19.5" />
    </svg>
  );
}

export function IconPlus(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function IconClose(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

/* 2D Sketch Tools */
export function IconCursor(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="m5.5 4 13 6.5-5.6 1.8-2.4 5.7L5.5 4Z" />
    </svg>
  );
}

export function IconPencil(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1 1-4L16.5 4.5Z" />
      <path d="m14 7 3 3" />
    </svg>
  );
}

export function IconShapes(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="9" cy="9" r="4.5" />
      <rect x="11" y="11" width="8.5" height="8.5" rx="2" />
    </svg>
  );
}

export function IconLimb(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M5 18c2-7 5-12 14-12" />
      <circle cx="5" cy="18" r="1.5" />
      <circle cx="19" cy="6" r="1.5" />
    </svg>
  );
}

export function IconEyes(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="8.5" cy="12" r="3" />
      <circle cx="15.5" cy="12" r="3" />
      <circle cx="8.5" cy="12" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="12" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconSmile(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M6 11.5c1.5 3.5 4 5 6 5s4.5-1.5 6-5" />
    </svg>
  );
}

export function IconReshape(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M7.1 15.3c.9-1.7 1.8-3.1 2.7-4.2" />
      <path d="M12.9 8.7c1-.6 2.1-1.1 3.2-1.3" />
      <circle cx="6" cy="17" r="2" />
      <circle cx="11" cy="9.5" r="2" />
      <circle cx="18" cy="7" r="2" />
    </svg>
  );
}

/* 3D Studio Tools */
export function IconOrbit(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="5" />
      <ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(-24 12 12)" />
    </svg>
  );
}

export function IconPull(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.5 18.5c3-5 4.5-11 7.5-11s4.5 6 7.5 11" />
      <path d="M12 7.5V3.5" />
      <path d="m9.5 5.5 2.5-2.5 2.5 2.5" />
    </svg>
  );
}

export function IconPush(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.5 13c3 0 4.5 5 7.5 5s4.5-5 7.5-5" />
      <path d="M12 4.5v7" />
      <path d="m9.5 9 2.5 2.5L14.5 9" />
    </svg>
  );
}

export function IconSmooth(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4 15c2.5-3 5-3 7.5 0s5 3 8.5 0" />
      <path d="M4 10c2.5-2 5-2 7.5 0s5 2 8.5 0" />
    </svg>
  );
}

export function IconGrab(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 4v16M4 12h16" />
      <path d="m9.5 6.5 2.5-2.5 2.5 2.5M9.5 17.5 12 20l2.5-2.5M6.5 9.5 4 12l2.5 2.5M17.5 9.5 20 12l-2.5 2.5" />
    </svg>
  );
}

export function IconGroove(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M5 17c4-7 10-7 14-10" />
      <path d="M7.5 19c3-5 7.5-5 11.5-8" opacity="0.5" />
    </svg>
  );
}

export function IconPaint(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M18.5 4.5a2.1 2.1 0 0 1 1 3l-6.5 6.5-3-3 6.5-6.5a2.1 2.1 0 0 1 2 0Z" />
      <path d="M10 11c-2.5 1-3.5 3-3.5 5 0 1.2-.8 2-2 2.5 1.8.8 4.2.5 5.5-1 1-1.2 1.2-2.7 1-3.5" />
    </svg>
  );
}

export function IconTransform(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 4.5 18.5 8v8L12 19.5 5.5 16V8L12 4.5Z" />
      <path d="M12 12v7.5M12 12l6.5-4M12 12 5.5 8" />
    </svg>
  );
}

/** Slice: a dashed cutting line running across a round piece of clay. */
export function IconSlice(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M17.2 9.6A6.4 6.4 0 1 0 8 18.4" />
      <path d="M4 20 20 4" strokeDasharray="2.4 2.8" />
      <path d="M13.5 17.6a6.4 6.4 0 0 0 3.7-8" opacity="0.45" />
    </svg>
  );
}

/** Pipe: a smooth tube with rounded ends. */
export function IconPipe(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.2 15.4c1.2-5.6 5.6-3.4 7.5-6.2 1.4-2 3.2-2.6 6.6-2.2" />
      <path d="M6.2 18.6c4.6-.3 6.4-3 8-5.4 1.2-1.7 2.7-2.3 5.4-2" />
      <path d="M4.2 15.4a1.6 1.6 0 0 0 2 3.2" />
      <path d="M18.3 7a1.6 1.6 0 0 1 1.7 4.2" />
    </svg>
  );
}

/** Voxel Remesh: two lumps fused into one clean outline. */
export function IconRemesh(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 7.4A5.5 5.5 0 1 0 12 16.6 5.5 5.5 0 1 0 12 7.4Z" />
      <path d="M12 9.8v4.4" strokeDasharray="1.6 2" opacity="0.55" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Milestone 3 — views, part actions, inspector affordances
// ---------------------------------------------------------------------------

export function IconFrontView(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="4" y="9" width="11.5" height="11" rx="2.5" />
      <path d="M8 9 10.2 5.5h8.3a1.5 1.5 0 0 1 1.5 1.5v7.5l-4.5 2.5" />
    </svg>
  );
}

export function IconSideView(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.5 9.5 12 5.5v14L4.5 17.5Z" />
      <path d="M12 5.5h5.5A2 2 0 0 1 19.5 7.5v10a2 2 0 0 1-2 2H12" />
    </svg>
  );
}

export function IconCutOut(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="7.75" strokeDasharray="3.1 3.1" />
      <path d="M8.5 12h7" />
    </svg>
  );
}

export function IconMirrorX(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 3.5v17" strokeDasharray="2 3" />
      <path d="M9.5 7.5 4 12l5.5 4.5Z" />
      <path d="M14.5 7.5 20 12l-5.5 4.5Z" />
    </svg>
  );
}

export function IconEye(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function IconEyeOff(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M9.9 5.8A9.4 9.4 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.6 3.3" />
      <path d="M6.2 7.6A15.7 15.7 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 3.8-.8" />
      <path d="M10 10.2a3 3 0 0 0 3.8 3.8" />
      <path d="m4 4 16 16" />
    </svg>
  );
}

export function IconLock(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </svg>
  );
}

export function IconUnlock(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.7-1.4" />
    </svg>
  );
}

export function IconTrash(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V4.5h5V7" />
      <path d="m6.5 7 .8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9L17.5 7" />
      <path d="M10 11v5M14 11v5" />
    </svg>
  );
}

export function IconDuplicate(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
      <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

export function IconFolder(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
    </svg>
  );
}

export function IconChevronRight(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />
    </svg>
  );
}

export function IconChevronDown(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="m5.5 9.5 6.5 6.5 6.5-6.5" />
    </svg>
  );
}

export function IconKeyboard(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3" y="6" width="18" height="12" rx="2.5" />
      <path d="M6.5 10.5h.01M10 10.5h.01M13.5 10.5h.01M17 10.5h.01" />
      <path d="M7 14.5h10" />
    </svg>
  );
}

export function IconMultiSelect(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4 6.5 6 8.5 9 5" />
      <path d="M12 7h8" />
      <path d="m4 14 2 2 3-3.5" />
      <path d="M12 14.5h8" />
    </svg>
  );
}

export function IconUngroup(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
      <path d="M9 12.5h6" />
      <path d="m11 10.5-2 2 2 2M13 10.5l2 2-2 2" />
    </svg>
  );
}

export function IconArrowUp(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 19V5" />
      <path d="m6 11 6-6 6 6" />
    </svg>
  );
}

export function IconArrowDown(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 5v14" />
      <path d="m6 13 6 6 6-6" />
    </svg>
  );
}

export function IconUnnest(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M20 12H9" />
      <path d="m13 7.5-4.5 4.5L13 16.5" />
      <path d="M4 5v14" />
    </svg>
  );
}

export function IconMagnet(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M7 4.5v7.5a5 5 0 0 0 10 0V4.5" />
      <path d="M7 4.5h3.5v7a1.5 1.5 0 0 0 3 0v-7H17" />
      <path d="M8.5 9h.01M15.5 9h.01" />
    </svg>
  );
}

export function IconSliders(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M6 4v5.25M6 13.75V20M12 4v9.25M12 17.75V20M18 4v2.25M18 10.75V20" />
      <circle cx="6" cy="11.5" r="2.25" />
      <circle cx="12" cy="15.5" r="2.25" />
      <circle cx="18" cy="8.5" r="2.25" />
    </svg>
  );
}

export function IconConvert(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M5 17C6 8.5 14 6 19 7" />
      <circle cx="5" cy="17" r="1.75" />
      <circle cx="19" cy="7" r="1.75" />
      <circle cx="11.2" cy="9.6" r="1.5" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// The 9 clay shapes (Shape picker grid)
// ---------------------------------------------------------------------------

export function IconShapeCircle(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="8" />
    </svg>
  );
}

export function IconShapeBox(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="4" y="5.5" width="16" height="13" rx="4" />
    </svg>
  );
}

export function IconShapeStar(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 17l-5.2 2.7 1-5.9-4.3-4.1 5.9-.8Z" />
    </svg>
  );
}

export function IconShapeHeart(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 20S4 14.8 4 9.2A4.4 4.4 0 0 1 12 6.6a4.4 4.4 0 0 1 8 2.6C20 14.8 12 20 12 20Z" />
    </svg>
  );
}

export function IconShapeEgg(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 3.5c3.7 0 6.5 5 6.5 9.2A6.5 6.5 0 0 1 12 19.5a6.5 6.5 0 0 1-6.5-6.8C5.5 8.5 8.3 3.5 12 3.5Z" />
    </svg>
  );
}

export function IconShapeCapsule(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3.5" y="8" width="17" height="8" rx="4" />
    </svg>
  );
}

export function IconShapeTriangle(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 4.5 20.5 19h-17Z" />
    </svg>
  );
}

export function IconShapeDrop(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 3.5S5.5 10.5 5.5 14.5a6.5 6.5 0 0 0 13 0C18.5 10.5 12 3.5 12 3.5Z" />
    </svg>
  );
}

export function IconShapeMoon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10Z" />
    </svg>
  );
}

export const SHAPE_ICONS: Record<ParametricShapeKind, (props: IconProps) => ReactElement> = {
  circle: IconShapeCircle,
  roundedBox: IconShapeBox,
  star: IconShapeStar,
  heart: IconShapeHeart,
  egg: IconShapeEgg,
  capsule: IconShapeCapsule,
  triangle: IconShapeTriangle,
  drop: IconShapeDrop,
  moon: IconShapeMoon,
};

export function IconCheckCircle(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.4 12.2 2.5 2.5 4.8-5.1" />
    </svg>
  );
}

export function IconAlertCircle(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.8v5" />
      <path d="M12 16.1h.01" />
    </svg>
  );
}

export function IconCube(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 3.2 19.6 7.6v8.8L12 20.8l-7.6-4.4V7.6Z" />
      <path d="M4.6 7.7 12 12l7.4-4.3" />
      <path d="M12 12v8.6" />
    </svg>
  );
}

export function IconImport(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 3.8v10.4" />
      <path d="m8 10.4 4 4 4-4" />
      <path d="M5 15.5v2.2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2.2" />
    </svg>
  );
}

export function IconSave(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M5.5 4.5h10.2l2.8 2.8v11.2a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1Z" />
      <path d="M8.4 4.8v4.2h6.1V4.8" />
      <rect x="8" y="13.2" width="8" height="5.6" rx="1" />
    </svg>
  );
}
/** Short plain-English names for the Shape picker (kids-first copy). */
export const SHAPE_PICKER_LABELS: Record<ParametricShapeKind, string> = {
  circle: 'Circle',
  roundedBox: 'Box',
  star: 'Star',
  heart: 'Heart',
  egg: 'Egg',
  capsule: 'Capsule',
  triangle: 'Triangle',
  drop: 'Drop',
  moon: 'Moon',
};