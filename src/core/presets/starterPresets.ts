// Five hand-crafted Starter Presets for the My Toys gallery. Pure headless factories: every call
// returns a brand-new, complete `ClayDocument` of ordinary editable parts - nothing is a baked mesh,
// so a child can open "Cute Bear" and immediately squash, recolour or cut into any piece.
// Zero imports from three, react, react-dom or DOM APIs.
//
// Conventions (all millimetres, Y up, +Z toward the viewer, floor at Y = 0):
// - Every toy stands on the floor: its lowest pieces dip ~1.5 mm below Y = 0 and the document's
//   Flatten Base is on, so each toy has a broad flat footprint that sits firmly on a print bed.
// - Blobs are true ellipsoids (a sphere part with a non-uniform scale), which melt into each other
//   like warm polymer clay. Eyes and smiles are placed on the real front surface of the finished
//   body using the same front-surface helpers the Eyes and Smile tools use.

import { createEmptyDocument, documentPartFromScene } from '../document/document';
import {
  EYE_WHITE,
  createEyesPart,
  createLimbPart,
  createShapePart,
  createSmilePart,
} from '../document/factories';
import { computeEyePairZ, hugSmileToSurface } from '../document/frontSurface';
import { documentToSceneParts } from '../document/toSceneParts';
import type { ClayDocument, DocumentPart, FinishId, PartGroup } from '../document/types';
import { DEFAULT_PRINT_SETTINGS } from '../document/types';
import type { Vec3 } from '../geometry/transforms';
import type { PartTransform } from '../sdf/types';

export type StarterPresetId = 'cuteBear' | 'rocketShip' | 'friendlyMonster' | 'deskCharm' | 'blankStudio';

export interface StarterPreset {
  readonly id: StarterPresetId;
  /** Friendly card title and the new toy's name. */
  readonly name: string;
  /** One warm line under the title. */
  readonly tagline: string;
  /** Hex tint for the card glyph and glow. */
  readonly accentColour: string;
  /** Builds a fresh, complete document (never shared between calls). */
  readonly createDocument: () => ClayDocument;
}

type Rgb = readonly [number, number, number];

// ---------------------------------------------------------------------------
// Palette (sRGB 0..1, the same space as the Inspector swatches)
// ---------------------------------------------------------------------------

const HONEY: Rgb = [0.8, 0.54, 0.26];
const HONEY_DEEP: Rgb = [0.7, 0.44, 0.2];
const CREAM: Rgb = [0.96, 0.88, 0.74];
const INK: Rgb = [0.15, 0.1, 0.09];
const CORAL: Rgb = [0.9, 0.36, 0.3];
const WARM_CREAM: Rgb = [0.97, 0.9, 0.78];
const SKY_GLASS: Rgb = [0.58, 0.84, 0.96];
const ENGINE_GREY: Rgb = [0.42, 0.37, 0.36];
const SAGE: Rgb = [0.52, 0.72, 0.6];
const TEAL: Rgb = [0.3, 0.58, 0.58];
const MINT: Rgb = [0.78, 0.9, 0.8];
const SUNNY: Rgb = [0.96, 0.77, 0.4];
const TERRACOTTA: Rgb = [0.84, 0.47, 0.35];
const PASTEL_PEACH: Rgb = [0.93, 0.7, 0.58];

/** Radius that a `circle` part (radius 0.1, roundness 10, half thickness 10) renders as. */
const BLOB_UNIT_MM = 10.1;
const DEFAULT_PLATE: readonly [number, number, number] = DEFAULT_PRINT_SETTINGS.plateSizeMm;

// ---------------------------------------------------------------------------
// Small builders
// ---------------------------------------------------------------------------

interface BlobInit {
  readonly id: string;
  readonly name: string;
  readonly at: Vec3;
  /** Semi-axes in mm. */
  readonly radii: Vec3;
  readonly colour: Rgb;
  readonly melt?: number;
  readonly mirrorX?: boolean;
  readonly rotation?: Vec3;
  readonly groupId?: string | null;
}

