#!/usr/bin/env python3
"""musey 只读 MCP server（stdio，逐行 JSON-RPC 2.0）。

只用 Python 标准库；数据来自本机 Herdr app home 与 Codex 数据，不联网、不写文件。
日志只写 stderr，stdout 只输出 JSON-RPC 响应。
"""

from __future__ import annotations

import importlib
import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path

PROTOCOL_VERSION = "2025-06-18"
SERVER_NAME = "musey"
SERVER_VERSION = "0.1.0"
DEFAULT_LIMIT = 20
MAX_LIMIT = 50
MAX_ROLLOUT_SUMMARIES = 5

READ_ONLY = {
    "readOnlyHint": True,
    "destructiveHint": False,
    "openWorldHint": False,
}

INSTRUCTIONS = (
    "musey 本机只读 MCP：读取本机 Codex 会话、上下文用量、待办、会话归档和定时任务状态。"
    "输出条数与长度有上限，不返回密钥、token 或完整对话；不要向工具索取或回显密钥。"
    "本 server 只提供只读工具，写操作必须先向用户确认，并在仓库安装脚本或面板里执行。"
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


_TOOL_HANDLERS = {
    "sessions_list": sessions_list,
    "session_context": session_context,
    "todo_list": todo_list,
    "archive_list": archive_list,
    "scheduler_list": scheduler_list,
}


def _call_tool(name: str, arguments: dict) -> dict:
    handler = _TOOL_HANDLERS.get(name)
    if handler is None:
        raise ValueError("unknown tool")
    payload = handler(arguments)
    return {
        "content": [
            {
                "type": "text",
                "text": json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            }
        ]
    }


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
