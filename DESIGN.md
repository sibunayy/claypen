# ClayPen Design System

The values, materials, layout rules and copy voice this build actually ships (through Milestone 7), so new surfaces can be added without inventing anything.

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
| `--studio-spotlight` | `rgba(255,255,255,0.035)` | `rgba(20,18,16,0.08)` | Radial 3D backdrop behind clay |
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

**Overlay glass** (`--surface-popover` `rgba(24,26,31,0.94)` / `rgba(252,251,249,0.95)`, `--surface-modal` `rgba(24,26,31,0.90)` / `rgba(252,251,249,0.92)`, `--scrim-modal` `rgba(10,11,14,0.56)` / `rgba(24,22,20,0.34)`, dark / light) is for anything that opens over text-bearing chrome: the Print Check popover, the context pill, and every modal. Dense enough that the Inspector or canvas beneath never ghosts through; `--surface-glass` stays airy for the always-on chrome. Both surfaces fall back to `--surface-opaque` under reduced transparency.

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
| `--text-lg` | `22px` | Quick-Start step titles (the only display role so far) |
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

**Disabled is a colour, not an opacity.** The `inactive` pattern in `TopBar` uses `--text-disabled` plus `pointer-events: none` and `tabIndex={-1}`. As of Milestone 7 it is used only for **Undo / Redo while there is nothing to undo or redo**: no placeholder control is left anywhere in the top bar or the tool rails (an end-to-end test asserts it). Do not ship a visible-but-dead button again; if a feature is not built, leave the control out.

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

Accent marks **active or selected, and nothing else**. In the build that means: active rail tool (soft fill + accent border + accent icon), active panel toggle, segmented active state hover border, divider grip while dragging or snapped, detent dot active, focus ring, title-edit and rename input borders, the 2D guide ring at 34 % opacity, and (Milestone 7) the **open toy** in My Toys (soft fill, accent border, "Open" pill), the My Toys button while the gallery is open, the active Quick-Start progress dot, and the Quick-Start **Next / Start Sculpting** button (soft fill + accent border + primary text, never a filled accent button). The Quick-Start illustrations also use `--accent` as clay colour, because they draw the material.

