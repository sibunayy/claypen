import type { ReactElement } from 'react';
import type { StarterPresetId } from '../core/presets/starterPresets';

// One crisp, hand-drawn glyph per Starter Preset: 64 x 64 grid, 2 px round strokes in the tile's
// accent colour (via `currentColor`) over a soft tinted fill. Inline SVG only.

const common = {
  viewBox: '0 0 64 64',
  width: 56,
  height: 56,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2.25,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

const SOFT = 0.22;

function Bear() {
  return (
    <>
      <circle cx="19" cy="18" r="6.5" fill="currentColor" fillOpacity={SOFT} />
      <circle cx="45" cy="18" r="6.5" fill="currentColor" fillOpacity={SOFT} />
      <ellipse cx="32" cy="35" rx="19" ry="17" fill="currentColor" fillOpacity={SOFT} />
      <ellipse cx="32" cy="41" rx="8" ry="6" />
      <path d="M29.5 38.5h5l-2.5 2.6z" fill="currentColor" />
      <circle cx="24.5" cy="31" r="1.6" fill="currentColor" />
      <circle cx="39.5" cy="31" r="1.6" fill="currentColor" />
      <path d="M29 45.5q3 2.4 6 0" />
    </>
  );
}

function Rocket() {
  return (
    <>
      <path d="M32 6c7 6 10 15 10 27v12H22V33C22 21 25 12 32 6Z" fill="currentColor" fillOpacity={SOFT} />
      <circle cx="32" cy="27" r="4.6" />
      <path d="M22 36 13 47v-9l9-9M42 36l9 11v-9l-9-9" fill="currentColor" fillOpacity={SOFT} />
      <path d="M26 45v5h12v-5" />
      <path d="M32 53v5" />
    </>
  );
}

function Monster() {
  return (
    <>
      <path d="M21 17 17 8M43 17l4-9" />
      <path
        d="M32 14c11 0 18 8 18 20 0 9-4 15-9 17H23c-5-2-9-8-9-17 0-12 7-20 18-20Z"
        fill="currentColor"
        fillOpacity={SOFT}
      />
      <circle cx="25.5" cy="30" r="3.2" fill="currentColor" fillOpacity={0.5} />
      <circle cx="38.5" cy="30" r="3.2" fill="currentColor" fillOpacity={0.5} />
      <path d="M24.5 40q7.5 6 15 0" />
      <path d="M21 52v4M43 52v4" />
    </>
  );
}

function Charm() {
  return (
    <>
      <path
        d="M32 55C13 42 9 31 10 24c1-7 7-11 13-9 4 1 7 4 9 8 2-4 5-7 9-8 6-2 12 2 13 9 1 7-3 18-22 31Z"
        fill="currentColor"
        fillOpacity={SOFT}
      />
      <circle cx="32" cy="9" r="5" />
      <circle cx="32" cy="9" r="1.8" fill="currentColor" />
      <path d="M32 14v5" />
    </>
  );
}

function Blank() {
  return (
    <>
      <rect x="9" y="12" width="46" height="40" rx="10" strokeDasharray="3 5" />
      <path d="M32 24v16M24 32h16" />
    </>
  );
}

const GLYPHS: Readonly<Record<StarterPresetId, () => ReactElement>> = {
  cuteBear: () => <Bear />,
  rocketShip: () => <Rocket />,
  friendlyMonster: () => <Monster />,
  deskCharm: () => <Charm />,
  blankStudio: () => <Blank />,
};

export function PresetGlyph({ id, colour }: { id: StarterPresetId; colour: string }) {
  const Glyph = GLYPHS[id];
  return (
    <svg {...common} style={{ color: colour }}>
      {Glyph()}
    </svg>
  );
}
