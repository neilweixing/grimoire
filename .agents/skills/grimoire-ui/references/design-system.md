# Grimoire Design System

This is the baseline for new and modified Grimoire UI. It translates the user's preference for ChatGPT-like readability and hierarchy into concrete project choices. These values are not presented as ChatGPT's measured or official specification.

Component styling lives in Tailwind utilities in the owning TSX files. `apps/grimoire-web/src/tailwind.css` contains theme tokens, browser defaults, shared scrollbars, and keyframes; it deliberately omits Tailwind Preflight to preserve native-control behavior. Some components retain smaller fonts or isolated dimensions. Apply the baselines to the component family being changed; do not claim that this reference alone updates the application, and do not broaden a focused task into an unsolicited redesign.

## 1. Color roles

Keep the existing light, warm theme. Use its CSS custom properties rather than new per-page hex values.

| Token             | Current value | Role                                               |
| ----------------- | ------------- | -------------------------------------------------- |
| `--canvas`        | `#fcfaf7`     | Main application background                        |
| `--surface`       | `#fffdf9`     | Fields, dropdowns, dialogs, and raised content     |
| `--sidebar`       | `#f3eee7`     | Sidebar and settings navigation                    |
| `--ink`           | `#3f3b36`     | Main content, titles, and important labels         |
| `--text`          | `#77716a`     | Interface labels and ordinary secondary content    |
| `--muted`         | `#8b7c6e`     | Nonessential metadata and subdued icons            |
| `--border`        | `#e7dfd5`     | Dividers and control outlines                      |
| `--accent`        | `#a65f43`     | Primary actions and enabled switches               |
| `--accent-soft`   | `#f2e5da`     | Selected rows, hover surfaces, and subtle emphasis |
| `--accent-border` | `#d8b9a6`     | Interactive hover outlines                         |

