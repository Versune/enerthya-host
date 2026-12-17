---
name: Enerthya Host Panel
description: The machine's own front door — a soft lavender canvas, white cards, hairline borders and one indigo accent.
colors:
  canvas: "#f4f5fa"
  paper: "#ffffff"
  paper-2: "#f7f8fc"
  paper-3: "#eef0f8"
  ink: "#16171f"
  ink-80: "#3a3d4b"
  ink-60: "#6b6f7f"
  ink-45: "#83879a"
  rule: "#e8eaf3"
  rule-strong: "#cfd4e3"
  accent: "#6c5ce7"
  accent-strong: "#5a49d6"
  accent-ink: "#4c3fc0"
  accent-soft: "#efedfe"
  ok: "#12a179"
  danger: "#d1463d"
  dark-canvas: "#0e0f15"
  dark-paper: "#171922"
  dark-paper-2: "#1c1f29"
  dark-ink: "#eef0f7"
  dark-rule: "#2a2e3b"
typography:
  display:
    fontFamily: "Archivo, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "clamp(2.125rem, 1.5rem + 2.6vw, 3.375rem)"
    fontWeight: 600
    lineHeight: 1.06
    letterSpacing: "-0.03em"
  lead:
    fontFamily: "Archivo, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.6
  body:
    fontFamily: "Archivo, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Archivo, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    letterSpacing: "0.08em"
  mono:
    fontFamily: "IBM Plex Mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "0.8125rem"
    lineHeight: 1.6
rounded:
  control: "10px"
  card: "14px"
  panel: "18px"
  pill: "999px"
spacing:
  s-1: "4px"
  s-2: "8px"
  s-3: "12px"
  s-4: "16px"
  s-5: "20px"
  s-6: "24px"
  s-8: "32px"
  s-10: "40px"
  s-12: "48px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    padding: "0.6rem 1.1rem"
    height: "2.625rem"
    typography: "Archivo 500 0.9375rem/1"
  button-quiet:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink-80}"
    border: "1px solid {colors.rule}"
    rounded: "{rounded.control}"
    height: "2.25rem"
  field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    border: "1px solid {colors.rule-strong}"
    rounded: "{rounded.control}"
    padding: "0.65rem 0.8rem"
    typography: "Archivo 400 1rem/1.4"
  card:
    backgroundColor: "{colors.paper}"
    border: "1px solid {colors.rule}"
    rounded: "{rounded.card}"
    padding: "20px"
    shadow: "0 1px 2px rgb(22 23 35 / 4%)"
  nav-active:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.control}"
    typography: "Archivo 600 0.9375rem/1.35"
---

# Design System: Enerthya Host Panel

## Overview

**Creative North Star: "The Machine's Front Door", built clean.**

The panel is still the front door of the machine it runs on — it reports what the process actually
did, and never dresses a failure up as a product state. What changed in revision 2 is the surface
language: the sheet of paper became a soft lavender workspace, the ledger became cards, and one
indigo accent now says "this is the action" and "this is where you are".