/** A soft ellipsoid of clay. */
function blob(init: BlobInit): DocumentPart {
  const transform: PartTransform = {
    position: init.at,
    rotation: init.rotation ?? [0, 0, 0],
    scale: [init.radii[0] / BLOB_UNIT_MM, init.radii[1] / BLOB_UNIT_MM, init.radii[2] / BLOB_UNIT_MM],
  };
  const part = documentPartFromScene(
    {
      id: init.id,
      shape: 'circle',
      params: { radius: 0.1, roundness: 10, halfThickness: 10 },
      transform,
      meltRadius: init.melt ?? 3,
      colour: init.colour,
      operation: 'add',
      mirrorX: init.mirrorX ?? false,
    },
    init.name,
  );
  return init.groupId ? { ...part, groupId: init.groupId } : part;
}

function folder(id: string, name: string, order: number): PartGroup {
  return {
    id,
    name,
    visible: true,
    locked: false,
    collapsed: false,
    mirrorX: false,
    parentId: null,
    order,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  };
}

function assemble(
  title: string,
  finish: FinishId,
  parts: readonly DocumentPart[],
  groups: readonly PartGroup[] = [],
): ClayDocument {
  return {
    ...createEmptyDocument(title, finish),
    parts,
    groups,
    // Every toy ships with a flat base so it prints without wobbling.
    printSettings: { flattenBase: true, plateSizeMm: DEFAULT_PLATE },
  };
}

/** The body-only compile (additive blobs) the face helpers measure against. */
function bodyScene(parts: readonly DocumentPart[]) {
  return documentToSceneParts({ ...createEmptyDocument('measure'), parts });
}

interface FaceInit {
  readonly parts: readonly DocumentPart[];
  readonly groupId?: string | null;
  readonly eyes: {
    readonly id: string;
    readonly y: number;
    readonly spacing: number;
    readonly radius: number;
    readonly inset: number;
    readonly colour: Rgb;
    readonly pupil: Rgb;
  };
  readonly smile: {
    readonly id: string;
    readonly start: Vec3;
    readonly control: Vec3;
    readonly end: Vec3;
    readonly thickness: number;
  };
}

/** Paired eyes + a carved smile that hug the front surface of `parts`. */
function faceParts(init: FaceInit): DocumentPart[] {
  const scene = bodyScene(init.parts);
  const { eyes, smile } = init;
  const eyeZ = computeEyePairZ(scene, 0, eyes.y, eyes.spacing) ?? 12;
  const arc = hugSmileToSurface(scene, smile.start, smile.control, smile.end, eyeZ);
  const group = init.groupId ?? null;
  return [
    createEyesPart({
      id: eyes.id,
      name: 'Eyes',
      groupId: group,
      position: [0, eyes.y, eyeZ],
      eyeSpacing: eyes.spacing,
      eyeRadius: eyes.radius,
      eyeInset: eyes.inset,
      colour: eyes.colour,
      pupilColour: eyes.pupil,
      meltRadius: 1.2,
    }),
    createSmilePart({
      id: smile.id,
      name: 'Smile',
      groupId: group,
      smileStart: arc.start,
      smileControl: arc.control,
      smileEnd: arc.end,
      smileThickness: smile.thickness,
      smileMode: 'crease',
      colour: INK,
    }),
  ];
}

// ---------------------------------------------------------------------------
// 1. Cute Bear
// ---------------------------------------------------------------------------

function createCuteBear(): ClayDocument {
  const head = 'group-head';
  const body: DocumentPart[] = [
    // The tail sits behind everything, so the 2D front view draws it underneath the body.
    blob({ id: 'bear-tail', name: 'Tail', at: [0, 9, -12.2], radii: [4.2, 4.2, 3.6], colour: CREAM, melt: 2.5 }),
    blob({ id: 'bear-body', name: 'Body', at: [0, 16, 0], radii: [14.5, 16.5, 12.5], colour: HONEY, melt: 4 }),
    blob({ id: 'bear-legs', name: 'Legs', at: [8.2, 4.4, 3.5], radii: [6.8, 6.2, 8.4], colour: HONEY_DEEP, melt: 3, mirrorX: true }),
    blob({ id: 'bear-arms', name: 'Arms', at: [15.2, 21.5, 1.5], radii: [5, 7, 5], colour: HONEY_DEEP, melt: 3, mirrorX: true, rotation: [0, 0, 0.32] }),
    blob({ id: 'bear-head', name: 'Head', at: [0, 40.5, 1.5], radii: [16, 14, 14.5], colour: HONEY, melt: 4, groupId: head }),
    blob({ id: 'bear-ears', name: 'Ears', at: [11.6, 52.4, -0.5], radii: [5.8, 5.8, 4], colour: HONEY, melt: 2.5, mirrorX: true, groupId: head }),
    blob({ id: 'bear-inner-ears', name: 'Inner Ears', at: [11.6, 52.2, 2.7], radii: [3.3, 3.3, 2], colour: CREAM, melt: 1, mirrorX: true, groupId: head }),
    blob({ id: 'bear-snout', name: 'Snout', at: [0, 36.2, 13.2], radii: [7.4, 5.6, 5.2], colour: CREAM, melt: 2.5, groupId: head }),
    blob({ id: 'bear-nose', name: 'Nose', at: [0, 39, 17.3], radii: [2.7, 1.9, 1.8], colour: INK, melt: 1, groupId: head }),
  ];
  const face = faceParts({
    parts: body,
    groupId: head,
    eyes: { id: 'bear-eyes', y: 44.5, spacing: 15.5, radius: 2.6, inset: 0.9, colour: INK, pupil: [0.02, 0.02, 0.03] },
    smile: {
      id: 'bear-smile',
      start: [-3.4, 34.6, 0],
      control: [0, 31.8, 0],
      end: [3.4, 34.6, 0],
      thickness: 2.2,
    },
  });
  return assemble('Cute Bear', 'matte', [...body, ...face], [folder(head, 'Head', 0)]);
}

