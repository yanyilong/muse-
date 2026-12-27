---
name: Muse AI Manager
description: Windows desktop workspace for Muse accounts, editable duties, and task queues.
colors:
  bg: "#0d141d"
  side: "#111b26"
  line: "#263544"
  text: "#edf4fb"
  muted: "#9eb0c1"
  accent: "#61edcc"
  on-accent: "#082b26"
  error: "#ff9d95"
  toolbar-bg: "#111b26"
  field-bg: "#0e1924"
  field-border: "#314659"
  selected-bg: "#193739"
  dialog-bg: "#15212e"
  secondary-border: "#354859"
  secondary-hover: "#263a4d"
  primary-hover: "#98f8df"
  panel: "#141f2b"
  blue: "#85bdff"
  amber: "#ffc481"
  lilac: "#c1aaff"
  primary-active: "#65cba6"
typography:
  display:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "32px"
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: "-0.02em"
  headline:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1.5
  title:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.5
  duty-title:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.5
  task-title:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.5
  body:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
  button:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "14px"
    fontWeight: 600
    lineHeight: "20px"
rounded:
  icon: "5px"
  field: "6px"
  control: "7px"
  row: "8px"
  avatar: "9px"
  mark: "10px"
  dialog: "12px"
  circle: "50%"
spacing:
  "4": "4px"
  "8": "8px"
  "10": "10px"
  "12": "12px"
  "16": "16px"
  "20": "20px"
  "22": "22px"
  "24": "24px"
  "30": "30px"
  "34": "34px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "10px 16px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-primary-active:
    backgroundColor: "{colors.primary-active}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.text}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "10px 16px"
  button-secondary-hover:
    backgroundColor: "{colors.secondary-hover}"
  icon-button:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.icon}"
    padding: "6px"
    width: "32px"
    height: "32px"
  input-field:
    backgroundColor: "{colors.field-bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.field}"
    padding: "10px 12px"
    width: "100%"
  account-selected:
    backgroundColor: "{colors.selected-bg}"
    rounded: "{rounded.row}"
  tasks-navigation:
    backgroundColor: "transparent"
    rounded: "{rounded.control}"
    padding: "10px 12px"
  tasks-navigation-selected:
    backgroundColor: "{colors.selected-bg}"
  panel-tab:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    padding: "12px 0"
  panel-tab-selected:
    textColor: "{colors.text}"
  task-row:
    backgroundColor: "{colors.bg}"
    padding: "20px 0"
  duty-row:
    backgroundColor: "{colors.bg}"
    padding: "22px 0"
  dialog:
    backgroundColor: "{colors.dialog-bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.dialog}"
    padding: "22px 24px"
    width: "470px"
  dialog-batch:
    width: "790px"
---

# Design System: Muse AI Manager

## Overview

**Creative North Star: "The Charcoal Workbench"**

Muse AI Manager is an existing Windows productivity workspace. Its visual identity is the charcoal shell, restrained mint accents, system typography, and thin SVG strokes already present in the application. The name above describes that implemented system; it does not introduce a new brand or visual world.

The shell gives persistent account selection a fixed left column and gives the active webpage or management surface the remaining space. Information stays compact and legible through tonal backgrounds, thin dividers, small labels, and familiar buttons. The task and duties surface uses the Operate mode: users scan editable account responsibilities, preview assignments, and act on queue states. That surface mode is not a global brand attribute.

**Key Characteristics:**

- Charcoal tonal surfaces with mint actions, selection, readiness, and focus.
- Segoe UI with Microsoft YaHei and sans-serif fallbacks.
- Inline SVG stroke icons with consistent rounded caps and joins.
- A full-height desktop shell with separate account, content, and dialog scrolling.
- Task and duties information presented as divider-separated rows.

This is a scan of the implemented system in `src/styles.css`, `src/styles-ai.css`, `src/index.html`, and the relevant renderer patterns. The review evidence is `.impeccable/review/desktop.png` (1440 × 960), `compact.png` (900 × 700), and `batch.png` (1440 × 960). Review images contain real account content; this document and its snippets use generic labels.

The frontmatter is normative. Names matching CSS variables retain their source names. The additional descriptive color, radius, spacing, and component keys extract literal values used by the implementation; they do not claim that those values already exist as CSS custom properties.

