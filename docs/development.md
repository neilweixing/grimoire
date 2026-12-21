# Development and configuration

See the [product overview](../README.md) for features, downloads, and first steps. Run the commands below from the repository root.

Grimoire uses the native Pi SDK, React, assistant-ui, and an optional Electron desktop host. The default executor uses Anthropic Sandbox Runtime.

## Quick start

Requirements: Node.js 22.19+ and pnpm 12.23.0.

```bash
pnpm install
pnpm dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The Agent API binds to `127.0.0.1:3001`.

## Commit message validation

`pnpm install` installs the repository's `pre-push` hook through the `prepare` script. For an existing checkout, run `pnpm hooks:install` once. The installer preserves any existing `core.hooksPath` configuration by reporting a conflict instead of overwriting it.

Before each push, the hook checks every commit introduced by the pushed refs, including earlier unpushed commits. Use `<type>(<scope>): <description>` with a lowercase type from `AGENTS.md`, an optional nonempty scope, exactly one space after the colon, and an English description with no trailing period or whitespace. The entire commit message, including its body, must be in English regardless of the conversation or interface language. The checker requires at least one ASCII letter in the description, rejects non-Latin letters throughout the message, and rejects the generic descriptions `Update code` and `Fix issues` regardless of case. Unicode punctuation and accented Latin names remain allowed. This character check cannot distinguish English from other languages written in Latin letters; reviewers still assess language and whether the wording accurately describes the change. Breaking changes use `!` immediately before the colon and require a commit body explaining the compatibility impact.

```text
feat(ui): Add a model picker
fix(api): Restore session recovery
```

A rejected push lists the offending commits. Correct the messages with `git commit --amend` or `git rebase -i`, then push again. Merge and revert commits follow the same format; Git's default generated messages must be edited. For a new remote branch or tag, commits already reachable from this remote's local tracking refs are excluded. If no tracking refs exist, the entire reachable history is checked; fetch an existing remote before pushing a new branch. Ref deletions introduce no commits and are skipped. The **Commit messages** GitHub Actions workflow runs on every branch push and pull request, reusing the same validator independently of local hooks. PR checks use the actual base and head SHAs, excluding GitHub's synthetic merge commit. Push checks use the event's before/after SHAs; new branches exclude history reachable from other remote branches. The workflow fetches full history and retrieves missing commit objects when needed; missing history or malformed events fail the check.

Configure **Commit message format** as a required status check in the target branch's protection rule or ruleset to block merging when validation fails. Local `--no-verify` does not skip CI. The workflow reports failures after a push; preventing direct updates to protected branches also requires the repository's branch protection settings.

## Desktop downloads and CI

[Desktop installers](https://github.com/neilweixing/grimoire/actions/workflows/desktop-build.yml) runs format checks, type checks, tests, and code compilation for pushes to `main`, pull requests, `v*` tags, and manual dispatch. Windows validation also runs desktop staging, including the production web build and deployment of Agent dependencies, then builds and starts an unpacked application with an isolated profile so startup failures are caught before a release tag. Smoke diagnostics retain the desktop log alongside the JSON report and screenshot; failed startup logs are also printed in the job output. Production web builds use Vite's native config loader with Node.js TypeScript support instead of bundling the config and resolving its dependencies again. The existing Node.js 22.19+ requirement supports this loader. Before publishing, macOS verification checks deep, strict code-signature integrity in the unpacked app, the mounted DMG, and the extracted ZIP. Only a push of a `v*` tag builds Apple Silicon DMG/ZIP packages on macOS and Windows x64 MSI/NSIS EXE packages on Windows; PRs and branch pushes skip installer packaging. Manual dispatch also skips installers by default; enable `verify_windows_msi` to build and install a Windows MSI for startup diagnostics without publishing a release. After a successful tag build, download `Grimoire-macOS-arm64` or `Grimoire-Windows-x64` from **Artifacts**. When Developer ID credentials are unavailable, macOS bundles receive an ad-hoc signature with hardened runtime disabled so Electron frameworks can load without a Team ID. Credentialed builds retain Developer ID signing and hardened runtime. Ad-hoc signing provides bundle integrity, not publisher authentication or notarization; macOS may still require per-app approval. No signing credentials are included in the repository.

Stable version tags such as `v0.1.8` automatically publish verified installers, update payloads, manifests, blockmaps, and `SHA256SUMS.txt` to [GitHub Releases](https://github.com/neilweixing/grimoire/releases). The tag must match the version in `apps/grimoire-desktop/package.json`. To retry publication from an existing successful tag build without rebuilding or downloading installers locally, run [Publish release](https://github.com/neilweixing/grimoire/actions/workflows/release.yml) with the tag and the **Desktop installers** tag-build run ID. The workflow verifies that the tag points to the exact build commit. GitHub Actions transfers the artifacts and creates the release using its built-in `GITHUB_TOKEN`; no personal token is stored in the repository.

Use the repository's `grimoire-release` Skill to publish the current configured version (`$grimoire-release` in Codex, or the same trigger in Grimoire with this repository selected; the native `/skill:grimoire-release` command still works). It compares the previous reachable stable tag with the release commit on main, summarizes the actual changes into English release notes, creates and pushes the version tag, monitors installer publication, and applies the generated notes after the workflow finishes. Release names are the tag itself, such as `v0.1.8`. No version-specific release-note file needs to be maintained. Publishing requires an explicit release request; creating or explaining the Skill does not publish anything.

All release-note headings, summaries, and compatibility or upgrade instructions must be in English, including edits to existing releases, regardless of the conversation or interface language. `AGENTS.md` and the release Skill define this policy; the publishing workflow's default notes are also in English.

The workflow verifies types, tests and builds before packaging. Each platform stages its own dependencies, generates native icons from the SVG logo, and runs the packaged app against isolated test data. The Windows job additionally installs the MSI before testing the installed executable. Local data, provider credentials, projects and chat history are excluded from both installers.

On Windows x64:

```powershell
pnpm install --frozen-lockfile
pnpm desktop:msi
```

Windows uses Pi's native PowerShell tool. The current sandbox runtime supports macOS/Linux, so Windows read-only and workspace modes keep shell execution disabled; explicitly confirmed full access runs PowerShell with the current user's permissions. File tools, providers, MCP, Skills, built-in capabilities and the embedded browser remain available. The desktop runtime includes its own Node.js; separately configured MCP servers can still require executables such as Node.js or Python.

## Desktop updates

On macOS, **Grimoire → Check for Updates…** refreshes the release information even if the sidebar already shows an update. The dialog reports the result and offers a download or a retry when applicable. If a download is in progress or ready to install, the menu shows its current status without replacing it.

The app uses `electron-updater` with the public GitHub Releases feed. It checks once after startup and every six hours without downloading or installing anything. A compact terracotta **Update** button appears beside **Settings** only when an update is available. Hover or focus shows the release description. Clicking the button downloads the update and shows progress; the completed download opens a confirmation dialog. Choosing **Later** keeps the app running and defers installation to the next normal quit, so the next launch uses the updated version. **Restart and update** stops running tasks, installs immediately, and reopens the updated app. Deferred installation on normal quit keeps the app closed.

In-app installation is enabled for signed macOS apps, unsigned Apple Silicon macOS apps, and Windows NSIS EXE installations. Unsigned macOS updates are verified and staged in a private directory beside the installed app. On normal quit (⌘Q, not closing/minimizing the window), a detached local helper waits for the app to exit, replaces the bundle, and restores the previous bundle if replacement fails. An explicit **Restart and update** request reopens the verified replacement only after installation succeeds; a reopening failure is recorded separately from an installation failure. The previous bundle is retained until the new version starts. Rapid relaunches wait for an in-progress replacement before starting services. The app must be installed in a writable folder, outside a mounted DMG or App Translocation. MSI installations still require opening the downloaded installer manually. macOS uses a ZIP update payload; Windows uses the NSIS EXE. The current version is displayed at the bottom of General settings. Web and development builds do not install desktop updates.

The build workflow validates the update manifests, payload sizes, and SHA-512 checksums before publishing. Installer metadata and personal tokens are not supplied by the renderer. Update IPC accepts requests only from the main app frame; embedded websites cannot invoke it. Browser certificate preferences do not weaken update HTTPS verification.

Local builds use ad-hoc signing by default when no identity is configured. Set `CSC_NAME`, `CSC_LINK`, `mac.identity`, an explicit signing configuration, or `CSC_IDENTITY_AUTO_DISCOVERY=true` to use your own certificate discovery and signing setup.

Optional signing secrets for GitHub Actions are `MAC_CSC_LINK` / `MAC_CSC_KEY_PASSWORD` and `WINDOWS_CSC_LINK` / `WINDOWS_CSC_KEY_PASSWORD`. macOS notarization can additionally use `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`. Without signing credentials, macOS uses the local replacement helper instead of Squirrel.Mac. It verifies the downloaded ZIP SHA-512, archive paths, bundle identity, version, architecture, and staged contents; it does not bypass Gatekeeper, TLS, or filesystem permissions. A ZIP checksum provides integrity against the HTTPS release feed, not Developer ID publisher authentication. Existing versions without this helper (including 0.1.1 and 0.1.2) need one manual upgrade first. A failed replacement leaves its backup and details in `~/.grimoire/updates/result.json`; the next launch reports the failure and allows downloading again.

## macOS desktop (Apple Silicon)

Build the local, unsigned DMG on an Apple Silicon Mac:

```bash
pnpm install
pnpm desktop:dmg
```

The installer is `release/Grimoire-0.1.8-arm64.dmg`. Open it and drag Grimoire into Applications. This local build is not signed with an Apple Developer ID or notarized. macOS may require opening it through the Finder context menu or allowing it in System Settings → Privacy & Security.

For desktop development, run `pnpm desktop:dev`. This starts Vite, builds the Pi service with TypeScript source maps, and launches Electron with debugger endpoints. No DMG or staging build is required. Only Apple Silicon Macs are currently supported.

| Changed files                             | Development behavior                                                       |
| ----------------------------------------- | -------------------------------------------------------------------------- |
| React components and CSS                  | Vite hot updates the renderer                                              |
| Agent sources and `grimoire-core` sources | Rebuilds Pi, gracefully stops the previous service, and reloads the window |
| Electron main process and preload         | Restarts Electron and its Pi service                                       |

A failed Pi compilation keeps the last working service running. Syntax errors in the Electron main process or preload also keep the previous window running. Fixing the source retries the build. Successful service restarts stop active runs; persisted projects and chats remain available. The development profile is `.data/desktop-dev/profile`, separate from both web development data and the installed desktop app. Configure providers and projects in this profile as needed; credentials are not copied automatically.

Vite starts on `http://127.0.0.1:5180` and selects the next port if occupied. The Agent uses an available loopback port, with Vite proxying `/api` to it. Actual addresses are printed at startup. Pi output is shown in the terminal and saved to the development profile's `logs/desktop.log`. `dev-state.json` records the current process IDs and URLs. Press Ctrl+C, or quit the Electron app, to stop the whole development stack.

