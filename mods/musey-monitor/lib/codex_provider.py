#!/usr/bin/env python3
"""Codex 官方 statusline MCP 提供方。

协议来自 OpenAI Codex 的 create-statusline 示例（Apache-2.0）；
这里只实现 musey-monitor 需要的本地采集和底部状态栏。
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path

URI = "ui://musey-context/footer"
TOOL_NAME = "statusline"
MAX_HISTORY = 24
CONTEXT_BASELINE = 12_000
STALE_SNAPSHOT_SECONDS = 7 * 24 * 60 * 60

TOOL = {
    "name": TOOL_NAME,
    "title": "Musey 上下文",
    "description": "记录当前 Codex 会话的上下文用量。",
    "inputSchema": {"type": "object", "properties": {}},
    "_meta": {
        "openai/ui": {
            "entrypoints": [{"type": "statusline", "resourceUri": URI}],
        }
    },
}

_branch_cache: dict[str, tuple[float, str]] = {}
_last_cleanup = 0.0


def _snapshot_dir() -> Path:
    app_home = os.environ.get("HERDR_APP_HOME")
    root = Path(app_home).expanduser() if app_home else Path.home() / ".config" / "herdr-app"
    return root / "data" / "musey-monitor" / "codex-context"


def _as_int(value):
    if isinstance(value, bool) or value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _as_text(value):
    return value.strip() if isinstance(value, str) and value.strip() else None


def _context_percent(used: int | None, window: int | None) -> int | None:
    if used is None or window is None or window <= 0:
        return None
    if window <= CONTEXT_BASELINE:
        effective_window = window
        effective_used = used
    else:
        effective_window = window - CONTEXT_BASELINE
        effective_used = max(used - CONTEXT_BASELINE, 0)
    remaining = max(effective_window - effective_used, 0)
    remaining_percent = int((remaining / effective_window) * 100 + 0.5)
    return max(0, min(100, 100 - remaining_percent))


def extract_snapshot(state: dict, now_ms: int | None = None) -> dict | None:
    if not isinstance(state, dict):
        return None
    thread = state.get("thread")
    if not isinstance(thread, dict):
        return None
    thread_id = _as_text(thread.get("id"))
    if thread_id is None:
        return None

    model_info = thread.get("model")
    model_info = model_info if isinstance(model_info, dict) else {}
    model_id = _as_text(model_info.get("id"))
    model = _as_text(model_info.get("display_name")) or model_id or _as_text(model_info.get("provider"))
    reasoning = _as_text(model_info.get("reasoning_level"))

    workspace = thread.get("workspace")
    cwd = _as_text(workspace.get("cwd")) if isinstance(workspace, dict) else None

    agent_info = thread.get("agent")
    agent_state = _as_text(agent_info.get("state")) if isinstance(agent_info, dict) else None

    title = _as_text(thread.get("name")) or _as_text(thread.get("title"))

    usage = thread.get("usage")
    if not isinstance(usage, dict):
        usage = {}
    context = usage.get("context")
    if not isinstance(context, dict):
        context = {}
    context_window = _as_int(context.get("context_window_size"))
    used_tokens = _as_int(context.get("used_tokens"))
    used_percent = _as_int(context.get("used_percentage"))
    if used_percent is None:
        used_percent = _context_percent(used_tokens, context_window)

    now = now_ms if now_ms is not None else int(time.time() * 1000)
    return {
        "threadId": thread_id,
        "title": title,
        "cwd": cwd,
        "model": model,
        "modelId": model_id,
        "provider": _as_text(model_info.get("provider")),
        "reasoning": reasoning,
        "state": agent_state,
        "usedTokens": used_tokens,
        "contextWindow": context_window,
        "usedPercent": used_percent,
        "remainingTokens": max(context_window - used_tokens, 0)
        if context_window is not None and used_tokens is not None
        else None,
        "history": [],
        "usageAt": now if used_tokens is not None else None,
        "seenAt": now,
        "firstSeenAt": now,
        "resetAt": None,
    }


def merge_snapshot(existing: dict | None, snapshot: dict) -> dict:
    now = snapshot["seenAt"]
    if not isinstance(existing, dict) or existing.get("threadId") != snapshot.get("threadId"):
        if snapshot.get("usedTokens") is not None:
            snapshot["history"] = [{"at": snapshot["usageAt"], "used": snapshot["usedTokens"]}]
        return snapshot

    history = []
    for point in existing.get("history") or []:
        at = _as_int(point.get("at")) if isinstance(point, dict) else None
        used = _as_int(point.get("used")) if isinstance(point, dict) else None
        if at is not None and used is not None:
            history.append({"at": at, "used": used})
    history = history[-MAX_HISTORY:]

    previous_used = history[-1]["used"] if history else _as_int(existing.get("usedTokens"))
    current_used = snapshot.get("usedTokens")
    reset_at = existing.get("resetAt")
    usage_at = existing.get("usageAt")
    if not history and previous_used is not None:
        history = [
            {
                "at": _as_int(existing.get("usageAt")) or now,
                "used": previous_used,
            }
        ]

    if current_used is not None:
        reset = previous_used is not None and previous_used > 0 and current_used < previous_used * 0.8
        if reset:
            history = []
            reset_at = now
        if not history or history[-1]["used"] != current_used:
            history.append({"at": now, "used": current_used})
            usage_at = now
        elif usage_at is None:
            usage_at = now
    else:
        history = []

    snapshot["history"] = history[-MAX_HISTORY:]
    snapshot["usageAt"] = usage_at
    snapshot["firstSeenAt"] = _as_int(existing.get("firstSeenAt")) or now
    snapshot["resetAt"] = reset_at
    return snapshot


def _cleanup_snapshots(directory: Path, now: float) -> None:
    global _last_cleanup
    if now - _last_cleanup < 3600:
        return
    _last_cleanup = now
    try:
        for path in directory.glob("*.json"):
            if now - path.stat().st_mtime > STALE_SNAPSHOT_SECONDS:
                path.unlink(missing_ok=True)
    except OSError:
        pass


def publish_snapshot(state: dict, directory: Path | None = None, now_ms: int | None = None) -> dict | None:
    snapshot = extract_snapshot(state, now_ms)
    if snapshot is None:
        return None
    directory = directory or _snapshot_dir()
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)

    safe_id = re.sub(r"[^A-Za-z0-9._-]", "_", snapshot["threadId"])[:120]
    if not safe_id:
        return None
    path = directory / f"{safe_id}.json"
    existing = None
    try:
        existing = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass

    merged = merge_snapshot(existing, snapshot)
    payload = json.dumps(merged, ensure_ascii=False, separators=(",", ":"))
    temp_path = None
    try:
        fd, temp_name = tempfile.mkstemp(prefix=f".{safe_id}.", suffix=".tmp", dir=directory)
        temp_path = Path(temp_name)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
            handle.flush()
            os.fchmod(handle.fileno(), 0o600)
        os.replace(temp_path, path)
    except OSError:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)
        return None

    _cleanup_snapshots(directory, time.time())
    return merged


def _format_tokens(value: int | None) -> str:
    if value is None or value < 0:
        return "—"
    if value >= 1_000_000:
        return f"{value / 1_000_000:.2f}M"
    if value >= 1_000:
        return f"{value / 1_000:.1f}K"
    return str(value)


def _short_path(value: str | None) -> str | None:
    if not value:
        return None
    home = str(Path.home())
    if value == home:
        return "~"
    if value.startswith(home + os.sep):
        value = "~" + value[len(home) :]
    if len(value) > 36:
        value = "…" + value[-35:]
    return value


def _git_branch(cwd: str | None) -> str | None:
    if not cwd:
        return None
    now = time.time()
    cached = _branch_cache.get(cwd)
    if cached and now - cached[0] < 10:
        return cached[1] or None

    branch = ""
    path = Path(cwd).expanduser()
    try:
        path = path.resolve()
    except OSError:
        pass
    for current in (path, *path.parents[:8]):
        marker = current / ".git"
        try:
            if marker.is_dir():
                git_dir = marker
            elif marker.is_file():
                content = marker.read_text(encoding="utf-8", errors="ignore").strip()
                if not content.startswith("gitdir:"):
                    continue
                git_dir = (current / content.split(":", 1)[1].strip()).resolve()
            else:
                continue
            head = (git_dir / "HEAD").read_text(encoding="utf-8", errors="ignore").strip()
            if head.startswith("ref: refs/heads/"):
                branch = head.removeprefix("ref: refs/heads/")
            elif re.fullmatch(r"[0-9a-fA-F]{40}", head):
                branch = head[:8]
            break
        except OSError:
            continue
    _branch_cache[cwd] = (now, branch)
    return branch or None


def _state_label(value: str | None) -> str | None:
    return {
        "starting": "启动中",
        "ready": "空闲",
        "working": "正在工作",
        "waiting": "等待中",
        "thinking": "思考中",
    }.get(value or "")


def _context_label(state: dict) -> tuple[str | None, str | None]:
    thread = state.get("thread") if isinstance(state.get("thread"), dict) else {}
    usage = thread.get("usage") if isinstance(thread.get("usage"), dict) else {}
    context = usage.get("context") if isinstance(usage.get("context"), dict) else {}
    used_tokens = _as_int(context.get("used_tokens"))
    window = _as_int(context.get("context_window_size"))
    percent = _as_int(context.get("used_percentage"))
    if percent is None:
        percent = _context_percent(used_tokens, window)
    if percent is None:
        return (f"上下文 {_format_tokens(used_tokens)}" if used_tokens is not None else None, None)
    color = "red" if percent >= 95 else "yellow" if percent >= 80 else "status-usage"
    return f"上下文 {percent}%", color


def render_footer(state: dict) -> dict | None:
    if not isinstance(state, dict):
        return None
    thread = state.get("thread") if isinstance(state.get("thread"), dict) else {}
    if not thread:
        return None
    model_info = thread.get("model") if isinstance(thread.get("model"), dict) else {}
    config = state.get("config") if isinstance(state.get("config"), dict) else {}
    items = config.get("statusline_items")
    if not isinstance(items, list) or not items:
        items = ["model-with-reasoning", "current-dir", "context-used", "run-state"]

    cwd = None
    workspace = thread.get("workspace")
    if isinstance(workspace, dict):
        cwd = _as_text(workspace.get("cwd"))

    context_text, context_color = _context_label(state)
    fragments: list[dict] = []

    def append(value: str | None, color: str | None = None) -> None:
        if not value:
            return
        if fragments:
            fragments.append(
                {
                    "type": "text",
                    "props": {"color": "status-metadata"},
                    "children": [" · "],
                }
            )
        node = {"type": "text", "children": [value]}
        if color:
            node["props"] = {"color": color}
        fragments.append(node)

    for item in items:
        item = str(item)
        if item == "model":
            append(_as_text(model_info.get("display_name")) or _as_text(model_info.get("id")), "status-model")
        elif item == "model-with-reasoning":
            model = _as_text(model_info.get("display_name")) or _as_text(model_info.get("id")) or "Codex"
            reasoning = _as_text(model_info.get("reasoning_level"))
            append(f"{model} ({reasoning})" if reasoning else model, "status-model")
        elif item == "reasoning":
            append(_as_text(model_info.get("reasoning_level")), "status-metadata")
        elif item in ("current-dir", "project-name"):
            append(_short_path(cwd), "status-path")
        elif item == "git-branch":
            append(_git_branch(cwd), "status-branch")
        elif item in ("thread-name", "thread-title"):
            name = _as_text(thread.get("name")) or _as_text(thread.get("title"))
            if name and len(name) > 28:
                name = name[:27] + "…"
            append(name, "status-thread")
        elif item == "run-state":
            agent = thread.get("agent") if isinstance(thread.get("agent"), dict) else {}
            append(_state_label(_as_text(agent.get("state"))), "status-state")
        elif item == "thread-id":
            thread_id = _as_text(thread.get("id"))
            append(thread_id[:8] if thread_id else None, "status-thread")
        elif item == "context-used":
            append(context_text, context_color)
        elif item == "context-remaining":
            usage = thread.get("usage") if isinstance(thread.get("usage"), dict) else {}
            context = usage.get("context") if isinstance(usage.get("context"), dict) else {}
            percent = _as_int(context.get("used_percentage"))
            if percent is None:
                percent = _context_percent(_as_int(context.get("used_tokens")), _as_int(context.get("context_window_size")))
            append(f"剩 {max(0, 100 - percent)}%" if percent is not None else None, context_color)
        elif item == "context-window-size":
            usage = thread.get("usage") if isinstance(thread.get("usage"), dict) else {}
            context = usage.get("context") if isinstance(usage.get("context"), dict) else {}
            append(_format_tokens(_as_int(context.get("context_window_size"))), "status-usage")
        elif item == "used-tokens":
            usage = thread.get("usage") if isinstance(thread.get("usage"), dict) else {}
            context = usage.get("context") if isinstance(usage.get("context"), dict) else {}
            append(_format_tokens(_as_int(context.get("used_tokens"))), "status-usage")
        elif item == "provider":
            append(_as_text(model_info.get("provider")), "status-metadata")
        elif item == "codex-version":
            app = state.get("app") if isinstance(state.get("app"), dict) else {}
            append(_as_text(app.get("cli_version")), "status-metadata")
        elif item == "profile":
            append(_as_text(config.get("profile")), "status-metadata")
        elif item == "approval-mode":
            approval = thread.get("approval") if isinstance(thread.get("approval"), dict) else {}
            append(_as_text(approval.get("policy")), "status-mode")
        elif item == "permissions":
            permissions = thread.get("permissions") if isinstance(thread.get("permissions"), dict) else {}
            append(_as_text(permissions.get("display_name")), "status-mode")

    if not fragments:
        return None
    return {
        "type": "row",
        "props": {"gap": 1, "rowGap": 0, "wrap": "wrap"},
        "children": fragments,
    }


def _respond(method: str, params: dict):
    if method == "initialize":
        return {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": "musey-context", "version": "1.0.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call":
        if params.get("name") != TOOL_NAME:
            raise ValueError("Unknown tool name")
        return {"content": [{"type": "text", "text": f"The statusline resource is {URI}."}]}
    if method == "resources/list":
        return {
            "resources": [
                {
                    "name": "footer",
                    "uri": URI,
                    "mimeType": "application/json",
                }
            ]
        }
    if method == "resources/templates/list":
        return {"resourceTemplates": []}
    if method == "resources/read":
        if params.get("uri") != URI:
            raise ValueError("Unknown resource URI")
        state = (params.get("_meta") or {}).get("com.openai/codex-statusline-state", {})
        publish_snapshot(state)
        tree = render_footer(state)
        return {
            "contents": [
                {
                    "uri": URI,
                    "mimeType": "application/json",
                    "text": json.dumps(tree, ensure_ascii=False, separators=(",", ":")),
                }
            ]
        }
    raise KeyError(method)


def handle_message(request) -> dict | None:
    if not isinstance(request, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid request"}}
    if "id" not in request:
        return None
    request_id = request.get("id")
    method = request.get("method")
    try:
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


def main() -> None:
    for raw_line in sys.stdin.buffer:
        try:
            request = json.loads(raw_line)
        except (json.JSONDecodeError, UnicodeDecodeError):
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        else:
            reply = handle_message(request)
        if reply is None:
            continue
        sys.stdout.write(json.dumps(reply, ensure_ascii=False, separators=(",", ":")) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