## Colors

The palette layers near-black charcoal surfaces and uses a light mint accent for action and state. There is no independent secondary or tertiary brand accent.

### Primary

- **Mint** (`accent`): filled primary actions, selected tab underline, text actions, availability, saved indicators, and keyboard focus.
- **Deep mint ink** (`on-accent`): text and icon strokes inside primary buttons.
- **Mint hover / pressed** (`primary-hover`, `primary-active`): the implemented primary button states.

### Neutral

- **Workspace charcoal** (`bg`): main workspace and the flat task/duties surface.
- **Sidebar charcoal** (`side`): persistent account and prompt column.
- **Toolbar charcoal** (`toolbar-bg`): the toolbar and statusbar.
- **Dialog charcoal** (`dialog-bg`): modal surface above the shell.
- **Field charcoal** (`field-bg`): input, textarea, select, and selectable configuration text surfaces.
- **Divider grey** (`line`): shell boundaries, tabs, and row separators.
- **Field / control strokes** (`field-border`, `secondary-border`): visible boundaries on editable fields and secondary actions.
- **Soft white** (`text`): primary content and titles.
- **Cool grey** (`muted`): secondary labels, context, explanations, and inactive tabs.
- **Selected green charcoal** (`selected-bg`): active account row and selected task navigation.
- **Control hover charcoal** (`secondary-hover`): secondary button hover fill.

### State

- **Soft coral** (`error`): inline errors, failure/attention text, destructive text actions, and the error status dot. Error meaning is also written in text.
- Ready, submitted, and completed task states share mint; the label distinguishes their meanings. Pending, running, and cancelled states use muted text. Availability text is mint even when the reason says an account is unavailable, so the written reason remains essential.
- The source also declares `--raised: #272c31`; the task and duties rows do not apply it as a card surface.

**The Mint State Rule.** Use mint for the existing action, selected, ready, saved, and focus roles; keep explanatory text in neutral tones.

## Typography

**Display Font:** Segoe UI, with Microsoft YaHei and sans-serif fallbacks.  
**Body Font:** the same Windows system stack.  
**Label Font:** the same stack; there is no separate mono or icon font.

Type is compact and familiar to a Windows utility. Size and weight carry hierarchy, while metadata is quieter through color. Buttons and fields inherit the body font.

### Hierarchy

- **Display:** the welcome headline. It uses the frontmatter display role and narrows to (28px) at the sidebar breakpoint. The brand wordmark uses (20px), weight (650), line-height (1.25), and letter spacing (-0.02em).
- **Headline:** task/duties page title. Its (700) weight follows the native `h2` default; compact mode changes the size to (22px).
- **Title:** modal heading. Page load-error headings use (22px).
- **Duty title / task title:** the two row-heading roles in the frontmatter.
- **Body:** shell default and tab text. Task prompts/results use (13px), with line-height (1.7) for prompts and (1.8) for results.
- **Label:** field labels, row metadata, tools, explanations, and duty descriptions. Secondary copy commonly uses line-height (1.8). Status, account notes, and helper text use (11px); the sidebar footer's secondary line uses (10px).

Account and toolbar names truncate to a single line with ellipsis. Prompts, results, assignment reasons, duty descriptions, and account identity text in duties rows wrap. Task footnotes and the duties introduction use a maximum width of (75ch). Counts, workload numbers, and welcome step numerals use tabular numbers.

**The System Type Rule.** Keep the Segoe UI, Microsoft YaHei, sans-serif stack throughout the shell and forms.

## Layout

The native window contract is at least (900 × 640), as recorded in PRODUCT.md. The existing application is a desktop shell; its styles do not define a mobile navigation collapse.

