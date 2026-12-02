# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite + strict TypeScript (`strict`, `noUncheckedIndexedAccess`), React 19, Zustand, Three.js (WebGL2) behind an imperative viewport controller, an imperative DPR-aware HTML5 2D canvas renderer, semantic CSS custom properties + CSS Modules, Vitest, and Playwright (WebKit, iPad viewport/touch). Committed in the rebuild brief; no framework question was needed.

## Users

Primary: **designers and makers with Apple Pencil and an iPad** — people who sculpt, model, and print small physical toys and objects, and who judge the tool on tactile responsiveness, precision (mm dimensions, non-uniform scale, orthographic camera, snapping, shortcuts), and clean exports. They work in Safari on iPadOS, often in Split View / Slide Over / Stage Manager, sometimes with Magic Keyboard or trackpad.

Secondary: **kids roughly 9–11, including neurodiverse learners**, using the same app alongside or instead of the designer. They need a calm canvas, unmistakable affordances, plain-English labels, forgiving non-destructive editing, instant undo, and no CAD jargon. Child-friendliness must come from progressive disclosure over a capable studio tool, never from removing capability designers rely on.

## Product Purpose

ClayPen is an offline-first, no-account, 2D-to-3D meltable clay modelling studio in the browser. You sketch flat shapes on one side and watch smooth, meltable clay form on the other in real time, then sculpt, paint, check printability, view the object life-sized in AR on a real desk, or export it for 3D printing.

Success means a designer can carry an idea from a rough sketch to a print-ready, correctly scaled file without leaving the iPad, and a nine-year-old can make something they are proud of without being taught.

## Positioning

A real sculpting studio (meltable SDF clay, sculpt brushes, hierarchy, mm precision, print checking) that is also a drawing app — the same document lives as a 2D sketch and as 3D clay simultaneously, and every 2D edit is instantly a 3D object. No account, no cloud, no install step, fully offline in Safari. Competitors pick either a kids' toy-maker or a professional modeller; ClayPen's mechanism is one progressive-disclosure surface where the advanced controls appear only on demand.

## Operating Context

- iPad and iOS Safari first; equal effort on desktop browsers. Installed as a Home Screen PWA.
- Used with Apple Pencil (pressure, tilt, hover, double-tap/squeeze), fingers, trackpad, and Magic Keyboard shortcuts.
- Runs inside iPadOS multitasking: landscape, portrait, 1/3–2/3 Split View, ~320–375 px Slide Over, Stage Manager arbitrary widths.
- Files move by drag and drop from Files/Split View: `.claypen.json` project files and `.stl` meshes.
- Output leaves the app as binary STL, colour 3MF, GLB, or USDZ for Apple AR Quick Look on a real desk.
- Local-first storage: IndexedDB autosave, a "My Toys" gallery, no sign-in ever.

## Capabilities and Constraints

Confirmed capability scope (from the rebuild brief): nine parametric 2D shapes, freehand draw with self-intersection cleanup, swept limbs, paired eyes, curved smile, vertex reshaping, mirror symmetry, cut-away holes, side thickness profiling, 3D-accurate 2D projection; SDF primitives with smooth melt union and cut-out subtraction; chunked Surface Nets meshing; Pull/Push/Smooth/Grab brushes plus Groove, sparse volumetric displacement, dirty-chunk remeshing; 3D paint stored as non-destructive volumetric strokes; four material finishes; hierarchical groups; transform gizmo with non-uniform scale; print checker (plate fit, thin walls < 2 mm, floating islands, watertightness) with one-tap fixes; exports and imports as listed above.

Hard technical constraints: `src/core/` stays pure TypeScript with zero `three`, React, or DOM imports; structural-sharing undo (never deep-clone the document); deduplicated binary assets referenced by `assetId`; latest-wins worker jobs with transferables; render-on-demand with DPR capped at 2; WebGL context-loss recovery; `partId`-based picking; one unified adaptive Inspector; focus-trapped, `aria-modal` dialogs; reliable same-pass thumbnail capture; full PWA meta and four-edge safe-area insets.

Terminology is deliberately human: Melt, Roundness, Thickness, Cut Out, Smooth, Groove — never CSG k-blend, boolean difference, or SDF bevel in the interface.

Undecided: nothing recorded about pricing, hosting, accounts, or a public marketing site. Do not invent them.

## Brand Commitments

- Name: ClayPen (formerly Sketch3D).
- Voice: warm, plain English, encouraging; technical plumbing stays out of user-facing copy and status updates.
- Visual commitments the user made binding: modern iPadOS Human Interface Guidelines; Procreate / Nomad Sculpt studio feel; translucent floating glass chrome with hairline borders and opaque fallbacks; full System/Light/Dark; SF-Symbol-inspired inline SVG icons at 1.75 px rounded stroke (never raster UI icons); system UI type stack with `tabular-nums` for millimetre readouts; touch targets ≥ 44 pt, prefer 48 pt; the clay sculpture is always the visual star.
- Respect `prefers-reduced-motion` and `prefers-reduced-transparency`.
- The creator is Nathan, a graphic designer; he reviews look, feel, and iPad performance at the end of each milestone, in plain English.

## Evidence on Hand

Only the rebuild brief: `claypen-master-spec.md`. No testimonials, customers, benchmarks, press, pricing, logos, or photography exist. Starter presets (Cute Bear, Rocket Ship, Friendly Monster, Desk Charm, Blank Studio) are specified but not yet built. Nothing above may be presented as third-party proof.

## Product Principles

1. **The clay is the interface.** Chrome recedes; every pixel of permanent UI is paid for by the sculpture's clarity.
2. **Precision on demand, never up front.** Default surface is calm and playful; exact millimetres, gizmo handles, and advanced options appear when asked for.
3. **Non-destructive or it does not ship.** Every shape, cut, mirror, sculpt, and paint stroke stays editable and undoable, with instant, forgiving recovery.
4. **iPad-native first.** If it stutters, collides with the home indicator, or ignores the Pencil, it is wrong regardless of how it looks.
5. **Real object at the end.** The workflow always terminates in something printable, correctly scaled, and viewable in AR on a real desk.

## Accessibility & Inclusion

Touch targets ≥ 44 pt (48 pt preferred for primary tools); plain-English labels and no jargon; forgiving non-destructive editing and instant undo for neurodiverse learners; automatic respect for reduced motion and reduced transparency; real keyboard focus traps and `aria-modal` on every dialog; full keyboard operation for trackpad/Magic Keyboard users.