The default is **dark**. A near-black canvas (#0c0b10) carries surfaces at #171922 / #1c1f29 with
a 1px hairline and a wide, low shadow; the sidebar sits on #161222 with pill-shaped nav items; the
topbar is the only glass surface in the product: translucent canvas, blurred over the scrolling
surface. Light is the same system on a lavender-tinted canvas (#f4f5fa) with white cards. Type
is Archivo throughout — mono survives only where the text is machine data (logs, terminal, SSH
addresses, key fingerprints).

**Key Characteristics:**
- Dark canvas, dark surfaces, near-white ink (#eef0f7); light is the same system inverted.
- One accent: indigo #6c5ce7 fills the primary button and focus ring; its tint #efedfe marks the
  current nav item and nothing else.
- Depth is a hairline plus a shadow: cards `--shadow-1`, floating layers `--shadow-3`. No gradients.
- Groups are cards at 14px; rows inside a card are quiet and hover to paper-2.
- Honest state: a refusal keeps the engine's wording, a status is a receipt, and nothing is claimed
  beyond what the process did.

## Colors

### Surfaces
- **Canvas** (#f4f5fa): the page behind everything.
- **Paper** (#ffffff): cards, sidebar, topbar frost, menus, fields.
- **Paper 2** (#f7f8fc): hover on a row, the inset tile inside a card, the footer strip.
- **Paper 3** (#eef0f8): pressed states and neutral fills (progress track).

### Ink
- **Ink** (#16171f): headings, primary text, the active row label.
- **Ink 80** (#3a3d4b): body copy, quiet button labels.
- **Ink 60** (#6b6f7f): secondary copy, metadata, labels — 5.2:1 on paper.
- **Ink 45** (#83879a): placeholders, disabled glyphs, dividers' companions. Never body copy.

### Accent
- **Indigo** (#6c5ce7): primary button, focus ring, active nav icon, chart line.
- **Indigo strong** (#5a49d6): hover on the primary button.
- **Indigo ink** (#4c3fc0): text on the tint — active nav label, inline links.
- **Indigo soft** (#efedfe): the only wash a surface takes, for "current".

### Semantic
- **Ok** (#12a179): a verified runtime, a passing health check, a reached step. It fills a dot or a
  border; as text use `--verified-text` (#0b7c5c, 5.2:1), because #12a179 is 3.3:1 on paper.
- **Danger** (#d1463d): a failed deployment, a destructive control, an invalid field.
- **Warn** (#b9822a): declared for quota/backup warnings; the shipped screens do not use it yet.

### Dark scheme
Dark is the working scene: canvas #0c0b10, surfaces #171922 / #1c1f29, ink #eef0f7, and the
accent brightens to #8b7bf5 so it still reads; text on it is `--on-accent`, near-black there
because white is 3.4:1. Same token names, same relationships: a component never special-cases a
scheme. The light scheme is the original lavender canvas with white cards (#f4f5fa / #ffffff);
a stored light choice is applied before first paint.

### Named Rules
**The One Accent Rule.** Indigo marks the action and the current location. It is never a heading, a
background block, a decorative border or a second brand colour.

**The Tint Is Location Rule.** `--accent-soft` may only say "you are here" — the active nav pill, the
selected row. A whole section never takes the tint.

**Nothing Below Ink 60 Rule.** Text never ships lighter than `--ink-60` (5.2:1 on paper). `--ink-45`
is for placeholders and glyphs; `--rule` is decorative structure, never a control boundary.

## Typography

**Display and body:** Archivo (variable 100–900, self-hosted; fallback Helvetica Neue, Arial).
**Machine data:** IBM Plex Mono, 400/500, self-hosted; fallback ui-monospace, Menlo, Consolas.

### Hierarchy
- **Display** (600, `clamp(2.125rem, 1.5rem + 2.6vw, 3.375rem)`, 1.06, -0.03em): auth titles.
- **Page title** (600, `clamp(1.5rem, 1.15rem + 1vw, 1.9375rem)`, -0.025em): every panel header.
- **Lead** (400, 1.0625rem, 1.6, ink-60, max 62ch): the one sentence under a page title.
- **Body** (400, 1rem, 1.6).
- **Small** (400, 0.875rem): row metadata, hints.
- **Label** (500, 0.75rem, 0.08em, ink-60): an eyebrow or a field label. Sentence case, not shouting.
- **Mono** (400, 0.8125rem): logs, terminal, addresses, fingerprints, key hints.

### Named Rules
**The Eyebrow Rule.** A page label sits above the title as a small muted line, never floating to the
right of it.

**The Mono Is Machine Data Rule.** IBM Plex Mono appears only where the value is machine output.
Button labels, nav items, headings, hints and metadata use Archivo, at the weight the hierarchy asks
for — never mono as decoration.

## Layout

The shell is a two-column grid: a **16.5rem** white rail (`--rail`) and the remaining width, with the
canvas behind both. The rail is sticky, full height, closed by a 1px hairline; brand at the top,
nav in the middle, a small tinted "self-hosted" note at the bottom.

The **topbar** is sticky at 4.25rem (`--header-h`), frosted paper (78%, blur 18px) closed by a 1px
rule, with no shadow; the active organization on the left, ⌘K / theme / avatar on the right.

The **page** is centered at 78rem (`--shell`) with a fluid gutter `clamp(1.25rem, 3.2vw, 2.75rem)` and
`clamp(1.75rem, 3vw, 2.75rem)` of top padding. Content is a column of cards: a header card (or a bare
header), then sections.

Cards hold their own padding (20px). Lists inside a card are `padding: 4px` with rows at 12px, so the
row hover radius nests inside the card radius.

Below 860px the grid collapses to one column: the rail becomes a horizontal strip under the brand,
nav becomes a three-column grid, the "self-hosted" note and the ⌘K hint hide. The auth split collapses at
1080px.

### Named Rules
**The Rail, Not a Panel Rule.** The sidebar is a white column with a hairline, never a floating card
with its own shadow.

**The 78rem Page Rule.** Content is centered at 78rem and left-aligned inside it. Nothing is centered
per-section; the page is one axis.

## Elevation & Depth

Depth is structural: a 1px hairline plus a wide, low-opacity shadow. No gradients, no inner glow, no
blur on a card. The topbar is the single glass surface.

### Shadow Vocabulary
- **Card** — `0 1px 2px rgb(22 23 35 / 4%)` on every white surface at rest.
- **Raised** — `0 2px 6px rgb(22 23 35 / 4%), 0 1px 2px rgb(22 23 35 / 4%)` for buttons and fields.
- **Floating** — `0 18px 40px -22px rgb(22 23 35 / 28%), 0 2px 8px rgb(22 23 35 / 4%)` for the
  palette, menus and the account dropdown.
- **Accent** — `0 10px 24px -12px rgb(108 92 231 / 55%)`, only under a primary button on hover.

### Named Rules
**The Hairline Plus Shadow Rule.** A raised surface carries both: the rule draws the edge, the shadow
says how high it sits.

**The One Glass Rule.** Glass belongs to the topbar. Cards, menus and dialogs are opaque.

## Shapes

Radii are 10px for controls and rows (`--r-1`), 14px for cards (`--r-2`), 18px for the largest
surfaces (`--r-3`), and `--r-pill` for chips and the avatar. Hairlines are 1px; 2px appears only in a
focus ring.

### Named Rules
**The 10/14/18 Rule.** Corners are 10, 14 or 18px, plus the pill. Never square, never arbitrary.

**The Boxed Field Rule.** A field is a white box: 1px `--rule-strong`, 10px radius, raised shadow.
Hover tints the border toward the accent; focus is an accent border plus a 4px `--accent-ring` halo;
invalid is a danger border with a danger-tinted halo.

## Components

### Buttons
- **Primary:** indigo fill, `--on-accent` label, Archivo 500 0.9375rem, 2.625rem min-height, 10px radius.
  Hover darkens to `--accent-strong` and adds `--shadow-accent`; active drops 1px.
- **Quiet (secondary):** white fill, 1px `--rule`, ink-80 label, 2.25rem, no shadow. Hover: accent
  border, `--accent-soft` fill, `--accent-ink` label. Used for row actions and disclosures.
- **Submitting:** the label switches to the gerund (`Testing…`, `Removing…`, `Deploying…`) and the
  button disables; no spinner.
- **Destructive:** the same quiet button carries the danger colour on hover; the label does the
  telling (`Remove`, `Delete`). No solid red fill ships.

### Fields
- White box, 1px `--rule-strong`, 10px radius, raised shadow, 0.65rem/0.8rem padding, 1rem Archivo.
- Label above: Archivo 500 0.8125rem, ink-80, 0.4rem gap.
- Hint: Archivo 0.8125rem, ink-60; it turns `--ok` when a requirement is met.
- Error: danger text prefixed `— `, the field carries `aria-invalid`, focus moves to the first
  failing field, and the failure is announced in the layout's polite live region.

### Cards
- White, 1px `--rule`, 14px radius, `--shadow-1`, 20px padding.
- A card header is a title at 0.9375rem/600 with an optional meta on the right; no rule under it
  unless the card is a list.
- Lists inside a card: `padding: 4px` on the container, rows at 12px with a hover fill; the row
  radius is 10px, the card radius 14px, so the hover never pokes the corner.

### Navigation
- Rail items: 0.9375rem, ink-60, 10px radius, 0.55rem/0.7rem padding, 16px line icon at ink-45.
- Hover: paper-2 fill, ink-80 label. Current: `--accent-soft` fill, `--accent-ink` label at 600, the
  icon at `--accent`.
- The rail's group label ("WORKSPACE") is 0.6875rem/500, ink-60, 0.09em, uppercase.

### Topbar
- `.topbar` at 4.25rem: 78% paper, 18px blur, 1px rule below, no shadow and no sheen. Plain paper
  when the browser has no `backdrop-filter` or the visitor asks for reduced transparency.
- Left: the active organization at 0.875rem/600.
- Right: ⌘K hint (mono 0.6875rem, white chip), theme toggle (2.25rem square, paper, 10px radius),
  avatar (2.25rem circle, `--accent-soft`, `--accent-ink`, initials at 0.6875rem/700).

### Status dot
- A 7px dot plus the state in words: green serving, red failed (the label turns red too), accent
  while working, a hollow ring while queued, ink otherwise. The same component on every screen.
- A backup chip reads `verified`, in green, only when its restore check passed; a backup that merely
  finished says `succeeded` in neutral ink.

### Receipt / status
- A receipt is a tinted inset: paper-2 fill, 12px radius, one line set, no side stripe.
- The first line is ink at 600; the body is ink-80; inline code is mono at `--accent-ink`.
- A refusal keeps the engine's wording verbatim and names the remedy when the panel knows one.

### Stat cards and charts
- A stat card is a white card: label at 0.75rem ink-60, value at 1.5rem/600 tabular, a 6px pill
  progress bar in paper-3 with an accent fill, detail at 0.75rem ink-60.
- Inside the overview's host panel the tiles fall back to paper-2 with no shadow.
- Charts draw one accent line on a `--rule` grid; the tooltip is paper, 1px rule, 10px radius,
  `--shadow-2`.

### Empty states
- An empty state is a card with a dashed `--rule-strong` inner panel at 10px, centered, one strong
  line and one sentence at 0.875rem ink-60.
- It offers the action that fills it when one exists; otherwise it says what will appear.

### Error screens
The code on a 5×7 dot-matrix display: lit dots in ink, unlit ones in `--rule`. It is the only place the
display appears, it does not move, and it takes no status colour. Below it, what happened in one
sentence, what to do, and one primary button. Inside the dashboard it keeps the navigation around it;
outside, it stands alone under the brand bar. The page a visitor of an application gets uses the same
display, names neither the panel nor the cause, and loads nothing.

### Shortcuts, menus and the palette
- Palette: `min(36rem, 92vw)`, 14px radius, `--shadow-3`, paper; input row closed by a rule; items
  hover to `--accent-soft` with `--accent-ink` text.
- Menus: 15rem, 14px radius, `--shadow-3`; items 0.875rem at 8px radius, hover accent-soft.

### Terminal
- The xterm host keeps a dark surface (`--terminal-bg`) at 14px radius inside its card; the rest of
  the panel stays on the scheme's own surface. It is the one place where the machine's own colours
  show.

## Motion

One easing, `cubic-bezier(0.22, 0.61, 0.36, 1)`. Hover and focus transitions are 140ms, a receipt
settles in 220ms with a 4px rise. Nothing loops, nothing bounces. `prefers-reduced-motion` collapses
every authored transition to 0.01ms.

## Do's and Don'ts

### Do
- **Do** let the canvas carry the content and the surfaces lift off it; both schemes use the same
  token names, so a new component never checks the scheme.
- **Do** use `--accent-soft` for location and `--accent` for the action.
- **Do** keep both schemes on the same token names; the dark block only re-points values.
- **Do** report the engine's answer verbatim, with the remedy when the panel knows one.
- **Do** reach for an existing card/list/stat component before inventing a surface.
- **Do** measure contrast: body copy at ink-80 or darker, metadata at ink-60, never `--ink-45`.

### Don't
- **Don't** add a second accent, a gradient, or glass anywhere but the topbar.
- **Don't** square a corner or invent a radius outside 10/14/18/pill.
- **Don't** nest a card inside a card, or give the sidebar a shadow.
- **Don't** use mono for labels, nav or buttons; mono is machine data only.
- **Don't** carry state by colour alone: a failed row says "failed", an invalid field carries text
  and `aria-invalid`.
- **Don't** claim an account, a deploy or a health check succeeded; the receipt says what happened.
- **Don't** add verification email, password reset, a cloud identity provider or any third-party
  request. Email is a local identifier for a local account.
