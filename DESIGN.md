---
name: Enerthya Host Panel
description: White, black and one symbol. Thin frames, hairlines, one filled action, and failures in amber.
colors:
  canvas: "#0a0a0a"
  rail-bg: "#0f0f0f"
  paper: "#141414"
  paper-2: "#111111"
  paper-3: "#262626"
  hover: "#1a1a1a"
  ink: "#fafafa"
  ink-60: "#a8a8a8"
  ink-45: "#8f8f8f"
  rule: "#262626"
  edge: "#3d3d3d"
  rule-strong: "#707070"
  accent: "#fafafa"
  accent-strong: "#d4d4d4"
  on-accent: "#0a0a0a"
  meter-track: "#2b2b2b"
  chart-area: "#171717"
  ok: "#4fc78e"
  danger: "#f2b544"
  danger-soft: "#241a07"
  danger-ink: "#d9c9a3"
  light-canvas: "#ffffff"
  light-rail-bg: "#fafafa"
  light-paper: "#ffffff"
  light-paper-2: "#fafafa"
  light-paper-3: "#ececec"
  light-hover: "#f5f5f5"
  light-ink: "#0a0a0a"
  light-ink-60: "#525252"
  light-ink-45: "#6b6b6b"
  light-rule: "#e8e8e8"
  light-edge: "#d4d4d4"
  light-rule-strong: "#8c8c8c"
  light-accent: "#0a0a0a"
  light-accent-strong: "#383838"
  light-on-accent: "#ffffff"
  light-meter-track: "#ebebeb"
  light-chart-area: "#f4f4f4"
  light-ok: "#0b7a4b"
  light-danger: "#8a5300"
  light-danger-soft: "#fff7e0"
  light-danger-ink: "#5c4310"
  terminal-bg: "#0a0a0a"
typography:
  access-title:
    fontFamily: "Host Grotesk, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "clamp(2.25rem, 1.7rem + 2.2vw, 3.5rem)"
    fontWeight: 500
    letterSpacing: "-0.045em"
  page-title:
    fontFamily: "Host Grotesk, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "clamp(1.75rem, 1.6rem + 0.6vw, 2.125rem)"
    fontWeight: 500
    letterSpacing: "-0.045em"
  reading:
    fontFamily: "Host Grotesk, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 500
  section-title:
    fontFamily: "Host Grotesk, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 560
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Host Grotesk, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
  small:
    fontFamily: "Host Grotesk, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "0.875rem"
  mono:
    fontFamily: "IBM Plex Mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "0.8125rem"
rounded:
  r-1: "8px"
  r-2: "14px"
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
  s-16: "64px"
---

# Design System: Enerthya Host Panel

The tokens live in `apps/web/app/globals.css`. Shared pieces are in `panel.css`, the shell and the
lists in `shell.css`, and a screen with its own layout keeps a stylesheet beside it. When this file
and the code disagree, fix one of them in the same change.

## Overview

The panel is the front door of the machine it runs on. It opens with that machine: its CPU, memory
and disk. Everything after it is a row you can read and act on.

The interface is white, black and grey, and the only strong colour is the Enerthya symbol, once, on
the access screens. Green and amber are kept for states. Dark is the default; light is the same
system on white, chosen per browser and applied before the first paint.

- **Reading comes before effect.** No photograph, video or texture. Type, space and thin lines do
  the work.
- **One frame, lines inside.** A list, a set of readings or a form sits in one 1px frame and is
  divided by hairlines. A frame never holds another frame.
- **One filled button for the main action.** The rest are outlined.
- **State is a word and an icon.** Colour repeats it; it never carries it alone.
- **The engine's words stay.** A refusal keeps its wording, and nothing is claimed beyond what the
  process did.

## Colors

Every component uses the token name. Only the `data-theme` block changes values, so a component
never checks the scheme.