| Debug target       | Default port | VS Code configuration    |
| ------------------ | ------------ | ------------------------ |
| Electron main      | 9229         | Grimoire: Electron main  |
| Pi utility process | 9230         | Grimoire: Pi service     |
| React renderer     | 9222         | Grimoire: React renderer |

In VS Code, open the repository root and select **Grimoire: Desktop (all processes)**, then press F5. Its background task starts `desktop:dev` before attaching all three debuggers. If the stack is already running from a terminal, attach the individual configurations instead. All debugger attachments retry after process restarts. Use the renderer's DevTools (`Cmd+Option+I`) for CSS, console, and network inspection. Detaching the debugger leaves development services running; stop the terminal task or quit the app to shut them down.

Debugger endpoints bind to loopback. Startup fails clearly if a debugger port is occupied. Override them with `GRIMOIRE_MAIN_INSPECT_PORT`, `GRIMOIRE_AGENT_INSPECT_PORT`, and `GRIMOIRE_RENDERER_INSPECT_PORT`; update the VS Code attach ports to match any overrides. `GRIMOIRE_DESKTOP_USER_DATA` optionally selects another development profile.

To test the production startup path without a DMG, run `pnpm desktop:build` followed by `pnpm desktop:start`. This stages the compiled UI and a self-contained production Agent dependency tree, then launches them without Vite or development inspectors. Installed apps do not need a separately installed Node.js.

Electron launches the Pi service in a utility process, serves the UI and API from one random loopback port, and stops the service on exit. The renderer has Node.js disabled and context isolation enabled. Folder selection uses Electron's native macOS dialog.

The desktop window uses an integrated title bar: content fills the window, native traffic-light controls remain available, and the app header is draggable. On macOS, the top strip above the sidebar is also a native drag region in expanded, collapsed, and empty-project layouts, so dragging and the system title-bar double-click action work on both sides. Interactive controls are excluded from drag regions. The permanent sidebar remains flush with the window edge; the toolbar and body share one content surface with 12px leading corners, without a permanent toolbar divider. Navigation rows use 8px corners, accent-colored navigation icons, and semibold current labels. Native window corners remain system-managed.

