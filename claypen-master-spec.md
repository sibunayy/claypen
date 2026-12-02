# ClayPen (formerly Sketch3D v2) — Master Rebuild Prompt

## 1. Role & Product Vision

You are building **ClayPen** from scratch in a completely fresh, greenfield repository (**zero reused code from any previous version**).

**Vision:** ClayPen is an offline-first, no-account 2D-to-3D meltable clay modelling and sculpting studio built **iPad & iOS Safari first** (while feeling equally effortless on desktop browsers). It bridges the magic of sketching flat shapes with the joy of squishing, melting, sculpting, and 3D-printing real physical toys—combining the warmth and accessibility of a creative kids' app with the visual polish, precision, and tactile responsiveness of a flagship iPadOS studio tool like Procreate or Nomad Sculpt.

**Core Promises:**
- **Zero friction:** Works 100% offline in the browser or as an installed iPad Home Screen PWA. No sign-ups, no cloud lock-in, automatic local saving.
- **Instant gratification:** Sketch in 2D on the left, watch smooth meltable clay come alive in 3D on the right in real time.
- **Real-world output:** Every model can be checked for 3D printability with one-tap fixes, viewed life-sized on a real desk with **Apple AR Quick Look (USDZ)**, or exported as print-ready `STL`, colour `3MF`, or `GLB`.

---

## 2. Target Audience & Progressive Disclosure UX

ClayPen serves **two audiences simultaneously** without compromising either:
1. **Kids (ages 9–11, including neurodiverse learners):** Needs a calm, uncluttered canvas, unmistakable visual affordances, plain-English labels, forgiving non-destructive editing, instant undo, and zero intimidating CAD jargon.
2. **Designers & makers:** Needs grouping/hierarchy, exact millimeter dimensions, non-uniform 3D scaling, smooth clay sculpting & grooves, orthographic/perspective camera views, snapping guides, keyboard shortcuts, and clean exports.

### Progressive Disclosure Rules
- **Default surface = calm & playful:** Only show the active tool's essential controls in a single compact contextual Inspector. Use tactile, human terms (*Melt*, *Roundness*, *Thickness*, *Cut Out*, *Smooth*, *Groove*) instead of technical jargon (*CSG k-blend*, *Boolean difference*, *SDF bevel*).
- **Precision on demand:** Reveal exact numeric controls (`X/Y/Z` position in mm, `W/H/D` non-uniform scale, exact rotation degrees, melt radius in mm, snap increments) via a clean collapsible **Precision** section or by tapping any slider value pill.
- **Neurodiverse-friendly ergonomics:**
  - Generous touch targets (**≥ 44×44 pt**, preferring **48×48 pt** for primary tools).
  - Calm colour hierarchy so the 3D clay sculpture is always the visual star.
  - Predictable, non-destructive edits everywhere (every shape, cut-away, mirror, sculpt, and paint stroke stays editable/undoable).
  - Clear, brief visual confirmations (subtle floating pill toasts for Undo/Redo/Snap/Export).
  - Respect `prefers-reduced-motion` and `prefers-reduced-transparency` automatically.

---

## 3. Visual Design System & iPadOS Studio Interface

Design to **modern iPadOS Apple Human Interface Guidelines** (Procreate / Nomad Sculpt studio aesthetic).

### Visual Language
- **Translucent floating glass chrome:** Toolbars, Inspector cards, and popovers float cleanly over the canvas using `backdrop-filter: blur(20px) saturate(180%)` with subtle 1px hairline borders, soft shadows, and crisp opaque fallbacks when reduced transparency is enabled.
- **Full Light & Dark Mode:** Support `System | Light | Dark` themes. Both the floating UI chrome and the 3D studio backdrop/ground grid adapt harmoniously so clay colours remain vibrant and legible in both modes.
- **Crisp Vector Iconography:** Build a dedicated set of minimal, SF-Symbol-inspired inline SVG icons (`1.75px` rounded stroke, consistent optical grid, `currentColor`). **Never use raster `.webp`/`.png` UI icons.**
- **Typography:** Native system UI stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", sans-serif`) with `tabular-nums` for all millimeter readouts and sliders.

