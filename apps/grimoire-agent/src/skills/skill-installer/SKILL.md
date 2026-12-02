---
name: skill-installer
description: Install Grimoire skills into ~/.agents/skills from a curated list or a GitHub repo path. Use when a user asks to list installable skills, install a curated skill, or install a skill from another repo (including private repos).
metadata:
  short-description: Install curated skills from openai/skills or other repos
---

# Skill Installer

Adapted from OpenAI’s Apache-2.0-licensed Skill Installer for Grimoire paths,
resource reload, and shell permissions.

Helps install skills. By default these are from https://github.com/openai/skills/tree/main/skills/.curated, but users can also provide other locations. Experimental skills live in https://github.com/openai/skills/tree/main/skills/.experimental and can be installed the same way.

Use the helper scripts based on the task:

- List skills when the user asks what is available, or if the user uses this skill without specifying what to do. Default listing is `.curated`, but you can pass `--path skills/.experimental` when they ask about experimental skills.
- Install from the curated list when the user provides a skill name.
- Install from another repo when the user provides a GitHub repo/path (including private repos).

Install skills with the helper scripts.

## Communication

When listing skills, output approximately as follows, depending on the context of the user's request. If they ask about experimental skills, list from `.experimental` instead of `.curated` and label the source accordingly:
"""
Skills from {repo}:

1. skill-1
2. skill-2 (already installed)
3. ...
   Which ones would you like installed?
   """

After installing a skill, tell the user it will be available on their next turn.

## Scripts

These helpers require Python 3 and network access. Use the available shell tool and respect its current permissions. For writes outside the project in Ask for approval mode, include the destination in `writePaths`; do not attempt to bypass a denial. If Python is unavailable, explain the missing prerequisite instead of installing a runtime automatically.

- `scripts/list-skills.py` (prints skills list with installed annotations)
- `scripts/list-skills.py --format json`
- Example (experimental list): `scripts/list-skills.py --path skills/.experimental`
- `scripts/install-skill-from-github.py --repo <owner>/<repo> --path <path/to/skill> [<path/to/skill> ...]`
- `scripts/install-skill-from-github.py --url https://github.com/<owner>/<repo>/tree/<ref>/<path>`
- Example (experimental skill): `scripts/install-skill-from-github.py --repo openai/skills --path skills/.experimental/<skill-name>`

## Behavior and Options

- Defaults to direct download for public GitHub repos.
- If download fails with auth/permission errors, falls back to git sparse checkout.
- Aborts if the destination skill directory already exists.
- Installs into `~/.agents/skills/<skill-name>` by default; use `--dest <project>/.agents/skills` for a requested project-only installation.
- Multiple `--path` values install multiple skills in one run, each named from the path basename unless `--name` is supplied.
- Options: `--ref <ref>` (default `main`), `--dest <path>`, `--method auto|download|git`.

## Notes

- Curated listing is fetched from `https://github.com/openai/skills/tree/main/skills/.curated` via the GitHub API. If it is unavailable, explain the error and exit.
- Private GitHub repos can be accessed via existing git credentials or optional `GITHUB_TOKEN`/`GH_TOKEN` for download.
- Git fallback tries HTTPS first, then SSH.
- Grimoire manages built-ins under `~/.grimoire/skills/.system`; do not install user skills there or overwrite that directory. Only Grimoire’s bundled skills are preinstalled, not every OpenAI system skill.
- Installed annotations come from `~/.agents/skills` and do not reflect project-only installations.
- Downloading a skill does not authorize running its scripts or changing provider/MCP configuration. Inspect the selected skill and preserve the user’s requested scope.