| Token | Dark | Light | Used for |
| --- | --- | --- | --- |
| `--canvas` | `#0a0a0a` | `#ffffff` | The page, and a field inside a dialog |
| `--rail-bg` | `#0f0f0f` | `#fafafa` | Sidebar and the mobile bar |
| `--paper` | `#141414` | `#ffffff` | Fields, dialogs, menus |
| `--paper-2` | `#111111` | `#fafafa` | Logs, commands, a note inside a dialog |
| `--paper-3` | `#262626` | `#ececec` | "You are here": current nav item, selected result, chosen range |
| `--hover` | `#1a1a1a` | `#f5f5f5` | A row under the pointer, a neutral note |
| `--ink` | `#fafafa` | `#0a0a0a` | Titles, names, values |
| `--ink-80`, `--ink-60` | `#a8a8a8` | `#525252` | Body copy and metadata |
| `--ink-45` | `#8f8f8f` | `#6b6b6b` | Placeholders and quiet glyphs |
| `--rule` | `#262626` | `#e8e8e8` | Frames and hairlines; never the edge of a field |
| `--edge` | `#3d3d3d` | `#d4d4d4` | The edge of an outlined button, whose label already says what it is |
| `--rule-strong` | `#707070` | `#8c8c8c` | The edge of a field or a checkbox, and a link's underline |
| `--accent` | `#fafafa` | `#0a0a0a` | The filled action |
| `--accent-strong` | `#d4d4d4` | `#383838` | The filled action under the pointer |
| `--on-accent` | `#0a0a0a` | `#ffffff` | Text on the filled action |
| `--meter` | `--ink` | `--ink` | Meters and chart lines |
| `--meter-track` | `#2b2b2b` | `#ebebeb` | The empty part of a meter |
| `--chart-area` | `#171717` | `#f4f4f4` | The area under a chart line |
| `--ok` | `#4fc78e` | `#0b7a4b` | A state that was checked |
| `--danger` | `#f2b544` | `#8a5300` | A failure, a refusal, a destructive action |
| `--danger-soft` | `#241a07` | `#fff7e0` | The block behind a refusal |
| `--danger-ink` | `#d9c9a3` | `#5c4310` | Body copy inside that block |
| `--focus` | `--ink` | `--ink` | The focus ring |

### Contrast

Ratios of the token pairs, by the WCAG formula. Text needs 4.5:1; the edge of a field needs 3:1.

| Pair | Dark | Light |
| --- | --- | --- |
| `--ink` on `--canvas` | 19.0 | 19.8 |
| `--ink-60` on `--canvas` | 8.3 | 7.8 |
| `--ink-45` on `--canvas` | 6.1 | 5.3 |
| `--ink-45` on `--hover` | 5.4 | 4.9 |
| `--on-accent` on `--accent` | 19.0 | 19.8 |
| `--ok` on `--hover` | 8.2 | 4.9 |
| `--danger` on `--danger-soft` | 9.4 | 5.9 |
| `--danger-ink` on `--danger-soft` | 10.5 | 8.7 |
| `--rule-strong` on `--canvas` | 4.0 | 3.4 |
| `--rule-strong` on `--paper` | 3.7 | 3.4 |

`--rule-strong` on `--paper-3` is 2.9 in light: do not put a field on `--paper-3`. `--edge` is
below 3:1 on purpose, so it may only outline something its own words already identify.

### Rules

**Failure is never red.** It is amber, with a warning triangle and the word. In a list only the state
takes the colour; a refusal takes the amber block too.

**Green is a receipt.** `--ok` marks something the panel checked: a running container, a verified
backup, a passing health check. It is not a button, a heading or a background.

**The filled action follows the scheme.** White on black in dark, black on white in light.

**The symbol keeps its colours to itself.** Its gradient is never sampled for a button, a chart or a
background.

## Typography

Both families are self-hosted, with their OFL licences beside the files.

- **Host Grotesk** (300–800) for the interface.
- **IBM Plex Mono** (400, 500) for what a machine wrote: logs, commits, image names, paths,
  addresses, fingerprints and key hints. Never for labels, navigation or buttons.

| Token | Size | Used for |
| --- | --- | --- |
| `--text-2xl` | 36–56px | Title of an access screen |
| `--text-xl` | 28–34px | Title of a page |
| `--text-lg` | 28px | A measured value |
| `--text-md` | 18px | Title of a section |
| `--text-base` | 15px | Body, row names, buttons, fields |
| `--text-sm` | 14px | Metadata, hints, table cells |
| `--text-xs` | 13px | Axes, hashes, log lines |

Titles are weight 500 and tight (`--tracking-display`, -0.045em). Emphasis is `--weight-strong` (560),
not size. Sentence case everywhere: no uppercase labels, no small label above a title. Numbers that
change or line up use tabular figures. Fields grow to 16px at 760px and below, so a phone does not
zoom into them.

## Layout

- The sidebar is 15.75rem (`--rail`), sticky and full height: brand, search, three named groups,
  then the account and the theme switch.
- The page is left-aligned with a fluid gutter of 20–40px and a 96rem maximum. There is no top bar:
  the organization and the page name are a breadcrumb over the title.
- The access screen has two columns: the form, and beside it the symbol over the facts about this
  install. The bar, the form and the foot share one left edge.
- The overview opens with the readings of the machine, in one frame with a cell for each. The frame
  holds its height while they load, so the page below it stays in place.
- Two columns only when the second one helps to read the first, as with deployments and history.

| Width | What changes |
| --- | --- |
| 1000px | The access screen stacks: the symbol opens it, small, over the title |
| 860px | The sidebar folds behind a **Menu** button; focus returns to it on Escape |
| 620px | Rows stack their metadata |