### Signature Workspace: Live Split View
- **Live Split View is the default iPad experience:**
  - **2D Sketch Canvas** and **Live-Updating 3D Studio Viewport** sit side by side (in Landscape) or stacked cleanly (in tall Portrait).
  - Separated by a tactile **draggable split divider** with magnetic detents at `33% / 50% / 67%` and double-tap to snap back to `50/50`.
  - Top bar includes an instant one-tap segmented switcher: **`2D | Split | 3D`** (also shortcuts `1`, `2`, `3`). Switching focus hides/expands panes smoothly **without unmounting canvases or losing WebGL context**.
- **Full iPadOS Multitasking Support:**
  - Must adapt fluidly to Landscape, Portrait, iPadOS Split View (`1/3`, `1/2`, `2/3`), Slide Over (`~320–375px` width), and Stage Manager arbitrary window resizing.
  - In compact widths (Slide Over / iPhone / narrow 1/3 Split View), automatically switch to a single focused pane (`2D` or `3D` toggleable from the top bar) and present the **same unified Inspector** as a draggable bottom sheet.
  - Use `ResizeObserver` on container panes, `100dvh` with `100svh`/`100vh` fallbacks, and full 4-edge `env(safe-area-inset-top/right/bottom/left)` padding so nothing ever collides with the home indicator, status bar, or rounded iPad corners.

### Studio Chrome Layout
- **Top Floating Bar (slim):** Gallery ("My Toys") button, editable project title, Undo / Redo buttons, `2D | Split | 3D` segmented control, Print Check badge, Export / AR button, and Settings/Theme menu.
- **Left Floating Tool Rail:** Context-aware tools for the active mode (Sketch tools when working in 2D; Sculpt/Paint/Transform tools when working in 3D) with clear active highlight and tooltips/labels.
- **Right Floating Panel (Collapsible):** Tabbed or segmented between **Inspector** (properties of selected part/group or active brush) and **Layers** (hierarchical Layer Shelf with visual part thumbnails, groups/folders, eye visibility, lock, colour dot, drag-to-reorder/nest).

---

## 4. Input, Gestures, Apple Pencil & Keyboard Specification

Build a single, clean Pointer Events input layer (`touch-action: none`, `user-select: none`, `-webkit-touch-callout: none` on canvases) that handles Touch, Apple Pencil, Trackpad, and Mouse natively.

### Touch & Multi-Touch Gestures
- **1-finger:** Draw / reshape / drag gizmo / sculpt on model; orbit when dragging empty 3D studio background (or in Orbit tool).
- **2-finger pinch / pan / twist:** Smoothly zoom and pan the 2D canvas, or orbit/zoom/pan the 3D viewport.
  - **Accidental-stroke cancellation:** If a second finger lands within `~120 ms` of a 1-finger contact starting, immediately cancel and roll back the tentative draw/sculpt stroke and transition smoothly into 2-finger navigation.
- **2-finger quick tap:** **Undo** (with subtle toast pill).
- **3-finger quick tap:** **Redo**.
- **Long-press on a part (2D or 3D):** Opens a compact floating context pill (*Duplicate, Group, Cut Out, Mirror, Hide, Delete*).
- **Inter-app Drag & Drop:** Accept `.claypen.json` and `.stl` files dragged from iPad Files / Split View directly onto the viewport with a clean translucent drop target overlay.

### Apple Pencil First-Class Support
- **Smart Palm Rejection:** When `pointerType === 'pen'` is detected, pen always wins; stray palm/single-finger touches are ignored while drawing/sculpting (with a toggleable "Pencil Draws, Fingers Navigate" preference enabled cleanly when Pencil is in use, while preserving 2-finger pinch/pan and 2/3-finger tap undo/redo).
- **High-Rate Coalesced Strokes:** Consume `event.getCoalescedEvents?.()` for silky-smooth curves and sculpt strokes with zero polygonal faceting.
- **Hover Preview Ring (M2+ Apple Pencil & Trackpad):** Listen to hover `pointermove` (`buttons === 0`) to render a live 3D surface-aligned brush ring (showing radius + strength) and 2D snap/cursor preview before the tip touches glass.
- **Pressure & Tilt Sensitivity:** Smoothly map `pressure` and `tiltX`/`tiltY` to 3D sculpt strength/radius (with gentle clamping so kids never blow up a mesh by pressing hard) and organic line feel in 2D freehand/limb tools.
- **Pencil Double-Tap / Squeeze Quick Toggle:** Support switching between primary tool and secondary/eraser/smooth mode via Pencil auxiliary events where exposed in WebKit, paired with an ergonomic thumb quick-toggle pill on the side of the canvas.

