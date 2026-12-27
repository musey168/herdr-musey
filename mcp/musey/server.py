#!/usr/bin/env python3
"""musey 本机 MCP server（stdio，逐行 JSON-RPC 2.0）。

只用 Python 标准库；只读工具读取本机 Herdr app home 与 Codex 数据；
受控动作工具只调用固定参数的 codex 子命令，或向 musey 待办文件追加一条任务。
不联网、不执行任意命令，不返回密钥。日志只写 stderr，stdout 只输出 JSON-RPC 响应。
"""

from __future__ import annotations

import importlib
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path

PROTOCOL_VERSION = "2025-06-18"
SERVER_NAME = "musey"
SERVER_VERSION = "0.1.0"
DEFAULT_LIMIT = 20
MAX_LIMIT = 50
MAX_ROLLOUT_SUMMARIES = 5
MAX_MESSAGE_CHARS = 20000
MAX_TODO_TITLE = 200
MAX_TODO_NOTES = 4000
MAX_TODO_TAGS = 20
MAX_TODO_TAG_CHARS = 40
MAX_TODO_PROJECT = 100
CODEX_TIMEOUT_SEC = 12
EARLIEST_DUE_MS = 946_684_800_000
LATEST_DUE_MS = 4_102_444_800_000

UUID_RE = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
    re.IGNORECASE,
)
QUEUED_RE = re.compile(r"Queued message (\S+) for thread (\S+)\.")

READ_ONLY = {
    "readOnlyHint": True,
    "destructiveHint": False,
    "openWorldHint": False,
}

ACTION = {
    "readOnlyHint": False,
    "destructiveHint": False,
    "idempotentHint": False,
    "openWorldHint": False,
}

ARCHIVE_ACTION = {
    "readOnlyHint": False,
    "destructiveHint": True,
    "idempotentHint": True,
    "openWorldHint": False,
}

IDEMPOTENT_ACTION = {
    "readOnlyHint": False,
    "destructiveHint": False,
    "idempotentHint": True,
    "openWorldHint": False,
}

INSTRUCTIONS = (
    "musey 本机 MCP：只读工具读取本机 Codex 会话、上下文用量、待办、会话归档和定时任务状态；"
    "受控动作工具可向 Codex 会话排队发话、归档或恢复会话、添加待办。"
    "动作工具只调用固定参数的本机 codex 子命令或写入 musey 待办文件，不提供任意命令执行；"
    "输出条数与长度有上限，不返回密钥、token 或完整对话，也不回显 codex 的 stderr 原文；"
    "不要向工具索取或回显密钥。执行动作工具前请先向用户确认。"
)

TOOLS = [
    {
        "name": "sessions_list",
        "title": "Codex 会话列表",
        "description": "列出本机 Codex 会话，可按关键词过滤；默认 20 条，最多 50 条。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "archived": {"type": "boolean", "description": "是否查看已归档会话"},
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": MAX_LIMIT,
                    "description": "最多返回条数，默认 20",
                },
                "query": {"type": "string", "description": "按标题、预览、目录、模型、分支过滤"},
            },
        },
        "annotations": dict(READ_ONLY),
    },
    {
        "name": "session_context",
        "title": "Codex 会话上下文",
        "description": "查看会话上下文用量；优先官方快照，必要时只读 rollout 摘要，不返回对话原文。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "thread_id": {"type": "string", "description": "会话 id；省略时返回最近多个会话"},
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": MAX_LIMIT,
                    "description": "最多返回条数，默认 20",
                },
            },
        },
        "annotations": dict(READ_ONLY),
    },
    {
        "name": "todo_list",
        "title": "待办列表",
        "description": "只读列出 musey 待办；默认查看未完成未归档的全部待办，最多 50 条。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "view": {
                    "type": "string",
                    "enum": ["today", "upcoming", "all", "done", "archived"],
                    "description": "视图，默认 all",
                },
                "query": {"type": "string", "description": "按标题、备注、标签、项目搜索"},
                "tag": {"type": "string", "description": "按标签精确过滤"},
                "project": {"type": "string", "description": "按项目精确过滤"},
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": MAX_LIMIT,
                    "description": "最多返回条数，默认 20",
                },
            },
        },
        "annotations": dict(READ_ONLY),
    },
    {
        "name": "archive_list",
        "title": "会话归档列表",
        "description": "只读列出 musey 会话归档记录，不恢复、不删除；最多 50 条。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": MAX_LIMIT,
                    "description": "最多返回条数，默认 20",
                },
            },
        },
        "annotations": dict(READ_ONLY),
    },
    {
        "name": "scheduler_list",
        "title": "定时任务列表",
        "description": "只读列出定时任务文件、暂停状态和最近一次历史状态；不执行任务，不预测下次运行时间。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": MAX_LIMIT,
                    "description": "最多返回条数，默认 20",
                },
            },
        },
        "annotations": dict(READ_ONLY),
    },
    {
        "name": "codex_queue",
        "title": "向 Codex 会话发话",
        "description": "向指定 Codex 会话排队一条消息；只接受标准 UUID 和非空消息（最长 20000 字），调用 codex queue，不回显 stderr 原文。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "threadId": {"type": "string", "description": "目标会话 id（标准 UUID）"},
                "message": {
                    "type": "string",
                    "description": f"要排队的消息，非空，最长 {MAX_MESSAGE_CHARS} 字",
                },
            },
            "required": ["threadId", "message"],
        },
        "annotations": dict(ACTION),
    },
    {
        "name": "codex_archive",
        "title": "归档 Codex 会话",
        "description": "按标准 UUID 归档一个 Codex 会话（codex archive）；修改现有归档状态，可用 codex_unarchive 恢复。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "threadId": {"type": "string", "description": "目标会话 id（标准 UUID）"},
            },
            "required": ["threadId"],
        },
        "annotations": dict(ARCHIVE_ACTION),
    },
    {
        "name": "codex_unarchive",
        "title": "恢复 Codex 会话归档",
        "description": "按标准 UUID 恢复一个已归档的 Codex 会话（codex unarchive）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "threadId": {"type": "string", "description": "目标会话 id（标准 UUID）"},
            },
            "required": ["threadId"],
        },
        "annotations": dict(IDEMPOTENT_ACTION),
    },
    {
        "name": "todo_add",
        "title": "添加待办",
        "description": "向 musey 待办追加一条任务；写前重读 tasks.json 并保留其它任务和字段，用 tmp + rename 原子写入。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": f"标题，必填，最长 {MAX_TODO_TITLE} 字"},
                "due": {
                    "anyOf": [{"type": "integer"}, {"type": "string"}],
                    "description": "截止时间：毫秒时间戳或 ISO 8601 日期/时间（如 2026-12-29 或 2026-12-29 15:00）；省略表示无日期",
                },
                "priority": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 3,
                    "description": "优先级：0 无、1 低、2 中、3 高，默认 0",
                },
                "tags": {
                    "type": "array",
                    "items": {"type": "string"},
                    "maxItems": MAX_TODO_TAGS,
                    "description": f"标签，最多 {MAX_TODO_TAGS} 个，每个最长 {MAX_TODO_TAG_CHARS} 字",
                },
                "project": {"type": "string", "description": f"项目，最长 {MAX_TODO_PROJECT} 字"},
                "notes": {"type": "string", "description": f"备注，最长 {MAX_TODO_NOTES} 字"},
            },
            "required": ["title"],
        },
        "annotations": dict(ACTION),
    },
]

