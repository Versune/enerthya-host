---
name: Enerthya Host Panel
description: The machine in wine and copper. Quiet rows, hairlines, one filled action, and failures in yellow.
colors:
  canvas: "#2b0a15"
  rail-bg: "#1d070e"
  paper: "#3d0f1e"
  paper-2: "#1d070e"
  paper-3: "#5c1429"
  hover: "#3d0f1e"
  ink: "#fdf0e9"
  ink-60: "#e3bfb4"
  ink-45: "#c99c94"
  rule: "#5a2735"
  rule-strong: "#9c6470"
  accent: "#f2a680"
  accent-strong: "#ffc3a3"
  on-accent: "#2b0a15"
  copper: "#f2a680"
  meter-track: "#7a3a49"
  ok: "#93dfbb"
  danger: "#ffd75e"
  danger-soft: "#3a2c0c"
  danger-ink: "#ecdcb0"
  light-canvas: "#faf3f4"
  light-rail-bg: "#f2e5e8"
  light-paper: "#ffffff"
  light-paper-2: "#f2e5e8"
  light-paper-3: "#e9d2d8"
  light-hover: "#f1e3e6"
  light-ink: "#2b0a15"
  light-ink-60: "#5b3540"
  light-ink-45: "#74505a"
  light-rule: "#e5d3d7"
  light-rule-strong: "#926a75"
  light-accent: "#7a1d38"
  light-accent-strong: "#5c1429"
  light-on-accent: "#fff6f1"
  light-copper: "#ad4f1f"
  light-meter-track: "#dcc0c6"
  light-ok: "#1a6b4c"
  light-danger: "#5e4700"
  light-danger-soft: "#fbebae"
  light-danger-ink: "#4a3a08"
  terminal-bg: "#1d070e"
typography:
  access-title:
    fontFamily: "Host Grotesk, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "clamp(2.25rem, 1.7rem + 2vw, 3.25rem)"
    fontWeight: 400
    letterSpacing: "-0.04em"
  page-title:
    fontFamily: "Host Grotesk, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "clamp(2rem, 1.7rem + 1.2vw, 2.5rem)"
    fontWeight: 400
    letterSpacing: "-0.04em"
  reading:
    fontFamily: "Host Grotesk, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "2.125rem"
    fontWeight: 400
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

The panel is the front door of the machine it runs on. It opens with that machine: its photograph,
then its CPU, memory and disk. Everything after it is a row you can read and act on.

Wine is the room, copper is the thing you touch, and yellow is the thing that went wrong. Dark is
the default; light is the same system on a pale rose canvas, chosen per browser and applied before
the first paint.

- **Reading comes before effect.** Images sit beside the text, never behind it.
- **Rows, not cards.** A list is separated by hairlines. A surface is for something that must stand
  apart, such as the machine band, a dialog or a log.
- **One filled button for the main action.** The rest are outlined.
- **State is a word and an icon.** Colour repeats it; it never carries it alone.
- **The engine's words stay.** A refusal keeps its wording, and nothing is claimed beyond what the
  process did.

## Colors

Every component uses the token name. Only the `data-theme` block changes values, so a component
never checks the scheme.

| Token | Dark | Light | Used for |
| --- | --- | --- | --- |
| `--canvas` | `#2b0a15` | `#faf3f4` | The page, and a field inside a dialog |
| `--rail-bg` | `#1d070e` | `#f2e5e8` | Sidebar and the mobile bar |
| `--paper` | `#3d0f1e` | `#ffffff` | Machine band, fields, dialogs, menus |
| `--paper-2` | `#1d070e` | `#f2e5e8` | Logs, commands, a note inside a dialog |
| `--paper-3` | `#5c1429` | `#e9d2d8` | "You are here": current nav item, selected result |
| `--hover` | `#3d0f1e` | `#f1e3e6` | A row under the pointer, a neutral note |
| `--ink` | `#fdf0e9` | `#2b0a15` | Titles, names, values |
| `--ink-80`, `--ink-60` | `#e3bfb4` | `#5b3540` | Body copy and metadata |
| `--ink-45` | `#c99c94` | `#74505a` | Placeholders and quiet glyphs |
| `--rule` | `#5a2735` | `#e5d3d7` | Hairlines; never the edge of a control |
| `--rule-strong` | `#9c6470` | `#926a75` | The edge of a field or an outlined button |
| `--accent` | `#f2a680` | `#7a1d38` | The filled action |
| `--accent-strong` | `#ffc3a3` | `#5c1429` | The filled action under the pointer |
| `--on-accent` | `#2b0a15` | `#fff6f1` | Text on the filled action |
| `--copper` | `#f2a680` | `#ad4f1f` | Meters, chart lines, the icon of an empty list |
| `--ok` | `#93dfbb` | `#1a6b4c` | A state that was checked |
| `--danger` | `#ffd75e` | `#5e4700` | A failure, a refusal, a destructive action |
| `--danger-soft` | `#3a2c0c` | `#fbebae` | The block behind a failure |
| `--danger-ink` | `#ecdcb0` | `#4a3a08` | Body copy inside that block |
| `--focus` | `--ink` | `--ink` | The focus ring |

### Contrast

Ratios of the token pairs, by the WCAG formula. Text needs 4.5:1; the edge of a control needs 3:1.

| Pair | Dark | Light |
| --- | --- | --- |
| `--ink` on `--canvas` | 16.3 | 16.6 |
| `--ink-60` on `--canvas` | 10.7 | 9.5 |
| `--ink-45` on `--canvas` | 7.5 | 6.3 |
| `--ink-45` on `--rail-bg` | 8.0 | 5.6 |
| `--on-accent` on `--accent` | 9.1 | 9.6 |
| `--ok` on `--canvas` | 11.7 | 5.9 |
| `--danger` on `--danger-soft` | 9.8 | 7.4 |
| `--danger-ink` on `--danger-soft` | 10.0 | 9.3 |
| `--rule-strong` on `--canvas` | 3.9 | 4.2 |
| `--rule-strong` on `--paper` | 3.5 | 4.6 |

