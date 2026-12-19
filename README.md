<p align="center">
  <img src="apps/grimoire-web/public/grimoire-mark.svg" alt="Grimoire Logo" width="96" height="96" />
</p>

# Grimoire

> Spells written in code

Grimoire is a desktop coding agent for working on local projects through conversation. Explore a codebase, implement features, fix bugs, and run checks in one place.

## What you can do

- **Work on your projects.** Open a local folder and keep separate chats for different tasks. Switch chats while work continues.
- **Choose your models.** Connect providers with your own API keys, a custom endpoint, or your ChatGPT subscription through OpenAI Codex, then choose a model and its supported thinking depth, including during execution.
- **Follow the work.** See progress, track multi-step task lists, inspect tool calls and results, review local Git file changes in a resizable side drawer, and stop execution.
- **Control access.** Choose Read only, Ask for approval, or Full access, including during a run. Changes apply to subsequent tool calls; running operations keep their current permissions.
- **Extend your agent.** Connect MCP servers, use project and global Skills, and enable built-in Memory and Web access.
- **Use the built-in browser.** Preview local apps and let the agent navigate and interact with pages in the desktop app.
- **Make it comfortable.** Use English or Simplified Chinese, with light and dark appearances.

Searches with no matches let the agent continue working. When a blocked plan step
or a tool execution or permission failure pauses a task, the current run stops too;
use Continue or send a new request to resume.

Replies support syntax-highlighted code with per-block copying, side-by-side
`diff`/`patch` blocks, mathematical formulas, Mermaid diagrams, tables, task lists,
footnotes, and filtered HTML such as collapsible details. Code and diagrams adapt
to the selected appearance; diagram source stays available for copying.

## Download