_module_cache: dict[str, object] = {}


def _log(message: str) -> None:
    try:
        sys.stderr.write(f"musey-mcp: {message}\n")
        sys.stderr.flush()
    except Exception:
        pass


def _app_home() -> Path:
    value = os.environ.get("HERDR_APP_HOME")
    return Path(value).expanduser() if value else Path.home() / ".config" / "herdr-app"


def _codex_home() -> Path:
    value = os.environ.get("CODEX_HOME")
    return Path(value).expanduser() if value else Path.home() / ".codex"


def _as_int(value):
    if isinstance(value, bool) or value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        return None


def _first_int(*values):
    for value in values:
        number = _as_int(value)
        if number is not None:
            return number
    return None


def _as_text(value):
    return value.strip() if isinstance(value, str) and value.strip() else None


def _clip(value, limit: int = 200):
    text = _as_text(value)
    if text is None:
        return None
    if len(text) > limit:
        return text[: max(limit - 1, 1)] + "…"
    return text


def _as_bool(value, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in ("true", "1", "yes"):
            return True
        if lowered in ("false", "0", "no", ""):
            return False
    if isinstance(value, int):
        return value != 0
    return default


def _limit(value, default: int = DEFAULT_LIMIT, maximum: int = MAX_LIMIT) -> int:
    if isinstance(value, bool) or value is None:
        return default
    try:
        number = int(value)
    except (TypeError, ValueError, OverflowError):
        return default
    if number <= 0:
        return default
    return min(number, maximum)


def _read_json(path: Path):
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None, None
    except (OSError, UnicodeDecodeError):
        return None, "读取失败"
    try:
        return json.loads(raw), None
    except ValueError:
        return None, "JSON 解析失败"


def _read_shared():
    data, error = _read_json(_app_home() / "shared.json")
    if error:
        return {}, "共享状态无法解析"
    if not isinstance(data, dict):
        return {}, None
    return data, None


def _module_bases() -> list[Path]:
    bases: list[Path] = []
    for path in (Path(__file__).resolve().parents[2], _app_home()):
        try:
            resolved = path.resolve()
        except OSError:
            resolved = path
        if resolved not in bases:
            bases.append(resolved)
    return bases


def _load_module(name: str, relative_path: tuple[str, ...]):
    if name in _module_cache:
        return _module_cache[name]
    if name in sys.modules:
        _module_cache[name] = sys.modules[name]
        return sys.modules[name]
    for base in _module_bases():
        path = base.joinpath(*relative_path)
        if not path.is_file():
            continue
        parent = str(path.parent)
        if parent not in sys.path:
            sys.path.insert(0, parent)
        try:
            module = importlib.import_module(name)
        except Exception as error:
            _log(f"load {name} failed: {error.__class__.__name__}: {error}")
            return None
        _module_cache[name] = module
        return module
    return None


def _session_row(record: dict) -> dict | None:
    thread_id = _as_text(record.get("id"))
    if not thread_id:
        return None
    return {
        "id": thread_id,
        "name": _clip(record.get("name"), 120),
        "preview": _clip(record.get("preview"), 240),
        "cwd": _clip(record.get("cwd"), 300),
        "model": _as_text(record.get("model")),
        "branch": _as_text(record.get("branch")),
        "status": _as_text(record.get("status")),
        "updatedAt": _as_int(record.get("updatedAt")),
    }


def sessions_list(arguments: dict) -> dict:
    archived = _as_bool(arguments.get("archived"))
    limit = _limit(arguments.get("limit"))
    query = _clip(arguments.get("query"), 200)
    words = query.lower().split() if query else []

    module = _load_module("codex_sessions", ("mods", "musey-codex", "lib", "codex_sessions.py"))
    if module is None:
        return {
            "archived": archived,
            "source": None,
            "total": 0,
            "hasMore": False,
            "threads": [],
            "error": "会话数据模块不可用",
        }

    records: list[dict] = []
    source = None
    fetch_has_more = False
    error = None

    try:
        fetched = module.app_server_threads(archived)
    except Exception as exc:
        _log(f"app_server_threads failed: {exc.__class__.__name__}: {exc}")
        fetched = None
    if isinstance(fetched, tuple) and len(fetched) == 2:
        records = fetched[0] if isinstance(fetched[0], list) else []
        fetch_has_more = bool(fetched[1])
        source = "app-server"
    else:
        try:
            fetched = module.sqlite_threads(_codex_home(), archived)
            records = fetched[0] if isinstance(fetched, tuple) and isinstance(fetched[0], list) else []
            fetch_has_more = bool(fetched[1]) if isinstance(fetched, tuple) and len(fetched) > 1 else False
            source = "sqlite"
        except Exception as exc:
            _log(f"sqlite_threads failed: {exc.__class__.__name__}: {exc}")
            records = []
            source = None
            error = "会话列表暂时不可用"

    rows = []
    for record in records:
        if not isinstance(record, dict):
            continue
        row = _session_row(record)
        if row is None:
            continue
        if words:
            haystack = " ".join(
                value
                for value in (
                    row.get("id"),
                    row.get("name"),
                    row.get("preview"),
                    row.get("cwd"),
                    row.get("model"),
                    row.get("branch"),
                )
                if value
            ).lower()
            if not all(word in haystack for word in words):
                continue
        rows.append(row)

    rows.sort(key=lambda row: (row.get("updatedAt") or 0, row.get("id") or ""), reverse=True)
    total = len(rows)
    result = {
        "archived": archived,
        "source": source,
        "total": total,
        "hasMore": bool(fetch_has_more or total > limit),
        "threads": rows[:limit],
    }
    if error:
        result["error"] = error
    return result


def _context_snapshot_dir() -> Path:
    return _app_home() / "data" / "musey-monitor" / "codex-context"


def _load_snapshots(directory: Path, context_module) -> dict[str, dict]:
    if context_module is not None:
        try:
            snapshots = context_module.load_official_snapshots(directory)
            if isinstance(snapshots, dict):
                return {
                    key: value
                    for key, value in snapshots.items()
                    if isinstance(key, str) and isinstance(value, dict)
                }
        except Exception as exc:
            _log(f"load_official_snapshots failed: {exc.__class__.__name__}: {exc}")

    snapshots: dict[str, dict] = {}
    if not directory.is_dir():
        return snapshots
    try:
        paths = sorted(directory.glob("*.json"), key=lambda path: path.stat().st_mtime, reverse=True)[:80]
    except OSError:
        return snapshots
    for path in paths:
        data, error = _read_json(path)
        if error or not isinstance(data, dict):
            continue
        thread_id = _as_text(data.get("threadId"))
        if thread_id:
            snapshots[thread_id] = data
    return snapshots


def _make_context_item(thread_id: str, snapshot=None, thread=None, summary=None, source=None, percent_fn=None) -> dict:
    snapshot = snapshot if isinstance(snapshot, dict) else {}
    thread = thread if isinstance(thread, dict) else {}
    summary = summary if isinstance(summary, dict) else {}
    used = _first_int(snapshot.get("usedTokens"), summary.get("usedTokens"))
    window = _first_int(snapshot.get("contextWindow"), summary.get("contextWindow"))
    percent = _first_int(snapshot.get("usedPercent"), summary.get("usedPercent"))
    if percent is None and percent_fn is not None:
        try:
            percent = percent_fn(used, window)
        except Exception:
            percent = None
    updated = _first_int(
        snapshot.get("usageAt"),
        snapshot.get("seenAt"),
        summary.get("usageAt"),
        thread.get("updatedAt"),
    )
    title = _clip(snapshot.get("title") or thread.get("title"), 160)
    model = (
        _as_text(snapshot.get("model"))
        or _as_text(summary.get("model"))
        or _as_text(thread.get("model"))
    )
    return {
        "source": source,
        "row": {
            "threadId": thread_id,
            "title": title,
            "model": model,
            "usedTokens": used,
            "contextWindow": window,
            "usedPercent": _as_int(percent),
            "state": _as_text(snapshot.get("state")),
            "updatedAt": updated,
        },
    }


def _load_threads(context_module, codex_home: Path) -> list[dict]:
    try:
        threads = context_module.load_threads(codex_home)
    except Exception as exc:
        _log(f"load_threads failed: {exc.__class__.__name__}: {exc}")
        return []
    if not isinstance(threads, list):
        return []
    return [thread for thread in threads if isinstance(thread, dict)]


def _find_thread(context_module, codex_home: Path, thread_id: str):
    for thread in _load_threads(context_module, codex_home):
        if _as_text(thread.get("threadId")) == thread_id:
            return thread
    return None


def _log_context_item(context_module, thread, now_ms: int, percent_fn):
    if context_module is None or not isinstance(thread, dict):
        return None
    thread_id = _as_text(thread.get("threadId"))
    if not thread_id:
        return None
    rollout_path = _as_text(thread.get("rolloutPath"))
    summary = None
    if rollout_path:
        try:
            summary = context_module.summarize_rollout(Path(rollout_path), now_ms)
        except Exception as exc:
            _log(f"summarize_rollout failed: {exc.__class__.__name__}: {exc}")
    if not isinstance(summary, dict):
        return None
    return _make_context_item(thread_id, thread=thread, summary=summary, source="logs", percent_fn=percent_fn)


def session_context(arguments: dict) -> dict:
    thread_id = _as_text(arguments.get("thread_id"))
    limit = _limit(arguments.get("limit"))
    context_module = _load_module(
        "codex_context", ("mods", "musey-monitor", "lib", "codex_context.py")
    )
    snapshots = _load_snapshots(_context_snapshot_dir(), context_module)
    percent_fn = getattr(context_module, "_context_percent", None) if context_module is not None else None
    now_ms = int(time.time() * 1000)

    if thread_id:
        snapshot = snapshots.get(thread_id)
        if isinstance(snapshot, dict):
            item = _make_context_item(thread_id, snapshot=snapshot, source="official", percent_fn=percent_fn)
        elif context_module is not None:
            item = _log_context_item(
                context_module, _find_thread(context_module, _codex_home(), thread_id), now_ms, percent_fn
            )
        else:
            item = None
        items = [item] if item is not None else []
    else:
        items = []
        for snapshot in snapshots.values():
            tid = _as_text(snapshot.get("threadId"))
            if tid:
                items.append(
                    _make_context_item(tid, snapshot=snapshot, source="official", percent_fn=percent_fn)
                )
        items.sort(key=lambda item: _first_int(item["row"].get("updatedAt")) or 0, reverse=True)
        if context_module is not None and len(items) < limit:
            threads = _load_threads(context_module, _codex_home())
            threads.sort(key=lambda thread: _first_int(thread.get("updatedAt")) or 0, reverse=True)
            seen = {item["row"]["threadId"] for item in items}
            attempts = 0
            for thread in threads:
                if len(items) >= limit or attempts >= MAX_ROLLOUT_SUMMARIES:
                    break
                tid = _as_text(thread.get("threadId"))
                if not tid or tid in seen:
                    continue
                attempts += 1
                item = _log_context_item(context_module, thread, now_ms, percent_fn)
                if item is not None:
                    items.append(item)
                    seen.add(tid)

    sources = {item["source"] for item in items if item.get("source")}
    if not sources:
        source = None
    elif len(sources) == 1:
        source = next(iter(sources))
    else:
        source = "mixed"
    total = len(items)
    rows = [item["row"] for item in items[:limit]]
    return {
        "source": source,
        "total": total,
        "hasMore": total > limit,
        "sessions": rows,
    }


def _todo_store(app_home: Path):
    data, error = _read_json(app_home / "data" / "musey-todo" / "tasks.json")
    if error:
        return [], "待办数据无法解析"
    if data is None:
        return [], None
    if not isinstance(data, dict):
        return [], "待办数据格式无效"
    raw_tasks = data.get("tasks")
    if not isinstance(raw_tasks, list):
        return [], None

    tasks = []
    for task in raw_tasks:
        if not isinstance(task, dict):
            continue
        title = _clip(task.get("title"), 200)
        if title is None:
            continue
        priority = _as_int(task.get("priority"))
        if priority not in (0, 1, 2, 3):
            priority = 0
        raw_tags = task.get("tags") if isinstance(task.get("tags"), list) else []
        tags = []
        for tag in raw_tags:
            text = _clip(tag, 40)
            if text:
                tags.append(text)
        tasks.append(
            {
                "id": _as_text(task.get("id")),
                "title": title,
                "notes": _as_text(task.get("notes")) or "",
                "due": _as_int(task.get("due")),
                "allDay": _as_bool(task.get("allDay"), default=True),
                "priority": priority,
                "tags": tags,
                "project": _as_text(task.get("project")) or "",
                "done": _as_bool(task.get("done")),
                "doneAt": _as_int(task.get("doneAt")) or 0,
                "archived": _as_bool(task.get("archived")),
                "createdAt": _as_int(task.get("createdAt")) or 0,
                "updatedAt": _as_int(task.get("updatedAt")) or 0,
            }
        )
    return tasks, None


def todo_list(arguments: dict) -> dict:
    limit = _limit(arguments.get("limit"))
    view = _as_text(arguments.get("view")) or "all"
    if view not in ("today", "upcoming", "all", "done", "archived"):
        view = "all"
    query = _clip(arguments.get("query"), 200)
    tag = _as_text(arguments.get("tag"))
    project = _as_text(arguments.get("project"))

    tasks, error = _todo_store(_app_home())
    pool = list(tasks)
    if query:
        words = query.lower().split()
        pool = [
            task
            for task in pool
            if all(
                word
                in f"{task['title']} {task['notes']} {' '.join(task['tags'])} {task['project']}".lower()
                for word in words
            )
        ]
    if tag:
        pool = [task for task in pool if tag in task["tags"]]
    if project:
        pool = [task for task in pool if task["project"] == project]

    now = datetime.now()
    day_start = int(now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)
    day_end = day_start + 86_400_000 - 1

    if view == "today":
        pool = [
            task
            for task in pool
            if not task["archived"]
            and not task["done"]
            and task["due"] is not None
            and task["due"] <= day_end
        ]
    elif view == "upcoming":
        pool = [
            task
            for task in pool
            if not task["archived"]
            and not task["done"]
            and task["due"] is not None
            and task["due"] > day_end
        ]
    elif view == "done":
        pool = [task for task in pool if not task["archived"] and task["done"]]
    elif view == "archived":
        pool = [task for task in pool if task["archived"]]
    else:
        pool = [task for task in pool if not task["archived"] and not task["done"]]

    if view == "done":
        pool.sort(key=lambda task: task["doneAt"], reverse=True)
    elif view == "archived":
        pool.sort(key=lambda task: task["updatedAt"], reverse=True)
    else:
        pool.sort(
            key=lambda task: (
                -task["priority"],
                task["due"] if task["due"] is not None else float("inf"),
                task["createdAt"],
            )
        )

    total = len(pool)
    rows = [
        {
            "id": task["id"],
            "title": task["title"],
            "due": task["due"],
            "allDay": task["allDay"],
            "priority": task["priority"],
            "tags": task["tags"],
            "project": task["project"],
            "done": task["done"],
            "archived": task["archived"],
        }
        for task in pool[:limit]
    ]
    result = {"view": view, "total": total, "hasMore": total > limit, "tasks": rows}
    if error:
        result["error"] = error
    return result


def archive_list(arguments: dict) -> dict:
    limit = _limit(arguments.get("limit"))
    shared, error = _read_shared()
    if error:
        return {"total": 0, "hasMore": False, "archives": [], "error": error}
    raw = shared.get("musey.archive")
    if not isinstance(raw, list):
        return {"total": 0, "hasMore": False, "archives": []}

    archives = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        archive_id = _as_text(item.get("id"))
        if not archive_id:
            continue
        panes = []
        raw_panes = item.get("panes") if isinstance(item.get("panes"), list) else []
        for pane in raw_panes:
            if not isinstance(pane, dict):
                continue
            panes.append(
                {
                    "cwd": _clip(pane.get("cwd"), 300),
                    "app": _as_text(pane.get("app")),
                }
            )
        archives.append(
            {
                "id": archive_id,
                "title": _clip(item.get("title"), 200),
                "at": _as_int(item.get("at")),
                "spaceName": _clip(item.get("spaceName"), 120),
                "tabName": _clip(item.get("tabName"), 200),
                "machine": _as_text(item.get("machine")),
                "panes": panes,
            }
        )
    archives.sort(key=lambda item: item.get("at") or 0, reverse=True)
    total = len(archives)
    return {
        "total": total,
        "hasMore": total > limit,
        "archives": archives[:limit],
    }


def scheduler_list(arguments: dict) -> dict:
    limit = _limit(arguments.get("limit"))
    shared, error = _read_shared()
    paused_map = shared.get("scheduler.paused")
    if not isinstance(paused_map, dict):
        paused_map = {}
    history = shared.get("scheduler.history")
    if not isinstance(history, list):
        history = []

    latest = {}
    for row in history:
        if not isinstance(row, dict):
            continue
        bot = _as_text(row.get("bot"))
        if not bot:
            continue
        at = _as_int(row.get("at")) or 0
        current = latest.get(bot)
        if current is None or at > current[0]:
            latest[bot] = (at, row)

    jobs_dir = _app_home() / "mods" / "herdr-scheduler" / "jobs"
    jobs = []
    if jobs_dir.is_dir():
        try:
            paths = sorted(jobs_dir.iterdir(), key=lambda path: path.name)
        except OSError:
            paths = []
        for path in paths:
            if not path.is_file() or path.suffix != ".js":
                continue
            name = path.name[:-3]
            entry = latest.get(name)
            last_row = entry[1] if entry else {}
            jobs.append(
                {
                    "name": name,
                    "file": path.name,
                    "paused": bool(paused_map.get(name)),
                    "lastStatus": _as_text(last_row.get("status")),
                    "lastAt": _as_int(last_row.get("at")),
                }
            )

    total = len(jobs)
    result = {
        "total": total,
        "hasMore": total > limit,
        "jobs": jobs[:limit],
    }
    if error:
        result["error"] = error
    return result


QUEUE_ERROR_RULES = [
    (re.compile(r"is archived", re.IGNORECASE), "archived", "目标会话已归档，请先恢复归档再发话。"),
    (
        re.compile(r"queue cannot contain more than \d+ submissions", re.IGNORECASE),
        "full",
        "目标会话的待处理队列已满（最多 100 条），等它处理完再发。",
    ),
    (
        re.compile(r"direct app-server input is not allowed|does not support queued submissions", re.IGNORECASE),
        "refused",
        "该会话不接受发话。",
    ),
    (
        re.compile(
            r"requires experimentalApi|does not support thread/queue/add|"
            r"unknown variant `thread/queue/add`|method not found",
            re.IGNORECASE,
        ),
        "unsupported",
        "当前 Codex 服务不支持排队发话（thread/queue/add），请升级或重启 Codex。",
    ),
    (
        re.compile(r"already has an active writer", re.IGNORECASE),
        "busy",
        "目标会话正被另一个进程写入，稍后再试。",
    ),
    (
        re.compile(
            r"cannot queue through an embedded app server while a local app-server daemon is running",
            re.IGNORECASE,
        ),
        "daemon",
        "本机有 Codex 本地 daemon 在运行，暂时无法排队；请先关闭 daemon 再试。",
    ),
    (
        re.compile(r"--no-daemon cannot be used with codex queue", re.IGNORECASE),
        "cli",
        "Codex 启动参数与发话不兼容。",
    ),
    (
        re.compile(r"thread not found|no active session found", re.IGNORECASE),
        "missing",
        "找不到目标会话，可能已被删除。",
    ),
]


def _is_uuid(value) -> bool:
    return isinstance(value, str) and UUID_RE.fullmatch(value) is not None


def _find_codex() -> str | None:
    found = shutil.which("codex")
    if found:
        return found
    local = Path.home() / ".local" / "bin" / "codex"
    return str(local) if local.is_file() else None


def _codex_exec(arguments: list[str], timeout: int):
    binary = _find_codex()
    if binary is None:
        return None, "launch", "无法执行 codex 命令，请确认 Codex 已安装并可用。"
    try:
        proc = subprocess.run(
            [binary, *arguments],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            shell=False,
        )
    except subprocess.TimeoutExpired:
        return None, "timeout", None
    except OSError as exc:
        _log(f"codex exec failed: {exc.__class__.__name__}")
        return None, "launch", "无法执行 codex 命令，请确认 Codex 已安装并可用。"
    return proc, None, None


def codex_queue(arguments: dict) -> dict:
    thread_id = arguments.get("threadId")
    if not _is_uuid(thread_id):
        return {
            "ok": False,
            "kind": "invalid",
            "threadId": None,
            "error": "会话 ID 不是有效的 UUID，不能发话。",
        }
    message = arguments.get("message")
    if not isinstance(message, str):
        return {
            "ok": False,
            "kind": "invalid",
            "threadId": thread_id,
            "error": "消息必须是文本。",
        }
    body = message.strip()
    if not body:
        return {
            "ok": False,
            "kind": "invalid",
            "threadId": thread_id,
            "error": "消息不能为空。",
        }
    if len(body) > MAX_MESSAGE_CHARS:
        return {
            "ok": False,
            "kind": "invalid",
            "threadId": thread_id,
            "error": f"消息太长（最多 {MAX_MESSAGE_CHARS} 字）。",
        }

    proc, failure_kind, failure_error = _codex_exec(
        ["queue", "--thread", thread_id, f"--message={body}"],
        CODEX_TIMEOUT_SEC,
    )
    if proc is None:
        if failure_kind == "timeout":
            return {
                "ok": False,
                "kind": "timeout",
                "threadId": thread_id,
                "error": "发话超时：消息可能已经入队，不要重复发送，请先到目标会话确认。",
            }
        return {
            "ok": False,
            "kind": failure_kind or "launch",
            "threadId": thread_id,
            "error": failure_error or "无法执行 codex 命令，请确认 Codex 已安装并可用。",
        }

    stdout = proc.stdout if isinstance(proc.stdout, str) else ""
    stderr = proc.stderr if isinstance(proc.stderr, str) else ""
    if proc.returncode == 0:
        match = QUEUED_RE.search(stdout)
        if match:
            return {
                "ok": True,
                "kind": "queued",
                "threadId": thread_id,
                "queuedId": match.group(1),
                "error": None,
            }
        return {
            "ok": False,
            "kind": "unrecognized",
            "threadId": thread_id,
            "error": "codex queue 返回了无法识别的结果，请到目标会话确认是否已入队。",
        }

    text = f"{stderr}\n{stdout}"
    for pattern, kind, error in QUEUE_ERROR_RULES:
        if pattern.search(text):
            return {
                "ok": False,
                "kind": kind,
                "threadId": thread_id,
                "error": error,
            }
    code = proc.returncode if isinstance(proc.returncode, int) else "未知"
    return {
        "ok": False,
        "kind": "failed",
        "threadId": thread_id,
        "error": f"发话失败（退出码 {code}）。",
    }


def _codex_archive_action(arguments: dict, action: str) -> dict:
    thread_id = arguments.get("threadId")
    if not _is_uuid(thread_id):
        return {
            "ok": False,
            "kind": "invalid",
            "threadId": None,
            "error": "会话 ID 不是有效的 UUID，不能归档或恢复。",
        }
    archived = action == "archive"
    label = "归档" if archived else "恢复归档"
    proc, failure_kind, failure_error = _codex_exec([action, thread_id], CODEX_TIMEOUT_SEC)
    if proc is None:
        if failure_kind == "timeout":
            return {
                "ok": False,
                "kind": "timeout",
                "threadId": thread_id,
                "error": f"{label}超时：结果可能已经生效，请先到会话列表确认。",
            }
        return {
            "ok": False,
            "kind": failure_kind or "launch",
            "threadId": thread_id,
            "error": failure_error or "无法执行 codex 命令，请确认 Codex 已安装并可用。",
        }
    if proc.returncode == 0:
        return {
            "ok": True,
            "kind": "archived" if archived else "unarchived",
            "threadId": thread_id,
            "archived": archived,
            "error": None,
        }

    stdout = proc.stdout if isinstance(proc.stdout, str) else ""
    stderr = proc.stderr if isinstance(proc.stderr, str) else ""
    text = f"{stderr}\n{stdout}"
    if re.search(r"thread not found|no such (thread|session)|session not found", text, re.IGNORECASE):
        kind, error = "missing", "找不到目标会话，可能已被删除。"
    elif not archived and re.search(r"not archived|is not archived", text, re.IGNORECASE):
        kind, error = "not_archived", "目标会话当前未归档。"
    else:
        code = proc.returncode if isinstance(proc.returncode, int) else "未知"
        kind, error = "failed", f"{label}失败（退出码 {code}）。"
    return {
        "ok": False,
        "kind": kind,
        "threadId": thread_id,
        "error": error,
    }


def codex_archive(arguments: dict) -> dict:
    return _codex_archive_action(arguments, "archive")


def codex_unarchive(arguments: dict) -> dict:
    return _codex_archive_action(arguments, "unarchive")


_todo_seq = 0


def _base36(value: int) -> str:
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    if value <= 0:
        return "0"
    parts = []
    while value:
        value, remainder = divmod(value, 36)
        parts.append(digits[remainder])
    return "".join(reversed(parts))


def _new_todo_id(now_ms: int) -> str:
    global _todo_seq
    _todo_seq = (_todo_seq + 1) % 4096
    return f"t{_base36(now_ms)}{_base36(_todo_seq)}{_base36(random.randrange(1296))}"


def _parse_due(value):
    if value is None:
        return None, True, None
    if isinstance(value, bool):
        return None, True, "due 需要毫秒时间戳或 ISO 8601 日期/时间。"
    if isinstance(value, int):
        if value < EARLIEST_DUE_MS or value > LATEST_DUE_MS:
            return None, True, "due 需要毫秒时间戳（如 1798500000000）或 ISO 8601 日期/时间。"
        local = datetime.fromtimestamp(value / 1000)
        all_day = (local.hour, local.minute, local.second, local.microsecond) == (0, 0, 0, 0)
        return value, all_day, None
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None, True, None
        if len(text) > 40:
            return None, True, "due 格式无效，请用 YYYY-MM-DD 或 YYYY-MM-DD HH:MM。"
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            try:
                parsed = datetime.strptime(text, "%Y-%m-%d")
            except ValueError:
                return None, True, "due 日期无效。"
            return int(parsed.timestamp() * 1000), True, None
        iso = text[:-1] + "+00:00" if text.endswith(("Z", "z")) else text
        try:
            parsed = datetime.fromisoformat(iso)
        except ValueError:
            return None, True, "due 格式无效，请用 YYYY-MM-DD 或 YYYY-MM-DD HH:MM。"
        if parsed.tzinfo is None:
            parsed = parsed.astimezone()
        ms = int(parsed.timestamp() * 1000)
        if ms < EARLIEST_DUE_MS or ms > LATEST_DUE_MS:
            return None, True, "due 超出合理范围。"
        return ms, False, None
    return None, True, "due 需要毫秒时间戳或 ISO 8601 日期/时间。"


def _todo_tasks_path() -> Path:
    return _app_home() / "data" / "musey-todo" / "tasks.json"


def _read_todo_store(path: Path):
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return {"version": 1, "tasks": []}, None
    except (OSError, UnicodeDecodeError):
        return None, "待办数据无法读取，未写入。"
    try:
        data = json.loads(raw)
    except ValueError:
        return None, "待办数据无法解析，未写入。"
    if not isinstance(data, dict):
        return None, "待办数据格式无效，未写入。"
    tasks = data.get("tasks")
    if tasks is None:
        data["tasks"] = []
    elif not isinstance(tasks, list):
        return None, "待办数据格式无效（tasks 不是数组），未写入。"
    return data, None


def _write_todo_store(path: Path, data: dict) -> str | None:
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    tmp_path = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            mode = path.stat().st_mode & 0o777
        except OSError:
            mode = 0o600
        fd, tmp_name = tempfile.mkstemp(prefix=".tasks.", suffix=".tmp", dir=str(path.parent))
        tmp_path = Path(tmp_name)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(tmp_path, mode or 0o600)
        os.replace(tmp_path, path)
        tmp_path = None
    except OSError as exc:
        _log(f"todo write failed: {exc.__class__.__name__}")
        return "写入待办失败，请稍后重试。"
    finally:
        if tmp_path is not None:
            try:
                tmp_path.unlink()
            except OSError:
                pass
    return None


def todo_add(arguments: dict) -> dict:
    title_value = arguments.get("title")
    if not isinstance(title_value, str):
        return {"ok": False, "error": "标题必须是文本。"}
    title = title_value.strip()
    if not title:
        return {"ok": False, "error": "标题不能为空。"}
    if len(title) > MAX_TODO_TITLE:
        return {"ok": False, "error": f"标题太长（最多 {MAX_TODO_TITLE} 字）。"}

    notes_value = arguments.get("notes")
    if notes_value is None:
        notes = ""
    elif not isinstance(notes_value, str):
        return {"ok": False, "error": "notes 必须是文本。"}
    else:
        notes = notes_value.strip()
        if len(notes) > MAX_TODO_NOTES:
            return {"ok": False, "error": f"备注太长（最多 {MAX_TODO_NOTES} 字）。"}

    project_value = arguments.get("project")
    if project_value is None:
        project = ""
    elif not isinstance(project_value, str):
        return {"ok": False, "error": "project 必须是文本。"}
    else:
        project = project_value.strip()
        if len(project) > MAX_TODO_PROJECT:
            return {"ok": False, "error": f"project 太长（最多 {MAX_TODO_PROJECT} 字）。"}

    priority_value = arguments.get("priority")
    if priority_value is None:
        priority = 0
    elif (
        isinstance(priority_value, bool)
        or not isinstance(priority_value, int)
        or priority_value not in (0, 1, 2, 3)
    ):
        return {"ok": False, "error": "priority 只能是 0（无）、1（低）、2（中）、3（高）。"}
    else:
        priority = priority_value

    tags_value = arguments.get("tags")
    tags = []
    if tags_value is not None:
        if not isinstance(tags_value, list):
            return {"ok": False, "error": "tags 必须是字符串数组。"}
        if len(tags_value) > MAX_TODO_TAGS:
            return {"ok": False, "error": f"标签太多（最多 {MAX_TODO_TAGS} 个）。"}
        for raw_tag in tags_value:
            if not isinstance(raw_tag, str):
                return {"ok": False, "error": "tags 必须是字符串数组。"}
            tag = raw_tag.strip()
            if tag.startswith("#"):
                tag = tag[1:].strip()
            if not tag:
                continue
            if len(tag) > MAX_TODO_TAG_CHARS:
                return {"ok": False, "error": f"单个标签太长（最多 {MAX_TODO_TAG_CHARS} 字）。"}
            if tag not in tags:
                tags.append(tag)

    due, all_day, due_error = _parse_due(arguments.get("due"))
    if due_error:
        return {"ok": False, "error": due_error}

    path = _todo_tasks_path()
    data, read_error = _read_todo_store(path)
    if read_error:
        return {"ok": False, "error": read_error}
    tasks = data["tasks"]

    now_ms = int(time.time() * 1000)
    taken = {
        task.get("id")
        for task in tasks
        if isinstance(task, dict) and isinstance(task.get("id"), str)
    }
    task_id = _new_todo_id(now_ms)
    for _ in range(32):
        if task_id not in taken:
            break
        task_id = _new_todo_id(now_ms)
    else:
        return {"ok": False, "error": "生成待办 id 失败，未写入。"}

    task = {
        "id": task_id,
        "title": title,
        "notes": notes,
        "due": due,
        "allDay": all_day,
        "priority": priority,
        "tags": tags,
        "project": project,
        "done": False,
        "doneAt": None,
        "archived": False,
        "createdAt": now_ms,
        "updatedAt": now_ms,
        "repeat": "",
        "subtasks": [],
        "agent": None,
        "thread": None,
    }
    data["tasks"] = [task, *tasks]
    data.setdefault("version", 1)
    write_error = _write_todo_store(path, data)
    if write_error:
        return {"ok": False, "error": write_error}
    return {"ok": True, "task": task}


_TOOL_HANDLERS = {
    "sessions_list": sessions_list,
    "session_context": session_context,
    "todo_list": todo_list,
    "archive_list": archive_list,
    "scheduler_list": scheduler_list,
    "codex_queue": codex_queue,
    "codex_archive": codex_archive,
    "codex_unarchive": codex_unarchive,
    "todo_add": todo_add,
}


def _call_tool(name: str, arguments: dict) -> dict:
    handler = _TOOL_HANDLERS.get(name)
    if handler is None:
        raise ValueError("unknown tool")
    payload = handler(arguments)
    result = {
        "content": [
            {
                "type": "text",
                "text": json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            }
        ]
    }
    if isinstance(payload, dict) and payload.get("ok") is False:
        result["isError"] = True
    return result


def _respond(method: str, params: dict):
    if method == "initialize":
        return {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {"tools": {}},
            "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
            "instructions": INSTRUCTIONS,
        }
    if method in ("ping", "initialized"):
        return {}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "tools/call":
        name = params.get("name")
        if not isinstance(name, str) or not name:
            raise ValueError("tool name is required")
        arguments = params.get("arguments")
        if not isinstance(arguments, dict):
            arguments = {}
        return _call_tool(name, arguments)
    raise KeyError(method)


def handle_message(request):
    if not isinstance(request, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    if "id" not in request:
        return None
    request_id = request.get("id")
    try:
        method = request.get("method")
        if not isinstance(method, str):
            raise TypeError("method must be a string")
        params = request.get("params")
        if not isinstance(params, dict):
            params = {}
        return {"jsonrpc": "2.0", "id": request_id, "result": _respond(method, params)}
    except KeyError:
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "error": {"code": -32601, "message": "Method not found"},
        }
    except (TypeError, ValueError, AttributeError):
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "error": {"code": -32602, "message": "Invalid params"},
        }
    except Exception as exc:
        _log(f"internal error: {exc.__class__.__name__}: {exc}")
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "error": {"code": -32603, "message": "Internal error"},
        }


def serve(reader, writer) -> None:
    for raw_line in reader:
        if isinstance(raw_line, str):
            raw = raw_line.encode("utf-8")
        else:
            raw = raw_line
        if not raw.strip():
            continue
        try:
            request = json.loads(raw)
        except ValueError:
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        else:
            try:
                reply = handle_message(request)
            except Exception as exc:
                _log(f"unhandled error: {exc.__class__.__name__}: {exc}")
                request_id = request.get("id") if isinstance(request, dict) else None
                reply = {
                    "jsonrpc": "2.0",
                    "id": request_id,
                    "error": {"code": -32603, "message": "Internal error"},
                }
        if reply is None:
            continue
        payload = json.dumps(reply, ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n"
        writer.write(payload)
        writer.flush()


def main() -> None:
    serve(sys.stdin.buffer, sys.stdout.buffer)


if __name__ == "__main__":
    main()