### Trackpad & Magic Keyboard
- Pointer hover highlights on buttons, handles, and 3D parts; trackpad pinch-to-zoom (`wheel` with `ctrlKey`) and two-finger pan; right-click (`contextmenu`) part context menus.
- Full `Cmd` (macOS/iPadOS) / `Ctrl` (Windows) shortcuts:
  - `Cmd+Z` / `Cmd+Shift+Z`: Undo / Redo
  - `Cmd+D`: Duplicate selection
  - `Cmd+G` / `Cmd+Shift+G`: Group / Ungroup
  - `Delete` / `Backspace`: Delete selection
  - `Escape`: Deselect / cancel active tool / close modal
  - `Arrow` keys: Nudge `1 mm` (`Shift+Arrow`: `5 mm`)
  - `1` / `2` / `3`: Switch `2D` / `Split` / `3D`
  - `O`: Toggle Orthographic ↔ Perspective camera
  - `S` or `G`: Toggle Snapping guides
  - `[` / `]`: Decrease / increase sculpt or paint brush size
  - `?`: Toggle clean floating Keyboard Shortcuts cheat-sheet overlay

---

## 5. Complete 2D & 3D Modelling Feature Specification

### A. 2D Sketch Workflow (Front & Side Views)
- **Views:** Quick switcher between **Front (`XY`)** and **Side (`ZY`)** views in the 2D header, with an optional faint silhouette/ghost of the build plate (`100 mm`) and symmetry axis (`X = 0`).
- **9 Parametric Shapes:** `Circle`, `Rounded Box`, `Star`, `Heart`, `Egg`, `Capsule`, `Triangle`, `Drop`, `Moon`. Each exposes clean live parametric adjustments (size, rounding, star points/inner radius, etc.) and can optionally be converted to free-edit contour points.
- **Freehand Draw Tool:** Smooth cubic/Catmull-Rom curve fitting, friendly auto-close when ending near start (or automatic closure on release), and **robust self-intersection cleanup** (winding normalization & loop sanitization so every drawn contour produces a clean, valid 2D SDF).
- **Swept Limb Tool:** Sketch a smooth spine curve to generate tapered tubular limbs (arms, legs, tails, ears, handles) with adjustable start thickness, end thickness, and rounded caps.
- **Paired Eyes Tool:** One-tap/drag placement of symmetrical paired eyes that automatically hug the front surface of the body, with controls for spacing, size, inset/protrude, and pupil/iris colour.
- **Curved Smile Tool:** Place and bend an expressive curved smile (3-point Bezier arc) that conforms cleanly to the front face, toggled between raised clay ribbon or carved crease.
- **Smooth Vertex Reshaping:** Edit contour points with optional organic falloff (pulling one handle smoothly bends neighbouring points like soft clay wire), plus tap-edge to add a point and drag-off/delete to remove.
- **Mirror Symmetry (`X = 0`):** Per-part (or per-group) live horizontal mirror toggle, previewed clearly in both 2D and 3D.
- **Cut-Away Holes:** Any shape or limb can be toggled to **Cut Out** (smooth boolean subtraction), rendered with a clean dashed coral/negative outline in 2D and a subtle ghost wireframe in 3D when selected.
- **Side Thickness Profiling:** In Side view, edit front-to-back thickness, Z-offset, front/back taper, and vertical/depth squash/stretch directly with visual handles.
- **3D-Accurate 2D Projection:** Parts rotated in 3D **must** project accurately onto the 2D Front and Side views (computing their true 3D-oriented silhouette/bounds and aligned transform handles) so 2D and 3D never fall out of sync.

### B. Meltable Clay 3D SDF Engine
- **Analytical & Profiled Primitives:** Exact/tight signed distance fields for all 9 parametric shapes, arbitrary closed freehand polygons (with thickness, edge rounding/bevel, taper, and squash), swept limbs, eyes, smiles, and imported STL meshes (accelerated by a precomputed BVH + winding-number signed distance query).
- **Smooth Union ("Melt") & Smooth Subtraction ("Cut Out"):** Polynomial smooth min/max (`smin`/`smax`) with per-part melt radius so touching clay pieces blend seamlessly like warm polymer clay.
- **Smooth Colour Blending:** Blend vertex colours smoothly across melted joins weighted by each contributing part's SDF influence.
- **Watertight, Silky Meshing:** Use **chunked Surface Nets** (e.g., `16³` voxel chunks) with 1–2 Newton projection steps onto the zero isosurface (`p -= f(p) * normalize(∇f(p))`) and smooth normals derived directly from the SDF gradient. This ensures watertight, organic, non-blocky, non-lumpy geometry.