General settings use `<desktop data>/config/preferences.json` (`~/.grimoire/config/preferences.json` in installed builds, or `%USERPROFILE%\.grimoire\config\preferences.json` on Windows). Language, appearance, and browser certificate trust are saved through the backend and survive restarts; browser local storage is not their source of truth. **Settings → General → Appearance** offers the existing Light appearance and a [One Dark-inspired](https://github.com/atom/one-dark-syntax) Dark appearance. Desktop preferences are injected before the UI renders. Existing `browser-settings.json` certificate choices migrate without deleting the original file. Development and test profiles keep isolated files.

**Settings → General → Permissions → Default approval mode** saves `defaultPermissionMode` for new chats. Choose Read only, Ask for approval (the initial default), or Full access. New chats directly inherit the saved default without another confirmation, including Full access when enabled by the server. Existing chats retain their own mode. Manually switching a chat to Full access still requires confirmation. The composer permission button opens a menu with a short description under each mode; hovering the button or options does not show a tooltip. The menu supports keyboard navigation and keeps server-disabled modes unavailable. After a service restart, existing full-access chats return to Ask for approval; new chats continue to inherit the saved default.

Desktop settings, sessions, and logs live in `~/.grimoire/` on macOS and `%USERPROFILE%\.grimoire\` on Windows (for example, `C:\Users\Alice\.grimoire`). Both platforms use the same layout: `config/providers.json`, `config/preferences.json`, `workspaces.json`, and `workspaces/<id>/agent/sessions/`. On first launch with no existing profile in the new location, provider settings and browser certificate preferences are copied from the previous Electron data directory; the source is retained. An existing new profile is never overwritten or merged with the old profile. The previous flat profile is reorganized on startup: settings move into `config/`, Chromium storage and caches into `desktop/`, logs into `logs/`, and local update results into `updates/`. Project state now lives under `workspaces/<id>/`; previous chat data under `pi/` is not migrated to that layout. A running older app blocks migration; quit it first. Migration resumes after interruptions and retains conflicts under `migrations/` without merging browser databases. Unknown files are left in place. Development and smoke-test profile overrides remain isolated. No project is created on first launch. Existing web development data is not copied automatically. Add your provider and local project folders in the desktop app. The DMG excludes repository `.env`, `.data`, provider credentials, and local projects. Native sandbox execution remains enabled; the desktop app offers full access through the saved default for new chats or explicit per-chat acknowledgement when switching manually. Web mode still requires server opt-in. Startup diagnostics are written to `logs/desktop.log` in the desktop data directory. The window close button minimizes the app and keeps running tasks alive. Use **Settings → General → Quit Grimoire** to exit, including on Windows without a menu bar. This uses normal application shutdown, stopping Pi and retaining deferred update installation; macOS also retains its native Quit action. Copy actions use a main-frame-only, write-only desktop clipboard bridge; renderer clipboard reads and embedded-page clipboard permissions stay disabled.

To verify a packaged app with isolated test data:

```bash
GRIMOIRE_DESKTOP_USER_DATA=/tmp/grimoire-desktop-smoke \
GRIMOIRE_DESKTOP_SMOKE_REPORT=/tmp/grimoire-desktop-smoke.json \
release/mac-arm64/Grimoire.app/Contents/MacOS/Grimoire
```

The smoke test checks rendered UI, local API, a native Pi demo reply, persisted chats, and a real sandbox command, then exits. Run it again with the same data directory to check session recovery. The report contains test transcripts, so use a fresh directory rather than real provider data.

The provider list starts empty. Add and activate a provider in **Settings → Providers** before sending messages. The scripted demo remains available internally for automated smoke tests; it is not a default provider option in the UI. Then select the model and thinking depth in the composer. The composer uses one popup with Model and Reasoning effort entries. Model opens a list grouped by provider, containing only configured models, without a search field. Reasoning effort opens the selected model's supported levels in the same popup. There is no Back button. Selecting an option, clicking outside, or pressing Escape closes the popup; reopening starts at the main page. A model must support tool calling to edit files or execute commands.

**Provider** uses Pi's bundled API-key provider catalog, including OpenAI, Anthropic, Google, DeepSeek, OpenRouter, Kimi For Coding, Z.AI Coding CN, and Qwen Token Plan variants. Selecting a model loads its known input modalities, context window, maximum output, and supported reasoning levels. OAuth-only providers such as OpenAI Codex subscription login are not yet exposed in this form.

Each connection contains a configured model list and a default model. Add multiple model IDs, select a row to edit that model's capabilities, and optionally choose a different default. The composer offers only configured models, and its thinking-depth menu offers only the selected model's supported levels. Switching models uses Pi's native thinking-level adjustment. Removing the active default selection falls back to the connection's default model for new chats; existing chats retain their selection until changed.

**Custom** supports OpenAI Responses, OpenAI Chat Completions, and Anthropic Messages endpoints. Use the API root, not a full `/chat/completions` URL. **Fetch models** queries the endpoint's model list and reads explicit capability metadata when supplied. Endpoints returning only IDs leave unknown capabilities unset; they are not inferred from model names. **Test reasoning levels** sends real short requests through Pi after confirmation. It tests Pi's known candidate levels regardless of the current manual subset; unknown models test Pi's seven named levels. It sends no chat history, files, or tools, disables retries, and limits requests to 15 seconds each and one minute total. The test distinguishes acceptance, parameter rejection, and inconclusive failures internally; settings show only the updated checkboxes, without a result list. Token-budget adapters use bounded test budgets and cannot prove distinct named effort levels. A successful request does not prove an endpoint honored the parameter. Accepted levels are checked in the draft automatically after the test; **Save provider** persists them. Inconclusive levels retain their previous selection. If no level is accepted, the existing selection is preserved. Pi's known defaults apply automatically; manual per-model values take priority. Testing does not add models to the configured list. Max is available when supported by Pi or explicitly configured; the application forwards it through its own typed API to Pi's native thinking-level action. Custom model IDs can be added without discovery. Local compatible services may omit an API key.

Custom Responses connections use Pi's native Responses adapter with an application-owned HTTP stream adapter for gateways that leak wrapped Chat Completions records into the same SSE event. Recoverable argument and text deltas are restored in order and checked against completed items, including gateways that omit those deltas from their completed values. A leaked `reasoning_content` delta is restored only into an adjacent Responses reasoning summary event; it never becomes answer text or tool arguments, and gateways may omit it from final items. Ambiguous records, unrelated malformed JSON, missing completion events, and inconsistent completed values remain errors. This does not retry a partially received response or switch the connection to Chat Completions.

Capability fields support per-model overrides and **Use automatic values**. Existing idle chats refresh their model configuration before the next submitted run, retaining history and the current thinking depth when supported; Pi clamps unsupported levels. Active runs and their queued follow-ups finish with the current model configuration. These values configure the actual Pi model and context metrics, rather than only the settings display. Reasoning-effort labels are localized; values stay English. Declaring image input does not by itself add an attachment-upload interface.

Keys remain on the server; public settings expose only `hasApiKey`. Leaving an edited key blank preserves it only while the connection type, provider, and endpoint remain unchanged. Discovery never forwards a stored key to a changed endpoint implicitly. Deleting a provider removes its stored key.

## Workspaces and sessions

Each workspace is bound to one existing local folder on the Agent server. The sidebar follows New chat / Projects / Recent. Use the Projects add button to name a project. Click Browse to choose an existing folder on the Agent host, or enter its absolute path. Browse opens the host system's native folder dialog (macOS, Windows, or Linux with Zenity/KDialog). Selecting a folder fills the path; cancelling keeps the previous value. A desktop session is required, and manual entry remains available on headless hosts. Projects expand as folders, with their chats displayed as indented file entries. Select a chat to open its owning project automatically. Recent provides shortcuts across projects. Registering the same canonical folder returns the existing workspace.

- New chats belong to the selected workspace. Switching workspaces changes both the chat list and execution directory.
- Chat names are generated from the initial query using the selected model, without blocking the reply. The placeholder New chat remains until the model produces a summary; failed requests can retry on a later message. Raw query prefixes are not used as final titles. Titles are metadata; their model usage is separate from conversation-run metrics.
- A chat's folder binding does not change. The backend rejects cross-workspace session requests and arbitrary per-request working directories.
- Each workspace has a separate session directory, permission store, metrics, audit log, and executor. Provider and integration settings are shared.
- Sessions, model selection, and thinking depth are stored on the server. Provider activation sets the default for new chats; existing chats retain their selection.
- Refreshing or switching chats does not cancel an active task. Reopening a chat loads the current snapshot and reconnects to native Pi events, including pending approvals. Use **Stop** to cancel.
- First launch has no projects. Add an existing local folder through Projects. `GRIMOIRE_WORKSPACE` can explicitly seed one folder when starting the standalone service. Existing registrations are preserved across restarts.
- Project rows keep their name and actions on one line; long names use an ellipsis. Each project offers New chat, Rename, Copy folder path, and Delete.
- Project and chat deletion use matching confirmation dialogs. Deleting a project cancels its active tasks and removes all of its chats, metrics, approvals, and private session state. Local source files and other projects are preserved. Deleting the last project opens the project setup screen.
- Missing or moved registered folders produce an error rather than silently being recreated or rebound.
- Old browser histories are imported idempotently into the default workspace. Original browser data remains intact; other workspaces do not receive those imports.

Workspace separation is an application boundary for one local user, not multi-user account isolation. Explicitly acknowledged full access allows tools to leave their workspace.

## Markdown rendering

Chat text uses `@assistant-ui/react-markdown` and its public component and plugin
hooks in `apps/grimoire-web/src/chat/markdown.tsx`. CommonMark and GFM include
tables, task lists, strikethrough, autolinks, and footnotes. Sanitized IDs retain
working fragment links and accessible footnote references.

Code fences have one shared frame with a language label and a copy action that
copies the original code, including whitespace and newlines. Shiki loads on demand
and uses GitHub Light or One Dark Pro tokens; unknown languages retain plain text.
`diff` and `patch` fences use a side-by-side view with old/new file names, real
line numbers, context, and aligned additions/deletions. Complete multi-file patches
and small +/- snippets are supported; incomplete, malformed, or non-text patches
retain their raw source. Narrow panes scroll without widening the application.

`remark-math` and `rehype-katex` render inline and display formulas with bundled
KaTeX CSS/fonts. Pi-independent Markdown preprocessing normalizes LaTeX bracket
delimiters and model math tags while leaving currency and code unchanged. KaTeX
trust remains disabled. `rehype-raw` parses HTML, then `rehype-sanitize` removes
unsafe elements, event handlers, styles, and URLs before math rendering.

Mermaid loads on demand for `mermaid` fences. Streaming diagrams keep their source
until the reply settles; successful diagrams expose their source in a disclosure,
and errors retain readable source. Rendering is serialized because Mermaid has
global configuration, with per-diagram appearance and stale-response guards.
Strict security is enabled, and diagram configuration cannot override security,
sanitization, or application theme CSS. Code, SVGs, and fonts remain local assets.

The chat main panel and browser drawer share `--content-background`. Project
selection uses `--nav-selected`; chat selection uses the lighter neutral
`--chat-selected` in both appearances, including the floating Projects panel.

## Native task execution and todo tracking

Grimoire uses Pi's native agent loop, automatic retry, and context compaction.
It does not schedule hidden continuation messages or impose separate run-count or
no-progress limits. Pi decides whether a model failure is retryable and applies
its own retry budget and backoff. When Pi settles, live clients receive the final
native failure so their status matches the thread snapshot; transient retry
failures remain recoverable. User cancellation and application permissions remain
in force. Historical legacy plan entries stay in existing session files; they are
not restored as executable state or exposed through plan endpoints.

For multi-step work, Grimoire registers a built-in `todo` tool (adapted from
`juicesharp/rpiv-todo`, MIT License) via an inline extension
(`<inline:grimoire-todo>`). It tracks tasks across four states (`pending`,
`in_progress`, `completed`, `deleted` tombstones) with `blockedBy` dependency
cycle detection and batch creation. Task state is stored per session in
`TodoStore` on `PiService` and persisted along the Pi session branch via both
`grimoire-todo-state` custom entries (including nested `codemode` calls and
surviving compaction) and `todo` `toolResult` details, with backward-compatible
replay of `rpiv-todo-state` entries. `todo` operates only on the owning session's
in-memory/branch state and runs without approval across Read only, Ask for
approval, and Full access modes while preserving audit logging and cancellation
checks; unrelated extensions declaring a tool named `todo` remain subject to the
external-tool policy. `GET /api/pi/threads/:id/todos` returns the authoritative
task snapshot (including cold recovery from session files).

Above the composer, `TodoPanel` shows the current chat's visible tasks whenever
any exist, defaulting to expanded while unfinished and collapsing to a single
summary line once all tasks complete. Spinner animation runs only while the
active Pi run is executing; waiting approvals/questions, stopped/failed runs,
and idle unfinished runs render explicit static status labels without extra
resume or stop controls.

## File attachments and Skill selection

Type `$` at the beginning of the composer to search enabled Skills with assistant-ui's native `TriggerPopover` primitives. Continue with `$name`, `$ name`, or `$:name` to filter; Arrow keys navigate, Enter/Tab complete, and Escape dismisses. Selection stores a linked `[$name](path/to/SKILL.md)` reference that binds the name to its actual file, preserves any following task text, and never sends the draft. The composer presents the selection inline with the first line of task text as a layered Skill icon and Skill name, with no background, dollar prefix, or path in the editable text. Hover reveals the source path; the Skill icon becomes a remove action on hover or keyboard focus, and Backspace at the start of the task removes only the Skill. Subsequent lines use the full input width, and long names truncate without overlapping the task. Editing, IME input, and native copying apply to the task text while the full reference remains in the submitted draft. The path is URI-escaped so spaces, parentheses, and Windows separators survive copying and queue editing. An empty query does not replace task words after a space. The plus menu replaces recognized Skill commands or references while preserving ordinary dollar-prefixed text such as `$HOME/bin` and `$100`.

Typing or pasting a leading `$name` alias and sending directly also works. Common uppercase environment variables (`$HOME`, `$PATH`, and related names), numeric parameters (`$1`, `$12`), special shell parameters, substitutions, and paths stay ordinary text and do not open Skill suggestions. Other digit- or hyphen-leading names get suggestions only when they match an enabled Skill name. Explicit selection from the picker can still invoke such a Skill through its bound reference.

The host's native Pi `input` hook resolves plain aliases only when exactly one enabled Skill matches in that session. Bound references must match both the name and file path in Pi's loaded Skills; unavailable, disabled, ambiguous, or replaced selections fail before a model run instead of falling back to another same-named Skill. The host then converts the validated input to `/skill:name`; only Pi reads and expands `SKILL.md`. Unknown or disabled plain aliases remain ordinary text, and native `/skill:name` commands remain supported. Original input is retained for message display, copying, queue editing, and session reopening. Selected references use the warm-accent chip; native `/skill:name` commands retain their text highlight. Pasted and recovered references render inline without another discovery or expansion mechanism. Sent user bubbles use the same Skill icon and name followed by the task text, including optimistic sends and reopened native transcripts. No raw Skill command or selected source path is shown in the bubble. Clicking the Skill name expands its injected instructions; copying retains the original input without injected instructions or attachment metadata. If a bound selection is rejected, its text and staged local attachments return to the original thread composer, including on the first send of a new chat. Newer draft text and attachments are retained; switching chats does not redirect recovery, and deleting the original chat does not recreate it.

Composer controls respond to the chat pane width, including when the browser drawer is resized. Metrics collapse to three icons below 640px and permission labels collapse below 520px; hover or keyboard focus shows full values. Labels return automatically as the pane widens. Drawer resizing leaves a preferred 360px chat pane.

The composer’s plus menu contains **Add local files** and **Use Skill**. Skills open in a searchable side submenu. Shared Radix menus close on outside clicks or focus changes, support keyboard navigation, and keep popups within the viewport. It reuses assistant-ui’s `AddAttachment`, `Attachments`, `AttachmentPrimitive.Name`, and `AttachmentPrimitive.Remove` components. File selection stays in the draft and does not upload or call the model. **Send** stages files in application storage outside the project, then includes references that Pi’s native tools can read. Files are limited to 8 MiB each; the model/tool’s format capabilities still apply. Sent messages show file names rather than internal storage paths, and copying user text omits attachment metadata.

The Skill picker lists enabled project and global Skills through Pi’s native loader, including `.agents/skills` in the project. Choosing a Skill inserts its bound reference without executing it. Disabled Skills are omitted. Project Skills take precedence over same-named global Skills, with the same resolution in the picker and native Pi commands. Existing idle sessions refresh through native Pi reload before the next submitted message when discovered Skills change; running sessions and their queues remain intact.

## Permissions and approvals

The composer offers three modes, enforced independently by the Agent service. Device files, sockets, and named pipes are rejected by file tools in every mode, including full access; ordinary external file reads remain available:

| Mode                       | Files                                                                 | Commands                                                                                 | Approval                                                                                      |
| -------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Read only                  | Read local files; no edits                                            | OS sandbox permits read-only commands; project writes and command networking are blocked | Mutating operations cannot execute                                                            |
| Ask for approval (default) | Project changes run directly; project-external edits require approval | Sandboxed project commands run directly                                                  | Networking runs directly; additional write paths and external tools require approval          |
| Full access                | Files accessible to the server account                                | Unsandboxed host process with network access                                             | Server availability and saved default or manual per-chat acknowledgement; no per-tool prompts |

The desktop app exposes full access. New chats inherit a saved Full access default without another confirmation; manually switching modes requires per-chat acknowledgement. In web mode full access is disabled by default; set `GRIMOIRE_ALLOW_FULL_ACCESS=true` to expose it. It grants the service account's permissions, not root privileges. After a service restart, existing full-access chats return to Ask for approval mode and require acknowledgement to switch back. New chats continue to use the saved default. Read-only selections persist.

In Ask for approval mode, shell networking is allowed without prompts or a `networkDomains` declaration; file writes still stay in the project sandbox. Shell tools declare `writePaths` for additional filesystem write targets. An approval grants those paths to that command only; it does not widen another chat's sandbox. Commands that try undeclared external writes remain blocked and are not automatically rerun. Each sandbox command uses an isolated runtime process and SRT's public network callback. Proxy policy and socket names belong to that process, so permitting network requests does not widen another command or read-only chat. The process is stopped when the command finishes or is cancelled; dependencies are unmodified. Read-only mode is enforced by the filesystem sandbox rather than a command-name allowlist. Built-in browser tools retain the separately requested no-approval behavior.

Approvals show the exact tool arguments and workspace. They apply to one tool call, expire after five minutes, and cannot be reused or applied to another chat. Missing UI, denial, expiry, and cancellation fail closed. Writes are rejected if the target file changes while approval is pending. Permission modes can change during a run and apply to subsequent tool calls. Already executing tools retain their captured permissions; changing modes cancels pending file, shell, and external-tool approvals without executing those calls. Switching back does not restore an old approval. Manual full-access escalation still requires acknowledgement. Model and thinking-depth selections remain available during a run.

The base allowlist is `read`, `ls`, `find`, `grep`, `write`, `edit`, `bash`, `ask_user`, `todo`, and the fictional `inspect_dataset` demo. Desktop sessions additionally register `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_scroll`, `browser_press_key`, `browser_select`, `browser_hover`, `browser_page_action`, `browser_wait`, `browser_screenshot`, `browser_console`, and `browser_network`. Unregistered tools are denied. `find` and `grep` are read-only tools allowed in every mode (including Read only and Windows without shell execution); `find` runs in-process respecting `.gitignore`, and `grep` prefers a local `rg` executable on `PATH` without downloading binaries, falling back to an in-process Node matcher when `rg` is unavailable. Native MCP and Skills are enabled through application settings, and explicitly installed Pi packages can contribute tools and Skills. Repository-provided extensions, prompt templates, themes, and project context files are not automatically enabled. The application-owned inline extension handles language, progress guidance, and metrics. A single application-owned global `AGENTS.md` is supported; see [Global instructions file](#global-instructions-file).

Audit records contain timestamps, chat/tool-call IDs, tool names, argument hashes, and outcomes. Raw commands and source code are omitted. Session transcripts do contain prompts, code, and tool results; protect the data directory accordingly.

**Settings → General → Storage → Clear cache** clears the desktop and embedded browsers' HTTP and generated code caches. It keeps cookies, local storage, IndexedDB, and sign-in state. Automatic cache cleanup defaults to every 7 days; the same section provides a switch and a configurable 1–365 day interval. `cacheCleanupDays` is saved in `config/preferences.json` (0 means off), while the last successful cleanup time is stored in `desktop/cache-cleanup.json`. A new schedule waits for its first interval; an overdue schedule runs after the next launch, without a background daemon. Manual cleanup resets the interval. Failed cleanup retries after one hour without advancing the success timestamp. Chat deletion stops that chat's browser operations and clears its cookies, website storage, authentication cache, and page caches before removing the chat; cleanup failure keeps the chat available for retry. Project deletion also resolves persisted native chat IDs before removing session files, clearing legacy deterministic partitions as well as indexed partitions. Partition ownership is saved so cleanup covers inactive chats, certificate-mode variants, and pages opened before the first message. Older deterministic chat partitions are recognized without an index; legacy draft partitions without a recorded owner are retained because they cannot be safely assigned to a chat. Cleanup uses Electron session APIs rather than deleting live database directories.

The composer allows model and thinking-depth selection while a chat is running, including Max when supported. Pi’s native setters update the selection for subsequent model requests; an in-flight response or tool finishes normally, pending approvals and queues stay intact, and other chats keep their own model. Run totals span the switch; context usage follows the model that actually produced the latest response. Thinking-depth changes are saved per chat and do not add messages or interrupt the native run.

Consecutive tool calls share one disclosure during execution, including completed calls and the current call. The collapsed row shows the latest pending operation; expansion exposes every call with its own state and output. Progress text starts a new group. Finishing a call does not create an extra summary row, and parallel counts include only pending calls.

Selected project rows in both the permanent sidebar and collapsed Projects panel share a neutral navigation selection color: soft gray-beige in light mode and dark gray in dark mode. Unselected rows blend into their parent background; the shared field/dialog surface color is unchanged.

## MCP, Skills, and plugins

**Settings → MCP** accepts named stdio or streamable HTTP server configurations. For example:

```json
{
  "command": "npx",
  "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/project"],
  "exposure": "direct"
}
```

For HTTP, use `url` and optional `headers` instead of `command` and `args`. Pi's native `createMcpExtension`, `createCodemodeExtension`, and `createToolSearchExtension` handle transport, resource discovery, and direct/deferred/codemode exposure. Server connection errors appear in the MCP settings. Each server shows its discovered tool count; click a nonzero count to expand the tool names and descriptions. Counts reflect tools discovered in open chats. Connections start with a live chat. Remote OAuth uses Pi's native `/mcp login <server>` flow. Native input, select, editor, and confirmation requests are rendered above the composer.

The built-in `ask_user` tool lets the model ask one question with optional suggested answers (up to eight). Its form adapts assistant-ui's question controls to Grimoire's theme and translations. Users can select an answer, type freely, or add details to a selection, then choose Continue to resume the same Pi run. Questions use Pi's native input requests and stay above the composer until answered, dismissed, or the run is stopped. The model calls `ask_user` directly, including when codemode is enabled; scripts cannot call it because nested calls do not retain the question's native UI association. Strict-model `options: null` is treated as a free-text question. Answers are stored as tool results in the conversation. Asking works in every permission mode and does not authorize other operations.

**Settings → Skills** lists only user-wide Skills under the real user home’s `.agents/skills` directory (`~/.agents/skills` on macOS and `%USERPROFILE%\.agents\skills` on Windows), showing each Skill’s name and description with enable/disable controls and resource reload. Settings and the composer share the Layers Skill icon. The path uses Node’s `homedir()` and `path.join()`, independent of the isolated shell home. Project `.agents/skills` (with Pi-compatible `.pi/skills`), custom and bundled system Skills remain available to chats but are omitted from this settings list. Settings and sessions share the same global scan paths, preferring `$HOME/.agents/skills`; both directory Skills and flat Markdown Skills follow Pi’s native discovery and ignore rules from that root. Sessions also retain legacy layouts elsewhere under `$HOME/.agents`, but those entries are omitted from settings. Project and explicitly configured custom Skills keep precedence over global Skills; canonical global Skills take precedence over same-named legacy entries. Each Skill has its own enable/disable control, shared across projects and preserved across restarts. There is no global loading switch. Grimoire installs its bundled `skill-creator`, `skill-installer`, and `review-agent` Skills under `~/.grimoire/skills/.system/` and explicitly adds the `.system` directory to Pi’s native loader, since recursive scans skip hidden directories. Desktop development and smoke profiles keep their own `skills/.system` directory under the selected profile. Built-in files are refreshed from the application bundle at startup as writable user-owned copies, including when MSI resources are read-only; per-Skill disable choices remain in integration settings. Project, custom, and global Skills take precedence over same-named built-ins. The creator writes user Skills to `~/.agents/skills` or project `.agents/skills`, subject to the current permission mode. Its optional Python helpers require Python 3 and PyYAML; instruction-only Skills can be created with file tools. The installer also defaults to `~/.agents/skills` and supports a project-only destination. Installation resolves the configured global Skill directory to an absolute path in the guides and installer metadata, so the isolated shell `HOME` cannot redirect new Skills into runtime storage. Review guidance uses the current chat’s available tools rather than assuming Codex-specific services. Source and desktop builds include the bundled resources, attribution, and applicable upstream licenses. The managed `agent/skills` directory and project Skill directories are also scanned; explicit project/custom entries take precedence over same-named global Skills. Previously configured additional Skill paths remain supported in integration configuration. The settings UI focuses on the discovered list and per-Skill toggles. Native Pi parsing, descriptions, and `/skill:name task` expansion are used. Explicit invocation is shown compactly in the chat; the expanded instructions can be opened. Enabled Skill files and references are readable without permitting edits to protected configuration directories.

MCP and Skill settings are application-wide, independent of a selected project. `settings.json`, `mcp.json`, and `grimoire-integrations.json` live under `~/.grimoire/agent/` or `<desktop profile>/agent/`. Project sessions live under `<desktop profile>/workspaces/<id>/agent/sessions/`. Private configuration and runtime data are excluded from installers. MCP environment values, headers, and credentials are plaintext local configuration protected with owner-only permissions, not a secret vault.

### Built-in plugin storage

Grimoire manages exactly two supported npm packages: `pi-memory@0.4.2` and `pi-web-access@0.48.0`. Versions are specified in `integrations/builtin-plugins.ts`; users supply only a supported plugin ID. The packages are development-only dependencies for offline runtime fixtures and are excluded from desktop installers. The bundled npm CLI uses Electron's Node runtime, so managed installation does not require a system Node/npm installation. Pi's public `DefaultPackageManager.install()` installs exact npm sources in a separate installer process. The default bundled npm command disables package install scripts: these versions need none, and Pi supplies their host peers.

The **Plugins** page exposes Install, enable/disable, Update for an older version, and Restore version for a newer or incomplete installation. It displays installed and required versions without registry discovery or `latest` lookups. `POST /api/plugins/install` accepts only `{ "id": "memory" }` or `{ "id": "web-access" }`; `PUT /api/plugins` accepts an ID and boolean `enabled`. Both validate strict shared schemas. There is no arbitrary package source, version selection, catalog, or removal endpoint. First installation enables a plugin. Subsequent synchronization preserves its saved switch. App upgrades never overwrite installed packages: only user-requested installation changes the package tree, and mismatched versions remain unloaded until synchronized.

The final installation location stays `<profile>/agent/npm/node_modules/`. An operation prepares both supported installed packages in `<profile>/agent/tmp/plugin-install-*`, preserving the other plugin's actual version. It verifies names, versions and declared extension entry points before replacing the active npm directory. Failed preparation leaves active code unchanged; swap or preference-write failures restore the previous tree. Successful replacements retain previous package files, including unsupported legacy packages, in `agent/npm-backups/` for recovery. Memory and web data are outside the npm tree. npm cache and logs live in `<profile>/cache/npm/`; temporary files stay inside the profile. Public API responses do not include npm output or credential-bearing command errors.

Installation and synchronization are serialized with integration changes and rejected while any project task is running. Enable/disable choices remain available during execution and reload before the next submitted message. Choices are saved in `agent/grimoire-plugins.json`. A fresh profile starts uninstalled; existing package files and the two legacy enablement choices are recognized. The session loader always uses an empty native package list with `noExtensions: true`, then explicitly adds only matching enabled package directories through public `additionalExtensionPaths`. Startup never auto-installs packages. Old declarations and external extensions are ignored without editing their settings. MCP and standalone/project/global Skills retain their existing APIs; package-provided Skills are no longer discovered.

The Agent entry points import `plugin-environment.ts` before the SDK or package modules. They select the desktop profile or default `~/.grimoire` root with Node's platform-native home and path functions, including `%USERPROFILE%` on Windows, and set the following application-owned paths:

| Data                                                  | Location relative to the profile              | Mechanism                                             |
| ----------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------- |
| Installed code                                        | `agent/npm/node_modules/`                     | Pi native npm installation                            |
| npm download cache and logs                           | `cache/npm/`                                  | Installer environment                                 |
| Pi integration settings and web configuration         | `agent/`, `agent/web-search.json`             | `PI_CODING_AGENT_DIR`                                 |
| Long-term memory, daily logs, scratchpad and recovery | `agent/memory/`                               | `PI_MEMORY_DIR`, captured by pi-memory at module load |
| Web upgrade-notice state                              | `agent/pi-web-access/last-seen-version.json`  | Native `getAgentDir()` in pi-web-access               |
| Fetched web content                                   | `agent/pi-web-access/cache/web-search-cache/` | `PI_WEB_ACCESS_CACHE_ROOT`                            |
| GitHub clone cache                                    | `agent/pi-web-access/github-repos/`           | Managed `githubClone.clonePath` in web configuration  |
| Optional qmd configuration/cache                      | `config/qmd/`, `cache/qmd/`                   | `QMD_CONFIG_DIR`, `INDEX_PATH`, `XDG_CACHE_HOME`      |
| Plugin temporary files, including PDF extraction      | `tmp/`                                        | `TMPDIR`, `TMP`, `TEMP`                               |

Standalone `PI_CODING_AGENT_DIR`, `PI_MEMORY_DIR`, and `PI_WEB_ACCESS_CACHE_ROOT` overrides do not redirect built-ins outside the selected application profile. Other web configuration fields are retained. The real `HOME`/`USERPROFILE` and `XDG_CONFIG_HOME` remain unchanged for Skills, MCP configuration, and credential lookup. The pi-web-access directory reported under standalone Pi is upgrade-notice state, not its fetched-content cache; both paths are covered. Memory core read/write tools work without qmd; qmd search/indexing remains an optional external dependency. A fresh profile does not download qmd or its models.

Existing standalone `.pi` files and old installed packages are retained. No automatic migration reads another Pi installation's memories or credentials. To carry over standalone data, quit both applications, copy the desired memory files into `<profile>/agent/memory/` without overwriting newer destination files, and transfer the desired web configuration into `<profile>/agent/web-search.json`. Keep originals as backups. Do not combine npm dependency trees; install the two supported packages through the Plugins page instead. The managed GitHub clone path is reapplied when Web access loads. Invalid or unreadable web configuration is preserved and reported through integration diagnostics; only Web access is skipped, while ordinary chats and other plugins remain available. Fix the configuration and reload integrations to load Web access again.

Turning a capability off removes its native tools and event handlers on resource reload. Active runs are not interrupted; they reload before their next submitted message. A pending status explains this in the Plugins page. Memory already present in conversation history remains historical content.

Installing and enabling Memory authorizes its application-owned memory tools in every chat permission mode, including read-only. The approval exemption covers tools whose Pi-provided source path resolves inside the matching installed `pi-memory` package, including `scratchpad`; it never matches tool names or trusts read-only annotations alone. Memory calls retain audit logging and cancellation/permission-change checks. Web access, MCP and unrelated extensions retain the external-tool approval policy, while project file and shell restrictions remain unchanged. Disabling Memory removes its tools and native automatic context behavior on reload as described above.

Saving or reloading replaces only the target idle chat's native supervisor and reopens its native session. The application keeps the chat ID, existing SSE subscriptions, and monotonic event sequences; another chat's running tasks remain independent. Empty chats checkpoint their native header and entries before reopening, without adding a user message. Running chats defer reload until their next submitted message. Native Pi still owns execution, queues, approvals, and session storage. Extension notifications are observed through the resource loader's public override, preserving diagnostics without modifying react-pi.

## Lightweight native executor

Sandbox Runtime uses macOS Seatbelt or Linux bubblewrap. On Linux, install its prerequisites:

```bash
sudo apt-get install bubblewrap socat ripgrep
```

macOS uses built-in `sandbox-exec`. Windows command isolation is not implemented by this executor. When platform dependencies are unavailable, commands are refused without falling back to host execution. Full access is a separate, explicit mode.

Workspace mode blocks home-directory reads outside allowed runtime/project paths and restricts writes to the project folder and its isolated shell runtime directory. Networking runs without approval in Ask for approval mode and remains blocked in Read only mode. System programs and selected runtime installation directories remain readable. Protected paths include `.git`, `.data`, `.env*`, `.ssh`, `.aws`, `.codex`, `.agents`, `.pi`, `.npmrc`, `.netrc`, `credentials.json`, and private key files. File tools also reject traversal, symlinks, hardlinks, and special files. Native command policies deny protected paths as well.

Read-only and Ask for approval commands receive a minimal environment without inherited provider keys or service credentials. Explicitly acknowledged Full access commands inherit the entire environment available to the Grimoire/Pi service process, without a variable-name allowlist. Application-managed home, cache, and temporary directory variables still override the inherited values to keep runtime files outside source folders. Variables exported only in a particular terminal are available when the app or service is launched from that terminal; the app does not source shell startup files to reconstruct them. Environment values are not copied to configuration files, logs, or installers by this inheritance mechanism. Limits are 60 seconds by default, 120 seconds maximum, and 32 KB captured output. Cancellation terminates the command process group. File tools limit reads to 8 MiB and writes to 1 MiB. Runs continue until the Agent finishes, the user stops them, or a runtime/provider error occurs; there is no application-wide model-turn or elapsed-time cutoff, including while awaiting approval.

Shell commands run with the project as their working directory and an application-managed `HOME`, cache, and temporary directory outside the project. Windows also uses isolated `USERPROFILE`, `APPDATA`, and `LOCALAPPDATA` paths. This applies to workspace and Full access modes. Runtime state lives beside the project's session data; when development data is inside the project, the executor uses an external temporary runtime directory instead. Existing project folders named `Library` are not removed automatically.

Before the first Full access shell command, the desktop Agent captures exported variables from the user's shell once. macOS/Linux use the user's default interactive login shell, allowing that shell to load its own startup files (for example, zsh's `.zprofile` and `.zshrc`). Windows uses Pi's selected PowerShell with its standard profiles enabled and inherits the process's system and user environment variables. Variable names are not restricted to a fixed list. Shell-local variables, aliases, functions, and project `.env` files are not imported as environment variables. Restart Grimoire after changing shell configuration. Environment probing times out after ten seconds. Timeouts and capture failures trigger process-group cleanup on macOS/Linux or process-tree termination on Windows before falling back to the inherited application environment, without logging captured values. These variables are supplied only to Full access commands; the other modes retain their existing environment restrictions, and runtime directories remain isolated.

`SandboxExecutor` in `apps/grimoire-agent/src/execution/sandbox.ts` owns filesystem and command operations. Pass an alternative executor through `PiServiceOptions.executor` to delegate to a remote sandbox or micro-VM with the same policy/approval flow. The SDK's unrestricted file/command operations are replaced with guarded implementations.

This is a lightweight local process sandbox, not a VM or hostile multi-tenant service. Workspace mode blocks dependency downloads and other network requests; preinstall dependencies or explicitly choose the appropriate execution environment.

## Built-in browser and Agent tools

Use the upper-right browser button to open the URL drawer. Enter an HTTP/HTTPS address; local addresses such as `localhost:5173` are supported. The desktop app uses an isolated `WebContentsView`, with back, forward, reload, and a blank-page action. It does not expose Node.js or the desktop bridge to websites. Links requesting a new window stay in the same browser view. The web version uses a sandboxed iframe and may be limited by website embedding policies.

Drag the drawer's left edge to resize it, or focus the divider and use the arrow keys. Width is remembered locally. On sufficiently wide windows the maximum size reserves 560px for chat; metrics wrap on smaller windows. Opening settings temporarily hides the native webpage so it cannot cover dialogs. New chats show a subtle Grimoire mark and a localized question containing the selected workspace name. The header contains no workspace breadcrumb.

**Settings → General → Ignore browser certificate errors** defaults to off and is saved in the desktop data directory's `config/preferences.json`. It applies only to the built-in browser, allowing self-signed or otherwise untrusted certificates at reduced connection security. Switching recreates the page in a separate browser network partition and resets its navigation history, so turning verification back on cannot reuse certificate exceptions. Provider/Pi requests retain normal TLS verification. Browser settings and browser storage are excluded from the installer with other local data.

Desktop Pi sessions offer thirteen browser tools:

| Tool                  | Behavior                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------- |
| `browser_navigate`    | Opens an HTTP/HTTPS page and reveals the drawer                                                                |
| `browser_snapshot`    | Reads visible main-page text, viewport scroll state, diagnostic counts, and interactive references (untrusted) |
| `browser_click`       | Clicks a reference from the latest snapshot using a native input event                                         |
| `browser_type`        | Replaces a referenced text field without submitting its form                                                   |
| `browser_scroll`      | Scrolls the page or the nearest scrollable container of a snapshot reference                                   |
| `browser_press_key`   | Presses a keyboard key (with safe modifier guardrails); optionally focuses a snapshot reference first          |
| `browser_select`      | Selects an option in a referenced `<select>` element by value or visible label                                 |
| `browser_hover`       | Moves the pointer over a snapshot reference to reveal tooltips, menus, or hover controls                       |
| `browser_page_action` | Reloads the current page or navigates back/forward in the chat's browser history                               |
| `browser_wait`        | Waits for visible text or URL conditions (or a brief bounded delay) without inspecting password values         |
| `browser_screenshot`  | Captures a bounded JPEG screenshot (works in background; returns a fallback notice on text-only models)        |
| `browser_console`     | Reads recent console messages from the current page (bounded per-tab ring buffer; marked untrusted)            |
| `browser_network`     | Reads sanitized HTTP request summaries (redacts sensitive query parameters; never exposes headers or bodies)   |

Each project/chat has its own browser page, navigation state, storage partition, and serialized tool queue. Switching chats changes the drawer view without cancelling background browser work. Requests are routed to their owning session; snapshots and element references cannot be reused across sessions. Background actions use the target page’s DevTools input channel without focusing another session’s page. All built-in browser tools run without approval in every permission mode, including read-only mode. File and command permissions remain governed by the selected mode. Audit records contain hashes, not entered text.

Every interaction validates the page URL, snapshot ID, element identity, and current label before execution. Actions invalidate references, requiring a fresh snapshot. Agents can fill password fields, while password values remain omitted from snapshots and input text is excluded from audit records. Credentials supplied in chat or tool arguments are still sent to the selected model and stored with chat transcripts. Tools cannot execute arbitrary scripts, open host files, change certificate preferences, or access other browsers. Snapshot contents are untrusted page data, may be sent to the selected model, and are stored with chat transcripts. Cross-origin iframe contents and arbitrary desktop automation are not exposed.

## Interface and metrics

- Warm colors, right-aligned user messages, Markdown, code blocks, copy, and stop controls.
- Tailwind CSS v4 styles all frontend components, responsive layouts, and interaction states. The Tailwind entry contains theme tokens, shared browser defaults, scrollbars, and keyframes only; feature selectors are not maintained in a separate stylesheet. Tailwind Preflight is omitted to preserve existing native-control behavior. Dynamic measurements remain inline.
- Simplified Chinese and English in **Settings → General**. The thinking-depth label follows the interface language; values stay English: Default, Minimal, Low, Medium, High, Extra high, Max. Unsupported levels are disabled. The application forwards supported Max selections to Pi through its own API.
- Model discovery, per-chat reasoning controls, permission modes, and approval cards in the composer.
- Automatic chat titles start in a separate background model request once the initial user message is available, in parallel with the assistant response. Neither request waits for the other; cancelling the assistant run does not cancel title generation, while service shutdown aborts pending title requests. Title requests do not inherit the chat's selected thinking level, and retain the existing bounded output, timeout, and fallback. Compatible endpoints may still apply their own reasoning defaults if they do not support disabling reasoning. Title writes are serialized per chat on the backend, with persisted `default`, `generated`, and `custom` ownership plus a revision; manual names are protected even when they match a placeholder. The frontend reloads the authoritative list rather than renaming the chat again. Failed generation has at most two automatic attempts per chat, spaced at least one minute apart, with the limit retained across restarts. Title metadata stores elapsed time, outcome/failure category, and whether thinking content was returned; it excludes raw responses, reasoning text, credentials, and raw provider errors. Legacy generated-title flags remain readable.
- Streaming text and native session recovery. Each assistant run has one activity trace with concise progress descriptions and compact groups of tool calls. Provider reasoning is never displayed. Each collapsed tool group shows a human-readable action description and short target for its latest call, with the full shell command after the action label, truncated on one line with the complete value available on expansion; expanding it reveals every record with full arguments and output. The latest record shimmers while the run is active, and older records stay static. A bottom row shows the current action and target with Tailwind background-gradient text animation. Model-only waits keep only the latest tool-record description shimmering. Before the first visible response or tool call, a localized Thinking status provides the same subdued shimmer; it disappears on content, a tool call, cancellation, or failure. Progress prose and final-answer Markdown stay normal and unanimated, without an extra brand label, operation-count footer, or a fabricated description. No dots, skeleton bars, or additional placeholder prose are added. Approval waits and failures retain explicit state text; reduced motion disables animation. Before its first tool call for a new user request, the Agent is instructed to give one short sentence explaining the task and its next concrete step, including before read-only inspection or a plan update. Subsequent progress appears only at major phase changes or when a finding changes the plan. Requests that need no tools are answered directly; an explicit request to omit progress messages is honored. This is model guidance, not a host-enforced guarantee. The scripted demo also emits its introduction before tool execution. During execution the trace has no heading. On completion it collapses behind an elapsed-time entry derived from persisted native message timing, leaving the final answer visible; old records without timing use Execution history. Only an incomplete run displays a warning at this entry; recoverable tool failures remain in expanded records. Manual group and per-call expansion remains stable across updates, approval changes, and completed calls merging into history. Expanded calls retain terminal-style command/parameter and output panels with execution states and bounded scrolling. Approval controls remain outside the trace.
- Scrollbars appear during scrolling and hide after one second of inactivity without changing layout width. Higher-contrast mode keeps them visible.
- Interface and conversation text use local system sans-serif fonts, with Chinese fallbacks for macOS, Windows, and Linux. No online font download is required. Code retains a separate system monospace stack with Chinese sans-serif fallbacks.
- User messages show their send time and a source-text copy action. Native user messages retain the pre-expansion input in session metadata, including steering and follow-up messages. Copy uses that original text without injected Skill instructions or attachment metadata. The application captures raw submissions before Pi input processing and preserves the original text through Pi's public message hooks. Its client adapter projects original input for display and optimistic-message matching while retaining native expanded Skill content for the disclosure and copy action. Older sessions without this metadata use a best-effort Skill-command fallback. Assistant copy actions include only the final answer Markdown, excluding collapsed progress and reasoning. Completed assistant answers show their saved Pi message time next to Copy. Multi-turn chats have a right-hand navigation rail with question/answer previews, current-position highlighting, and keyboard-accessible jumps.
- During a run, the composer shows one action: a circular stop button with a solid square that stops execution while the draft is empty, or an upward-arrow Send button when text or attachments are present. Send and Enter submit native Pi follow-ups, which run after the current work finishes. Queued messages appear in a compact area within the composer. An upward arrow beside Edit uses a server-side action to retrieve the actual queue and interrupt an in-flight model reply before processing those messages with the existing conversation context. If a tool is executing, the messages use native steering after the tool finishes instead; the tool is not aborted. The current draft remains untouched, and recovered messages return to the composer if insertion fails. Edit retrieves the actual pending queue into the draft through Pi. Retrieved Skill messages retain the original input rather than the expanded instructions. When multiple messages are pending, the action edits them together, preserving any unsent draft. The composer shows Pi's waiting and steering queues; Stop retains the SDK's queue-clearing behavior.

The status row uses Pi events and explicitly reported provider usage:

| Metric      | Meaning                                                                                   |
| ----------- | ----------------------------------------------------------------------------------------- |
| Output rate | Latest output tokens / model-request time, including waiting and excluding tool execution |
| Tokens      | Cumulative input/output tokens, including repeated context input                          |
| Cache hit   | Cache reads / input tokens for requests explicitly reporting cache reads                  |
| Context     | Last input for the selected model / its known configured or catalog context window        |
| Git branch  | Current symbolic branch of the registered project folder; unavailable values show `-`     |

The Git branch is shown in a fixed 128px slot at the right of the status row, including in compact layouts. Long names are ellipsized; hover and keyboard focus reveal the full name. `GET /api/pi/workspaces/:id/git` reads only the registered folder through a bounded, read-only Git command and supports unborn branches and linked worktrees. Detached HEAD, non-repositories, unavailable folders and missing Git return a null branch. `GET /api/pi/workspaces/:id/git/status` and `GET /api/pi/workspaces/:id/git/diff` provide read-only workspace change lists and per-file unified patches (including synthesized diffs for untracked text files, with binary and size guards and strict workspace path validation) surfaced via the topbar **Overview → Review** popover into a **Changes** tab inside the unified multi-tab right drawer (alongside independent browser tabs added via `+`), supporting unified/side-by-side views, scope filtering (`all`, `staged`, `unstaged`), path copying, and inserting a review prompt into the composer. The client refreshes every five seconds and on window focus, serializes requests and drops responses after a project switch. Turn and step counts remain available internally but are omitted from this row.

Unavailable values show `—`; unavailable cache statistics show `-`, and partial totals carry `≥`. Cache hit rates use only requests with explicit cache-read and input counts; **partial** marks incomplete coverage. Stopping a request never fabricates zero cache hits or prevents later reported cache data from being shown. Pi-normalized reasoning tokens are already included in output counts and are not added twice. The demo has no real token usage. Metrics are persisted separately from native Pi transcripts, and completeness is checked against native assistant-message counts rather than user-message/run equality, supporting automatic continuation and queued messages. Imported old chats may lack metrics. Polling is serialized and scoped to the workspace and chat; failed refreshes retain only lower-bound totals. After a model switch, context percentages stay unavailable until matching usage exists. For custom model IDs, enter a documented context limit in **Settings → Providers → Model capabilities**. Overrides and discovered metadata are scoped to each model; a fallback model's internal limit is never reported as known.

## System prompts

Application-owned system prompts live in `apps/grimoire-agent/src/prompts/`, grouped by topic: `agent.ts`, `response-style.ts`, `title.ts`, and `demo.ts`. Write all prompt instructions and examples in English. This applies to the prompt sources, not the language of generated comments or documentation, which follows the user's request and conversation settings. These text modules are bundled into the Agent for both web and desktop builds; development and tests use the same sources without runtime asset paths or copies.

Use `loadSystemPrompt` from `prompts/index.ts` instead of assembling system instructions in feature code. The `agent` scene supplies the coding role to Pi's `DefaultResourceLoader`. The `response` scene appends its guidance to the existing `before_agent_start` prompt, preserving Pi's loaded resources and other extensions. The `demo` scene combines the data-assistant role, reply language, and response guidance. The `title` scene loads only title instructions, with no conversation or reply-language rules that could interfere with its JSON output.

Add a rule to its existing topic and wire any new topic into the appropriate scene. Keep runtime values such as reply language in the composer, and keep tool descriptions and other live feature state with their owning tools or extensions. Pi continues to manage Skills, packages, resource reloads, and execution; this directory only manages Grimoire's own system instructions.

### Global instructions file

Users may place one optional global instructions file at `~/.grimoire/AGENTS.md` on desktop (`%USERPROFILE%\.grimoire\AGENTS.md` on Windows, `$GRIMOIRE_DESKTOP_USER_DATA/AGENTS.md` for an overridden desktop profile) and `.data/pi/AGENTS.md` in source web development. Every registered project shares that same file. `WorkspaceRegistry` derives it from the application-wide data directory, not the per-project `workspaces/<id>` runtime directory, and passes it to each `PiService`.

`PiService` keeps Pi's `noContextFiles: true` so no project or parent-directory `AGENTS.md`, `AGENTS.override.md`, or `CLAUDE.md` is discovered. Its `agentsFilesOverride` injects only the configured global file into Pi's native context section, so it appears in the system prompt as `<project_instructions path="...">`. Missing or blank files are valid and add nothing. Only regular files are read: symlinks and directories are ignored. Content is limited to 64 KiB after reading, BOM and line endings are normalized, and the file is hashed for change detection. Ignored or unreadable files add an integration diagnostic and never block chat.

Edits take effect on the next turn without restarting or manual reload. `prepareIntegrations`, already called before messages are dispatched, compares the current content signature with the signature loaded by the active resource loader; an idle chat reloads when they differ, while a running chat keeps its current prompt and picks up the change on the following turn. Deleting the file removes the instructions on the next turn. Instructions in the file do not bypass backend permission checks. The settings UI has no editor for this file in the first version.

## Modules and transport

```text
apps/grimoire-web/          React, assistant-ui/react-pi, bilingual interface
apps/grimoire-agent/        Hono, native Pi sessions, workspace registry, policies
apps/grimoire-desktop/      Electron host, browser sessions, IPC, application updates
packages/grimoire-core/     Shared schemas and metric helpers
```

Source files are grouped by feature. Web features include `chat/` (with `composer/` and `metrics/`), `workspaces/`, `providers/`, `integrations/`, `execution/`, `browser/`, `settings/`, and `desktop/`. Reusable controls and HTTP utilities live in `shared/`; translations live in `i18n/`. Workspace types, context, and API helpers are independent of workspace UI components.

Agent features include `sessions/`, `workspaces/`, `providers/`, `integrations/`, `execution/`, `browser/`, `attachments/`, and `preferences/`. `app.ts` assembles the HTTP application; `index.ts` and `desktop.ts` remain the web and desktop service entry points. `runtime-paths.ts` preserves the same default data locations in source and bundled builds. `PiService` coordinates native sessions, delegating hosted tool construction to `execution/hosted-tools.ts`, extension lifecycle and reloads to `integrations/session-integrations.ts`, and auxiliary persistence to `sessions/metadata-store.ts`.

Integration configuration and package management are application-wide. Each project owns its `SkillCatalog`, including discovered Skills, pinned resource paths, and diagnostics. Scanning or reloading one project does not replace another project's catalog. The integrations settings list scans only user-wide `.agents/skills`, independently of initialized projects; per-Skill enable/disable choices remain application-wide.

Desktop source groups browser behavior in `browser/`, updates in `updates/`, data layout in `profile/`, and renderer bridges in `bridges/`. `main.cjs` and `preload.cjs` retain their entry paths. Core exports feature-specific contracts through its existing public `index.ts`, including workspace and desktop bridge types; consumers continue importing from `@grimoire/core`.

The browser uses `usePiRuntime` and `createPiHttpClient`. `/api/pi` wraps a `PiThreadSupervisor` for the selected workspace. The server owns sessions, tool execution, approvals, and cancellation. SSE carries native Pi snapshots/events. `X-Grimoire-Workspace` identifies a registered workspace; it cannot supply an arbitrary path. The legacy `/api/chat` demo endpoint remains for compatibility and exposes no coding tools.

Code comments and documentation are English. Interface translations live in `apps/grimoire-web/src/i18n/i18n.tsx`.

## Configuration and storage

Copy `.env.example` to `.env` if needed. Scripts load it from the repository root.

| Variable                     | Default                 | Purpose                                              |
| ---------------------------- | ----------------------- | ---------------------------------------------------- |
| `PORT`                       | `3001`                  | Loopback API port                                    |
| `GRIMOIRE_AGENT_URL`         | `http://127.0.0.1:3001` | Vite development API proxy target                    |
| `GRIMOIRE_SETTINGS_FILE`     | `.data/providers.json`  | Provider configuration; accepts an absolute override |
| `GRIMOIRE_WORKSPACE`         | Unset                   | Optional initial folder when no registry exists      |
| `GRIMOIRE_ALLOW_FULL_ACCESS` | `false`                 | Allow explicitly acknowledged host execution         |
| `GRIMOIRE_ALLOWED_ORIGINS`   | Unset                   | Comma-separated extra origins allowed by the API     |