// ---------------------------------------------------------------------------
// 2. Rocket Ship
// ---------------------------------------------------------------------------

function createRocketShip(): ClayDocument {
  const parts: DocumentPart[] = [
    // Engine bell: flares wider toward the floor, so the rocket stands on it.
    createLimbPart(
      [
        [0, -1.5, 0],
        [0, 9, 0],
      ],
      {
        id: 'rocket-engine',
        name: 'Engine Bell',
        startThickness: 14,
        endThickness: 9,
        roundCaps: false,
        colour: ENGINE_GREY,
        meltRadius: 2.5,
      },
    ),
    blob({ id: 'rocket-body', name: 'Fuselage', at: [0, 28, 0], radii: [12, 22.5, 12], colour: WARM_CREAM, melt: 3 }),
    blob({ id: 'rocket-belt', name: 'Coral Band', at: [0, 17.5, 0], radii: [12.3, 3.2, 12.3], colour: CORAL, melt: 1.5 }),
    createLimbPart(
      [
        [0, 44, 0],
        [0, 63, 0],
      ],
      {
        id: 'rocket-nose',
        name: 'Nose Cone',
        startThickness: 23.2,
        endThickness: 3.5,
        roundCaps: true,
        colour: CORAL,
        meltRadius: 2,
      },
    ),
    // Swept fins: a triangle standing on its tip, tilted so the point reaches out and down.
    {
      ...createShapePart(
        'triangle',
        {
          id: 'rocket-fins',
          name: 'Fins',
          position: [13.4, 10.5, 0],
          rotation: [0, 0, Math.PI + 0.62],
          scale: [0.78, 1.18, 1],
          colour: CORAL,
          meltRadius: 2.2,
          mirrorX: true,
        },
        { size: 11 },
      ),
      params: { radius: 11, roundness: 1.4, halfThickness: 2.4 },
    },
    // Porthole: a coral rim around a bright glass dome.
    blob({ id: 'rocket-rim', name: 'Window Rim', at: [0, 36, 10.2], radii: [5.6, 5.6, 2.6], colour: CORAL, melt: 1 }),
    blob({ id: 'rocket-window', name: 'Window', at: [0, 36, 11.5], radii: [4, 4, 1.8], colour: SKY_GLASS, melt: 0.8 }),
  ];
  return assemble('Rocket Ship', 'glossy', parts);
}

// ---------------------------------------------------------------------------
// 3. Friendly Monster
// ---------------------------------------------------------------------------

