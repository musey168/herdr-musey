#!/usr/bin/env python3
"""codex_sessions.py 的单元测试。"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import socket
import stat
import struct
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import codex_sessions as cs  # noqa: E402


def thread(thread_id: str, updated: int, name: str | None = None) -> dict:
    return {
        "id": thread_id,
        "name": name or thread_id,
        "preview": None,
        "cwd": "/Users/csb/app",
        "model": "m",
        "reasoning": "high",
        "updatedAt": updated,
        "createdAt": 0,
        "branch": None,
        "status": None,
        "open": None,
        "context": None,
    }


class ThreadRecordTests(unittest.TestCase):
    def test_normalizes_app_server_row(self):
        record = cs.thread_record(
            {
                "id": "01abc",
                "name": "  修一下登录  ",
                "preview": "first prompt",
                "cwd": "/Users/csb/app",
                "model": "deepseek-v4.1-flash-1214",
                "reasoningEffort": "high",
                "updatedAt": 1798388887,
                "createdAt": 1798388000,
                "gitInfo": {"branch": "main", "sha": "abc", "originUrl": None},
                "status": {"type": "notLoaded"},
            }
        )
        self.assertEqual(record["id"], "01abc")
        self.assertEqual(record["name"], "修一下登录")
        self.assertEqual(record["updatedAt"], 1798388887000)
        self.assertEqual(record["branch"], "main")
        self.assertEqual(record["status"], "notLoaded")
        self.assertIsNone(record["open"])
        self.assertIsNone(record["context"])

    def test_falls_back_to_preview_and_recency(self):
        record = cs.thread_record({"id": "01xyz", "name": None, "preview": "第一句提问", "recencyAt": 1798388409})
        self.assertEqual(record["name"], "第一句提问")
        self.assertEqual(record["updatedAt"], 1798388409000)

    def test_ignores_rows_without_id(self):
        self.assertIsNone(cs.thread_record({"name": "没有 id"}))


class MergeSessionsTests(unittest.TestCase):
    def test_attaches_open_target_and_context(self):
        threads = [thread("a", 1000), thread("b", 2000)]
        sessions = [
            {
                "threadId": "a",
                "terminal": "t1",
                "focused": True,
                "usedPercent": 18,
                "usedTokens": 180800,
                "contextWindow": 950000,
                "remainingTokens": 769200,
                "usageAt": 123,
                "seenAt": 456,
                "source": "official",
            }
        ]
        targets = [{"terminal": "t1", "status": "working", "pane": "p1", "space": "s1", "tab": "tb1"}]
        out = cs.merge_sessions(threads, sessions, targets, 999)
        by_id = {item["id"]: item for item in out}
        self.assertEqual(by_id["a"]["open"]["terminal"], "t1")
        self.assertEqual(by_id["a"]["open"]["state"], "working")
        self.assertEqual(by_id["a"]["open"]["pane"], "p1")
        self.assertTrue(by_id["a"]["open"]["focused"])
        self.assertEqual(by_id["a"]["context"]["usedPercent"], 18)
        self.assertIsNone(by_id["b"]["open"])
        self.assertIsNone(by_id["b"]["context"])

    def test_adds_sessions_missing_from_the_list(self):
        sessions = [{"threadId": "z", "terminal": "t2", "title": "旧会话", "usedPercent": 5, "source": "logs"}]
        targets = [{"terminal": "t2", "status": "blocked", "pane": "p2"}]
        out = cs.merge_sessions([thread("a", 1000)], sessions, targets, 4242)
        by_id = {item["id"]: item for item in out}
        self.assertIn("z", by_id)
        self.assertEqual(by_id["z"]["name"], "旧会话")
        self.assertEqual(by_id["z"]["open"]["state"], "blocked")
        self.assertEqual(by_id["z"]["updatedAt"], 4242)


class CollectTests(unittest.TestCase):
    def test_sorts_dedupes_and_reports_source(self):
        rows = [thread("old", 1000), thread("new", 5000), thread("new", 4000)]
        fetch = mock.Mock(return_value=(rows, True))
        with mock.patch.object(cs.codex_context, "collect_context", return_value={"sessions": []}):
            out = cs.collect(Path("/tmp/app"), Path("/tmp/codex"), [], None, False, fetch=fetch)
        self.assertEqual(out["source"], "app-server")
        self.assertTrue(out["hasMore"])
        self.assertEqual([item["id"] for item in out["threads"]], ["new", "old"])
        fetch.assert_called_once_with(False)

    def test_falls_back_to_sqlite_when_app_server_fails(self):
        fallback = ([thread("sqlite-1", 1)], False)
        with mock.patch.object(cs.codex_context, "collect_context", return_value={"sessions": []}), mock.patch.object(
            cs, "sqlite_threads", return_value=fallback
        ) as sqlite_threads:
            out = cs.collect(Path("/tmp/app"), Path("/tmp/codex"), [], None, True, fetch=lambda archived: None)
        self.assertEqual(out["source"], "sqlite")
        self.assertEqual([item["id"] for item in out["threads"]], ["sqlite-1"])
        sqlite_threads.assert_called_once()
        self.assertTrue(out["archived"])

    def test_sqlite_threads_maps_state_rows(self):
        rows = [
            {
                "threadId": "t-1",
                "title": "标题",
                "cwd": "/a",
                "rolloutPath": "/r",
                "model": "m",
                "reasoning": "high",
                "updatedAt": 1234,
            }
        ]
        with mock.patch.object(cs.codex_context, "load_threads", return_value=rows):
            threads, more = cs.sqlite_threads(Path("/nonexistent"), False)
        self.assertEqual(threads[0]["id"], "t-1")
        self.assertEqual(threads[0]["name"], "标题")
        self.assertEqual(threads[0]["updatedAt"], 1234)
        self.assertFalse(more)
        self.assertEqual(cs.sqlite_threads(Path("/nonexistent"), True), ([], False))


FAKE_CODEX = """#!/usr/bin/env python3
import json, sys
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        message = json.loads(line)
    except ValueError:
        continue
    if "id" not in message:
        continue
    method = message.get("method")
    if method == "initialize":
        print(json.dumps({"jsonrpc": "2.0", "id": message["id"], "result": {"userAgent": "fake"}}), flush=True)
    elif method == "thread/list":
        archived = bool((message.get("params") or {}).get("archived"))
        row = {"id": "arch-1", "name": "归档会话", "updatedAt": 1, "status": {"type": "notLoaded"}}
        if not archived:
            row = {
                "id": "t-1",
                "name": "会话一",
                "updatedAt": 1798388887,
                "gitInfo": {"branch": "main"},
                "status": {"type": "idle"},
            }
        print(
            json.dumps({"jsonrpc": "2.0", "id": message["id"], "result": {"data": [row], "nextCursor": None}}),
            flush=True,
        )