### C. Smooth, Lag-Free 3D Clay Sculpting & Grooves
Sculpting must feel silky, responsive, and never lumpy or laggy on iPad:
- **Brushes:**
  - **Pull (Inflate/Build):** Smoothly adds clay outward along surface/view normal.
  - **Push (Indent/Carve):** Smoothly presses clay inward.
  - **Smooth:** Relaxes local sculpt displacement and softens sharp transitions.
  - **Grab (Move Clay):** Organically drags a soft spherical region of clay in 3D space.
  - **Groove / Crease Tool:** Draws crisp, smooth carved channels (adjustable depth, width, V/U-profile) that follow the 3D surface cleanly for fur lines, smile creases, panel seams, and clothing details.
- **Optional Symmetry:** One-tap `Mirror X` toggle for all sculpt brushes and grooves.
- **Architectural Secret for 60fps Smoothness:**
  - Store brush deformations in a **sparse, chunked 3D volumetric displacement field** (e.g., `8³` or `16³` `Float32Array` bricks allocated only where sculpted) plus compact spline-carve records for Grooves.
  - During an active brush drag, **only remesh the dirty spatial chunks intersecting the brush AABB** at fast draft resolution, updating their `BufferGeometry` in place; refine dirty chunks cleanly on pointer-up. Never remesh the whole scene on every brush tick.

### D. Studio Lighting, Materials & Non-Destructive Painting
- **3-Point Studio Lighting:**
  - Warm key light casting soft contact shadows onto a subtle **shadow-catcher floor plane** (`Y = 0`) so depth and build-plate grounding read immediately.
  - Soft neutral hemisphere/fill light + cool subtle rim light to make silhouettes pop.
  - **Subtle Crease / Cavity Shading:** Compute a lightweight local curvature/ambient-occlusion factor during meshing (from local SDF Laplacian/gradient) and bake it into a subtle vertex attribute so grooves and melted seams have rich tactile depth with zero heavy post-processing passes.
- **Tactile Material Finishes:** Four curated presets selectable per-model (or per-part):
  1. **Matte Clay** (warm velvety polymer clay)
  2. **Glossy Toy** (vinyl collectible shine)
  3. **Soft Pastel** (gentle low-contrast chalky sheen)
  4. **Ceramic / Chalk** (fine bisque/stoneware feel)
- **Colour & 3D Paint Brush:**
  - Curated kid- & designer-friendly colour palette + full HSB/Hex picker per part.
  - **3D Paint Brush** (with optional Mirror X, adjustable size & softness): store paint strokes as **non-destructive volumetric colour strokes** sampled during meshing/shading so painted colours survive Melt, Thickness, and Sculpt adjustments without ever being wiped out.

### E. Part Grouping, Hierarchy, Transform Gizmo, Camera & Snapping
- **Hierarchical Groups / Folders:**
  - True tree hierarchy (`Group` nodes holding `Part`s or nested `Group`s, e.g. *"Head"* containing *"Eyes"* + *"Smile"* + *"Ears"*).
  - Managed cleanly in the visual **Layer Shelf** (drag to reorder or drop into a folder, collapse/expand, rename, duplicate, visibility toggle, lock toggle).
- **3D Transform Gizmo:**
  - Clean, touch-friendly gizmo supporting **Move** (X/Y/Z axes + free plane), **Rotate** (X/Y/Z rings), **Uniform Scale**, and **Non-Uniform Scale (`X / Y / Z` handles)**.
  - Works seamlessly on individual parts, multi-selections, and Groups (propagating hierarchical transforms cleanly).
- **Camera Controls:**
  - Smooth damped Orbit, Pan, Zoom; quick orientation pills/cube (`Front, Back, Left, Right, Top, 3/4`); `Frame All` / `Frame Selected`; **Orthographic ↔ Perspective** toggle (preserving visual framing size).
- **Optional Snapping & Alignment Guides:**
  - Toggleable light magnetic snapping to Centre Axis (`X = 0`), Floor (`Y = 0`), Grid (`1 / 5 / 10 mm`), and sibling part centres/edges, displaying crisp hairline guide lines only during active drags.