`--rule-strong` on `--paper-3` is 2.8 in dark: do not put a field or an outlined button on
`--paper-3`.

### Rules

**Failure is never red.** The room is wine, so a red error would look like decoration. Failures are
yellow in dark and olive in light, on their own block, with a warning triangle and the word.

**Green is a receipt.** `--ok` marks something the panel checked: a running container, a verified
backup, a passing health check. It is not a button, a heading or a background.

**The filled action follows the scheme.** Copper on wine in dark, wine on rose in light.

## Typography

Both families are self-hosted, with their OFL licences beside the files.

- **Host Grotesk** (300–800) for the interface.
- **IBM Plex Mono** (400, 500) for what a machine wrote: logs, commits, image names, paths,
  addresses, fingerprints and key hints. Never for labels, navigation or buttons.

| Token | Size | Used for |
| --- | --- | --- |
| `--text-2xl` | 36–52px | Title of an access screen |
| `--text-xl` | 32–40px | Title of a page |
| `--text-lg` | 34px | A measured value |
| `--text-md` | 18px | Title of a section |
| `--text-base` | 15px | Body, row names, buttons, fields |
| `--text-sm` | 14px | Metadata, hints, table cells |
| `--text-xs` | 13px | Axes, hashes, log lines |

Titles are weight 400 and tight (`--tracking-display`, -0.04em). Emphasis is `--weight-strong` (560),
not size. Sentence case everywhere: no uppercase labels, no small label above a title. Numbers that
change or line up use tabular figures. Fields grow to 16px at 760px and below, so a phone does not
zoom into them.

## Layout

- The sidebar is 15.75rem (`--rail`), sticky and full height: brand, search, three named groups,
  then the account and the theme switch.
- The page is left-aligned with a fluid gutter of 20–40px and a 96rem maximum. There is no top bar:
  the organization and the page name are a breadcrumb over the title.
- The overview opens with the machine band: a photograph beside the readings. The band holds its
  height while the readings load, so the page below it stays in place.
- Two columns only when the second one helps to read the first, as with deployments and history.

| Width | What changes |
| --- | --- |
| 1000px | The access screen stacks: the sculpture becomes a strip above the form |
| 860px | The sidebar folds behind a **Menu** button; focus returns to it on Escape |
| 620px | Rows stack their metadata |

The overview answers to the room it has (`@container overview`), not to the window, so text at 200%
in a wide window gets the layout of a narrow one. Below 56.5rem of its own width it is one column with
the photograph over the readings; below 34rem the readings go two a line; below 15rem, one.

Nothing moves when it arrives: readings and charts keep their room while they load, when they are
empty and when they fail. Text measures are in em, not ch, and each font has a fallback drawn at its
width, so lines do not break again when the file arrives.

No screen scrolls sideways at 375px. A wide table or a log scrolls inside its own region. Long names
break; they do not push their neighbours.

## Elevation and shape

Depth comes from the wine getting lighter or darker, not from shadows. The only shadow is
`--shadow-3`, for what floats: menus, the palette, dialogs. No glass, no glow, no decorative gradient.

Two radii: `--r-1` (8px) for controls and rows, `--r-2` (14px) for surfaces. Hairlines are 1px. The
focus ring is 2px of `--focus`, 3px away from the control, or inset where the container would clip it.

## Images

Two photographs, both without text on them, both decorative and hidden from assistive technology.

- `machine.webp` only in the overview's machine band.
- `blades` (`.avif`, `.webp`) only on the access screens.

Lists, details, forms, errors and logs have no image. The symbol is a mask filled with the current
token, so it follows the theme; it keeps a system colour in forced-colors mode.

## Components

shadcn/ui (`packages/ui`) is the base. Its buttons and the hand-written `.btn` share one shape.

### Buttons
At least 44px high, 15px at 560. Filled is the main action. Outlined (`--rule-strong`) is everything
else. A destructive action is outlined and turns yellow under the pointer; its label does the telling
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
Name in `--ink`, metadata in `--ink-60`, state, then actions. The row takes `--hover` when it leads
somewhere. A failed row takes the `--danger-soft` block, so it is found without reading every state.

### State
`StatusDot` is an icon and a word, in four tones: checked, failed, working and idle. The icon does not
spin. A backup that finished but was never restored is not green.

### Readings and charts
A value at 34px, its unit, and a striped copper bar on `--meter-track`. A reading that does not exist
says so in words; it is never zero. Charts draw one copper line on hairlines, with the peak written
beside the title.

### Notes and refusals
A note is a neutral block, one step away from the surface it is on. A refusal is a `--danger-soft`
block with `role="alert"`, the engine's own wording, and the remedy when the panel knows one.

### Empty lists
What belongs here, and the action that fills it when there is one. Left-aligned under a hairline, with
no frame around it.

### Error pages
"Error 404" in text, what happened, what to do, one button. Inside the dashboard the navigation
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
- **Don't** put a card inside a card, or text over a photograph.
- **Don't** use red for a failure, or a second filled button for the same decision.
- **Don't** invent a radius, a shadow or a size outside the tokens.
- **Don't** show a disabled control for a feature that does not exist.
- **Don't** add a remote font, a remote script or a third-party request.
- **Don't** add a verification email, a password reset or a cloud identity provider. The email is a
  local identifier for a local account.
