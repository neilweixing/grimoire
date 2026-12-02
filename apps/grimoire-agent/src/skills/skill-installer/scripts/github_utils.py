#!/usr/bin/env python3
"""Shared GitHub helpers for skill install scripts."""

# Modified for Grimoire: resolve installed destinations independently of shell HOME.

from __future__ import annotations

import os
import json
from pathlib import Path
import urllib.request


def default_skills_dir() -> str:
    config = Path(__file__).resolve().parent.parent / "grimoire-paths.json"
    if config.is_file():
        return json.loads(config.read_text(encoding="utf-8"))["userSkillsDir"]
    return os.path.expanduser("~/.agents/skills")


def github_request(url: str, user_agent: str) -> bytes:
    headers = {"User-Agent": user_agent}
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        headers["Authorization"] = f"token {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req) as resp:
        return resp.read()


def github_api_contents_url(repo: str, path: str, ref: str) -> str:
    return f"https://api.github.com/repos/{repo}/contents/{path}?ref={ref}"
