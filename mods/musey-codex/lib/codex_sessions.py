#!/usr/bin/env python3
"""Codex 会话列表（musey-codex 面板的数据层）。

列表走 Codex 官方的 app-server JSON-RPC（`codex app-server --stdio` 的 thread/list）；
和 Herdr 里已经打开的 Codex 标签、官方 statusline 快照的匹配沿用 musey-monitor 的
codex_context。app-server 起不来时退回只读 state sqlite。只读这台 Mac 的数据。
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import select
import shutil
import socket
import struct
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
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
DAEMON_HANDSHAKE_TIMEOUT = 3.0


def codex_home_dir() -> Path:
    value = os.environ.get("CODEX_HOME")
    return Path(value).expanduser() if value else Path.home() / ".codex"


def find_codex() -> str | None:
    found = shutil.which("codex")
    if found:
        return found
    local = Path.home() / ".local" / "bin" / "codex"
    return str(local) if local.exists() else None


def daemon_socket_path() -> Path | None:
    """本机 app-server daemon 的控制 socket（WebSocket over UDS）；不在就返回 None。"""
    override = os.environ.get("MUSEY_CODEX_DAEMON_SOCK")
    if override:
        path = Path(override).expanduser()
        return path if path.exists() else None
    path = codex_home_dir() / "app-server-control" / "app-server-control.sock"
    return path if path.exists() else None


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
            self.proc.stdout.close()
        except OSError:
            pass
        try:
            self.proc.terminate()
            self.proc.wait(timeout=1)
        except Exception:
            self._kill()


class ServerConnectionError(RuntimeError):
    """app-server 连接断开或协议错误。"""


class _WebSocketTransport:
    """daemon 控制 socket（WebSocket over UDS）的最小客户端。"""

    def __init__(self, path: Path, timeout: float = DAEMON_HANDSHAKE_TIMEOUT):
        self.path = Path(path)
        self._buf = b""
        self._fragments: list[bytes] = []
        self._frag_opcode: int | None = None
        self._sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self._sock.settimeout(timeout)
        try:
            self._sock.connect(str(self.path))
            self._handshake(timeout)
        except Exception:
            self.close()
            raise

    def _handshake(self, timeout: float) -> None:
        key = base64.b64encode(os.urandom(16)).decode()
        request = (
            "GET / HTTP/1.1\r\n"
            "Host: localhost\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self._sock.sendall(request.encode())
        deadline = time.monotonic() + timeout
        while b"\r\n\r\n" not in self._buf:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise ServerConnectionError("daemon WebSocket 握手超时")
            self._sock.settimeout(remaining)
            chunk = self._sock.recv(4096)
            if not chunk:
                raise ServerConnectionError("daemon 关闭了握手")
            self._buf += chunk
        head, self._buf = self._buf.split(b"\r\n\r\n", 1)
        lines = head.decode("latin-1").split("\r\n")
        if not lines or " 101 " not in f"{lines[0]} ":
            raise ServerConnectionError(f"daemon WebSocket 握手失败：{lines[0] if lines else ''}")
        expected = base64.b64encode(hashlib.sha1(f"{key}{WS_GUID}".encode()).digest()).decode()
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                name, value = line.split(":", 1)
                headers[name.strip().lower()] = value.strip()
        accept = headers.get("sec-websocket-accept")
        if accept and accept != expected:
            raise ServerConnectionError("daemon WebSocket accept 校验失败")

    def _send_frame(self, opcode: int, payload: bytes) -> None:
        mask = os.urandom(4)
        header = bytearray([0x80 | opcode])
        length = len(payload)
        if length < 126:
            header.append(0x80 | length)
        elif length < 1 << 16:
            header.append(0x80 | 126)
            header += struct.pack(">H", length)
        else:
            header.append(0x80 | 127)
            header += struct.pack(">Q", length)
        header += mask
        masked = bytes(byte ^ mask[index & 3] for index, byte in enumerate(payload))
        try:
            self._sock.sendall(bytes(header) + masked)
        except OSError as error:
            raise ServerConnectionError(str(error)) from error

    def send(self, message: dict) -> None:
        payload = json.dumps(message, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self._send_frame(0x1, payload)

    def _try_frame(self) -> tuple[bool, int, bytes] | None:
        buf = self._buf
        if len(buf) < 2:
            return None
        fin = bool(buf[0] & 0x80)
        opcode = buf[0] & 0x0F
        masked = bool(buf[1] & 0x80)
        length = buf[1] & 0x7F
        pos = 2
        if length == 126:
            if len(buf) < pos + 2:
                return None
            length = struct.unpack(">H", buf[pos:pos + 2])[0]
            pos += 2
        elif length == 127:
            if len(buf) < pos + 8:
                return None
            length = struct.unpack(">Q", buf[pos:pos + 8])[0]
            pos += 8
        mask = b""
        if masked:
            if len(buf) < pos + 4:
                return None
            mask = buf[pos:pos + 4]
            pos += 4
        if len(buf) < pos + length:
            return None
        payload = buf[pos:pos + length]
        self._buf = buf[pos + length:]
        if masked:
            payload = bytes(byte ^ mask[index & 3] for index, byte in enumerate(payload))
        return fin, opcode, payload

    def recv(self, deadline: float | None = None) -> dict | None:
        while True:
            frame = self._try_frame()
            if frame is not None:
                fin, opcode, payload = frame
                if opcode == 0x8:
                    raise ServerConnectionError("daemon 关闭了 WebSocket")
                if opcode == 0x9:
                    self._send_frame(0xA, payload)
                    continue
                if opcode == 0xA:
                    continue
                if opcode in (0x1, 0x2):
                    self._fragments = [payload]
                    self._frag_opcode = opcode
                elif opcode == 0x0 and self._frag_opcode is not None:
                    self._fragments.append(payload)
                else:
                    continue
                if not fin:
                    continue
                data = b"".join(self._fragments)
                self._fragments = []
                self._frag_opcode = None
                try:
                    message = json.loads(data.decode("utf-8", errors="replace"))
                except ValueError as error:
                    raise ServerConnectionError("daemon 发来无法解析的消息") from error
                if isinstance(message, dict):
                    return message
                continue
            if deadline is not None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                self._sock.settimeout(remaining)
            else:
                self._sock.settimeout(None)
            try:
                chunk = self._sock.recv(65536)
            except socket.timeout:
                if deadline is not None and time.monotonic() >= deadline:
                    return None
                continue
            except OSError as error:
                raise ServerConnectionError(str(error)) from error
            if not chunk:
                raise ServerConnectionError("daemon 连接已关闭")
            self._buf += chunk

    def close(self) -> None:
        try:
            self._send_frame(0x8, b"")
        except Exception:
            pass
        try:
            self._sock.close()
        except OSError:
            pass


class _StdioTransport:
    """自己 spawn 的常驻 `codex app-server --stdio` 子进程。"""

    def __init__(self, binary: str):
        self.proc = subprocess.Popen(
            [binary, "app-server", "--stdio"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            bufsize=0,
        )
        self._fd = self.proc.stdout.fileno()
        self._buf = b""

    def send(self, message: dict) -> None:
        data = (json.dumps(message, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
        try:
            self.proc.stdin.write(data)
            self.proc.stdin.flush()
        except (BrokenPipeError, OSError) as error:
            raise ServerConnectionError(str(error)) from error

    def recv(self, deadline: float | None = None) -> dict | None:
        while True:
            index = self._buf.find(b"\n")
            if index >= 0:
                line = self._buf[:index].strip()
                self._buf = self._buf[index + 1:]
                if not line:
                    continue
                try:
                    message = json.loads(line.decode("utf-8", errors="replace"))
                except ValueError:
                    continue
                if isinstance(message, dict):
                    return message
                continue
            if deadline is not None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                timeout = remaining
            else:
                timeout = None
            try:
                ready, _, _ = select.select([self._fd], [], [], timeout)
            except (OSError, ValueError) as error:
                raise ServerConnectionError(str(error)) from error
            if not ready:
                if deadline is not None and time.monotonic() >= deadline:
                    return None
                continue
            try:
                chunk = os.read(self._fd, 65536)
            except OSError as error:
                raise ServerConnectionError(str(error)) from error
            if not chunk:
                raise ServerConnectionError("codex app-server 已退出")
            self._buf += chunk

    def close(self) -> None:
        try:
            self.proc.stdin.close()
        except OSError:
            pass
        try:
            self.proc.stdout.close()
        except OSError:
            pass
        try:
            self.proc.terminate()
            self.proc.wait(timeout=1)
        except Exception:
            try:
                self.proc.kill()
            except OSError:
                pass


class PersistentAppServer:
    """常驻 app-server 连接：优先连本机 daemon，不行再 spawn 常驻 --stdio 子进程。"""

    def __init__(
        self,
        binary: str | None = None,
        socket_path: Path | None = None,
        timeout: float = RPC_TIMEOUT,
        on_notification=None,
    ):
        self.binary = binary
        self.socket_path = socket_path
        self.timeout = timeout
        self.on_notification = on_notification
        self.transport = None
        self.kind: str | None = None
        self._id = 0

    def connect(self) -> str:
        self.close()
        errors: list[str] = []
        path = self.socket_path if self.socket_path is not None else daemon_socket_path()
        if path is not None and Path(path).exists():
            try:
                transport = _WebSocketTransport(Path(path))
                self._initialize(transport)
                self.transport = transport
                self.kind = "daemon"
                return self.kind
            except Exception as error:
                errors.append(f"daemon: {error}")
        binary = self.binary or find_codex()
        if binary:
            try:
                transport = _StdioTransport(binary)
                self._initialize(transport)
                self.transport = transport
                self.kind = "stdio"
                return self.kind
            except Exception as error:
                errors.append(f"stdio: {error}")
        raise ServerConnectionError("；".join(errors) or "没有可用的 codex app-server")

    def _initialize(self, transport) -> None:
        try:
            self._request(
                transport,
                "initialize",
                {"clientInfo": {"name": "musey-codex", "version": "0.1.0"}, "capabilities": None},
                self.timeout,
            )
            transport.send({"jsonrpc": "2.0", "method": "initialized"})
        except Exception:
            transport.close()
            raise

    def _request(self, transport, method: str, params: dict | None, timeout: float):
        self._id += 1
        wanted = self._id
        payload = {"jsonrpc": "2.0", "id": wanted, "method": method}
        if params is not None:
            payload["params"] = params
        transport.send(payload)
        deadline = time.monotonic() + timeout
        while True:
            message = transport.recv(deadline)
            if message is None:
                raise ServerConnectionError(f"codex app-server 没有响应（{method}）")
            if "method" in message:
                if self.on_notification is not None and "id" not in message:
                    self.on_notification(message)
                continue
            if message.get("id") != wanted:
                continue
            if "error" in message:
                raise RuntimeError(str(message["error"]))
            return message.get("result")

    def call(self, method: str, params: dict | None = None, timeout: float | None = None):
        if self.transport is None:
            raise ServerConnectionError("app-server 未连接")
        return self._request(self.transport, method, params, self.timeout if timeout is None else timeout)

    def pump(self, timeout: float = 0.2) -> None:
        """等最多 timeout 秒，把服务端通知交给回调。"""
        if self.transport is None:
            return
        deadline = time.monotonic() + timeout
        while True:
            message = self.transport.recv(deadline)
            if message is None:
                return
            if "method" in message and "id" not in message and self.on_notification is not None:
                self.on_notification(message)

    def close(self) -> None:
        if self.transport is not None:
            try:
                self.transport.close()
            finally:
                self.transport = None
                self.kind = None


def thread_list_pages(server, archived: bool) -> tuple[list[dict], bool]:
    """用一条已有连接翻页跑 `thread/list`（只读 state db）。"""
    pages = ARCHIVED_PAGES if archived else RECENT_PAGES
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


def app_server_threads(archived: bool) -> tuple[list[dict], bool] | None:
    """`thread/list` 翻页取最近会话；codex 不在或协议出错返回 None。"""
    binary = find_codex()
    if not binary:
        return None
    server = AppServer(binary)
    try:
        server.call("initialize", {"clientInfo": {"name": "musey-codex", "version": "0.1.0"}})
        server.send({"jsonrpc": "2.0", "method": "initialized"})
        return thread_list_pages(server, archived)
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
    sessions: list[dict] | None = None,
) -> dict:
    now_ms = int(time.time() * 1000)
    fetched = fetch(archived) if fetch else app_server_threads(archived)
    source = "app-server"
    if fetched is None:
        source = "sqlite"
        fetched = sqlite_threads(codex_home, archived)
    threads, has_more = fetched

    if sessions is None:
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