When changing `PORT`, set `GRIMOIRE_AGENT_URL` to the matching loopback API URL for Vite (for example, `http://127.0.0.1:3002`). The development proxy preserves the browser Host header so origin validation also works with custom web ports. `DATAPI_SETTINGS_FILE` remains a legacy fallback.

The desktop host generates a random per-launch Agent token and passes it only to the Agent utility process through `GRIMOIRE_AGENT_TOKEN`. The Agent removes that variable from its environment before any child process starts. Electron's main process injects the `X-Grimoire-Token` header on the main window's same-origin `/api/*` requests; renderers, cookies, preload scripts, and embedded browser views never receive the token. All `/api/*` routes except `GET /api/health` return `401` without it. Web development mode leaves the API unauthenticated and keeps the existing loopback origin checks.

Idle thread hosts are evicted after 30 minutes when they are safe to drop (idle, no active operations, no subscriptions, no recovered queue, no pending sends or tool calls, and already persisted to disk). Eviction keeps a lightweight sequence offset so event numbering stays monotonic when a chat reopens. The registry also enforces a process-wide budget of 24 live hosts across workspaces in least-recently-idle order. Evicted hosts are rebuilt transparently on the next request. Empty `PiService` instances stay loaded because measured per-service memory growth was small (about 0.6 MiB each).