- The application fills (100vh). The outer body does not scroll. The sidebar is fixed at (292px); the workspace flexes and can shrink with `min-width: 0`.
- The toolbar is (64px) high and the statusbar is (30px) high. The remaining content area hosts the webpage, welcome/error content, or the task panel.
- The account list scrolls independently. The prompt section has a maximum height of (220px) and its own scrolling. The task panel fills the content area and scrolls vertically.
- Task panel padding is (30px 34px). Header actions have a (10px) gap and wrap when needed. The header itself wraps. Tabs have a (24px) gap, a bottom rule, and a top margin of (28px).
- Task rows use (20px) vertical padding and a single top divider. Duty rows use (22px) vertical padding, a (24px) gap, and four columns: identity `minmax(170px, 1.1fr)`, duties `minmax(130px, 1fr)`, workload `minmax(135px, 1fr)`, and actions `auto`.
- Batch choices use two columns in a (1.35fr / 1fr) proportion with a (16px) gap. Each task begins after a top divider, margin (22px), and padding (14px). Preview rows use divider-separated (14px) vertical padding.
- Standard dialogs are (470px) wide; batch dialogs are (790px) wide. All dialogs cap width at `calc(100vw - 60px)` and height at `calc(100vh - 70px)`, with vertical scrolling.

At viewport width (1150px) and below, task padding becomes (24px), the task title becomes (22px), and tools wrap. Duty rows become three columns: `minmax(170px, 1fr) minmax(130px, 1fr) auto`, with a (16px) gap. Duties move into a second row spanning the first two columns; actions occupy the third column across both rows. Batch choices stack into one column.

At viewport width (1079px) and below, the sidebar becomes (260px), toolbar gaps and control padding tighten, the welcome headline and step spacing reduce, and page context has a smaller maximum width. The (900 × 700) review image demonstrates both compact rules together.

These are viewport breakpoints. They are not container queries, and there is no breakpoint that removes the account column or converts task/duties rows into cards.

## Elevation & Depth

The shell uses tonal layering and (1px) rules. Account selection is a change of fill, tabs use an underline, and task/duties rows sit flat on the workspace. The modal and toast are the two shadow-bearing overlays.

### Shadow Vocabulary

- **Modal:** `0 20px 80px #0008`. The backdrop is `#070a0ccc`, dimming the existing shell while the native dialog is open.
- **Toast:** `0 8px 32px #0006`. Toasts sit at bottom (44px), left (24px), with a maximum width of (245px).

**The Flat Rows Rule.** Task and duties rows use the workspace background and thin top dividers. Reserve the strong shadow and dark scrim for overlays.

## Shapes

Rounded controls remain modest and consistent: primary/secondary/search/navigation controls use the control radius, fields use the field radius, account rows and toasts use the row radius, avatars use the avatar radius, the brand tile uses the mark radius, and dialogs use the dialog radius. Icon buttons use the smaller icon radius. Status dots and numbered welcome steps are circular.

Buttons and editable fields use (1px) borders. Tabs use a (2px) selected underline. Rows have no individual enclosing border or shadow. Icons are inline SVGs, defaulting to (20 × 20px), no fill, (1.7px) stroke, and rounded caps/joins; local controls reduce them to (14–17px). The existing Muse monogram stays in its dark green tile.

## Components

### Buttons

Primary actions use mint fill, deep mint ink, a transparent border, and the frontmatter primary shape/padding. Secondary actions use a transparent fill, a grey stroke, and white text. Text actions use mint without an enclosing border and underline on hover. Icon buttons use a (32 × 32px) frame; hover changes text and fill, and pressed fill is darker. Local toolbar and row variants reduce padding and type size as shown by their source patterns.

Filled buttons transition background over (150ms ease-out). Disabled buttons use opacity (0.4) and the default cursor. Keyboard focus on buttons is a mint (2px) outline with (3px) offset. Destructive confirmation uses the source's coral-filled danger variant rather than mint.

### Inputs / Fields

Fields have a visible label, inset charcoal fill, grey stroke, field radius, and frontmatter padding. The label-to-control margin is (7px). Helper text is (11px), with line-height (1.7). Textareas resize vertically: standard textareas have a minimum height of (86px) and maximum height of (200px); batch task textareas start at (90px).

Input, textarea, and select focus uses the same mint outline. The sidebar search is a compact compound control with a (16px) search icon; its input removes the individual outline while the enclosing border changes to mint on focus within. Placeholders use the literal `#a2adb3`; caret color is mint. Checkboxes use the native control with mint accent.

### Account Navigation

The sidebar account item combines a (34 × 34px) initial avatar, single-line name, single-line role/workload note, and a separate edit icon. Rows have a minimum height of (68px), (4px) bottom spacing, and the row radius. Selection uses the selected background, a greener avatar, and `aria-pressed` on the account selection button. Search can match names, notes, role, and skill tags; an empty match is explained in text.