function createFriendlyMonster(): ClayDocument {
  const body: DocumentPart[] = [
    blob({ id: 'monster-body', name: 'Body', at: [0, 19.5, 0], radii: [19.5, 19, 16], colour: SAGE, melt: 4 }),
    blob({ id: 'monster-feet', name: 'Feet', at: [9, 3.2, 8.5], radii: [7.4, 5.2, 8.2], colour: TEAL, melt: 3, mirrorX: true }),
    blob({ id: 'monster-arms', name: 'Arms', at: [19.8, 17, 3], radii: [4.8, 6.4, 4.8], colour: TEAL, melt: 3, mirrorX: true, rotation: [0, 0, 0.42] }),
    blob({ id: 'monster-tummy', name: 'Tummy', at: [0, 13, 13.4], radii: [11, 9.4, 4.6], colour: MINT, melt: 2.5 }),
    createLimbPart(
      [
        [8.2, 34, 0],
        [11.4, 41, 0],
        [8.8, 48.5, 0],
      ],
      {
        id: 'monster-horns',
        name: 'Horns',
        startThickness: 8.6,
        endThickness: 2.6,
        roundCaps: true,
        colour: SUNNY,
        meltRadius: 2.5,
        mirrorX: true,
      },
    ),
  ];
  const face = faceParts({
    parts: body,
    eyes: { id: 'monster-eyes', y: 28, spacing: 13.5, radius: 4.4, inset: 1.2, colour: EYE_WHITE, pupil: [0.1, 0.09, 0.12] },
    smile: {
      id: 'monster-smile',
      start: [-8.4, 21.4, 0],
      control: [0, 14.6, 0],
      end: [8.4, 21.4, 0],
      thickness: 2.2,
    },
  });
  return assemble('Friendly Monster', 'glossy', [...body, ...face]);
}

// ---------------------------------------------------------------------------
// 4. Desk Charm
// ---------------------------------------------------------------------------

function createDeskCharm(): ClayDocument {
  const parts: DocumentPart[] = [
    // A little plinth so the heart stands on a broad, flat base.
    {
      ...createShapePart(
        'roundedBox',
        { id: 'charm-base', name: 'Base', position: [0, 1, 0], colour: PASTEL_PEACH, meltRadius: 2.5 },
        { size: 9 },
      ),
      params: { radius: 9.5, height: 2.5, roundness: 1.4, halfThickness: 5 },
    },
    // The heart: a 2 mm soft edge turns the sketch outline into plump clay.
    {
      ...createShapePart(
        'heart',
        { id: 'charm-heart', name: 'Heart', position: [0, 15, 0], colour: TERRACOTTA, meltRadius: 3 },
        { size: 22 },
      ),
      params: { radius: 22, roundness: 2, halfThickness: 4.2 },
    },
    // The hanging loop: a round tab rising from the notch between the lobes ...
    {
      ...createShapePart(
        'circle',
        { id: 'charm-tab', name: 'Loop Tab', position: [0, 32.5, 0], colour: TERRACOTTA, meltRadius: 3 },
        { size: 4 },
      ),
      params: { radius: 3, roundness: 2.2, halfThickness: 3.2 },
    },
    // ... with a clean Cut Out hole straight through it (a 2.9 mm wall all the way round).
    {
      ...createShapePart(
        'circle',
        { id: 'charm-hole', name: 'Loop Hole', position: [0, 32.5, 0], meltRadius: 0.8 },
        { size: 2 },
      ),
      operation: 'subtract' as const,
      params: { radius: 2.3, roundness: 0.6, halfThickness: 12 },
    },
  ];
  return assemble('Desk Charm', 'matte', parts);
}

// ---------------------------------------------------------------------------
// 5. Blank Studio
// ---------------------------------------------------------------------------

function createBlankStudio(): ClayDocument {
  return createEmptyDocument('Untitled Toy', 'matte');
}

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------

export const STARTER_PRESETS: readonly StarterPreset[] = [
  {
    id: 'cuteBear',
    name: 'Cute Bear',
    tagline: 'Round ears, a cream snout and a friendly smile',
    accentColour: '#C8863F',
    createDocument: createCuteBear,
  },
  {
    id: 'rocketShip',
    name: 'Rocket Ship',
    tagline: 'Coral nose cone, swept fins and a bright window',
    accentColour: '#E65C4D',
    createDocument: createRocketShip,
  },
  {
    id: 'friendlyMonster',
    name: 'Friendly Monster',
    tagline: 'Plump, sage green and always smiling',
    accentColour: '#6FA98E',
    createDocument: createFriendlyMonster,
  },
  {
    id: 'deskCharm',
    name: 'Desk Charm',
    tagline: 'A heart with a hanging loop, ready to print',
    accentColour: '#D77859',
    createDocument: createDeskCharm,
  },
  {
    id: 'blankStudio',
    name: 'Blank Studio',
    tagline: 'A clean plate to sketch from scratch',
    accentColour: '#8E8E98',
    createDocument: createBlankStudio,
  },
];

export function getStarterPreset(id: string): StarterPreset | undefined {
  return STARTER_PRESETS.find((p) => p.id === id);
}
