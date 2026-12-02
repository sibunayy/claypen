# ClayPen Design System

The values, materials, layout rules and copy voice this build actually ships, so Milestones 2–7 can add surfaces without inventing anything.

Product truth, users, and scope live in [PRODUCT.md](./PRODUCT.md). This file does not restate them.

**Source of truth:** `src/styles/tokens.css` (all tokens), `src/styles/global.css` (base + focus ring), and the CSS Modules in `src/ui/` and `src/viewport{2d,3d}/`. If a value is not in this file, it is not in the build.

---

## 1. How to use this

- **Never hardcode a colour, radius, duration or shadow.** Use the custom property. The exceptions already in the code are listed under [Known gaps](#13-known-gaps).
- **New floating chrome** = the glass recipe in [§3](#3-materials-glass-hairlines-shadows). **New modal or sheet** = the strong-glass recipe.
- **New control** = pick an existing size from [§8](#8-targets-and-hit-areas). Do not invent a 38 px button.
- **New label** = pick a role from [§4](#4-text). Do not introduce a 12 px or 14 px size.
- **Light and dark are separate designs.** Adding a token means choosing both values deliberately, not flipping one.

---

## 2. Surfaces and grounds

Three grounds, chosen by what the pane shows, not by nesting.

| Token | Dark | Light | Used by |
|---|---|---|---|
| `--bg-app` | `#0E0F11` | `#F4F2EF` | App shell behind everything; `theme-color` meta; icon knockouts |
| `--bg-sketch` | `#131417` | `#FFFFFF` | 2D pane ground |
| `--bg-studio-start` | `#191A1D` | `#E8E6E2` | 3D pane gradient start (`165deg`) |
| `--bg-studio-end` | `#0B0C0E` | `#DCD9D4` | 3D pane gradient end |
| `--studio-spotlight` | `rgba(255,255,255,0.035)` | `rgba(20,18,16,0.055)` | Radial 3D backdrop behind clay |
| `--sketch-dot` | `rgba(255,255,255,0.12)` | `rgba(20,18,16,0.13)` | 2D dot grid |
| `--sketch-axis` | `rgba(255,255,255,0.08)` | `rgba(20,18,16,0.09)` | 2D symmetry axis |

Control fills, in ascending intensity. Every interactive surface uses this ladder:

| Token | Dark | Light |
|---|---|---|
| `--surface-control` | `rgba(255,255,255,0.07)` | `rgba(20,18,16,0.06)` |
| `--surface-control-hover` | `rgba(255,255,255,0.12)` | `rgba(20,18,16,0.10)` |
| `--surface-control-active` | `rgba(255,255,255,0.17)` | `rgba(20,18,16,0.14)` |
| `--surface-segment-bg` | `rgba(255,255,255,0.08)` | `rgba(20,18,16,0.07)` |
| `--surface-segment-thumb` | `rgba(255,255,255,0.16)` | `#FFFFFF` |

Segment thumb is opaque white in light and translucent white in dark on purpose — a translucent thumb reads as a grey smudge on a white ground.

Scrim behind modals: `--backdrop-scrim` `rgba(8,9,11,0.56)` dark / `rgba(20,18,16,0.32)` light. Pressing it closes the dialog.

---

## 3. Materials: glass, hairlines, shadows

### The glass recipe

Used by the top bar, tool rail, right panel, bottom sheet, divider grip, tooltip, and the detent tick strip.

```
background:      var(--surface-glass)
backdrop-filter: var(--backdrop-blur)      /* blur(20px) saturate(180%) */
border:          1px solid var(--hairline-raised)
box-shadow:      var(--glass-inset), var(--shadow-chrome)
```

| Token | Dark | Light |
|---|---|---|
| `--surface-glass` | `rgba(30,32,38,0.54)` | `rgba(255,255,255,0.56)` |
| `--surface-glass-strong` | `rgba(32,34,40,0.72)` | `rgba(255,255,255,0.74)` |
| `--surface-opaque` | `#1C1D21` | `#FFFFFF` |
| `--backdrop-blur` | `blur(20px) saturate(180%)` | `blur(20px) saturate(180%)` |
| `--glass-inset` (dark) | `inset 0 1px 0 rgba(255,255,255,0.18), inset 0 -1px 0 rgba(255,255,255,0.02)` | — |
| `--glass-inset` (light) | — | `inset 0 1px 0 rgba(255,255,255,0.85), inset 0 -1px 0 rgba(255,255,255,0.10)` |

`--glass-inset` is the top-lit rim that makes a pane read as a sheet rather than a fill. Do not apply it to non-glass surfaces.

**Strong glass** (`--surface-glass-strong` + `--shadow-modal`) is reserved for things that sit above other chrome: the bottom sheet, the settings dialog, and the tool rail tooltip (the one place where a tooltip must beat the panel behind it).

**Opaque fallback** is not a second recipe — it swaps two variables. See [§7](#7-reduced-motion-and-reduced-transparency).

### Hairlines and dividers

| Token | Dark | Light |
|---|---|---|
| `--hairline` | `rgba(255,255,255,0.14)` | `rgba(20,18,16,0.12)` |
| `--hairline-raised` | `rgba(255,255,255,0.22)` | `rgba(20,18,16,0.18)` |
| `--divider-line` | `rgba(255,255,255,0.14)` | `rgba(20,18,16,0.14)` |
| `--divider-grip` | `rgba(255,255,255,0.42)` | `rgba(20,18,16,0.36)` |
| `--divider-grip-active` | `#D2703F` | `#B85B2B` |

Rule: `--hairline` = internal separators (panel header underline, layer list rows). `--hairline-raised` = the outer edge of a floating surface. Never put `--hairline-raised` on an internal divider; it reads as a second surface edge.

### Shadows

| Token | Dark | Light |
|---|---|---|
| `--shadow-control` | `0 1px 4px rgba(0,0,0,0.24)` | `0 1px 4px rgba(20,18,16,0.12)` |
| `--shadow-chrome` | `0 2px 10px rgba(0,0,0,0.16), 0 8px 24px rgba(0,0,0,0.14)` | `0 2px 10px rgba(20,18,16,0.05), 0 8px 22px rgba(20,18,16,0.06)` |
| `--shadow-modal` | `0 8px 24px rgba(0,0,0,0.28), 0 20px 52px rgba(0,0,0,0.26)` | `0 8px 24px rgba(20,18,16,0.10), 0 20px 48px rgba(20,18,16,0.12)` |

Light shadows are deliberately tighter (22 px vs 24 px, 48 px vs 52 px) and far lower alpha. A dark-theme shadow dropped into light mode produces a grey halo on the warm ground.

---

## 4. Text

| Token | Value | Role |
|---|---|---|
| `--font-sans` | `-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif` | Everything |
| `--text-xs` | `11px` | Hints, tooltips, uppercase eyebrows |
| `--text-sm` | `13px` | Control labels, tabs, view captions, panel body |
| `--text-base` | `15px` | App base size, empty-state titles, clay captions |
| `--text-md` | `17px` | Dialog titles |
| `--text-lg` | `22px` | **Defined, unused** — no display role exists yet |
| `--text-xl` | `28px` | **Defined, unused** |

Global line height is `1.35`; long-form hints override to `1.45`. Body text is `--text-base` from `html`, so any new element inherits 15 px unless you say otherwise.

Colours:

| Token | Dark | Light |
|---|---|---|
| `--text-primary` | `#F3F3F5` | `#17181A` |
| `--text-secondary` | `#A6A6AE` | `#52525A` |
| `--text-tertiary` | `#84848E` | `#6C6C75` |
| `--text-disabled` | `rgba(243,243,245,0.38)` | `rgba(23,24,26,0.42)` |

Weight is `400` default, `500` for captions and tool labels, `600` for control labels, tabs, titles, and the project name. No other weights are in use.

**Disabled is a colour, not an opacity.** The `inactive` pattern in `TopBar` uses `--text-disabled` plus `pointer-events: none` and `tabIndex={-1}`, so "coming in Milestone 3" controls are unreachable but still visible. Keep that pattern for shipped-then-enabled features; it tells the user the studio is real.

**Uppercase eyebrow** (used once, on the Layers header): 11 px, 600, `letter-spacing: 0.06em`, `--text-secondary`. This is the only uppercase text in the build.

**Focus ring** (global, `:focus-visible`): `outline: 2px solid var(--accent); outline-offset: 2px`. Do not restyle per component.

---

## 5. Accent and clay

### Accent — the only saturated UI colour

| Token | Dark | Light |
|---|---|---|
| `--accent` | `#D2703F` | `#B85B2B` |
| `--accent-soft` | `rgba(210,112,63,0.20)` | `rgba(184,91,43,0.15)` |
| `--accent-text` | `#12100E` | `#FFFFFF` |
| `--slider-track` | `rgba(255,255,255,0.14)` | `rgba(20,18,16,0.14)` |
| `--slider-fill` | `var(--accent)` | `var(--accent)` |
| `--slider-thumb` | `#F3F3F5` | `#FFFFFF` |

Accent marks **active or selected, and nothing else**. In the build that means: active rail tool (soft fill + accent border + accent icon), active panel toggle, segmented active state hover border, divider grip while dragging or snapped, detent dot active, focus ring, title-edit input border, and the 2D guide ring at 34 % opacity.

`--accent-soft` is a fill. `--accent` is a 1 px border, a 1 px line, or a 20 px icon stroke. There is no accent fill with white text anywhere yet — see [Known gaps](#13-known-gaps) before you build one.

### Clay — the material, not the UI

| Token | Dark | Light |
|---|---|---|
| `--clay-highlight` | `#DF8A5F` | `#DF8A5F` |
| `--clay-mid` | `#C86738` | `#C46233` |
| `--clay-shadow` | `#7D3B1D` | `#7A3718` |
| `--clay-floor-shadow` | `rgba(12,8,6,0.42)` | `rgba(68,36,18,0.18)` |

Currently consumed only by the placeholder lump (`StudioViewport3D`): a radial gradient at `cx 38% / cy 32%` across highlight → mid at 56 % → shadow, plus a fractal-noise grain at `baseFrequency 0.72`, 2 octaves, 4.5 % alpha, and an elliptical floor shadow blurred 8 px.

Rule for Milestone 2: **the clay may be the most saturated thing on screen; the chrome may not.** If a new UI colour competes with `--clay-mid`, it is wrong.

---

## 6. Geometry: radii, spacing, safe areas

### Radii

| Token | Value | Applied to |
|---|---|---|
| `--radius-sm` | `10px` | Tooltips, small chips |
| `--radius-md` | `14px` | Rail tool buttons |
| `--radius-lg` | `20px` | Rail, right panel, bottom sheet, dialog |
| `--radius-pill` | `999px` | Top bar, all buttons, segmented controls, grips, switch |

Shape language: **pill for anything you press, 20 px for anything that holds content.** A panel with a pill radius reads as a button; a button with a 20 px radius reads as a broken pill.

### Spacing

`--space-4` 4 · `--space-6` 6 · `--space-8` 8 · `--space-12` 12 · `--space-16` 16 · `--space-20` 20 · `--space-24` 24 · `--space-32` 32

The scale skips 2, 5, 10, 14, 18, 22. Those values do appear inline (`gap: 2px` in the icon group, `padding: 5px 10px` on tooltips, `margin-top: 18px` under the guide ring, `22px` under the clay). Treat them as one-off optical nudges, not as a second scale. If a third use appears, add a token.

Structural constants that are **not** tokens (they live in components; see gaps):

| Constant | Value | Where |
|---|---|---|
| Panel width | `268px` | `RightPanel` |
| Rail tool | `48 × 48px` | `ToolRail` |
| Top bar min height | `52px` | `TopBar` |
| Top bar max width | `1120px` | `TopBar` |
| Rail max height | `calc(100% - var(--safe-top) - 124px)` | `ToolRail` |

### Safe areas

`--safe-top`, `--safe-right`, `--safe-bottom`, `--safe-left` — each `env(safe-area-inset-*, 0px)`.

Every floating element adds its own 16 px inset on top: `calc(var(--safe-left) + var(--space-16))`. The shell itself is `100dvh` (with `100vh`/`100svh` fallbacks) and `overflow: hidden`; nothing scrolls at page level, so the home indicator never overlaps content.

The measured chrome-clearance system tracks `top`, `right`, `left` only. Bottom clearance is handled by `padding-bottom: var(--safe-bottom)` and by the view captions, which sit 16 px above the safe edge. Do not add a bottom inset to the measurement unless chrome starts floating at the bottom in non-compact mode.

---

## 7. Reduced motion and reduced transparency

Both are variable swaps, so components never branch on them.

**Reduced motion** (`@media (prefers-reduced-motion: reduce)`):
```
--duration-fast: 0ms;
--duration-normal: 0ms;
```
Every transition in the build uses these two tokens. Two things follow:
- A new animation that hardcodes `200ms` will ignore the setting and break the promise.
- `transition: none` during a drag (`.isDragging`, `.dragging`) is separate and always applies — dragging must be frame-locked, not eased.

**Reduced transparency** — two triggers, same outcome:
```
:root[data-reduce-transparency="true"]   /* user toggle in Settings */
@media (prefers-reduced-transparency: reduce)   /* OS setting */
```
both set:
```
--surface-glass: var(--surface-opaque);
--surface-glass-strong: var(--surface-opaque);
--backdrop-blur: none;
--glass-inset: none;
```
That is why every glass surface must use the full recipe (fill + blur + inset + hairline + shadow) rather than, say, a literal `rgba()` background: the fallback only works if the component reads the token.

**Themes.** `data-theme` on `<html>` is `system` | `light` | `dark`, persisted to `localStorage` as `claypen.theme`. Dark is the bare `:root` default; `system` resolves to light only under `prefers-color-scheme: light`. Both palettes are authored independently — different accent hue depth, different shadow spread, different thumb opacity — never an inversion.

Persisted keys: `claypen.splitRatio`, `claypen.theme`, `claypen.reduceTransparency`. All reads are defensive (try/catch, finite checks, defaults to `0.5` / `system` / `false`) because Safari private mode throws.

---

## 8. Targets and hit areas

| Control | Visual size | Touch target |
|---|---|---|
| Rail tool | 48 × 48 | 48 (primary tools, the preferred size) |
| Top bar icon button | 44 × 44 | 44 |
| Top bar pill button | height 44 | 44 |
| Panel toggle / settings | 44 × 44 | 44 |
| Segmented button (top bar) | height 38, min-width 48 | 38 visual, inside a 3 px-padded pill |
| Segmented button (inspector tab) | height 36 | 36 |
| Segmented button (settings) | height 40 | 40 |
| Switch | 52 × 32, 26 px thumb | 52 × 32 |
| Divider | 1 px line | **32 px** strip centred on the line, `cursor: col-resize` / `row-resize` |
| Sheet handle | 36 px tall zone, 40 × 5 pill | 36 |
| Layer "Add" | height 32 | 32 (disabled today) |

The 44 px floor applies to anything pressable. Segmented buttons are the sanctioned exception because they sit inside a 3 px-padded pill that brings the composite target to 44.

Icons render at **20 × 20** inside these targets; sheet and panel affordances sometimes render at 16. Never render an icon larger than 20 in chrome — larger belongs to the clay.

---

## 9. Iconography

From `src/ui/Icons.tsx`, one shared `baseProps`:

| Property | Value |
|---|---|
| `viewBox` | `0 0 24 24` |
| `width` / `height` | `20` (overridable to 16) |
| `stroke` | `currentColor` |
| `strokeWidth` | `1.75` |
| `strokeLinecap` / `strokeLinejoin` | `round` |
| `fill` | `none` |
| Accessibility | `aria-hidden`, always |

- Inline SVG only. No icon font, no sprite sheet, no PNG.
- Icons are open strokes, SF Symbols in spirit: a 24 grid drawn as if with a round pen at 1.75.
- Colour comes from the parent, so an active tool icon turns accent automatically. Do not set `stroke` on an individual icon.
- Two icons knock out a filled circle with `fill="var(--bg-app)"` (`IconSettings` knobs, `IconReshape` handles). That is a real limitation — see [Known gaps](#13-known-gaps).
- A new tool needs: an export in `Icons.tsx`, an id in the `Tool2DId` / `Tool3DId` union, an entry in `TOOLS_2D` / `TOOLS_3D` in `ToolRail.tsx` with a plain-English label. Active state, tooltip, and aria come free.

Shipped 2D tools: Select, Draw, Shapes, Limb, Eyes, Smile, Reshape.
Shipped 3D tools: Orbit, Pull Clay, Push Clay, Smooth, Grab, Groove, Paint, Transform.

---

## 10. Composition

### Floating chrome over two grounds

The shell is a single `100dvh` box with `overflow: hidden`. Inside it, two panes sit flush with every edge — no page margin, no card frame. Chrome floats above them:

| Layer | `z-index` | Token | Notes |
|---|---|---|---|
| Panes | 0 | — | Sketch left/top, studio right/bottom |
| Split divider | 10 | `--z-divider` | Above panes, below chrome |
| Tool rail, right panel | 15 | `--z-chrome` | Portaled into the pane, not the shell |
| Top bar | 20 | `--z-topbar` | `pointer-events: none` wrapper, `auto` on the bar |
| Bottom sheet | 25 | `--z-sheet` | Compact only |
| Settings backdrop | 50 | `--z-modal` | Full-screen |

The top bar wrapper is `position: absolute` with `left/right` at safe-area + 16 and `display: flex; justify-content: center`, so the bar is centred on the `2D | Split | 3D` control regardless of how wide the side clusters get. Its contents are a 3-column grid: `1fr auto 1fr`, so the centre never drifts.

The rail is anchored at `left: safe + 16`, `top: calc(50% + 18px)`, `translateY(-50%)`. The 18 px offset lifts it clear of the top bar's optical centre without measuring. Chasing perfect centring here is a trap; it is deliberately off-centre.

The right panel starts at `top: safe + 84px` — that is 16 (inset) + 52 (bar) + 16 (gap). If the top bar height changes, this number must change with it.

Nothing sits between the panes except the divider. No gutter, no seam, no card borders. The two grounds meeting at the hairline *is* the composition.

### Clear-area centring

Stage content is centred in the **measured unobstructed rectangle**, not in the pane's own box. The mechanism:

1. Each pane measures its own bounding box against the chrome that actually overlaps it: the top bar, the tool rail, the right panel. Overlap is checked on both axes; a rail that does not intersect this pane contributes nothing.
2. Each intrusion becomes an inset on that edge, capped proportionally (top 30 %, left 35 %, right 44 % of the pane) so chrome can never squeeze the stage to nothing, plus a gutter (12 px under the bar, 20 px beside the rail and panel).
3. If a left rail is present with no right panel, a matching 20 px right gutter is added so the subject sits in the clear area rather than hugging one edge.
4. The pane pads by safe area + inset and eases the padding over `--duration-normal`, so opening the inspector slides the clay aside instead of making it jump.
5. Re-measurement is triggered by mode, orientation, split ratio, panel state, compact state, and any resize.

**Consequence for new stages:** any content you centre must respect the same insets. If you add a new floating surface (a brush HUD, a colour picker), add it to the measurement or accept that marks will be drawn underneath it. There is no generic "register chrome" API yet — that is a gap.

### The split

- **Detents:** `1/3`, `1/2`, `2/3` of the axis.
- **Minimum pane:** `220px`. If the axis is 440 px or less, the bounds collapse to exactly `0.5` — a split cannot exist there, so don't force one.
- **Magnetic drag:** inside a 6.5 % band around a detent, the ratio is pulled toward it with a smoothstep; inside 1.8 % it locks to the detent. Pulling is applied after the 220 px clamp, so a pane can never be dragged below the minimum in order to find a detent.
- **Release** settles to the nearest allowed detent. Detents outside the valid bounds are skipped entirely.
- **Live drag does not persist**; release does. `localStorage` gets one write per gesture, not one per frame.
- **Double-tap the divider** (320 ms window) or double-click resets to 50 %. `Enter` / `Space` on the focused divider does the same.
- **Keyboard:** arrows step 5 %, mapped to the split axis (left/right in landscape, up/down in portrait).
- **Ghost ticks:** while dragging, three 6 px dots appear at the detent positions; the nearest one turns accent and scales 1.25×. They float on the divider, 8 px padded, pill-shaped, and only exist during the drag.

### Landscape vs portrait vs compact

| Condition | Behaviour |
|---|---|
| `height > width` | Portrait. Panes stack vertically, divider horizontal, split axis is height |
| `height ≤ width` | Landscape. Panes sit side by side, divider vertical, split axis is width |
| width `< 700px` | Compact. One pane at a time, no split, no divider, bottom sheet replaces the panel |

Mode is decided by the **container**, not `window.innerWidth`, so Stage Manager, Split View and Slide Over resize correctly. `2D` / `Split` / `3D` in non-compact; `2D` / `3D` in compact. Collapsing a pane sets `flex-basis: 0`, `opacity: 0` and `aria-hidden` rather than unmounting — the renderer keeps its state. Keyboard `1`/`2`/`3` mirror the segmented control and are suppressed while a dialog is open or while typing in an input.

In compact mode the tool rail lives inside the focused pane, not beside it, so it never floats over a pane that is not showing.

### Bottom sheet (compact only)

| Snap | Height | Drag settles there when |
|---|---|---|
| `closed` | `0` | fraction `< 0.22` |
| `half` | `46%` | `0.22 – 0.65` |
| `full` | `84%` | `≥ 0.65` |

Live drag clamps to `0 – 90%`. Tapping the handle (movement under 4 px) toggles half ↔ full. Height transitions over `--duration-normal` and is disabled entirely mid-drag. The handle zone is `role="slider"` with `aria-valuemin/max/now` in percent.

The sheet uses **strong glass + `--shadow-modal`**, not the chrome recipe — it is above the top bar and must read as a raised surface, not a peer.

---

## 11. Voice

Warm, plain English, encouraging. No CAD vocabulary, ever. From PRODUCT.md, the binding terminology:

> Melt · Roundness · Thickness · Cut Out · Smooth · Groove

Never *CSG*, *k-blend*, *boolean difference*, *SDF bevel*, *isosurface*, *remesh*, *vertex*, *manifold* in user-facing copy. The plumbing words can live in code, comments and this file; they do not reach the interface.

Shipped copy, as calibration:

| Location | Copy |
|---|---|
| 2D empty stage | "Sketch a shape" / "Front view · 100 mm plate" |
| 2D caption | "2D Sketch · XY · 100 mm" |
| 3D empty stage | "Live 3D Clay Studio" / "Matte Clay · 100 × 100 mm" |
| 3D caption | "3D Studio · Perspective" |
| Inspector empty | "Nothing selected" / "Select a shape to see its roundedness, thickness and colour" |
| Layers empty | "Scene" / "No shapes yet" |
| Transparency hint | "Use solid surfaces instead of blurred glass" |
| Coming-soon titles | "Undo (coming in Milestone 3)", "Export & AR (coming in Milestone 6)" |

Patterns worth copying:
- **Second person, present tense, no exclamation marks.** "Sketch a shape", not "Let's sketch!".
- **Units after the number, middot between facts.** `100 × 100 mm`, `Front view · 100 mm plate`.
- **Coming-soon is honest.** It says the milestone. It does not pretend the button works and it does not apologise.
- **Empty states say what to do next**, not what is missing: "Select a shape to see its…" beats "No properties available".
- Labels are nouns a nine-year-old knows. "Pull Clay" and "Push Clay", not "Inflate" and "Deflate". "Groove", not "Subtractive sweep".

Note: the Inspector hint says "roundedness" while PRODUCT.md names the concept "Roundness". When M3 builds the real control, use **Roundness**.

---

## 12. Recipes for Milestones 2–7

### Add a sculpt brush

1. Add the id to `Tool3DId` in `uiStore.ts`.
2. Draw the icon in `Icons.tsx` on the 24 grid at 1.75, open strokes, `currentColor`. Match `IconSmooth` / `IconGroove` density.
3. Add `{ id, label, icon }` to `TOOLS_3D` in `ToolRail.tsx`. Label is plain English, two words maximum.
4. Nothing else. The rail scrolls, hides its scrollbar, and caps at `calc(100% - var(--safe-top) - 124px)`, which holds all eight 48 px tools plus their gaps at typical iPad heights, with room for a couple more before scrolling starts. Do not redesign the rail to add a ninth tool.

Brush *settings* (size, strength, falloff) have no home yet. Build them into the Inspector tab, not into the rail.

### Add an Inspector control

The panel is 268 px wide with 16 px body padding, so content is 236 px. Use:

- **Label:** `--text-sm`, 600, `--text-primary`.
- **Hint:** `--text-xs`, `--text-secondary`, `line-height 1.45`, `max-width 22ch`.
- **Row:** `display: flex; justify-content: space-between; gap: var(--space-16)`; stack label + hint left, control right.
- **Segmented choice:** the settings recipe — 3 px padding, `--radius-pill`, `--surface-segment-bg`, `--hairline` border, 40 px buttons, active = `--surface-segment-thumb` + `--text-primary` + `0 1px 4px rgba(0,0,0,0.16)`.
- **Numeric readout:** `tabular-nums`, unit suffix, e.g. `4.0 mm`.
- **Toggle:** 52 × 32 switch, accent when on, white thumb.
- **Sections** are separated by `1px solid var(--hairline)` and `var(--space-12)`, never by cards.

Sliders do not exist yet. See gaps.

### Add a layer row

No row component ships. Build it from the system:

- Height 44 — rows are pressable, so they take the floor, not 40. Label sits on a `--text-sm` line; the whole row width is the target, never just the label.
- Icon 20 px, `--text-secondary`; label `--text-sm` at `--text-primary`.
- Selected: `--accent-soft` fill, `--accent` icon and border — the same active language as rail tools.
- Rounded with `--radius-sm` on the fill only, since rows are dense.
- Separators: `1px solid var(--hairline)` between rows, none after the last.
- Hover: `--surface-control-hover`. Never a colour change on hover for text.

### Add a new floating surface

Use the glass recipe verbatim, `--radius-lg`, `--safe-* + --space-16` from the nearest edges, and pick a `z-index` that respects the table in [§10](#10-composition). If it floats over a pane, register it with the clearance measurement (today: add a `data-*` hook and a branch in `measureObstruction.ts`).

### Add a modal

`--backdrop-scrim` full-screen backdrop, `--surface-glass-strong`, `--radius-lg`, `--shadow-modal`, max-width 380, `--space-20` padding, focus-trapped, `aria-modal`, Escape closes, backdrop click closes, focus returns to the opener. Copy `SettingsModal.tsx`; it is the reference implementation.

---

## 13. Known gaps

Honest list of what is placeholder, missing, or inconsistent today.

**Placeholders (by design, arriving later)**
1. **2D pane is a placeholder.** It draws the ground, a 24 px dot grid, a dashed centre axis, a 112 px dashed accent ring, and the invitation copy. No shapes, no drawing. The real renderer lands in Milestone 2.
2. **3D pane is a placeholder.** It draws a gradient, one SVG clay lump with grain and a floor shadow. No WebGL, no geometry, no camera. Milestone 2.
3. **Inspector and Layers are empty states only.** Two tabs, a header, and an empty body. Real controls are M3, layer hierarchy is M5.
4. **App icon is missing, not just placeholder.** `index.html` and `manifest.webmanifest` both reference `/apple-touch-icon.png`; the file is not in `public/`. Needs a real clay-lump icon before any install test.

**Tokens that should exist and do not**
5. **Z-index scale.** Values 10/15/20/25/50 are inline in six files. A seventh surface will guess.
6. **Control shadow.** `0 1px 4px rgba(0,0,0,0.16)` is duplicated in `TopBar`, `SettingsModal` and `InspectorContent`; the switch thumb adds `0 1px 3px rgba(0,0,0,0.25)`. Both are unthemed (identical in light and dark) and the light-theme values are almost certainly too heavy on a white ground once inspected at 1×.
7. **Slider track, thumb, and fill.** No sculpt brush can ship without them; M2 must define them from `--surface-control` / `--accent` rather than reaching for a library default.
8. **Letter-spacing.** Only one use (0.06em eyebrow), so a token is arguable — but adding a second uppercase label will copy the literal.
9. **Type roles above 17 px.** `--text-lg` and `--text-xl` exist with no consumer. Decide whether a sheet title or a gallery hero uses them in M5/M7, or delete them.
10. **Layout constants are not tokens.** 220 px minimum pane, 700 px breakpoint, 268 px panel, 48 px tool, 52 px bar, 1120 px bar max, `0.065` magnet zone, `0.018` lock, `0.22/0.65` sheet thresholds. They are correct and tested where they live, but a second surface that needs "panel width" will hardcode 268 again.

**Inconsistencies to resolve**
11. **`--accent-text` on `--accent` is ~4.2:1 in dark.** White on `#D2703F` fails 4.5:1 for normal-size text; white on the light accent `#B85B2B` is ~4.6:1 and only just passes. No filled accent button ships yet, so nothing is broken today — but the first one (likely Export in M6) must either use 600 weight at ≥ 17 px, darken the fill, or use dark text.
12. **Two icons hardcode `fill="var(--bg-app)"`** to knock out their knobs. Anywhere other than `--bg-app` — inside glass, over a pane — the knobs show as opaque blobs. Redraw them as strokes, or mask with the parent's actual background.
13. **Chrome registration for clear-area centring is hardcoded.** `measureObstruction.ts` knows three selectors by name. Milestones 2–7 will add surfaces that need the same treatment; without a registry, each one is another branch.
14. **No keyboard-inset handling.** `--safe-*` covers the home indicator but not the on-screen keyboard. The moment M3 adds a text field inside the Inspector or a rename in a sheet, iOS will push it under the keyboard. Needs `visualViewport` handling.
15. **`--surface-control` is nearly unused** (title hover, title input). Hover and active carry the weight. Either give it a job (list row rest state) or fold it into the ladder.
16. **Grid step is hardcoded at 24** in the 2D renderer, and grid dots do not scale with zoom. A real renderer will need a step that adapts; there is no token for it today.
17. **"Roundedness" vs "Roundness"** in the Inspector hint against PRODUCT.md. Fix in M3.
18. **Bottom sheet snap fractions are component constants** (`0/0.46/0.84`). A Layer Shelf with a taller header, or a brush settings sheet, will silently inherit these and sit at the wrong height.