The overview answers to the room it has (`@container overview`), not to the window, so text at 200%
in a wide window gets the layout of a narrow one. Below 56.5rem of its own width it is one column;
below 34rem the readings go two a line; below 15rem, one.

Nothing moves when it arrives: readings and charts keep their room while they load, when they are
empty and when they fail. Text measures are in em, not ch, and each font has a fallback drawn at its
width, so lines do not break again when the file arrives.

No screen scrolls sideways at 375px. A wide table or a log scrolls inside its own region. Long names
break; they do not push their neighbours.

## Elevation and shape

Separation comes from a 1px line, not from shadows or fills. The only shadow is
`--shadow-3`, for what floats: menus, the palette, dialogs. No glass, no glow, no decorative gradient.

Two radii: `--r-1` (8px) for controls, `--r-2` (14px) for frames and dialogs. Hairlines are 1px. The
focus ring is 2px of `--focus`, 3px away from the control, or inset where the container would clip it.

## Images

One image: `symbol-color.webp`, the symbol in its gradient, only on the access screens. It is
decorative there, because the brand is already written in the bar.

Everywhere else the symbol is `symbol.svg`, a mask filled with `--ink`: black on white, white on
black, and a system colour in forced-colors mode. Lists, details, errors and logs have no image.

## Components

shadcn/ui (`packages/ui`) is the base. Its buttons and the hand-written `.btn` share one shape.

### Buttons
At least 44px high, 15px at 560. Filled is the main action. Outlined (`--edge`) is everything
else. A destructive action is outlined and turns amber under the pointer; its label does the telling
(`Remove`, `Delete`). While working, the label changes (`Deploying…`) and the button ignores the press: where the page stays,
with `aria-disabled` instead of `disabled`, so the focus is not lost. The result is written in a
`role="status"` that was already there.

### Fields
At least 44px high, `--rule-strong` edge, label above and hint below. The fill is `--paper`, or
`--canvas` inside a dialog so the field still reads as sunk. An invalid field carries `aria-invalid`,
a `--danger` edge and, under it, a sentence that names the field and says what to fix (`Name: Use at
least 2 characters.`), tied by `aria-describedby`. The focus goes to the first one (`useFieldErrors`).
What the API refuses stays in the form's alert.

### Navigation
The current item has the `--paper-3` fill, `--ink` text and `aria-current`. Others are `--ink-60`. On a
phone the same list opens under the bar; Escape closes it.

### Rows
Name in `--ink`, metadata in `--ink-60`, state, then actions. The list has one
frame and the rows a line between them. The row takes `--hover` when it leads somewhere. States share
a column, so the amber of a failed row is found by running down it. Inside a dialog the list loses its
frame, because the dialog is one.

### State
`StatusDot` is an icon and a word, in four tones: checked, failed, working and idle. The icon does not
spin. A backup that finished but was never restored is not green.

### Readings and charts
A value at 28px, its unit, and a solid 4px bar on `--meter-track`. A reading that does not exist
says so in words; it is never zero. Charts draw one `--meter` line over
`--chart-area`, with the peak written beside the title.

### Notes and refusals
A note is a neutral block, one step away from the surface it is on. A refusal is a `--danger-soft`
block with `role="alert"`, the engine's own wording, and the remedy when the panel knows one.

### Empty lists
What belongs here, and the action that fills it when there is one. Left-aligned, in the
frame the list would have.

### Error pages
"Error 404" in grey and the title in black, as one heading; then what happened, what to do, one button. Inside the dashboard the navigation
stays. The page that a visitor of a hosted application gets is separate: it comes from
`packages/core`, names neither the panel nor the cause, and loads nothing.

### Terminal and logs
`--terminal-bg` in both schemes for the terminal. Mono at 13px, wrapped or scrolled inside its region.

## Motion

`--d-1` (120ms) with `--ease`, on colour, border and a slight press. A dialog opens in 200ms and
closes in 120ms. Nothing loops, and nothing moves on load. `prefers-reduced-motion` removes the
transitions and the smooth scrolling.

## Do and don't

- **Do** reuse a row, a note or a section before inventing a surface.
- **Do** write the state in words, in the language the engine used.
- **Do** check both schemes at 375px and 1440px, with the keyboard, before calling a screen done.
- **Don't** put a card inside a card, a frame inside a frame, or a decorative image.
- **Don't** add a colour that is not a state.
- **Don't** use red for a failure, or a second filled button for the same decision.
- **Don't** invent a radius, a shadow or a size outside the tokens.
- **Don't** show a disabled control for a feature that does not exist.
- **Don't** add a remote font, a remote script or a third-party request.
- **Don't** add a verification email, a password reset or a cloud identity provider. The email is a
  local identifier for a local account.