"""


class AppServerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.fake = Path(self.tmp.name) / "fakecodex"
        self.fake.write_text(FAKE_CODEX, encoding="utf-8")
        self.fake.chmod(self.fake.stat().st_mode | stat.S_IXUSR)

    def tearDown(self):
        self.tmp.cleanup()

    def test_reads_threads_over_stdio_rpc(self):
        with mock.patch.object(cs, "find_codex", return_value=str(self.fake)):
            threads, has_more = cs.app_server_threads(False)
        self.assertEqual([item["id"] for item in threads], ["t-1"])
        self.assertEqual(threads[0]["name"], "会话一")
        self.assertEqual(threads[0]["branch"], "main")
        self.assertEqual(threads[0]["status"], "idle")
        self.assertFalse(has_more)

    def test_archived_flag_reaches_thread_list(self):
        with mock.patch.object(cs, "find_codex", return_value=str(self.fake)):
            threads, _ = cs.app_server_threads(True)
        self.assertEqual([item["id"] for item in threads], ["arch-1"])

    def test_missing_codex_returns_none(self):
        with mock.patch.object(cs, "find_codex", return_value=None):
            self.assertIsNone(cs.app_server_threads(False))


FAKE_PERSISTENT_CODEX = """#!/usr/bin/env python3
import json, os, sys
here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, "spawns.log"), "a", encoding="utf-8") as handle:
    handle.write("start\\n")
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        message = json.loads(line)
    except ValueError:
        continue
    if "id" not in message:
        continue
    method = message.get("method")
    if method == "initialize":
        print(json.dumps({"jsonrpc": "2.0", "id": message["id"], "result": {"userAgent": "fake"}}), flush=True)
        print(json.dumps({"jsonrpc": "2.0", "method": "thread/status/changed", "params": {"threadId": "t-1"}}), flush=True)
    elif method == "thread/list":
        archived = bool((message.get("params") or {}).get("archived"))
        row = {"id": "arch-1", "name": "归档会话", "updatedAt": 1}
        if not archived:
            row = {"id": "t-1", "name": "会话一", "updatedAt": 1798388887}
        print(json.dumps({"jsonrpc": "2.0", "id": message["id"], "result": {"data": [row], "nextCursor": None}}), flush=True)
