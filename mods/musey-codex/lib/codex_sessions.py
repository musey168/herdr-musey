#!/usr/bin/env python3
"""Codex 会话列表（musey-codex 面板的数据层）。

列表走 Codex 官方的 app-server JSON-RPC（`codex app-server --stdio` 的 thread/list）；
和 Herdr 里已经打开的 Codex 标签、官方 statusline 快照的匹配沿用 musey-monitor 的
codex_context。app-server 起不来时退回只读 state sqlite。只读这台 Mac 的数据。
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

MONITOR_LIB = Path(__file__).resolve().parents[2] / "musey-monitor" / "lib"
if str(MONITOR_LIB) not in sys.path:
    sys.path.insert(0, str(MONITOR_LIB))

import codex_context  # noqa: E402

RPC_TIMEOUT = 8.0
PAGE_SIZE = 100
RECENT_PAGES = 2
ARCHIVED_PAGES = 1


def codex_home_dir() -> Path:
    value = os.environ.get("CODEX_HOME")
    return Path(value).expanduser() if value else Path.home() / ".codex"


def find_codex() -> str | None:
    found = shutil.which("codex")
    if found:
        return found
    local = Path.home() / ".local" / "bin" / "codex"
    return str(local) if local.exists() else None


def _ms(value) -> int | None:
    number = codex_context._as_int(value)
    if number is None:
        return None
    return number if number > 1_000_000_000_000 else number * 1000


def _status_type(value) -> str | None:
    if isinstance(value, dict):
        return codex_context._as_text(value.get("type"))
    return codex_context._as_text(value)


def thread_record(row: dict) -> dict | None:
    """app-server `thread/list` 的一行 -> 面板用的一条。"""
    thread_id = codex_context._as_text(row.get("id"))
    if not thread_id:
        return None
    name = codex_context._as_text(row.get("name"))
    preview = codex_context._as_text(row.get("preview"))
    git = row.get("gitInfo") if isinstance(row.get("gitInfo"), dict) else None
    updated = (
        _ms(row.get("updatedAt"))
        or _ms(row.get("recencyAt"))
        or _ms(row.get("createdAt"))
        or 0
    )
    return {
        "id": thread_id,
        "name": name or preview or "未命名会话",
        "preview": preview,
        "cwd": codex_context._as_text(row.get("cwd")),
        "model": codex_context._as_text(row.get("model")),
        "reasoning": codex_context._as_text(row.get("reasoningEffort")),
        "updatedAt": updated,
        "createdAt": _ms(row.get("createdAt")) or 0,
        "branch": codex_context._as_text(git.get("branch")) if git else None,
        "status": _status_type(row.get("status")),
        "open": None,
        "context": None,
    }


class AppServer:
    """一次性的 `codex app-server --stdio` 会话。"""

    def __init__(self, binary: str, timeout: float = RPC_TIMEOUT):
        self.proc = subprocess.Popen(
            [binary, "app-server", "--stdio"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
        )
        self._id = 0
        self._timer = threading.Timer(timeout, self._kill)
        self._timer.daemon = True
        self._timer.start()

    def _kill(self):
        try:
            self.proc.kill()
        except OSError:
            pass

    def send(self, payload: dict) -> None:
        self.proc.stdin.write(json.dumps(payload) + "\n")
        self.proc.stdin.flush()

    def call(self, method: str, params: dict | None = None):
        self._id += 1
        wanted = self._id
        payload = {"jsonrpc": "2.0", "id": wanted, "method": method}
        if params is not None:
            payload["params"] = params
        self.send(payload)
        for line in self.proc.stdout:
            line = line.strip()
            if not line:
                continue
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if message.get("id") != wanted:
                continue
            if "error" in message:
                raise RuntimeError(str(message["error"]))
            return message.get("result")
        raise RuntimeError("codex app-server 没有响应")

    def close(self) -> None:
        self._timer.cancel()
        try:
            self.proc.stdin.close()
        except OSError:
            pass
        try:
            self.proc.terminate()
            self.proc.wait(timeout=1)
        except Exception:
            self._kill()


def app_server_threads(archived: bool) -> tuple[list[dict], bool] | None:
    """`thread/list` 翻页取最近会话；codex 不在或协议出错返回 None。"""
    binary = find_codex()
    if not binary:
        return None
    pages = ARCHIVED_PAGES if archived else RECENT_PAGES
    server = AppServer(binary)
    try:
        server.call("initialize", {"clientInfo": {"name": "musey-codex", "version": "0.1.0"}})
        server.send({"jsonrpc": "2.0", "method": "initialized"})
        threads: list[dict] = []
        cursor = None
        has_more = False
        for _ in range(pages):
            params = {
                "limit": PAGE_SIZE,
                "archived": archived,
                "sortKey": "updated_at",
                "sortDirection": "desc",
                "useStateDbOnly": True,
            }
            if cursor:
                params["cursor"] = cursor
            result = server.call("thread/list", params) or {}
            for row in result.get("data") or []:
                record = thread_record(row) if isinstance(row, dict) else None
                if record:
                    threads.append(record)
            cursor = result.get("nextCursor")
            has_more = bool(cursor)
            if not cursor:
                break
        return threads, has_more
    except Exception:
        return None
    finally:
        server.close()


def sqlite_threads(codex_home: Path, archived: bool) -> tuple[list[dict], bool]:
    """app-server 用不了时的兜底：codex_context 只读 state sqlite 的未归档列表。"""
    if archived:
        return [], False
    records = []
    for row in codex_context.load_threads(codex_home)[:PAGE_SIZE]:
        records.append(
            {
                "id": row.get("threadId"),
                "name": codex_context._as_text(row.get("title")) or "未命名会话",
                "preview": None,
                "cwd": codex_context._as_text(row.get("cwd")),
                "model": codex_context._as_text(row.get("model")),
                "reasoning": codex_context._as_text(row.get("reasoning")),
                "updatedAt": int(row.get("updatedAt") or 0),
                "createdAt": 0,
                "branch": None,
                "status": None,
                "open": None,
                "context": None,
            }
        )
    return [record for record in records if record["id"]], False


def merge_sessions(threads: list[dict], sessions: list[dict], targets: list[dict], now_ms: int) -> list[dict]:
    """把 Herdr 里打开着的 Codex 标签（含官方快照的上下文）并进会话列表。"""
    by_terminal = {target.get("terminal"): target for target in targets if target.get("terminal")}
    by_id = {thread["id"]: thread for thread in threads}
    extra: list[dict] = []
    for session in sessions:
        if not isinstance(session, dict):
            continue
        thread_id = codex_context._as_text(session.get("threadId"))
        if not thread_id:
            continue
        record = by_id.get(thread_id)
        if record is None:
            record = {
                "id": thread_id,
                "name": codex_context._as_text(session.get("title")) or "未命名会话",
                "preview": None,
                "cwd": codex_context._as_text(session.get("cwd")),
                "model": codex_context._as_text(session.get("model")),
                "reasoning": codex_context._as_text(session.get("reasoning")),
                "updatedAt": codex_context._as_int(session.get("usageAt")) or now_ms,
                "createdAt": 0,
                "branch": None,
                "status": None,
                "open": None,
                "context": None,
            }
            by_id[thread_id] = record
            extra.append(record)
        target = by_terminal.get(codex_context._as_text(session.get("terminal")) or "") or {}
        record["open"] = {
            "terminal": session.get("terminal"),
            "state": codex_context._as_text(target.get("status")),
            "focused": bool(session.get("focused")),
            "pane": target.get("pane"),
            "space": target.get("space"),
            "tab": target.get("tab"),
        }
        record["context"] = {
            "usedTokens": session.get("usedTokens"),
            "contextWindow": session.get("contextWindow"),
            "usedPercent": session.get("usedPercent"),
            "remainingTokens": session.get("remainingTokens"),
            "usageAt": session.get("usageAt"),
            "seenAt": session.get("seenAt"),
            "source": session.get("source"),
        }
    return threads + extra


def collect(
    app_home: Path,
    codex_home: Path,
    targets: list[dict],
    selected_terminal: str | None,
    archived: bool,
    fetch=None,
) -> dict:
    now_ms = int(time.time() * 1000)
    fetched = fetch(archived) if fetch else app_server_threads(archived)
    source = "app-server"
    if fetched is None:
        source = "sqlite"
        fetched = sqlite_threads(codex_home, archived)
    threads, has_more = fetched

    context = codex_context.collect_context(app_home, codex_home, targets, selected_terminal)
    sessions = context.get("sessions") if isinstance(context, dict) else None
    merged = merge_sessions(
        [dict(thread) for thread in threads],
        sessions if isinstance(sessions, list) else [],
        targets,
        now_ms,
    )

    seen = set()
    unique = []
    for thread in sorted(
        merged,
        key=lambda item: (int(item.get("updatedAt") or 0), item.get("id") or ""),
        reverse=True,
    ):
        if thread["id"] in seen:
            continue
        seen.add(thread["id"])
        unique.append(thread)

    return {
        "updatedAt": now_ms,
        "archived": bool(archived),
        "source": source,
        "hasMore": bool(has_more),
        "error": None,
        "threads": unique,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--app-home", required=True)
    parser.add_argument("--targets-json", default="[]")
    parser.add_argument("--selected-terminal", default="")
    parser.add_argument("--archived", action="store_true")
    args = parser.parse_args()
    try:
        targets = json.loads(args.targets_json or "[]")
        if not isinstance(targets, list):
            raise ValueError("targets must be a list")
        targets = [target for target in targets if isinstance(target, dict)]
        result = collect(
            Path(args.app_home).expanduser(),
            codex_home_dir(),
            targets,
            args.selected_terminal or None,
            args.archived,
        )
    except Exception as error:
        result = {
            "updatedAt": int(time.time() * 1000),
            "archived": bool(args.archived),
            "source": None,
            "hasMore": False,
            "error": str(error) or error.__class__.__name__,
            "threads": [],
        }
    sys.stdout.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
