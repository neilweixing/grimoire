<p align="center">
  <img src="apps/grimoire-web/public/grimoire-mark.svg" alt="Grimoire Logo" width="96" height="96" />
</p>

# Grimoire

> Spells written in code

Grimoire is a desktop coding agent for working on local projects through conversation. Explore a codebase, implement features, fix bugs, and run checks in one place.

## What you can do

- **Work on your projects.** Open a local folder and keep separate chats for different tasks. Switch chats while work continues.
- **Choose your models.** Connect providers with your own API keys or a custom endpoint, then choose a model and its supported thinking depth.
- **Follow the work.** See progress, inspect tool calls and results, and pause or stop a task. Longer tasks can use a plan with tracked steps.
- **Control access.** Choose Read only, Ask for approval, or Full access to match the task.
- **Extend your agent.** Connect MCP servers, use project and global Skills, and install Pi plugins.
- **Use the built-in browser.** Preview local apps and let the agent navigate and interact with pages in the desktop app.
- **Make it comfortable.** Use English or Simplified Chinese, with light and dark appearances.

## Download

Get the desktop app from [GitHub Releases](https://github.com/neilweixing/grimoire/releases).

| Platform              | Installer  |
| --------------------- | ---------- |
| macOS · Apple Silicon | DMG        |
| Windows · x64         | EXE or MSI |

The desktop app includes its runtime; no separate Node.js installation is needed. On Windows, shell commands currently require Full access.

## Get started

1. Install Grimoire and add a provider in **Settings → Providers**.
2. Add an existing local project folder from the sidebar.
3. Choose a model and describe what you want to do.

You can attach local files, select Skills, and send follow-up instructions while a task is running. Projects and chat history are saved between launches. The desktop app notifies you when updates are available.

## Your data

Project files and chat history stay on your computer. Prompts, code, and tool results included in a request are sent to your selected model provider; connected tools may also send data to their configured services. Provider keys are stored locally, outside your source folders.

Deleting a project from Grimoire removes its chats and application data while keeping the local source folder.

## Run from source

Requires Node.js 22.19+ and pnpm 12.23.0.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). For desktop development, use `pnpm desktop:dev`.

See the [development guide](docs/development.md) for configuration, permissions, architecture, packaging, and release details.