Get the desktop app from [GitHub Releases](https://github.com/neilweixing/grimoire/releases). On macOS, choose **Grimoire → Check for Updates…** to check manually. Select **Download update** to start downloading an available version.

| Platform              | Installer  |
| --------------------- | ---------- |
| macOS · Apple Silicon | DMG        |
| Windows · x64         | EXE or MSI |

The desktop app includes its runtime; no separate Node.js installation is needed. On Windows, shell commands currently require Full access.

## Get started

1. Install Grimoire and add a provider in **Settings → Providers**.
2. Add an existing local project folder from the sidebar.
3. Choose a model and describe what you want to do.

Each configured model has a display name and a model ID. The display name defaults to the model ID and can be edited in the model capabilities section; the chat model picker and provider settings show the display name, while requests, sessions, and model selection always use the model ID. If two models from the same provider share a display name, the picker also shows their IDs. Use the plug button on each configured model to send one minimal test request and check the connection without saving the provider.

You can attach local files, select Skills, and send follow-up instructions while a task is running. Type `$` to choose a Skill, or send `$skillname` followed by your task to invoke an enabled Skill directly. Grimoire includes `skill-creator` for creating Skills, `skill-installer` for installing Skills from GitHub, and `review-agent` for read-only code reviews. Invoke them with `$skill-name`. They are installed under `~/.grimoire/skills/.system/` and loaded by default for chats. **Settings → Skills** lists only user-wide Skills from `~/.agents/skills` (`%USERPROFILE%\.agents\skills` on Windows), showing each Skill’s name and description with a per-Skill enable/disable control. The optional creation and installation helper scripts require Python 3, and creation validation also requires PyYAML. New user-wide Skills belong in `~/.agents/skills`, while project Skills belong in `.agents/skills`. Projects and chat history are saved between launches. The desktop app notifies you when updates are available.

Chats open at the latest five turns. Scroll up to reveal five earlier turns at a time, or use the navigation rail to jump to any turn. Context compaction preserves the chat history on the active branch.

The desktop layout keeps the permanent sidebar against the window edge and joins the toolbar and body into one content surface with coordinated leading corners. Navigation uses accent-colored icons and semibold current items. The main chat toolbar shows the current chat title at its leading edge, truncating long titles with the full value on hover and staying empty until a chat has a generated or custom title. Native macOS window controls and title-bar dragging remain available.

With the sidebar collapsed, hover over the Projects icon to browse projects and their chats in a floating sidebar. It fills the available height with 8px top and bottom margins and rounded corners, keeping clear of the macOS title bar. Its leading edge stays 5px beyond the collapsed icon rail, with a transparent pointer bridge across the gap. Moving into the panel keeps it open; leaving closes it after a short delay. Press Arrow Down on the Projects icon to browse with the keyboard; Escape and clicking outside dismiss the panel. Clicking Projects still expands the sidebar. The logo is decorative and no longer expands the sidebar. Permanent navigation has a deeper background, the floating panel uses a lighter content background, and the current project has a distinct neutral surface. Selected chats use a lighter neutral highlight than their selected project in both appearances. The chat body and right browser drawer share the same background, separated by a border.

On desktop, an accent outline and a pulsing sparkle mark the browser tab the agent is using. Click a web link in a chat to open it in a new tab in that chat’s built-in browser. Right-click to copy the link or open it in the system default browser (a new browser tab in the web app).

Each chat remembers whether the right drawer is open, which tabs it contains, and which tab is selected while the app window stays open. Switching chats or projects restores that layout. The desktop app keeps the original browser pages alive when switching chats. After a restart, opening a saved chat restores its drawer and tabs. Pages reload from their last HTTP or HTTPS addresses when selected. URLs (including query strings) are stored locally in the desktop profile until you close the tab or delete the chat. Unsaved form input and navigation history do not survive a restart. The web app reloads saved tab URLs, so unsaved page input may be lost.

## Use a ChatGPT subscription

In **Settings → Providers → Add provider**, choose **OpenAI Codex** and click **Sign in with ChatGPT** to open your browser automatically. Grimoire finishes sign-in when the browser returns the authorization. While waiting, you can reopen the browser or cancel. If the local callback is unavailable, expand **Enter code manually** and paste the redirect URL or authorization code.

Add the Codex models you want, choose a default, and save. Model capabilities and supported thinking levels come from Pi; the chat menu lists only your configured models and the selected model's supported levels. Reasoning-level tests use subscription allowance and require confirmation.

Pi stores and refreshes OAuth credentials in `provider-auth.json` beside the provider settings file, outside project folders. Sign-in is shared across all projects and Codex connections in this Grimoire installation. Signing out disconnects them all; deleting a provider connection only removes its model configuration. API-key connections continue to use separate API billing.

## Your data

Project files and chat history stay on your computer. Prompts, code, and tool results included in a request are sent to your selected model provider; connected tools may also send data to their configured services. Provider keys are stored locally, outside your source folders.

Grimoire offers two managed plugins, `pi-memory` and `pi-web-access`, with exact versions specified by the application. The **Plugins** page installs those versions online into `~/.grimoire/agent/npm/node_modules/` (`%USERPROFILE%\.grimoire\agent\npm\node_modules\` on Windows), enables/disables installed plugins, and synchronizes mismatched versions. App updates preserve installed packages and data: older packages show Update, newer or incomplete packages show Restore version. Only matching enabled versions load. There is no arbitrary package input, catalog, or uninstall action. First installation enables the plugin; version synchronization preserves its switch. Installation requires network access, uses the bundled npm CLI and desktop Node runtime, and waits for running tasks to finish. Failed preparation leaves the active installation intact; previous package trees are retained under `agent/npm-backups/`.

Managed plugin configuration and data stay under `~/.grimoire/` on macOS and `%USERPROFILE%\.grimoire\` on Windows (or the selected desktop profile). Memory lives in `agent/memory/`; web configuration in `agent/web-search.json`; web state, fetched-content cache, and GitHub clones in `agent/pi-web-access/`. The Agent configures these paths before importing the SDK or plugins, overriding standalone Pi path variables while preserving the real `HOME` for global Skills. Optional qmd search requires a separately installed qmd executable; its configuration/cache and plugin temporary files use the application profile as well. Existing standalone `~/.pi` files are kept and are not automatically imported. See [built-in plugin storage](docs/development.md#built-in-plugin-storage).

Installing and enabling Memory authorizes its tools, including `scratchpad`, to read and maintain application memory without per-call approval in every chat permission mode. This does not grant access to project files or exempt Web access, MCP, file, or command tools from their existing permission rules.

Project registration is stored in `~/.grimoire/workspaces.json`, and each project keeps its chats and runtime state under `~/.grimoire/workspaces/<id>/`. Previous chat data under `pi/` is not migrated automatically.

You can add global instructions shared by every project in `~/.grimoire/AGENTS.md` (`%USERPROFILE%\.grimoire\AGENTS.md` on Windows). Project and parent folders' `AGENTS.md` files are not loaded automatically. Edits apply on the next message in idle chats; running tasks keep their current instructions until the next turn.

Deleting a project from Grimoire removes its chats and application data while keeping the local source folder.

## Run from source

Requires Node.js 22.19+ and pnpm 12.23.0.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). For desktop development, use `pnpm desktop:dev`.

See the [development guide](docs/development.md) for configuration, permissions, architecture, packaging, and release details. Grimoire's English system prompts are grouped by topic under `apps/grimoire-agent/src/prompts/` and composed by scene; see [System prompts](docs/development.md#system-prompts) when adding instructions.

Task execution uses Pi's native loop, automatic retry, and context compaction. When Pi omits an empty failed response during retry, Grimoire checks the last reported token usage plus subsequent messages before allowing threshold compaction. Manual and overflow compaction are unchanged. Grimoire provides a built-in `todo` task-tracking tool (adapted from [juicesharp/rpiv-todo](https://github.com/juicesharp/rpiv-todo), MIT License) with a collapsible task list above the composer; it never adds hidden continuation turns or separate task-run limits. Existing conversation history is preserved.

The composer footer shows output speed, token/cache usage, context usage and the current project's Git branch. The branch occupies a fixed 128px slot on the right, truncates long names with an ellipsis, and exposes the full name on hover or keyboard focus. It shows `-` when no branch is available. Turn and step counts are not displayed. The topbar includes an **Overview** popover with the current project name on the first row and live Git additions/deletions under **Review** alongside the right-panel toggle. The popover sits flush against the window's right edge and opens when the current chat starts running, without moving keyboard focus. Dismissing it keeps it closed until the next run; clicking the Overview button reopens it at any time. Clicking **Review** opens the read-only **Changes** tab inside the unified multi-tab right drawer (where `+` opens additional browser tabs), letting you inspect modified, added, deleted, renamed, and untracked files in unified or side-by-side diff views and insert a review prompt into the composer.
