import type { SVGProps } from 'react';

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