In source web development, all workspaces, including an explicitly configured default project, keep their state under `.data/pi/workspaces/<id>`. Folder registration is stored in `.data/pi/workspaces.json`. On desktop, the corresponding locations are `~/.grimoire/workspaces/<id>/` and `~/.grimoire/workspaces.json`. A shared global instructions file lives beside them at `.data/pi/AGENTS.md` or `~/.grimoire/AGENTS.md`. These files are ignored by Git. Provider files have owner-only permissions. In web mode they contain plaintext keys. On desktop, `config/providers.json` keys are migrated lazily to `enc:safeStorage:v1:` envelopes through Electron `safeStorage` once the system keychain is available; migration verifies a decrypt round-trip from disk before replacing the file, and the temporary `providers.json.pre-encrypt.bak` backup is removed after a successful swap. Any failure restores and leaves the original file unchanged. If the keychain later becomes unavailable, encrypted providers are marked `credentialsLocked` and are not overwritten; unlocking the keychain or re-entering the key restores access. Older app versions cannot read `enc:safeStorage:v1:` values; re-enter the key when downgrading. Chat text and code may be sent to the selected provider.

The application binds to loopback and checks browser origins. It has no user authentication, multi-user authorization, remote secret vault, or production deployment. Keep it local until those boundaries are implemented. Request bodies are limited to 2 MiB; native message text is limited to 100,000 characters.

## Commands

```bash
pnpm dev
pnpm typecheck
pnpm test
pnpm build
pnpm check
pnpm format
pnpm format:check
```

After building, `pnpm --filter grimoire-agent start` starts the API. Serve `apps/grimoire-web/dist` behind a server that proxies `/api` to the loopback API. `vite preview` previews static assets only.

### Install or toggle a managed plugin

In Plugins, install Memory or Web access and verify their required versions, enable/disable controls and persistence. Opening the page must not contact the registry. Use an older/newer isolated package fixture to verify Update/Restore version. Reject unsupported IDs and user-supplied versions. During an active run, installation is blocked and switch changes are deferred. Verify rollback on download/version/preference-write failure. Use `tests/fixtures/builtin-plugins.mjs <isolated-root> online` with tsx for a real network install followed by native Pi tool execution against the local model fixture; it never contacts an external model.