---

## 6. 3D Print Pipeline, AR Quick Look & Export/Import Spec

### Built-In 3D Printability Checker
Run analysis in the geometry Web Worker on the watertight print mesh and surface results in a friendly, visual Print Check popover:
1. **Build Plate Fit:** Flags models exceeding `100 × 100 × 100 mm` (default build plate, editable in Advanced settings).
2. **Thin Walls (`< 2.0 mm`):** Detects fragile thin regions via SDF inward thickness / opposing-surface checks and highlights them on the 3D model in translucent amber/coral.
3. **Floating Islands:** Connected-component check on the mesh; highlights disconnected floating pieces not attached to the main grounded body.
4. **Watertight / Manifold Verification:** Confirms zero open boundary edges or non-manifold edges (guaranteed by stitched Surface Nets).

**One-Tap Auto-Fixes:**
- **Scale to Fit:** Uniformly scales the whole model to fit comfortably within the build plate (`≤ 96 mm`) and centres it on `X = 0, Z = 0`, grounded at `Y = 0`.
- **Melt Floating Pieces:** Gently connects/bridges floating parts toward the nearest main body (or raises melt radius cleanly where adjacent) with full Undo support.
- **Flatten Base:** Adds a clean, toggleable flat bottom clip at `Y = 0` so rounded toys sit firmly on the print bed without wobbling.

### Exports & Apple AR Quick Look
- **Binary `STL` (Print-Ready):** Generated at crisp `0.5 mm` voxel resolution in the Worker, watertight, centred on the build plate, grounded at `Y = 0`, honoring the Flatten Base option.
- **Colour `3MF`:** Spec-compliant ZIP-packaged `.3mf` preserving part/vertex colours for Bambu Studio, PrusaSlicer, and OrcaSlicer.
- **`GLB` (glTF 2.0 Binary):** Watertight mesh with vertex colours + PBR roughness/metalness material properties.
- **Apple AR Quick Look (`USDZ`):** Generate a valid `.usdz` (accurate millimeter → meter real-world scale!) and present a native iOS/iPadOS `<a rel="ar" download="model.usdz">` trigger with an embedded preview image so tapping **"View on Desk (AR)"** in iPad Safari launches Apple AR Quick Look immediately.

### Offline Storage, Gallery & Import
- **IndexedDB Autosave:** Debounced local persistence storing lightweight document JSON, deduplicated binary assets, and crisp project thumbnails.
- **My Toys Visual Gallery:** Visual card grid of saved projects (thumbnail, name, date, duplicate, rename, delete) + **Starter Presets** (e.g. *Cute Bear*, *Rocket Ship*, *Friendly Monster*, *Desk Charm*, *Blank Studio*) + a brief, warm, skippable 3-step visual Quick-Start onboarding.
- **`.claypen.json` Project Save/Load:** Versioned JSON format (with schema version & forward migration helper) that cleanly bundles any referenced imported assets.
- **Memory-Safe External STL Import:** Parse binary & ASCII `.stl` in a Web Worker, deduplicate by content hash in an immutable `AssetStore` (IndexedDB + memory cache), precompute its BVH/SDF acceleration structure once, and reference it in the document strictly by `assetId` so imported meshes can be moved, scaled, grouped, painted, cut, or melted without ever duplicating multi-MB geometry in undo history.

---

## 7. Technical Architecture & Safari/iPad Performance Guardrails