The light appearance retains the warm values above. The dark appearance is inspired by [Atom One Dark](https://github.com/atom/one-dark-syntax/blob/master/styles/colors.less): canvas `#282c34`, sidebar/code `#21252b`, raised surface `#2c313a`, body text `#abb2bf`, and accent `#61afef`. Keep semantic roles for borders, hover, code, user bubbles, errors, warnings, on-accent text, focus, and overlays. Legacy light colors keep explicit fallbacks. Do not invert the page or inject theme styles into embedded websites.

The chat main panel and browser drawer use the same `--content-background`: a subtle light gradient from `#fffdf9` to `#fcfaf7`, and `#282c34` in dark mode. Keep the dividing border. The drawer is part of the same content surface, rather than a raised field; actual embedded websites keep their own colors.

Apply the hierarchy by information role across components: names, titles, ordinary action labels, selectable options, field labels, and entered values use `text-ink`; useful descriptions, help, and confirmation consequences use `text-text`; timestamps, versions, placeholders, and auxiliary icons use `text-muted`. Keep normal text color stable between selected and unselected tabs/options, using backgrounds and indicators for selection. Preserve semantic error/warning text and primary-action contrast. Do not replace ordinary labels with legacy per-component color literals.

Use the same role on every page: a settings panel must not invent a whiter background, a different brown for its labels, or a new accent. Use surface/background contrast and spacing for hierarchy; avoid a card around every group. Shadows belong to actual floating or modal layers.

For destructive actions, reuse `.error-banner`, `.danger-menu-item`, and `.confirm-danger` with their existing semantic treatment. Preserve the compact update action's deliberately deeper terracotta (`#8f4b34`). In the light appearance, neither a normal selection nor an update indicator becomes blue or green solely to stand out. Dark mode consistently uses its blue accent. Add a new semantic status color centrally only when the UI needs a distinct meaning; include an icon or text so color is not the only cue.

Essential text must remain readable: check normal text against a 4.5:1 contrast target and non-text control boundaries/focus against 3:1 where they convey state. If a muted treatment is insufficient, use `--text` or `--ink` for that content. Do not make required labels, errors, or unknown-capability explanations tiny and pale. Disabled controls are a separate state, not the palette for supporting content.

## 2. Typography across modules

Use the shared system sans-serif stack from `tailwind.css` for interface and conversation text: `system-ui`, platform UI fonts, and local Chinese sans-serif fallbacks for macOS, Windows, and Linux. Do not download fonts at runtime or introduce per-module typefaces. Keep code in the separate system monospace stack, with local Chinese sans-serif fallbacks before generic `monospace` to avoid serif Chinese fallback on Windows. Actual glyphs may differ between operating systems; keep font sizes, weights, and role hierarchy consistent.

Compact Settings roles apply to every tab, including nested provider forms, MCP and Skill lists, and cache controls.

Sizes are CSS pixels at normal browser zoom. Use weights supported by the font; ordinary content is 400, labels/actions may be 500, and headings may be 600. Do not bold whole settings pages or selected chat text to compensate for a missing layout hierarchy.

| Role                                    | Font size / line height | Weight  | Applies to                                               |
| --------------------------------------- | ----------------------- | ------- | -------------------------------------------------------- |
| Page title                              | 24 / 32                 | 600     | Standalone page heading                                  |
| Dialog or settings title                | 20 / 28                 | 600     | Modal title, settings content title                      |
| Content section title                   | 18 / 26                 | 500–600 | A major section within a content page                    |
| Settings category heading               | 16 / 24                 | 600     | Permissions, General, Security, and Storage categories   |
| Small group heading                     | 14 / 20                 | 500–600 | Compact form groups                                      |
| Conversation body                       | 14 / 24                 | 400     | Both assistant replies and user messages                 |
| Composer text                           | 14 / 22                 | 400     | Draft and placeholder                                    |
| Navigation                              | 13 / 20                 | 400–500 | New chat, Projects, Recent, Settings, project/chat rows  |
| Standard form labels and values         | 14 / 20                 | 400–500 | Labels, provider names, setting values                   |
| Settings control                        | 12 / 20                 | 400     | Settings inputs, dropdowns, buttons, and choice controls |
| Settings item label                     | 13 / 20                 | 400–500 | Labels and names in General, Providers, MCP, and Skills  |
| Buttons, inputs, selects, and menu rows | 14 / 20                 | 400–500 | Shared application controls                              |
| Supporting text                         | 12 / 18                 | 400     | Helpful hints, secondary paths, secondary model IDs      |
| Compact telemetry                       | 12 / 16                 | 400     | Token/speed/context metrics and short metadata           |

Recent chat rows use 32px content height (6px vertical padding around the 20px line), 1px top/bottom margins, and a 30px delete target. Preserve the 13px sidebar font and single-line ellipsis. Recent rows show a background on hover or visible keyboard focus only; current-chat selection is highlighted only under its project. Both lists share a trailing action slot: running chats show a subdued 13px spinner (one rotation every 2 seconds), background chats that finish while not currently viewed transition to a 7px accent completion dot until opened (or restarted), and either indicator is replaced by Delete on row hover or visible keyboard focus. Keep Delete visible on touch devices and respect reduced motion. Current-chat execution follows the native runtime immediately; other chats refresh from server thread metadata. Each expanded project initially renders its five most recently updated chats; Show all mounts the remaining cached metadata rows on demand and Show fewer restores the five-row preview. Keep expansion independent per project, omit the toggle at five or fewer chats, and never fetch message bodies for sidebar previews.

The user selected a denser desktop balance after reviewing the running app: sidebar labels are 13px and conversation/composer text is 14px, replacing the earlier 16px reading baseline. Reuse `--font-size-sidebar`, `--font-size-conversation`, `--line-height-conversation`, `--font-size-code`, and `--font-mono` for these roles. These are Grimoire choices, not official ChatGPT pixel values.

Project names and chat titles in both sidebar lists share the New chat / Plugins primary `--ink` text color, including hover and selected states. Section headings and auxiliary controls (loading, delete, disclosure, and folder icons) remain subdued.

Equivalent navigation items share their size: Projects and Recent must not shrink below New chat or Settings. Input values and dropdown choices use the same role size. Supporting paths can be smaller than the name they qualify, but actions and required field labels are not footnotes. Avoid adding new 9–11px interface text.

Prefer shared components and Tailwind theme tokens when consolidating these sizes. If a needed typography token does not exist in `tailwind.css`, define it centrally before referencing it. Do not invent unresolved `var(...)` names, add a new global `html` font size that scales unrelated controls, or copy a legacy 10px label into a new form.

### Conversation typography and Markdown

The main chat area is a reading surface. Use the same body family, size, and weight for user and assistant text; alignment and bubble treatment identify the speaker. Do not shrink user messages or make assistant text a different font.

| Content                                              | Baseline                              |
| ---------------------------------------------------- | ------------------------------------- |
| Paragraphs, lists, quotes, and normal table cells    | 14px; 24px line height                |
| Composer text and placeholder                        | 14px; 22px line height                |
| Markdown H1                                          | 24px / 32px; weight 600               |
| Markdown H2                                          | 20px / 28px; weight 600               |
| Markdown H3                                          | 18px / 26px; weight 600               |
| Markdown H4–H6                                       | 16px / 24px; weight 600               |
| Inline code                                          | 13px; inherit surrounding line height |
| Fenced code                                          | 13px / 20px; system monospace         |
| Code language/copy actions, source paths, timestamps | 12px / 18px                           |

Use `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace` for code, SQL, JSON, and terminal output. Keep prose out of monospace. Scope syntax highlighting to code and preserve meaningful colors without recoloring the entire chat surface.

- Give consecutive paragraphs 12px separation; use 8px between list items and 16–24px around headings, lists, quotes, tables, and code blocks. Avoid compounding container gaps with first/last-child margins.
- Keep message text left aligned, with natural Chinese wrapping and comfortable English line lengths. Aim for about 65–80 Latin characters per line; do not force a fixed character width onto Chinese text or a narrow viewport.
- Keep inline code compact with a subtle background and small inset. Fenced code can scroll horizontally; long URLs and prose wrap without widening the whole app.
- Wide tables scroll inside their own wrapper. Keep headings, paragraphs, table cells, and controls readable in both languages; do not scale the whole message down to fit a table.
- The composer starts without a visible scrollbar for an empty or short draft. Grow to its established height limit, then scroll inside it. Keep the surrounding model/permission controls and metrics aligned.
- A narrow window or open browser drawer reduces available width, not body font size. Wrap or reflow layout before reducing readable text. Preserve the existing right-aligned user bubbles and neutral assistant surface.

### Tool execution details

Show one activity trace per run with brief progress descriptions and compact groups of consecutive tool calls. Do not render provider reasoning or reasoning disclosures. Keep progress in the main conversation flow rather than a nested scroll area. Group summaries show the latest call as a human-readable action and short target, with accurate running/completed/waiting/failed state and the full shell command after the action label, truncated on one line with the complete value available on expansion; cap collapsed summary rows at 440px and let them shrink with the container; expansion reveals all calls in the group with their parameters and output. Only the latest record shimmers while the run is active; older groups and settled runs remain static. An earlier failed call must not disable the latest successful call's shimmer during an active run. Tool summaries use the conversation font at 13px/20px, weight 400, and the secondary text color. Use a narrow neutral moving highlight controlled by `--activity-shimmer` rather than the accent color; tool metadata must remain less prominent than prose. The bottom row shows the currently executing action and its meaningful target, with Tailwind background-gradient text animation without text masks. Keep consecutive completed and pending calls in the same disclosure. While calls are pending, summarize the latest pending call; expansion reveals the full group. Progress text separates groups. Never render a second current-operation summary for that group, and count only pending calls as concurrent. While waiting for the model, shimmer only the latest tool-record description. Progress prose and final-answer Markdown remain normal, sharp text without shimmer, text masks, or decorative animation. Do not duplicate the description in a footer or substitute a brand name or operation counts. Before the first visible response or tool call, show only a localized Thinking status with the shared subdued shimmer. Remove it when visible content, a tool call, cancellation, or an error arrives; do not fabricate a tool step. Do not add dots, skeleton bars, or additional placeholder prose. Approval waiting and failures retain explicit state text and no running animation. Respect reduced motion. Collapse the trace when the run settles, preserving the final answer and subsequent manual expansion. When queued or inserted follow-up messages continue an active run, keep earlier turns from that run open without shimmer until the full run settles, then collapse them together while leaving turns from earlier runs untouched. Hide the activity heading during execution and keep its contents open. Once the run settles, collapse the trace behind a localized elapsed-time disclosure computed from persisted native assistant timestamps and durations; use Execution history when timing is unavailable. Show a run-level warning only for an incomplete run, never solely because a tool failed during an otherwise completed run. Keep individual failures in expanded records. Preserve group and per-call expansion by tool-call identity when current calls complete and merge into history groups. Completed trace headers have no leading success icon. Expanded shell summaries show the actual command in 13px monospace; other calls retain meaningful targets and localized Skill labels. Truncate long summaries without putting full commands or output in native title tooltips.

Use one warm surface panel for each expanded call: a 12px / 18px tool header, readable input, output, and a 12px / 18px state aligned at the bottom right. Shell input starts with `$ ` and output remains plain text rather than a JSON-quoted string. Other tools show readable parameters and formatted JSON when the value is structured. Present parameters and results as one continuous content area without separate Input/Output headings. Render all output as text, never executable HTML.

Use `--font-size-code` (13px), `--font-mono`, and 20px line height for commands and output. Cap the combined input/output viewport at 320px and allow internal horizontal/vertical scrolling; the header and status remain outside this viewport. Use the shared warm scrollbar treatment. Do not truncate the stored output, invent output before it arrives, or show success while a call is running, waiting for approval, interrupted, or failed. Mount details only when expanded, and preserve manual expansion during streamed updates.

## 3. Spacing and layout

The application shell follows Apple's [window](https://developer.apple.com/design/human-interface-guidelines/windows), [sidebar](https://developer.apple.com/design/human-interface-guidelines/sidebars), and [toolbar](https://developer.apple.com/design/human-interface-guidelines/toolbars) guidance within the Electron host. Keep the permanent sidebar flush with the window edges and preserve native window controls and system window corners. The toolbar and body form one content surface without a permanent horizontal divider. Its two leading corners use `--content-radius` (12px), and navigation rows use 8px corners. Navigation icons use the app accent; disclosure/status/action icons stay subdued. Current navigation labels use semibold. The temporary Projects panel keeps 280px content width, 8px vertical margins, a 5px gap from the collapsed rail, and the shared 10px menu radius. These sizes are project choices, not measurements specified by Apple. Preserve the 48px macOS title-bar drag strip and traffic-light clearance.

Use a 4px base rhythm: 4, 8, 12, 16, 24, 32, and 48px. The existing 6px icon/text gap and 5px menu inset are deliberate compact exceptions. Avoid introducing unrelated values such as 13, 19, or 27px for each new panel.

| Relationship                                          | Baseline                            |
| ----------------------------------------------------- | ----------------------------------- |
| Icon and action text                                  | 6px gap                             |
| Label to control or name to meaningful secondary text | 8px gap                             |
| Related buttons or inline controls                    | 8px gap                             |
| Fields or related settings rows                       | 16px gap                            |
| Independent sections                                  | 24px gap                            |
| Page/dialog content padding                           | 24px desktop; 16px when constrained |
| Form columns                                          | 16px gap; stack when constrained    |
| Menu inset                                            | 5px around rows                     |
| Menu row padding                                      | 8px vertical, 12px horizontal       |

Left-align labels, inputs, headings, and lists to the same content edge. In settings rows, the label grows and the trailing control remains aligned with adjacent rows. General settings have no empty icon column. Let long translations wrap or stack their control rather than overlapping it.

Use `min-width: 0` in shrinking flex/grid content. Sidebar names and trigger values truncate with an ellipsis; preserve access to the full value when useful. Avoid clipping essential form errors or confirmation consequences. Drawer resizing must leave enough room for the composer controls and metrics; clamp width instead of hiding those controls.

### Sidebar scrolling

Keep New chat and Plugins fixed above a single `flex-1 min-h-0 overflow-y-auto` navigation region, separated by 23px of spacing. Projects come first, followed by Recent. Remove independent height caps and scrolling from both lists so headings and rows move together. Settings stays outside the region at the bottom. Use the same structure for expanded navigation, the temporary preview, and the empty-project state; preserve section collapse controls, project expansion, and shared scrollbar styling.

### Sidebar edge reveal

Collapsing hides all navigation and releases its layout width. Keep the top-left Expand button visible, clear of native macOS window controls. Hover the leftmost 8px for 150ms to reveal the complete sidebar without moving keyboard focus or resizing the conversation. Reuse the permanent sidebar's width, full-height layout, `--sidebar` background, header, Recent, Projects, Settings, and selection hierarchy. Place it flush with the viewport's top and left edges; omit outer margins, border, rounded frame, and shadow. Preserve native title-bar dragging and traffic-light clearance.

- Clicking Expand pins the sidebar and restores its layout width. The logo remains decorative.
- Entering or moving within the preview cancels pending closure. Leaving starts a 300ms close delay, including rightward exit after a project control receives focus. Returning during that delay cancels it. Keep project menus and dialogs usable.
- Opening a chat, starting a new chat from any entry point, or opening Settings or Plugins hides the preview. Trigger dismissal explicitly from accepted navigation actions, never by matching CSS classes. Blocked navigation, project disclosures, Show all, and project menus keep it open. Pinned navigation remains expanded. Outside click and Escape also dismiss it; Escape restores focus to the edge trigger when focus was inside. Keyboard focus on the edge reveals the sidebar, and Arrow Down or Right enters its controls. Clear timers on unmount.
- Current projects use `--nav-selected` and selected chats use the lighter `--chat-selected`. Retain their fills during hover, focus, and action menus. Use `--nav-hover` for unselected rows, `--ink` for primary labels, and `--text` for supporting labels in both themes.

Verify edge entry, the full sidebar contents, movement between controls, rightward exit, return within 300ms, menus, navigation, keyboard dismissal, and pinning in the running UI. Confirm the preview has the original sidebar appearance and leaves the conversation geometry unchanged. Check narrow windows, both languages, and native control clearance. Keep test configuration and conversations isolated.

### Conversation navigation

Place the turn navigation rail 12px inside the chat pane's left edge, anchored to the conversation body rather than the window. Keep its 28px hit targets outside the leftmost 8px sidebar hover zone, with at least 4px between them when the sidebar is collapsed. Reserve 52px of left conversation padding, reduced to 44px in chat panes at most 520px wide. Open previews 48px inside the same left edge and cap their width to keep a 12px trailing inset. The rail and previews move with the chat pane when the sidebar or browser drawer changes width; leave the composer and metrics intact. Preserve hover/focus previews, active-turn tracking, click/keyboard jumps, and reduced-motion behavior.

### Overview panel

The topbar Overview panel is a 252px native top-layer popover below the Overview trigger. Place its right edge 12px inside the main chat pane and leave an 8px gap below the trigger. Keep at least 12px of viewport inset, shrink to fit narrow windows, and scroll vertically when necessary. Use the shared menu surface, typography, action styles, and menu radius on all four corners. Below the Overview heading, show the current project name as a read-only row with a subdued folder icon, followed by Review. Use the sidebar project name and update it on project switches and renames. Keep names on one line with an ellipsis and expose the full name in a title tooltip; the row is not a keyboard stop. Reserve a 276px column for the panel without remounting the conversation or composer. When the main chat pane is narrower than 636px, reserve the measured panel height plus 12px above the conversation instead. Track main-pane resizing so opening or resizing the browser drawer keeps both panels separate.

Automatically open only on the first observed run of each chat during the current application lifetime, including when first opening an already-running chat. Automatic opening must preserve the current keyboard focus. Keep each chat's open/closed choice independently, including manual changes made before its first run. A manual closure prevents automatic reopening on later runs, chat/project switches, or draft-to-native ID changes; the user can still reopen it with the Overview button. Only that button changes the saved choice; outside clicks, focus changes, Escape, Review, and execution finishing leave it unchanged. Chat/project switches restore the destination chat's choice. Arrow keys enter the Review action. Clicking Review opens the existing Changes drawer while keeping Overview open. Keep the native embedded browser visible beside Overview. If their measured bounds overlap in a compact layout, hide the native view until they separate; modal dialogs retain their existing native-view hiding behavior.

### Composer permission menu

The permission trigger and its options do not use hover tooltips or native `title` popups. Open the menu on click or keyboard activation. Keep the existing Read only / Ask for approval / Full access modes. Each row has a leading mode icon, a 13px / 20px name, a short 12px / 18px secondary description, and a reserved trailing check slot. Use the shared menu surface, radius, hover, and selection colors. The preferred width is 340px, shrinking to fit the chat pane and viewport; wrap descriptions instead of shrinking text.

Keep descriptions localized and aligned with actual backend policy. Read only permits file reads and read-only commands; Ask for approval permits project work directly and requests approval for project-external modifications and external tools; Full access removes application sandbox restrictions. The short descriptions do not change browser-tool exemptions, server availability requirements, or the existing explicit confirmation for manually switching to Full access. Focus the selected enabled mode on opening, skip disabled modes with Arrow keys, and return focus to the trigger on Escape or successful selection. Keep validation and running-task feedback visible when applicable.

### Scrollbars

Use the application-wide scrollbar rules from `tailwind.css`: thin native scrollbars, an 8px WebKit fallback, transparent tracks/corners, rounded warm thumbs, and stronger thumb color when the scroll container is hovered or focused. Reuse `--scrollbar-size`, `--scrollbar-thumb`, and `--scrollbar-thumb-hover`; show thumbs only while scrolling and hide them after one second of inactivity, retaining scrollbar width to avoid layout shifts. Higher-contrast mode keeps thumbs visible using the existing text palette.

Keep this treatment consistent in the sidebar, chat viewport, settings, dropdown lists, and code/output panels. Do not give each area its own scrollbar color, hide scrolling with `scrollbar-width: none`, or change scrollbar width on hover. Style existing overflow; do not force `overflow: scroll` or add empty-draft composer scrollbars to make the style visible.

### Settings row spacing

Keep category headings visibly larger than the setting labels they contain: 16px / 24px semibold for categories such as Permissions, and 13px / 20px for Settings item labels such as Default approval mode. Do not invert this hierarchy by shrinking a category into a caption or enlarging a single setting label. Settings inputs, dropdown triggers and options, buttons, and choice controls share the compact 12px / 20px size. Supporting metadata and status text use 12px / 18px. Apply these roles to provider forms and cards, MCP forms, Skill lists, and desktop cache controls. Do not enlarge individual controls with row-specific overrides or shrink labels, actions, and metadata to 9–11px. Settings page titles use 20px / 28px semibold text, including at constrained widths, and settings navigation uses 13px / 20px. General settings show headings, labels, and controls without explanatory paragraphs; retain validation errors and necessary operation status feedback. Apply the same sizes in both languages and appearances.

In General settings, keep 16px of vertical space between adjacent preference rows, 12px between a category heading and its first row, and 24px before the next category. Align labels and controls vertically, and align controls to a common right edge. Do not stack outlined selects edge to edge or simulate separation with a new card/background. Preserve the same rhythm when labels wrap and in both languages and appearances.

## 4. Control geometry and icons

| Element                                       | Baseline                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------- |
| Standard single-line input, select, or button | 36px minimum height; 8px vertical and 12px horizontal padding as content allows |
| Compact composer control                      | 32px minimum height; 14px text                                                  |
| Default icon button                           | 32 × 32px target; centered icon                                                 |
| Icon with text                                | 16px icon; 6px gap; no icon shrink                                              |
| Standalone utility icon                       | 16–18px inside its button target                                                |
| Menu row                                      | At least 36px; same type size as its trigger                                    |
| Field/button radius                           | 8px                                                                             |
| Menu surface                                  | `--menu-radius` (10px) and `--menu-shadow`                                      |
| Menu row radius                               | `--menu-row-radius` (6px)                                                       |
| Dialog radius                                 | 16px; reuse the owning modal class                                              |
| Control borders                               | 1px using `--border`                                                            |

Use minimum heights rather than fixed heights that clip translations or browser text zoom. Compact sidebar/title-bar actions are established exceptions; preserve their usability and avoid reusing their tiny footprint in forms. Do not apply a field radius to message bubbles, the composer shell, switches, or the logo.

Use Lucide consistently. Topbar Overview and browser icons match sidebar collapse/expand icons at 17px; retain their existing button hit targets. Set icon/text actions to `inline-flex`, `align-items: center`, `justify-content: center`, `gap: 6px`, and a deliberate line height. Icons use `display: block` and `flex-shrink: 0`. Do not compensate for baseline problems with per-button transforms or negative margins. Reload, refresh, browse, and save actions use this same alignment rule, including their spinning/loading state.

## 5. Control states

Apply the states that exist for the control's semantics. Selection, keyboard focus, pointer hover, and loading are different states; they must not share a single boolean or an indistinguishable visual treatment.

| State                   | Appearance                                             | Behavior and semantics                                                             |
| ----------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Default                 | Role colors, neutral outline/surface                   | Stable size and clear label                                                        |
| Hover                   | Warm soft fill or accent border                        | Enabled controls only; no layout shift                                             |
| Pressed                 | Restrained stronger warm treatment                     | Clear immediately on release; no decorative scale bounce                           |
| Selected/expanded       | Warm highlight, selected indicator where appropriate   | `aria-selected`, `aria-checked`, `aria-pressed`, or `aria-expanded` as appropriate |
| Keyboard focus          | Visible accent outline or equivalent field border/ring | Reuse shared focus styles; do not remove an outline without an equivalent          |
| Disabled                | Existing subdued treatment                             | Actual disabled semantics; cannot activate; information remains understandable     |
| Loading/saving          | Spinner or progress in a reserved icon slot            | Preserve label width/height, prevent duplicate mutation, expose busy status        |
| Validation/server error | Existing semantic error styling near the field/action  | Describe the problem, preserve input, connect error text to its field              |
| Empty                   | Brief useful text and an action when available         | No fabricated entries, decorative status, or unnecessary card                      |
| Success                 | Updated value/state; concise feedback if needed        | Avoid a permanent extra banner after an ordinary toggle                            |

Use server-confirmed switch values or explicitly roll back a failed optimistic update. Keep focus and the entered value after failure. A destructive or permission confirmation stays open on error; non-cancellable pending mutations prevent duplicate confirm/close actions until completion. Use `role="switch"` with `aria-checked` for switches and provide accessible names for icon-only controls.

For menus, preserve the selected checkmark and distinguish keyboard-active rows. Support Arrow keys, Enter, Escape, outside click, and appropriate focus restoration. Search fields remain editable and do not intercept IME composition as selection. Popups fit within viewport margins and scroll internally; use the shared `Select` top-layer behavior inside a dialog.

Keep interaction transitions near 120–150ms and respect `prefers-reduced-motion`. Reserve continuous animation for meaningful progress; do not animate every settings card or invent a new entrance effect for each page.

## 6. Review before delivery

For actual component changes, inspect the default state and every relevant state in the table. Compare the touched component with its equivalent elsewhere, not just with its own previous screenshot.

- Check all relevant modules: sidebar, chat/composer, settings, provider/model menus, integration lists, and confirmation dialogs.
- Check English and Simplified Chinese, long model/project names, empty content, failure, disabled controls, and a pending action.
- Check a normal desktop window (for example 1280 × 900), a constrained window (for example 600 × 650), and the browser drawer open when it affects the component.
- Inspect text hierarchy and colors at normal zoom; verify icon/text centers, consistent field heights, row spacing, and no horizontal page overflow.
- For chat changes, inspect Chinese and English paragraphs, multiple headings, a nested list, a long URL, a wide table, code, and a multiline draft. Confirm user and assistant body sizes match.
- Navigate with the keyboard. Confirm that Escape dismisses the current popup before its parent modal and that focus returns to a useful control.
- Run applicable type checks, focused behavior checks, and formatting/build checks. Use isolated data for mutations. Report unverified platforms or exceptions.

Documentation-only edits need Skill validation, Markdown formatting, working reference links, and source checks, rather than starting the application or claiming a visual regression run. Keep stopped services stopped unless the user asks to start them.