"""


class PersistentAppServerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.fake = self.dir / "fakecodex"
        self.fake.write_text(FAKE_PERSISTENT_CODEX, encoding="utf-8")
        self.fake.chmod(self.fake.stat().st_mode | stat.S_IXUSR)

    def tearDown(self):
        self.tmp.cleanup()

    def test_reuses_one_stdio_process_and_receives_notifications(self):
        events = []
        server = cs.PersistentAppServer(
            binary=str(self.fake),
            socket_path=self.dir / "missing.sock",
            on_notification=lambda message: events.append(message.get("method")),
        )
        self.assertEqual(server.connect(), "stdio")
        try:
            recent, _ = cs.thread_list_pages(server, False)
            archived, _ = cs.thread_list_pages(server, True)
            server.pump(0.2)
        finally:
            server.close()
        self.assertEqual([item["id"] for item in recent], ["t-1"])
        self.assertEqual([item["id"] for item in archived], ["arch-1"])
        spawns = (self.dir / "spawns.log").read_text(encoding="utf-8").strip().splitlines()
        self.assertEqual(len(spawns), 1)
        self.assertIn("thread/status/changed", events)


class WebSocketTransportTests(unittest.TestCase):
    def test_round_trip_over_uds(self):
        tmp = tempfile.TemporaryDirectory()
        sock_path = Path(tmp.name) / "ws.sock"
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        listener.bind(str(sock_path))
        listener.listen(1)
        received = {}

        def serve():
            conn, _ = listener.accept()
            data = b""
            while b"\r\n\r\n" not in data:
                data += conn.recv(4096)
            head = data.split(b"\r\n\r\n")[0].decode()
            key = ""
            for line in head.split("\r\n"):
                if line.lower().startswith("sec-websocket-key:"):
                    key = line.split(":", 1)[1].strip()
            accept = base64.b64encode(hashlib.sha1((key + cs.WS_GUID).encode()).digest()).decode()
            conn.sendall(
                (
                    "HTTP/1.1 101 Switching Protocols\r\n"
                    "Upgrade: websocket\r\n"
                    "Connection: Upgrade\r\n"
                    f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
                ).encode()
            )
            header = conn.recv(2)
            length = header[1] & 0x7F
            mask = conn.recv(4)
            payload = b""
            while len(payload) < length:
                payload += conn.recv(length - len(payload))
            unmasked = bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload))
            received["message"] = json.loads(unmasked.decode("utf-8"))
            reply = json.dumps({"id": received["message"]["id"], "result": {"text": "x" * 300}}).encode()
            conn.sendall(b"\x81" + bytes([126]) + struct.pack(">H", len(reply)) + reply)
            conn.sendall(b"\x89\x02hi")
            time.sleep(0.4)
            conn.close()
            listener.close()

        thread = threading.Thread(target=serve, daemon=True)
        thread.start()
        transport = None
        try:
            transport = cs._WebSocketTransport(sock_path)
            transport.send({"jsonrpc": "2.0", "id": 1, "method": "probe"})
            message = transport.recv(time.monotonic() + 2)
            self.assertEqual(len(message["result"]["text"]), 300)
            self.assertEqual(received["message"]["method"], "probe")
            with self.assertRaises(cs.ServerConnectionError):
                transport.recv(time.monotonic() + 2)
        finally:
            if transport is not None:
                transport.close()
            thread.join(timeout=2)
            tmp.cleanup()


if __name__ == "__main__":
    unittest.main()