### Recommended Stack (Clean, Lean, Modern)
- **Build & Language:** Vite + strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`).
- **UI Framework:** React 19 + Zustand (fine-grained selectors so UI updates never trigger canvas re-renders; imperative subscriptions for 2D/3D engines).
- **3D Engine:** Three.js (WebGL2) wrapped in a clean imperative `src/viewport3d/` controller (no React Three Fiber overhead; full control over buffer pooling, disposal, and context-loss recovery).
- **2D Engine:** Imperative DPR-aware HTML5 2D Canvas renderer in `src/viewport2d/`.
- **Styling:** Semantic CSS custom properties + CSS Modules (light/dark tokens, glass surfaces, safe-area utilities — zero bloated CSS frameworks).
- **Testing:** Vitest (unit/math/mesher/store tests) + Playwright with WebKit iPad viewport/touch emulation (e2e).

### Clean Modular Directory Structure
```text
src/
  core/               # 100% pure headless TS — ZERO DOM, React, or Three.js imports!
    document/         # Immutable schema, hierarchy tree, IDs, migrations
    history/          # Structural-sharing undo/redo patches & command stack
    sdf/              # primitives.ts, ops.ts, sculptField.ts, paintField.ts, bvh.ts, evaluate.ts
    mesher/           # surfaceNets.ts, chunkManager.ts, normals.ts, curvature.ts
    projection/       # project2d.ts (3D-accurate projection onto Front/Side planes)
    print/            # analyzer.ts (fit, thin walls, islands, manifold), autoFix.ts
    geometry/         # polygonCleanup.ts, spline.ts, transforms.ts
  worker/             # Dedicated Geometry/Export Web Worker + latest-wins scheduler
  assets/             # Content-addressed immutable AssetStore (imported STL + BVH cache)
  store/              # Zustand app/document/UI store + IndexedDB persistence layer
  viewport2d/         # Imperative 2D Canvas renderer, hit-testing, handles, snapping
  viewport3d/         # Imperative Three.js Studio renderer, lighting, shadow catcher, gizmo, picking
  io/                 # stlExport.ts, threemfExport.ts, glbExport.ts, usdzExport.ts, stlImport.ts, projectFile.ts
  ui/                 # Floating iPadOS chrome, LiveSplitView, unified Inspector, LayerShelf, Gallery, PrintModal
