#!/usr/bin/env python3
"""musey 本机 MCP server（stdio，逐行 JSON-RPC 2.0）。

只用 Python 标准库；只读工具读取本机 Herdr app home 的会话归档；
受控动作工具只调用固定参数的 codex 子命令。
不联网、不执行任意命令，不返回密钥。日志只写 stderr，stdout 只输出 JSON-RPC 响应。
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

PROTOCOL_VERSION = "2025-06-18"
SERVER_NAME = "musey"
SERVER_VERSION = "0.1.0"
DEFAULT_LIMIT = 20
MAX_LIMIT = 50
MAX_MESSAGE_CHARS = 20000
CODEX_TIMEOUT_SEC = 12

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
    "musey 本机 MCP：只读工具读取本机会话归档记录；"
    "受控动作工具可向 Codex 会话排队发话、归档或恢复会话。"
    "动作工具只调用固定参数的本机 codex 子命令，不提供任意命令执行；"
    "输出条数与长度有上限，不返回密钥、token 或完整对话，也不回显 codex 的 stderr 原文；"
    "不要向工具索取或回显密钥。执行动作工具前请先向用户确认。"
)

TOOLS = [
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
]


def _log(message: str) -> None:
    try:
        sys.stderr.write(f"musey-mcp: {message}\n")
        sys.stderr.flush()
    except Exception:
        pass


def _app_home() -> Path:
    value = os.environ.get("HERDR_APP_HOME")
    return Path(value).expanduser() if value else Path.home() / ".config" / "herdr-app"


def _as_int(value):
    if isinstance(value, bool) or value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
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


_TOOL_HANDLERS = {
    "archive_list": archive_list,
    "codex_queue": codex_queue,
    "codex_archive": codex_archive,
    "codex_unarchive": codex_unarchive,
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
