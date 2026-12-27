#!/usr/bin/env python3
"""把 musey-context 设为 Codex 的 statusline provider，不覆盖别人的 provider。"""

from __future__ import annotations

import re
import sys
from pathlib import Path

SERVER = "musey-context"
TOOL = "statusline"
EXPECTED = {"server": SERVER, "tool": TOOL}
VALUE_LINE = f'status_line_provider = {{ server = "{SERVER}", tool = "{TOOL}" }}'


def _read_provider(text: str):
    try:
        import tomllib
    except ModuleNotFoundError:
        return "unknown"
    try:
        data = tomllib.loads(text)
    except Exception:
        return "unknown"
    tui = data.get("tui")
    if not isinstance(tui, dict):
        return None
    return tui.get("status_line_provider")


def _replace_or_insert(text: str) -> str | None:
    lines = text.splitlines()
    header = None
    for index, line in enumerate(lines):
        if re.match(r"^\s*\[tui\]\s*(?:#.*)?$", line):
            header = index
            break

    if header is None:
        prefix = text.rstrip()
        return (prefix + "\n\n" if prefix else "") + f"[tui]\n{VALUE_LINE}\n"

    end = len(lines)
    for index in range(header + 1, len(lines)):
        if re.match(r"^\s*\[", lines[index]):
            end = index
            break

    key_re = re.compile(r"^(\s*)status_line_provider\s*=")
    for index in range(header + 1, end):
        match = key_re.match(lines[index])
        if match:
            lines[index] = f"{match.group(1)}{VALUE_LINE}"
            return "\n".join(lines) + ("\n" if text.endswith("\n") else "")

    lines.insert(header + 1, VALUE_LINE)
    return "\n".join(lines) + ("\n" if text.endswith("\n") else "")


def configure(path: Path) -> tuple[str, int]:
    if not path.is_file():
        return "missing", 1
    original = path.read_text(encoding="utf-8")
    current = _read_provider(original)
    if current == EXPECTED:
        return "unchanged", 0
    if current not in (None, "default"):
        return "conflict", 4

    updated = _replace_or_insert(original)
    if updated is None:
        return "conflict", 4
    if _read_provider(updated) != EXPECTED:
        return "invalid", 2
    path.write_text(updated, encoding="utf-8")
    return "changed", 0


def main() -> None:
    if len(sys.argv) != 2:
        print("usage: install_statusline.py <config.toml>", file=sys.stderr)
        raise SystemExit(2)
    status, code = configure(Path(sys.argv[1]).expanduser())
    print(status)
    raise SystemExit(code)


if __name__ == "__main__":
    main()
