<p align="center">
  <img src="apps/grimoire-web/public/grimoire-mark.svg" alt="Grimoire Logo" width="96" height="96" />
</p>

# Grimoire

> Spells written in code

Grimoire is a desktop coding agent for working on local projects through conversation. Explore a codebase, implement features, fix bugs, and run checks in one place.

## What you can do

- **Work on local projects.** Open folders and keep separate chats for different tasks.
- **Choose your models.** Connect providers with API keys, custom endpoints, or your ChatGPT subscription through OpenAI Codex.
- **Follow and review the work.** See progress, inspect tool calls, track tasks, and review local Git changes.
- **Control access.** Choose Read only, Ask for approval, or Full access.
- **Extend your agent.** Connect MCP servers, use Skills, and enable built-in Memory and Web access.
- **Use the built-in browser.** Preview apps and let the agent navigate and interact with pages.
- **Make it comfortable.** Use English or Simplified Chinese, with light and dark appearances.

## Download

Get the desktop app from [GitHub Releases](https://github.com/neilweixing/grimoire/releases).

| Platform              | Installer  |
| --------------------- | ---------- |
| macOS · Apple Silicon | DMG        |
| Windows · x64         | EXE or MSI |

The desktop app includes its runtime; no separate Node.js installation is needed. On Windows, shell commands currently require Full access.

## Get started

1. Install Grimoire and add a provider in **Settings → Providers**. To use a ChatGPT subscription, choose **OpenAI Codex** and sign in.
2. Add an existing local project folder from the sidebar.
3. Choose a model and describe what you want to do.

## Your data

Project files and chat history stay on your computer. Prompts, code, and tool results included in a request are sent to your selected model provider; connected tools may also send data to their configured services. Provider credentials are stored locally, outside your source folders.

Enabling Memory allows the agent to maintain application memory across chats. Deleting a project from Grimoire removes its chats and application data, not the local source folder.

## Run from source

Requires Node.js 22.19+ and pnpm 12.23.0.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). For desktop development, use `pnpm desktop:dev`.

See the [development guide](docs/development.md) for configuration, permissions, storage, architecture, and packaging details. Version-specific changes belong in [release notes](https://github.com/neilweixing/grimoire/releases).