`--accent-soft` is a fill. `--accent` is a 1 px border, a 1 px line, or a 20 px icon stroke. There is no accent fill with white text anywhere yet — see [Known gaps](#13-known-gaps) before you build one.

### Clay — the material, not the UI

| Token | Dark | Light |
|---|---|---|
| `--clay-highlight` | `#DF8A5F` | `#DF8A5F` |
| `--clay-mid` | `#C86738` | `#C46233` |
| `--clay-shadow` | `#7D3B1D` | `#7A3718` |
| `--clay-floor-shadow` | `rgba(12,8,6,0.42)` | `rgba(68,36,18,0.18)` |

These tokens no longer paint the 3D pane — the clay is a lit 3D material now. They survive in the first-paint warm-up silhouette (`StudioViewport3D`): a radial gradient at `cx 38% / cy 32%` across highlight → mid at 56 % → shadow, over an elliptical `--clay-floor-shadow` blur of 8 px. The fractal-noise grain is gone.

Rule: **the clay may be the most saturated thing on screen; the chrome may not.** If a new UI colour competes with `--clay-mid`, it is wrong.

### Clay finishes

Five finishes ship, defined once in `src/store/finishes.ts`: four lit PBR finishes plus **Clay MatCap** (`sculptClay`), a Nomad-style procedural MatCap on `MeshMatcapMaterial` that has no lights and no shadow pass. Colour pipeline: **part colour → `finishColour()` → vertex colour**. Every part is its own `EditableMesh` (`src/core/mesh/`) rendered by `MeshSceneManager`; it runs each vertex through the active finish, converts sRGB → linear, then applies the picked-part boost (×1.14). The shared material tint is neutral white, so Terracotta, Sky, Sage, Berry and Charcoal parts all render as chosen, and each finish still reads differently. Lift and bisque fade out for very dark colours so charcoal bodies and pupils stay accurate.

| Id | Label | Swatch (default clay) | Colour transform | Roughness | Clearcoat / roughness | Env map |
|---|---|---|---|---|---|---|
| `matte` | Matte Clay | `#C86738` | identity (natural rich clay) | `0.86` | `0` / `0` | `0.45` |
| `glossy` | Glossy Toy | `#E67037` | saturation ×1.22, lift 5 %, gain ×1.05 | `0.22` | `0.85` / `0.12` | `1.15` |
| `pastel` | Soft Pastel | `#D1AA97` | saturation ×0.70, lift 42 % | `0.94` | `0` / `0` | `0.35` |
| `ceramic` | Ceramic / Chalk | `#AE8E7B` | saturation ×0.45, bisque 28 %, lift 6 %, gain ×0.98 | `0.60` | `0.18` / `0.35` | `0.45` |

Changing finish re-bakes vertex colours in place and updates the material — it never re-meshes. `swatchHex` is the finish applied to the default clay colour (a unit test keeps them equal), so the Inspector dot previews exactly what the clay will look like. Metalness is `0` throughout.

### Status signals (Milestone 6)

Print Check needs "fine" and "look at this" without borrowing the accent. Two quiet tokens, authored per theme:

| Token | Dark | Light | Used for |
|---|---|---|---|
| `--status-ok` | `#8DB596` (sage) | `#3F7550` | Passing check icon, "Ready to print" text, the top-bar dot when all four pass |
| `--status-warn` | `#E3A23F` (warm amber) | `#A9660E` | Failing check icon, "N things to look at", the top-bar dot when any check needs a look |
| `--status-warn-soft` | `rgba(227,162,63,0.18)` | `rgba(169,102,14,0.14)` | Reserved fill for amber chips |

The top-bar **Print Check** button carries an 8 px status dot (top-right of the icon, ringed in `--surface-opaque`). It never animates or flashes; it shows the last known result and is absent until a check has run.

### 3D print highlights

While Print Check is open, `PrintOverlay3D` draws the problems on the model itself, translucent so the clay still reads: thin walls as **amber `#E08A3C`** splats, floating pieces as **coral `#E05A4F`** triangles. Both use `transparent`, `opacity 0.58`, `depthWrite: false` and `polygonOffset`, so they sit on the surface without z-fighting or hiding it. They exist only while the popover is open, the **Show Highlights in 3D** switch is on and a fresh result is showing (they clear while re-checking). The overlay owns its GPU buffers: released on context loss, rebuilt on `webglcontextrestored`, disposed on unmount, and it never starts a frame loop.
### Studio lighting and grounding

The 3D pane is a real WebGL2 render (`StudioController`), not a picture of one. There is no post-processing pass: the look is lights, material, environment and tone mapping only.

- **Key:** warm directional (`0xFFF2E4`, `1.9`) from upper-left, the only shadow caster.
- **Fill:** hemisphere (`0xF6F7FA` sky, `0x5C524A ground`, `1.1`) so undersides never go black.
- **Rim:** cool directional (`0xC4DCFF`, `1.35`) from behind-right, separating clay from the backdrop.
- **Environment:** a 64 × 32 procedural equirect — warm upper sky, cool floor bounce, soft upper-left softbox — run through `PMREMGenerator`. This is what makes Glossy Toy read as glossy; without it, clearcoat has nothing to reflect.
- **Tone mapping:** `ACESFilmicToneMapping` at `1.05` exposure, sRGB output, `PCFShadowMap`, pixel ratio capped at `2`.
- **Grounding:** a 100 × 100 mm `ShadowMaterial` catcher at `y = 0` (opacity `0.1`, 2048² map, radius `8`) plus a separate soft radial contact gradient (92 × 74 plane, canvas texture, `depthWrite: false`, `y = 0.05`). Two layers on purpose: the map gives direction, the gradient gives softness.
- **Cavity:** baked into vertex colours at `1 + cavity × 0.22`, with a `+0.14` boost on the picked part. Cavity itself is a one-ring Laplacian with two smoothing passes, computed in the mesher. No SSAO, no screen-space effects.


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

Persisted keys: `claypen.splitRatio`, `claypen.theme`, `claypen.reduceTransparency`, `claypen.pencilDrawsFingersNavigate`, `claypen.snapEnabled`, `claypen.snapGridMm`, and (Milestone 7) `claypen.onboardingSeen` (`"1"` once the Quick-Start guide was finished or skipped; absent = first visit). All reads are defensive (try/catch, finite checks, defaults to `0.5` / `system` / `false` / `true`) because Safari private mode throws. Toys themselves are not in `localStorage`: they live in IndexedDB, see [Offline, My Toys & Quick-Start](#offline-my-toys--quick-start-milestone-7).

---

## 8. Targets and hit areas

| Control | Visual size | Touch target |
|---|---|---|
| Rail tool | **58 × 56**, 24 px icon over a 10 px label | 58 × 56 (labelled; see "Labelled tools, no sideways scroll") |
| Rail 2D \| 3D switch (Live Split) | full rail width, min-height 44 | 44 |
| Top bar icon button | 48 × 48 | 48 |
| Top bar pill button (My Toys) | height 48; icon-only 48 × 48 under 960 px | 48 |
| Panel toggle / settings | 48 × 48 | 48 |
| Quick bar / camera pill buttons | min-height 44 | 44 |
| Segmented button (top bar) | min-height 42, min-width 52 | 42 visual, inside a 3 px-padded pill (48 composite) |
| Segmented button (inspector tab) | height 36 | 36 |
| Segmented button (settings) | height 40 | 40 |
| Switch | 52 × 32, 26 px thumb | 52 × 32 |
| Divider | 1 px line | **32 px** strip centred on the line, `cursor: col-resize` / `row-resize` |
| Sheet handle | 36 px tall zone, 40 × 5 pill | 36 |
| Layer row | 44 high | 44 (eye / lock / delete buttons are 44 × 44) |
| Add Shape | height 44 | 44 |
| Switch row (`SwitchRow`) | 52 × 32 track inside a ≥ 52 tall row | the **whole row** is the button, so the target is the row, never the track |
| Export row / AR link | height ≥ 60, 44 × 44 icon or preview | 60 |
| Print Check fix button | height ≥ 52, pill | 52 |
| Build plate field | 44 tall, `.tabular-nums` | 44 |
| Project title (button and inline field) | height 44, 16 px type in the field | 44 |
| My Toys: header buttons, close | 44 | 44 |
| My Toys: starter card | 140 × ≥ 148 | the whole card |
| My Toys: card thumbnail | 16 : 11 (16 : 9 under 480 px) | the whole image |
| My Toys: Rename / Duplicate / Delete | icon over label, ≥ 44 wide × 52 tall | 52 |
| My Toys: inline rename field | height 44, 16 px type | 44 |
| My Toys: Delete? Delete / Keep | height 44, equal columns | 44 |
| Quick-Start: Skip | min 64 × 44 | 44 |
| Quick-Start: Back / Next | height 48 | 48 |

The 44 px floor applies to anything pressable. Segmented buttons are the sanctioned exception because they sit inside a 3 px-padded pill that brings the composite target to 44.

Icons render at **20 × 20** inside these targets; sheet and panel affordances sometimes render at 16. The one exception is the tool rail, whose icons are **24 × 24** because each sits over its own label. Never render an icon larger than that in chrome — larger belongs to the clay.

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

Shipped 2D tools (all live since Milestone 3): Select, Draw, Shapes, Limb, Eyes, Smile, Reshape. M3 also adds the Front / Side view icons, Cut Out, Mirror X, eye, lock, trash, duplicate, folder, chevrons, sliders, convert, and the nine shape icons for the Shape picker.
M6 adds `IconCheckCircle`, `IconAlertCircle` (Print Check rows), `IconCube` (View on Desk), `IconImport` and `IconSave`.
M7 adds **illustrations**, not chrome icons: five Starter Preset glyphs (`PresetGlyphs.tsx`: 64 × 64 grid, 2.25 px round strokes in the tile's accent colour over a 22 % fill) and three Quick-Start drawings (320 × 180, `currentColor` lines with `--accent` clay fills, classes in `OnboardingModal.module.css`). Both stay inline SVG, `aria-hidden`, and recolour with the theme. They may be larger than 20 px because they are artwork, not controls.

Shipped 3D tools: Select, Pull Clay, Push Clay, Smooth, Grab, Groove, Paint (Milestone 4) and Transform (Milestone 5, `IconTransform`, switches `activeTool3D` to `'transform'`). Select reuses the cursor icon; the 3D rail starts on Select so a first tap never changes the clay. M5 also adds `IconMagnet`, `IconMultiSelect`, `IconUngroup`, `IconUnnest`, `IconArrowUp` / `IconArrowDown` and `IconKeyboard`.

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
| Modal backdrops (Settings, Shortcuts, Print Check, Export, My Toys, Quick-Start, Drop overlay) | 50 | `--z-modal` | Full-screen |
| Toast | 51 | `--z-modal` + 1 | Above modals so "Saved …" stays readable |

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

The 3D camera fits the same rectangle in world space. `fitCameraToClearArea` treats the clear area as the frame, reserves a **24 px** margin on every edge, fills at most 72 % of it, and shifts the projection with `camera.setViewOffset` so the clay sits in the clear area rather than the pane centre. Pinch or wheel zoom sets `userZoomed` and stops the auto-fit from fighting the user.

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
| My Toys | "My Toys", "Saved on this device · no account needed", "Open File", "Start a New Toy", "Your Toys", "Open", "Just now", "12 min ago", "Yesterday", "Rename", "Duplicate", "Delete?", "Keep", "Cute Bear copy", "Opened Cute Bear", "Cute Bear is ready", "A clean plate, ready to sketch" |
| Quick-Start | "Step 1 of 3", "Draw flat, sculpt in 3D", "Melt, carve & paint", "Check & print anywhere", "Skip", "Back", "Next", "Start Sculpting" |
| Offline note (Settings) | "Ready to work offline · your toys stay on this device" |
| Print Check | "Checking model…", "Ready to print", "2 things to look at", "Fits build plate", "Solid & sealed", "Wall thickness", "No floating pieces", "Scale to Fit", "Melt Floating Pieces", "Flatten Base", "Show Highlights in 3D" |
| Export & Import | "3D Print (STL)", "Colour 3D Print (3MF)", "3D Model (GLB)", "View on Desk (AR)", "Preparing…", "Saved untitled-toy.stl", "Imported Little Box", "Imported Little Box (scaled to fit)", "Opened Untitled Toy", "Drop a .stl or .claypen.json file", "Drop to import STL or ClayPen project" |
| Brush hints | "Drag over the clay to build it outward.", "Draw a crease for fur lines, seams or a smile.", "Colour stays on the clay when you change its shape." |
| Toasts | "Undid Add Star", "Redid Move Clay Body", "Switch to Front view to sketch new shapes" |
| Inspector empty | "Nothing selected" / "Tap a shape to see its Roundness, Thickness and colour" |

Patterns worth copying:
- **Second person, present tense, no exclamation marks.** "Sketch a shape", not "Let's sketch!".
- **Units after the number, middot between facts.** `100 × 100 mm`, `Front view · 100 mm plate`.
- **Nothing is "coming soon".** A control that does not work yet is not drawn. Milestone 7 removed the last placeholder.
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

Brush *settings* live in the Inspector tab, never in the rail — see [3D brushes and paint](#3d-brushes-and-paint-milestone-4).

### Add an Inspector control

The panel is 268 px wide with 16 px body padding, so content is 236 px. Use:

- **Label:** `--text-sm`, 600, `--text-primary`.
- **Hint:** `--text-xs`, `--text-secondary`, `line-height 1.45`, `max-width 22ch`.
- **Row:** `display: flex; justify-content: space-between; gap: var(--space-16)`; stack label + hint left, control right.
- **Segmented choice:** the settings recipe — 3 px padding, `--radius-pill`, `--surface-segment-bg`, `--hairline` border, 40 px buttons, active = `--surface-segment-thumb` + `--text-primary` + `0 1px 4px rgba(0,0,0,0.16)`.
- **Numeric readout:** `tabular-nums`, unit suffix, e.g. `4.0 mm`.
- **Toggle:** 52 × 32 switch, accent when on, white thumb.
- **Sections** are separated by `1px solid var(--hairline)` and `var(--space-12)`, never by cards.

**Shipped reference: the Finish selector** (`InspectorContent`). Section header row — label `--text-sm` 600 on the left, current value `--text-xs` `--text-secondary` on the right — then a 2 × 2 grid, `gap: var(--space-6)`, inside `role="radiogroup"` with `aria-labelledby` pointing at the section label.

- Each chip is a `role="radio"` button with `aria-checked`, `min-height: 44px` (the pressable floor), `--radius-sm`, `1px solid var(--hairline)`, `--surface-control` fill, `--text-xs` at 500, `0 var(--space-12)` padding.
- A 14 px round swatch sits left of the label, filled with the finish's `swatchHex` and ringed with `1px solid var(--hairline-raised)`. It is `aria-hidden`; the label carries the name.
- Selected = `--accent-soft` fill + `--accent` border. Hover, behind `@media (hover: hover)`, = `--surface-control-hover`. No accent icon, no filled accent button.
- Labels ellipsis instead of wrapping; "Ceramic / Chalk" is the longest at 236 px.
- Under the section, the readout: **Picked part** with the part id in an `--accent-soft` / `--accent` pill, or the "Nothing selected" empty state.

**Sliders:** use `ClaySlider` — plain-English label left, `tabular-nums` value pill right (tap it to type an exact value), 44 px tall range with a 4 px track in `--slider-track` / `--slider-fill` and a 24 px `--slider-thumb`. It calls `onLiveChange` while dragging and `onCommit` only on release, so every gesture is one undo step.

### First-paint warm-up

`StudioViewport3D` shows a low-emphasis clay silhouette until the first mesh exists. Copy the pattern for any pane that has to wait on a worker or a GPU upload:

- The silhouette is markup, not WebGL: one soft clay path at `opacity: 0.42`, centred in the same clear area the real content will use (it reads the same `measurePaneInsets` result), with a blurred `--clay-floor-shadow` ellipse underneath.
- The controller mounts on a `setTimeout(0)` after first paint, so the silhouette appears before WebGL2 context creation can block the main thread. PMREM generation and `renderer.compile` are deferred a second task again.
- On the first rendered clay mesh the overlay cross-fades out over 200 ms, then unmounts on `transitionend`. It never returns — a rebuild or a lost context does not re-show it.
- Under `prefers-reduced-motion: reduce` it is dismissed in the same tick, with no fade.
- It is `aria-hidden` and `pointer-events: none`; decoration, not status. Failure surfaces separately as the "Couldn't build the clay" banner with a **Try again** button.

The pane's centre empty-state caption is gone — the clay is the content, and the only text left is the corner view caption. Do not bring it back for a loading state; use the silhouette.


### 3D brushes and paint (Milestone 4)

**When a brush is live** (3D pane focused, or Split with the rail on 3D) the Inspector leads with that brush's section, then Finish. With Select, Transform or the 2D rail it shows the picked part as before. One Inspector, two sections, no duplicate trees on compact.

- **`SculptSection`** (Pull, Push, Smooth, Grab, Groove): header = brush name + "Mirror X on/off", one plain-English hint, then `ClaySlider`s — **Size** 2–28 mm and **Strength** 10–100 % for the four clay brushes; **Width** 1.5–12 mm, **Depth** 0.8–8 mm and a **V Sharp / U Soft** segmented radiogroup for Groove — then a full-width **Mirror X** toggle (`actionBtn`, accent-soft when on). **Reset Sculpt** appears only when there is something to reset. Brush sliders never write history; strokes and resets do ("Undo Pull Clay", "Undo Clear Sculpt").
- **`PaintSection`**: Size, **Softness** 0–100 %, Mirror X, ten curated swatches (`PAINT_PALETTE`: Terracotta, Warm Sand, Sage, Sky Clay, Ochre, Coral, Charcoal, Chalk, Plum, Mint) in the 5-column 44 px swatch grid, plus a custom-colour swatch. **Clear Paint** appears only when paint exists.
- **`ColourPicker`** (HSB + Hex) is the one custom-colour control: a 44 px preview chip, a Hex field (validated on Enter or blur), and Hue / Saturation / Brightness `ClaySlider`s. The per-part `ColourSection` and the Paint brush both open it from their rainbow swatch, so a part colour and a paint colour are chosen the same way. Hue is remembered locally so dragging through grey never loses it.
- **Hover ring** (`hoverRing.ts`): on Pencil hover or a trackpad, a white ring with a terracotta halo lies on the clay, flush with the surface normal and `0.25 mm` above it. Outer radius = brush size (Groove: half its width); the inner terracotta ring shows Strength (Paint: the solid core, i.e. `1 − Softness`). A quieter twin appears across X = 0 when Mirror X is on and the cursor is more than 1.5 mm off the axis. It hides on leave, camera drag and non-brush tools; it never starts a frame loop.
- **Sculpt Quick Bar** (`SculptQuickBar`): the glass recipe in a pill, 44 px tall, bottom-left of the 3D pane, shown only while a brush is live. **Mirror X** (icon, label, On / Off chip) and **Quick Smooth** (flips the brush to Smooth and back, the Pencil double-tap companion). It sits 72 px clear of the rail in 3D-only mode, lifts above the compact bottom sheet, and drops its labels under 520 px. It is not in the clear-area measurement (it floats at the bottom; see gap 11).
- **Split rail switch:** in Live Split View only, a stacked **2D | 3D** segmented pill tops the rail (38 px segments in a 3 px pill, the top-bar recipe). It chooses which tool set the rail offers and whether the 3D pane's brushes are live, so sculpting never requires leaving Split.
- **Keys and settings:** `[` / `]` change brush size by 2 mm (3D tools only, never while typing) with a quiet toast, "Brush size 12 mm". Settings carries **Pencil draws, fingers navigate** as a normal switch row; it is the one preference behind both the 2D and 3D viewports. In 3D, once a Pencil has been seen, a finger on the clay orbits instead of sculpting.

### Transform, hierarchy, camera and shortcuts (Milestone 5)

Plain-English words only in UI copy: "Move", "Rotate", "Scale", "Axis Scale", "Snap", "Group", "Folder" — never matrix, quaternion or boolean.

- **Transform Quick Bar** (`TransformQuickBar`): the Sculpt Quick Bar's twin, bottom-left of the 3D pane, shown only while Transform is the live tool (never together with the sculpt bar). A `role="radiogroup"` of **Move / Rotate / Scale / Axis Scale** pills, a **Snap** toggle (magnet icon, On / Off chip) and a **1 / 5 / 10 mm** grid-step group. Every control is ≥ 44 px; it lifts above the compact bottom sheet like the sculpt bar.
- **Gizmo** (`gizmo3d.ts`, `snapGuides3d.ts`): an overlay on the selected part or folder; one drag = one undo step ("Undid Transform"). Snapping is magnetic to the grid step; hairline guides show only while a snap is active. Escape cancels a drag. No idle frames: it renders only on change.
- **Camera Pills** (`CameraPills`): glass pill group bottom-centre of the 3D pane — **Front, Back, Left, Right, Top, 3/4**, **Fit** (Frame All), **Fit Sel** (Frame Selected), **Ortho** toggle. In Slide Over (< 700 px) it collapses to one **Views** button. Ortho updates `uiStore.cameraProjection`; the quiet caption reads "3D Studio · Perspective" or "3D Studio · Orthographic". View moves ease ~240 ms and snap instantly under reduced motion.
- **Layer Shelf tree** (`LayersPanel`, `layerTree.ts`): a nested tree, top of the stack first, rendered by both the right panel and the compact bottom sheet. Toolbar: **Multi** (touch multi-select; Shift / Cmd-click also works), **Group**, **Ungroup**, **Duplicate**, plus **Add Shape** in the header. A strip under it (one row selected) offers **Move Up, Move Down, Unnest, Rename, Delete**, the accessible alternative to dragging.
  - Group row: chevron + folder cell (44 px, toggles collapse, never writes undo), name, child-count badge (`.tabular-nums`), Mirror X badge, Eye, Lock.
  - Part row: shape-icon thumbnail with a colour dot, name, Cut Out and Mirror X badges, Eye, Lock. Each level indents 14 px, capped at four.
  - **Drag:** the leading cell is the handle (`touch-action: none`, 6 px threshold). Drop on the top or bottom edge of a row draws a 3 px accent drop line (reorder / re-parent); drop on the middle of a folder rings it (`dropInto`) and nests. Cycles are refused by `canReparent`, so no hint shows. A drop is one undo step; Escape cancels.
  - **Rename:** double-tap a name, or Rename in the strip. Enter or blur commits, Escape cancels.
  - **Long-press (500 ms, touch / Pencil) or right-click** a row opens the Context Pill, which respects inherited locks (`isEffectivelyLocked`).
- **Precision section** (`PrecisionSection`): collapsed by default, for a picked part or folder. Position X / Y / Z (mm), Rotation (°), Scale (×, clamped 0.15–5). Fields are 44 px, `.tabular-nums`; Enter or blur commits one undo step; read-only when locked.
- **Keyboard Shortcuts** (`ShortcutsModal`): `?` toggles it, and Settings has a **Keyboard Shortcuts** row. It is the modal recipe (dialog, Tab trap, Escape and backdrop dismiss, focus restore, 44 px close). Global keys are ignored while any modal is open or a text field has focus: ⌘/Ctrl + Z, Shift + Z, D, G, Shift + G; Delete; Escape; arrows 1 mm, Shift + arrows 5 mm; 1 / 2 / 3; O ("Orthographic view" / "Perspective view" toast); S or G ("Snapping on / off" toast); `[` `]`; `?`.

### Print Check, Export & Import (Milestone 6)

Plain-English words only: **Fits build plate · Solid & sealed · Wall thickness · Floating pieces · Melt · Cut Out · Flatten Base · View on Desk (AR)**. Never mesh, manifold, boolean or BVH in the interface.

- **One worker.** The studio's `StudioController` owns the app's single geometry worker. Print Check, Export and file import reach it through `studioBus` (`runPrintCheck`, `runExport`, `importStlBuffer`, `getScheduler`); nothing else creates a worker. Imported meshes are registered with it by `assetId` (`syncAssetsToWorker`) before any build, check or export is posted.
- **`PrintCheckPopover`** (`PrintCheckPopover.tsx`): the modal recipe, anchored under the top-bar button (centred sheet under 700 px, opened from Settings there). Its backdrop is transparent when anchored so the 3D highlights stay readable, and the glass sits on a half-opaque tint because it floats over the Inspector. Runs the check on open and again after every change (a quiet "Checking model…" while it works). Four rows (icon, title, `.tabular-nums` figures, one sentence), then **Quick fixes**: **Scale to Fit** (uses the worker-measured size, so it is instant; a one-line note, "Sculpting and paint stay in place when scaling.", appears when the document has sculpt or paint), **Melt Floating Pieces** (enabled only while something floats) and a **Flatten Base** switch. Every fix is one undo step with a toast. Then **Show Highlights in 3D** (on by default) and a collapsed **Advanced** section for the build plate X / Y / Z in mm.
- **`ExportModal`**: the modal recipe. Header with the project name, a **Flatten Base** switch and the last Print Check result (tap to open it). Rows for **3D Print (STL)**, **Colour 3D Print (3MF)**, **3D Model (GLB)** and **View on Desk (AR)**, each at the crisp 0.5 mm resolution, showing "Preparing…" and then a toast; closing the sheet cancels a running export. **Project & Import** below: **Save .claypen.json** and **Import .stl or .claypen.json** (a hidden `<input type="file">`; the sheet closes on success and stays open on a friendly error).
- **AR Quick Look pattern.** Tapping **Prepare AR** captures the preview *first and synchronously* (`capturePreviewPng`: render, then copy to a 2D canvas in the same task, so a cleared WebGL buffer is never read), then exports a USDZ in millimetres-to-metres true size. The row becomes a real `<a rel="ar" download="<name>.usdz" href="blob:…"><img src="data:image/png…" alt="Preview of <name> for AR"></a>`, so one tap in iPad Safari opens Quick Look. The blob URL is revoked on close, on any edit, and when AR is prepared again.
- **`DropOverlay`**: window-level `dragenter / dragover / dragleave / drop` with an enter / leave depth counter so crossing child elements never flickers. A calm strong-glass card on `--backdrop-scrim` ("Drop to import STL or ClayPen project") shows only while files are over the window; it never intercepts the drop (`pointer-events: none`).
- **Import.** An STL becomes a new selected part named after the file, grounded on Y = 0; a model over 100 mm is shrunk to 80 mm ("Imported <name> (scaled to fit)"). Identical bytes are stored once (content-hash `assetId`); the document holds only the id.
- **`.claypen.json`.** `{ format: 'claypen', schemaVersion: 1, savedAt, document, assets }`; `assets` bundles only the meshes the document references, as base64, so the document block stays tiny.

### Offline, My Toys & Quick-Start (Milestone 7)

Plain-English words only: **My Toys · Start a New Toy · Open · Rename · Duplicate · Delete · Quick-Start**. Never record, schema, database or sync in the interface.

- **Storage.** One IndexedDB database, `claypen-db` (version 2), opened once by `storage/db.ts` for everyone. Three stores: `claypen-assets` (imported meshes, untouched by the v2 upgrade), `claypen-projects` (saved toys) and `claypen-meta` (the id of the open toy). With no IndexedDB (Vitest, Safari Private Browsing, a blocked database) every call falls back to memory and the studio keeps working for the session. A saved toy is `{ id, title, createdAt, updatedAt, schemaVersion, thumbnailDataUrl, document, assetIds }`: the document is lightweight, meshes stay in the `AssetStore` and are referenced by `assetIds`. Every read goes through `migrateDocument` (`core/document/migrate.ts`), which also opens older or hand-edited `.claypen.json` files.
- **Autosave** (`storage/autosave.ts`). Subscribes to the document store, debounces **900 ms** (never postponed past 5 s), and writes the committed document (never a half-finished drag). Each save captures a **320 px** thumbnail through `studioBus.capturePreviewPng`, which renders and copies in the same task, so a cleared WebGL buffer is never read; when no live 3D canvas exists the old thumbnail is kept. Pending work flushes at once on `visibilitychange` (hidden), on `pagehide`, and before the gallery switches toys.
- **Startup.** `main.tsx` waits (at most 1.8 s) for `initGallery()` before the first render, so a returning child never sees a flash of the starting clay. It reopens the last toy, else the most recent one; on a first run it saves the starting toy under a real id. A fresh toy gets a thumbnail about 1 s and 3 s after it appears, once the clay has meshed.
- **`GalleryModal`**: the modal recipe (strong glass, `aria-modal`, Tab trap via `useDialogA11y`, Escape and backdrop close, focus returns to My Toys). Header: **My Toys**, "Saved on this device · no account needed", **Open File** (`.claypen.json` / `.stl`), close. **Start a New Toy**: five 140 px starter cards with a tinted glyph tile, name and one line. **Your Toys**: a grid of every saved toy, newest edit first, each with its thumbnail (a calm clay-plate drawing when blank), an **Open** pill on the toy that is open, name, short date, and three 52 px actions. **Rename** swaps the title for a 44 px field on the card (Enter or blur saves, Escape cancels and does not close the sheet, empty keeps the old name). **Delete** needs a second tap: the actions become "Delete?" over **Delete** (coral signal colour) and **Keep**; there is never a browser `confirm()`. Deleting the open toy opens the next saved one, or a fresh Blank Studio. Opening a `.claypen.json` saves it as its own toy.
- **Starter Presets** (`core/presets/starterPresets.ts`): Cute Bear, Rocket Ship, Friendly Monster, Desk Charm (a heart with a Cut Out loop hole) and Blank Studio. They are ordinary editable parts (ellipsoid blobs, limbs, mirrored pairs, paired eyes and a carved smile placed on the real front surface), grounded with Flatten Base on, and a unit test proves the four toys mesh sealed, in one piece, inside the 100 mm plate.
- **Inline title.** The top-bar name is a 44 px button; tapping it swaps in a 44 px field (16 px type so iOS never zooms in). Enter or blur renames the open toy (one undo step, gallery and autosave update at once); Escape or an empty name keeps the old one. Under 700 px the field shrinks to the space beside the **2D | 3D** switch.
- **`OnboardingModal`**: three skippable steps with a drawing each, progress dots, **Skip** always on screen, **Back** from step 2, and **Next** that becomes **Start Sculpting**. Opens by itself when `claypen.onboardingSeen` is absent and from Settings → **Quick-Start Guide** at any time; finishing, skipping, Escape or the backdrop all remember it was seen.
- **Settings** gains **Quick-Start Guide**, **My Toys (Gallery)** (Slide Over only, where the top bar hides My Toys) and a quiet footnote: a dot and one line that read "Getting ready to work offline…" then "Ready to work offline · your toys stay on this device" (sage dot), or the "installed app" wording when no service worker is running.
- **Offline PWA** (`public/sw.js`, registered by `main.tsx` only in production builds). Every URL is relative to the worker or its scope, so it behaves the same at `/` and at `/claypen/`. Install pre-caches the shell (`./`, `./index.html`, the manifest, the three icons), then crawls the built bundle for `assets/…` files so the hashed scripts, styles and the geometry worker are cached on the very first visit; activate removes older `claypen-*` caches and claims open pages. Fetch handles only same-origin GETs: navigations are **network first** with the cached `./index.html` offline; `/assets/`, icons and the manifest are **cache first** and refreshed in the background.
- **Test hygiene.** Suites that are not about the first visit call `skipOnboarding(page)` (`e2e/helpers.ts`), which sets `claypen.onboardingSeen`; `m7-gallery-offline.spec.ts` runs with virgin storage on purpose.

### Nomad-style sculpting, labelled tools and a still Reshape (Milestone 8)

Plain-English words only: **Slice · Trim · Split · Flip Side · Pipe · Bake for Sculpting · Remesh · Crease · Reshape**. Never CSG, SDF, boolean, manifold or BVH in the interface.

- **Real-time direct mesh engine.** Every part is its own editable mesh (`src/core/mesh/`, pure) shown by `MeshSceneManager`; brushes push vertices directly, so a stroke answers on the next frame with no re-meshing wait. The **Clay MatCap** finish (see Clay finishes) is the default look for sculpting. A freehand loop starts plump and round (depth ≈ its width), never a flat slab.
- **Slice.** `SliceQuickBar`: drag a line across the clay; **Trim** cuts away the shaded side, **Split** keeps both sides as separate clay, **Flip Side** swaps which side is shaded. One undo step either way.
- **Pipe.** `PipeQuickBar`: drag across the clay to draw a pipe; its glowing dots are handles. **Bake for Sculpting** turns the pipe into clay you can sculpt.
- **Remesh.** Rail tool (**Remesh**) with an Inspector section: it rebuilds the chosen parts into one evenly-meshed piece (a voxel rebuild in `core/print/voxelRemesh.ts`), one undo step.
- **Labelled tools.** The rail names every tool inside its button: 2D **Select · Draw · Shapes · Reshape · Limb · Eyes · Smile**; 3D **Select · Move · Pull · Push · Smooth · Grab · Crease · Paint · Slice · Pipe · Remesh**. Button **58 × 56**, flex column, 24 px icon, **10 px / 600** label (`aria-hidden`; the button keeps its full `aria-label`, e.g. "Pull Clay"). The hover tooltip is gone: nobody on iPad relies on hover. The rail is about **72 px** wide, so quick bars start **84 px** from the pane edge when the rail is inside that pane (`data-rail-in-pane`).
- **Zero horizontal scroll.** Nothing in the chrome ever scrolls sideways, at any size (iPad landscape 1194, portrait 834, Split View 768 and 597, Slide Over 375). The rail is `overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain` and nothing is positioned outside it (an outside tooltip is what used to turn `overflow-y: auto` into a sideways scroller). Quick bars and the camera pills use `flex-wrap: wrap`, `max-width` against the pane and `overflow: hidden` instead of `overflow-x: auto`; the top bar is `overflow: hidden; max-width: 100%`, and **My Toys** drops to icon-only (still `aria-label="My Toys"`) under 960 px. Centre floating bars with auto margins, never `left: 50%` + translate, which halves their shrink-to-fit width. `e2e/m8-ergonomics.spec.ts` asserts `scrollWidth <= clientWidth` on all of them at four sizes.
- **Reshape never pans.** In 2D Reshape, dragging empty canvas does nothing: no one-finger pan, no wheel/trackpad pan, and a two-finger pinch only zooms (its centre is pinned). A tap that lands within 44 px of a point keeps the selection so a near-miss never loses the handles; a tap well clear deselects. Reshape points draw at **7 px minimum** radius (touch reach ≥ 22 px). Select and the creation tools pan as before.

### Add a layer row

The shipped row lives in `LayersPanel`. Rules any new row type must follow:

- Height 44 — rows are pressable, so they take the floor, not 40. Label sits on a `--text-sm` line; the name is the main target.
- Icon 18–20 px, `--text-secondary`; label `--text-sm` at `--text-primary`.
- Selected: `--accent-soft` fill, `--accent` border — the same active language as rail tools.
- Rounded with `--radius-sm` on the fill only, since rows are dense.
- Separators: `1px solid var(--hairline)` between rows, none after the last.
- Hover: `--surface-control-hover`, behind `@media (hover: hover)`. Never a colour change on hover for text.

### Add a new floating surface

Use the glass recipe verbatim, `--radius-lg`, `--safe-* + --space-16` from the nearest edges, and pick a `z-index` that respects the table in [§10](#10-composition). If it floats over a pane, register it with the clearance measurement (today: add a `data-*` hook and a branch in `measureObstruction.ts`).

### Add a modal

`--backdrop-scrim` full-screen backdrop, `--surface-glass-strong`, `--radius-lg`, `--shadow-modal`, max-width 380, `--space-20` padding, focus-trapped, `aria-modal`, Escape closes, backdrop click closes, focus returns to the opener. Copy `SettingsModal.tsx`; it is the reference implementation.

---

## 13. Known gaps

Honest list of what is missing or inconsistent today. Everything planned for Milestones 1–7 has shipped; what remains is polish and known limits.

**Shipped in Milestone 3 (no longer gaps)**
- The 2D pane is a real canvas renderer (`src/viewport2d/`): dot grid, 100 mm plate, symmetry axis, live parts with Cut Out hatching and Mirror twins, aligned handles, Front | Side views, Apple Pencil and multi-touch gestures.
- The Inspector is real: Shape picker, colour swatches, Melt / Roundness / Thickness, per-kind controls, Side profile, Precision, and the Layers list. Sliders use `--slider-*` through `ClaySlider` (44 px target, value pill = exact entry).
- The 3D pane renders the live document (true per-part colours, four finishes, Cut Out ghost wireframe, long-press Context Pill).

**Shipped in Milestone 4 (no longer gaps)**
- Pull, Push, Smooth, Grab, Groove and Paint are live on the 3D canvas, with the brush Inspector sections, hover ring, Sculpt Quick Bar, HSB / Hex picker and the shared "Pencil draws, fingers navigate" setting above.

**Shipped in Milestone 5 (no longer gaps)**
- The Transform tool, gizmo, snapping, camera pills with Orthographic, the nested Layer Shelf with drag / Multi / Group, the Precision section for parts and folders, and the `?` Shortcuts list.

**Shipped in Milestone 6 (no longer gaps)**
- Print Check with four checks, three one-tap fixes and 3D highlights; STL, 3MF, GLB and USDZ export with AR Quick Look; STL import by picker or drop; `.claypen.json` save and open with bundled meshes; the content-addressed `AssetStore` (IndexedDB, memory-only fallback).

**Shipped in Milestone 7 (no longer gaps)**
- **Local persistence.** Every toy autosaves to IndexedDB (debounced 900 ms, flushed on `pagehide`, `visibilitychange` and toy switches) with a 320 px thumbnail, and the last toy reopens on launch. The first toy is saved under a real id from the first second.
- **My Toys** (`GalleryModal`) with thumbnails, the **Open** pill, inline **Rename**, **Duplicate**, a two-step **Delete**, **Open File**, and the five **Starter Presets**. The top-bar **My Toys** button is live (the last disabled placeholder is gone), reachable from Settings under 700 px.
- **Inline project title** (44 px, Enter / blur commits, Escape cancels, empty restores).
- **Versioned documents.** `migrateDocument` forward-migrates every saved toy and every `.claypen.json` (schema 1 today; unknown or missing fields are repaired, a newer schema is refused politely).
- **Quick-Start guide** (`OnboardingModal`): three skippable steps, first-visit only, reopenable from Settings.
- **Offline PWA.** `public/sw.js` caches the shell and the built bundle (relative URLs, so `/` and `/claypen/` both work); Settings shows a quiet offline note.
- **Gap 4, the app icon, is resolved.** A clay-lump `icon-192.png`, `icon-512.png` and `apple-touch-icon.png` ship in `public/` and are pre-cached.
- **Gap 7, type roles above 17 px, is half resolved.** `--text-lg` now titles Quick-Start steps; only `--text-xl` is unused.

**Known limits from Milestone 6**
- **Melt Floating Pieces measures on the main thread** with the box stand-in for imported models (the worker holds the real mesh). Scale to Fit is unaffected: it uses the worker's measurement.
- **An imported STL lands at X = 0, Z = 0**, so it overlaps existing clay until moved; it is selected so Transform can place it straight away.
- **Reopening a project replaces the document and clears undo**; there is no merge. (Since Milestone 7 the toy you left is kept in My Toys, so nothing is lost.)

**Known limits from Milestone 7**
- **Thumbnails need a visible 3D pane.** A thumbnail is captured from the live 3D canvas; while only the 2D pane is showing, a save keeps the previous picture, and a brand-new toy shows its plate drawing until the 3D pane has been on screen once.
- **Imported meshes are not pruned.** Deleting a toy leaves its meshes in the content-addressed `AssetStore` (another toy may use them); there is no "free up space" control yet.
- **A mesh missing from this device falls back to its box.** A toy that uses an imported model whose mesh was never saved here (an old file without bundled meshes) shows the model's bounding box until the mesh is imported again.
- **First visit is online.** The service worker caches everything on the first load, so offline works from the second launch (or as soon as Settings says "Ready to work offline").
- **Two tabs, one toy.** Two windows editing the same toy overwrite each other on save; the last write wins. There is no cross-tab merge.

**Open polish items (none blocks a milestone)**
1. **Layer Shelf drag has no edge auto-scroll.** Long shelves scroll by hand while dragging; Move Up / Move Down cover the gap.
2. **Precision shows a folder child's numbers inside its folder**, not in world space, with a hint saying so.
3. **Star and other sharp-tipped shapes can mesh a little rough** at 0.7 mm voxels (Surface Nets on sub-voxel tips). It is most visible under Glossy Toy. Starter presets avoid sharp tips on purpose.

**Tokens that are still weak or missing**
5. **The switch thumb is the last unthemed shadow.** `0 1px 3px rgba(0,0,0,0.25)` in `SettingsModal` is identical in both themes and almost certainly too heavy on the light ground. Everything else now reads `--shadow-control`.
6. **Letter-spacing.** Only one use (0.06em eyebrow), so a token is arguable — but adding a second uppercase label will copy the literal.
7. **`--text-xl` has no consumer.** Use it for a future hero, or delete it.
8. **Layout constants are not tokens.** 220 px minimum pane, 700 px breakpoint, 268 px panel, 48 px tool, 52 px bar, 1120 px bar max, `0.065` magnet zone, `0.018` lock, `0.22/0.65` sheet thresholds, 800 px gallery width, 140 px starter card. They are correct and tested where they live, but a second surface that needs "panel width" will hardcode 268 again.

**Inconsistencies to resolve**
9. **`--accent-text` on `--accent` is ~4.2:1 in dark.** White on `#D2703F` fails 4.5:1 for normal-size text; white on the light accent `#B85B2B` is ~4.6:1 and only just passes. Still no filled accent button ships (Quick-Start **Next** is a soft-fill button with primary text), so nothing is wrong today; the first filled one must either use 600 weight at ≥ 17 px, darken the fill, or use dark text.
10. **Two icons hardcode `fill="var(--bg-app)"`** to knock out their knobs. Anywhere other than `--bg-app` — inside glass, over a pane — the knobs show as opaque blobs. Redraw them as strokes, or mask with the parent's actual background.
11. **Chrome registration for clear-area centring is hardcoded.** `measureObstruction.ts` knows three selectors by name. Every floating surface needs its own branch; a registry would remove that.
12. **No keyboard-inset handling.** `--safe-*` covers the home indicator but not the on-screen keyboard. The top-bar title field sits at the top, so it is safe, but an inline rename on a card near the bottom of a long My Toys list can end up under the keyboard until iOS scrolls it into view. Needs `visualViewport` handling.
13. **Grid step is hardcoded at 24** in the 2D renderer, and grid dots do not scale with zoom. A real renderer will need a step that adapts; there is no token for it today.
14. **Bottom sheet snap fractions are component constants** (`0/0.46/0.84`). A Layer Shelf with a taller header, or a brush settings sheet, will silently inherit these and sit at the wrong height.