The task navigation sits within the same sidebar and displays its open-task count. Hover and selected states use the selected green charcoal fill. It opens the task/duties surface while retaining the shell.

### Task / Duties Tabs

The two views use an actual tablist, tabs, and labelled tabpanels. Selection changes text and the mint underline. Only the selected tab is in the normal tab sequence; Left and Right arrow keys switch between the two tabs and move focus. The account filter and archive action belong to the queue view; the recommended-duty action belongs to the duties view.

### Duties Rows and Profile Editing

Each row places the editable role first, the account display name underneath, skill tags and availability in the duties column, workload and up to two task summaries in the workload column, and edit/inspect actions at the end. Long text wraps; current work summaries have a maximum height of (72px) with scrolling. Skills are plain text separated by centered dots, not colored chips.

“编辑职责” opens the existing account editor. Its expanded disclosure groups the editable duty, comma-separated skill tags, automatically appended working requirements, capacity, and task acceptance checkbox. Existing profiles are preserved when applying recommended duties to unassigned accounts. A user's role and requirements remain editable account configuration. The row layout must not imply that those labels describe built-in Muse model capabilities.

### Queue Rows and States

A task row presents a title and written state, account/role/time/mode metadata, the full prompt, execution message, optional assignment reason, optional requirements disclosure, optional confirmed result, and relevant actions. Prompt text preserves newlines and wraps; it scrolls above (150px). Confirmed result text scrolls above (220px).

The implemented labels distinguish waiting, running, prepared draft, attention, submitted pending confirmation, completed, cancelled, and failed. Retry appears for attention/failed/prepared states. Confirm completion appears for prepared/submitted/attention states. Cancel appears for waiting/attention/prepared/failed states. The row explains when later work waits for an existing draft or confirmation on the same account. The persistent footnote explains that submitted means send was clicked and that the queue executes while the software is running.

### Native Dialogs and Batch Preview

The shared native dialog has a heading, labelled close icon, body, inline alert region, and right-aligned cancel/confirm actions with a (10px) gap. On open, the first input or textarea receives focus; if neither exists, cancel receives focus. Native Escape cancellation is blocked while saving. During saving, confirm, cancel, and close are disabled. A failed save shows the inline alert and restores the controls.

Batch allocation begins with two independently editable task rows. Adding/removing rows keeps the displayed numbering consecutive. A common optional schedule and execution mode follow the rows. The default mode prepares drafts for inspection. “预览分配” produces a polite live preview with the chosen account and reason per task. Queue submission is enabled only after every task has an available assignment. Editing any task, schedule, or mode clears the preview and disables submission; an asynchronous preview is applied only if its revision and dialog are still current.

### Feedback and Motion

The statusbar uses a written message plus a small grey, mint, or coral dot. Success/information toasts use a pale green surface and dark text; errors use pale coral and dark text. The toast has a status role and wraps long messages. Normal toasts last (3500ms); error toasts last (8000ms). Inline form errors use an alert role.

The existing motion vocabulary is the short button background transition. `prefers-reduced-motion: reduce` removes CSS transitions. There is no custom entrance animation or decorative motion in this system.

## Do's and Don'ts

### Do:

- **Do** reuse the existing charcoal and mint tokens, Windows system font stack, and inline SVG icon language.
- **Do** keep the account sidebar, toolbar, statusbar, and task navigation consistent with the existing shell.
- **Do** present task and duties data in rows with clear titles, metadata, states, and local actions.
- **Do** preserve editable duties, tags, working requirements, and account profile identity when extending these forms.
- **Do** require a current successful batch preview before enabling queue submission.
- **Do** keep visible state text beside status color, and retain focus treatments and reduced-motion behavior.
- **Do** use generic account names in documentation and component examples.

### Don't:

- **Don't** introduce a new palette, display font, illustration style, or decorative visual world for this local extension.
- **Don't** depict user-defined duties as fixed Muse capabilities or immutable role badges.
- **Don't** use completion styling or completion copy to imply that a submitted task has finished.
- **Don't** hide long task content by truncating the prompt; retain wrapping and the existing bounded scrolling regions.
- **Don't** document account emails, verification links, cookies, tokens, or private task content.