```

### Non-Negotiable Safari/iPad Guardrails (Explicit Anti-Patterns to Avoid)
Every single item below is a hard requirement to prevent crashes, lag, and regressions on iPadOS Safari:

1. **No Monolithic Files:** Keep `src/core/` cleanly modularized as shown above—never dump SDFs, meshing, scene state, and rendering into a giant `scene.ts`.
2. **Strict Separation of `src/core/`:** `src/core/` must have **zero imports** from `three`, `react`, or browser DOM APIs so it runs identically in Web Workers and Vitest.
3. **Safari-Safe Undo/Redo Memory:** Use **structural sharing** (immutable part/group records and compact delta patches for sculpt bricks). **NEVER deep-clone the entire document on pointer-move or retain 100 full document copies in RAM.**
4. **Deduplicated Binary Assets:** Imported STL triangle arrays and BVH trees live once in `AssetStore` keyed by hash; document nodes and undo history store only `assetId` strings.
5. **Latest-Wins Web Worker + Transferables:** Run SDF evaluation, chunked Surface Nets, print checks, and exports off the main thread. Drop stale queued jobs during drags (latest-wins), transfer `ArrayBuffer`s with zero-copy, and use **adaptive draft → crisp final** voxel resolution automatically.
6. **BufferGeometry Pooling & Explicit Disposal:** Reuse `BufferGeometry` instances per chunk during live drags (updating attributes in place / resizing safely). Always `.dispose()` unused geometries, materials, and textures.
7. **Render-on-Demand & DPR Cap:** Cap WebGL pixel ratio at `Math.min(window.devicePixelRatio, 2)`. Render only when invalidated (camera damping, mesh update, gizmo drag, hover ring) — **never run an idle 60fps `requestAnimationFrame` loop**.
8. **WebGL Context-Loss Recovery:** Listen to `webglcontextlost` (`event.preventDefault()`) and `webglcontextrestored` on the 3D canvas; gracefully rebuild GPU resources from cached chunk data without losing any user work.
9. **Stable Part-ID Picking:** Always map 3D raycast / pick hits using immutable **`partId`** metadata (e.g., per-triangle/per-vertex partId table or `partId`-keyed pick proxies) — **NEVER index by mesh array position**.
10. **One Unified Adaptive Inspector:** Build **one** Inspector component that adapts between floating side card and compact bottom sheet. Never duplicate slider/control trees across mobile and desktop layouts.
11. **WebKit-Safe Sliders & Modals:** Commit range slider undo states cleanly on `pointerup` / `change` (never spam undo or layout reflows mid-drag). Every modal/dialog must implement a real keyboard focus trap, `aria-modal="true"`, backdrop click dismissal, and `Escape` close.
12. **Reliable Thumbnail Capture:** Capture project thumbnails synchronously in the same render pass (or via a dedicated offscreen render target) — never read an already-cleared WebGL drawing buffer.
13. **Complete iPad PWA Meta & Viewport Setup:** Include `viewport-fit=cover`, `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style="black-translucent"`, Web App Manifest, Apple touch icons, all-4-edge `env(safe-area-inset-*)`, and `100dvh` with `100svh`/`100vh` fallback.

---

## 8. Phased Build Plan (Vertical Slices)

Build in **7 self-contained vertical milestones**. Every milestone must compile cleanly, pass its tests, and be immediately runnable and visually testable on iPad Safari before moving on:

1. **Milestone 1 — iPadOS Studio Shell & Live Split View:**
   - Vite + strict TS + React + Zustand setup, PWA meta tags, safe-area layout, Light & Dark mode tokens, SF-style inline SVG icon set.
   - Live Split View with smooth draggable divider (33/50/67 detents), `2D | Split | 3D` switcher, adaptive Slide Over / Portrait layout, and placeholder 2D/3D canvases.
2. **Milestone 2 — Headless SDF Engine, Chunked Worker & 3D Studio Viewport:**
   - Pure `src/core/sdf/` + chunked Surface Nets mesher in Web Worker with latest-wins scheduler and transferable buffers.
   - Three.js WebGL2 Studio viewport: 3-point lighting, shadow-catcher build plate, subtle cavity shading, 4 tactile material finishes, `partId` picking, DPR cap, render-on-demand, and context-loss recovery.
3. **Milestone 3 — Full 2D Sketch Canvas & 2D-to-3D Clay Pipeline:**
   - Front & Side views, all 9 parametric shapes, auto-closing/self-intersection-fixing Freehand Draw, Swept Limb, Paired Eyes, Curved Smile, smooth vertex reshaping, Mirror symmetry, Cut-Away holes, Side thickness profiling, and 3D-accurate 2D projection.
   - Unified adaptive Inspector + structural-sharing Undo/Redo + 2-finger/3-finger tap gestures & accidental-stroke cancellation.
4. **Milestone 4 — Smooth 3D Clay Sculpting, Grooves & Volumetric Painting:**
   - Sparse volumetric sculpt displacement field + local dirty-chunk remeshing for Pull, Push, Smooth, Grab brushes and carved Grooves (with Mirror X).
   - Non-destructive 3D Paint Brush + Apple Pencil palm rejection, coalesced strokes, hover preview ring, pressure & tilt support.
5. **Milestone 5 — Grouping, Layer Shelf, 3D Gizmo, Camera & Keyboard/Trackpad:**
   - Hierarchical Groups/Folders in the visual Layer Shelf (drag-to-nest/reorder, visibility, lock).
   - 3D Transform Gizmo (Move, Rotate, Uniform & Non-Uniform X/Y/Z Scale) for parts, multi-select, and groups.
   - Orthographic ↔ Perspective toggle, quick view pills, snapping & alignment guides, long-press/right-click context menus, full `Cmd` keyboard shortcuts + shortcut cheat-sheet.
6. **Milestone 6 — 3D Print Checker, Auto-Fixes, STL Import & Exports (including AR):**
   - Printability Checker (fit, thin walls <2 mm, floating islands, watertightness) with 3D problem highlights + one-tap *Scale to Fit*, *Melt Floating Pieces*, and *Flatten Base*.
   - Deduplicated `AssetStore` + Worker STL import + inter-app Drag & Drop.
   - Exports: print-ready binary `STL` (0.5 mm), colour `3MF`, `GLB`, and native **Apple AR Quick Look (`USDZ`)**.
7. **Milestone 7 — Offline Gallery, Presets, Onboarding & Automated Verification:**
   - IndexedDB autosave, same-frame offscreen thumbnails, My Toys visual gallery, `.claypen.json` save/load, Starter Presets, and skippable 3-step Quick-Start onboarding.
   - Complete Vitest suite (SDF math, Surface Nets watertightness, print checker/fixes, structural-sharing undo, 2D projection) + Playwright WebKit iPad e2e verification.

---

## 9. Working Style Note

The product creator (**Nathan**) is a graphic designer who cares deeply about visual craft, tactile responsiveness, and effortless UX—and prefers **plain-English summaries and visual progress over code jargon**.

- At the end of each milestone, pause briefly and present a concise, plain-English summary of **what you can now see, touch, and test on iPad** (plus any quick design choices you'd like Nathan to eyeballs-check) before moving to the next milestone.
- Keep technical plumbing out of status updates unless a trade-off directly affects look, feel, or iPad performance.
- Begin now by confirming the Milestone 1 plan briefly and building **Milestone 1** cleanly from scratch.
