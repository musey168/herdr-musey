#!/usr/bin/env python3
"""musey MCP server 的单元测试。"""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import server  # noqa: E402

SERVER_PATH = HERE / "server.py"


class BaseCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.home = root / "home"
        self.app = root / "herdr-app"
        self.codex = root / "codex"
        self.empty_bin = root / "bin"
        for path in (self.home, self.app, self.codex, self.empty_bin):
            path.mkdir(parents=True, exist_ok=True)
        patcher = mock.patch.dict(
            os.environ,
            {
                "HOME": str(self.home),
                "HERDR_APP_HOME": str(self.app),
                "CODEX_HOME": str(self.codex),
                "PATH": str(self.empty_bin),
            },
        )
        patcher.start()
        self.addCleanup(patcher.stop)
        self.codex_sessions = server._load_module(
            "codex_sessions", ("mods", "musey-codex", "lib", "codex_sessions.py")
        )
        self.codex_context = server._load_module(
            "codex_context", ("mods", "musey-monitor", "lib", "codex_context.py")
        )

    def call_tool(self, name: str, arguments: dict | None = None) -> dict:
        response = server.handle_message(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments or {}},
            }
        )
        self.assertIsNotNone(response)
        self.assertIn("result", response)
        content = response["result"]["content"]
        self.assertEqual(content[0]["type"], "text")
        return json.loads(content[0]["text"])


class ProtocolTests(BaseCase):
    def test_initialize(self):
        response = server.handle_message({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        result = response["result"]
        self.assertEqual(result["protocolVersion"], "2025-06-18")
        self.assertIn("tools", result["capabilities"])
        self.assertEqual(result["serverInfo"]["name"], "musey")
        self.assertEqual(result["serverInfo"]["version"], "0.1.0")
        self.assertIn("只读", result["instructions"])

    def test_tools_list(self):
        response = server.handle_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        tools = response["result"]["tools"]
        names = [tool["name"] for tool in tools]
        self.assertEqual(
            names,
            ["sessions_list", "session_context", "todo_list", "archive_list", "scheduler_list"],
        )
        for tool in tools:
            self.assertEqual(tool["inputSchema"]["type"], "object")
            self.assertTrue(tool["annotations"]["readOnlyHint"])
            self.assertFalse(tool["annotations"]["destructiveHint"])
            self.assertFalse(tool["annotations"]["openWorldHint"])

    def test_errors_and_notifications(self):
        poke = server.handle_message({"jsonrpc": "2.0", "id": 3, "method": "nope"})
        self.assertEqual(poke["error"]["code"], -32601)
        unknown_tool = server.handle_message(
            {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "write_file"}}
        )
        self.assertEqual(unknown_tool["error"]["code"], -32602)
        invalid = server.handle_message(["not", "an", "object"])
        self.assertEqual(invalid["error"]["code"], -32600)
        notification = server.handle_message({"jsonrpc": "2.0", "method": "notifications/initialized"})
        self.assertIsNone(notification)

    def test_ping(self):
        response = server.handle_message({"jsonrpc": "2.0", "id": 5, "method": "ping"})
        self.assertEqual(response["result"], {})


class StdioTests(BaseCase):
    def test_serve_parse_error_and_clean_stdout(self):
        lines = [
            b'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n',
            b"not json\n",
            b"\n",
            b'{"jsonrpc":"2.0","method":"notifications/initialized"}\n',
            b'{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n',
        ]
        out = io.BytesIO()
        server.serve(io.BytesIO(b"".join(lines)), out)
        raw_lines = [line for line in out.getvalue().decode("utf-8").splitlines() if line.strip()]
        self.assertEqual(len(raw_lines), 3)
        decoded = [json.loads(line) for line in raw_lines]
        self.assertEqual([item["id"] for item in decoded], [1, None, 2])
        self.assertEqual(decoded[1]["error"]["code"], -32700)
        self.assertNotIn("musey-mcp:", out.getvalue().decode("utf-8"))

    def test_internal_error_logs_only_to_stderr(self):
        request = (
            b'{"jsonrpc":"2.0","id":1,"method":"tools/call",'
            b'"params":{"name":"todo_list","arguments":{}}}\n'
        )
        out = io.BytesIO()
        err = io.StringIO()
        with mock.patch.object(server, "_call_tool", side_effect=RuntimeError("boom")), contextlib.redirect_stderr(err):
            server.serve(io.BytesIO(request), out)
        lines = [line for line in out.getvalue().decode("utf-8").splitlines() if line.strip()]
        self.assertEqual(len(lines), 1)
        message = json.loads(lines[0])
        self.assertEqual(message["error"]["code"], -32603)
        self.assertIn("RuntimeError", err.getvalue())
        self.assertIn("boom", err.getvalue())
        self.assertNotIn("boom", lines[0])

    def test_subprocess_stdio_smoke(self):
        before = sorted(path.relative_to(self.tmp.name) for path in Path(self.tmp.name).rglob("*"))
        requests = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "sessions_list", "arguments": {}}},
            {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "session_context", "arguments": {}}},
            {"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "todo_list", "arguments": {}}},
            {"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {"name": "archive_list", "arguments": {}}},
            {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "scheduler_list", "arguments": {}}},
        ]
        payload = "\n".join(json.dumps(item, ensure_ascii=False) for item in requests) + "\nnot json\n"
        env = {
            "HOME": str(self.home),
            "HERDR_APP_HOME": str(self.app),
            "CODEX_HOME": str(self.codex),
            "PATH": str(self.empty_bin),
        }
        proc = subprocess.run(
            [sys.executable, "-B", str(SERVER_PATH)],
            input=payload.encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            timeout=20,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", errors="replace"))
        lines = [line for line in proc.stdout.decode("utf-8").splitlines() if line.strip()]
        self.assertEqual(len(lines), 8)
        replies = [json.loads(line) for line in lines]
        self.assertEqual([reply.get("id") for reply in replies[:7]], list(range(1, 8)))
        self.assertEqual(replies[7]["error"]["code"], -32700)
        self.assertNotIn("musey-mcp:", proc.stdout.decode("utf-8"))
        after = sorted(path.relative_to(self.tmp.name) for path in Path(self.tmp.name).rglob("*"))
        self.assertEqual(before, after)


class SessionsListTests(BaseCase):
    def test_empty_data(self):
        data = self.call_tool("sessions_list")
        self.assertEqual(data["threads"], [])
        self.assertEqual(data["total"], 0)
        self.assertFalse(data["hasMore"])

    def test_projection_filter_limit_and_clamp(self):
        records = [
            {
                "id": f"t{index}",
                "name": f"会话 {index}",
                "preview": "登录 bug" if index == 59 else "其他",
                "cwd": "/tmp/project",
                "model": "m",
                "branch": "main",
                "status": "idle",
                "updatedAt": index,
                "reasoning": "high",
                "open": {"terminal": "x"},
            }
            for index in range(60)
        ]
        with mock.patch.object(
            self.codex_sessions, "app_server_threads", return_value=(records, True)
        ) as fetch:
            data = self.call_tool("sessions_list", {"archived": True, "limit": 999})
        fetch.assert_called_once_with(True)
        self.assertEqual(data["source"], "app-server")
        self.assertEqual(len(data["threads"]), 50)
        self.assertEqual(data["total"], 60)
        self.assertTrue(data["hasMore"])
        self.assertEqual(data["threads"][0]["id"], "t59")
        self.assertEqual(
            set(data["threads"][0].keys()),
            {"id", "name", "preview", "cwd", "model", "branch", "status", "updatedAt"},
        )
        with mock.patch.object(self.codex_sessions, "app_server_threads", return_value=(records, False)):
            filtered = self.call_tool("sessions_list", {"query": "登录"})
        self.assertEqual([item["id"] for item in filtered["threads"]], ["t59"])

    def test_tolerates_bad_records_and_sqlite_fallback(self):
        with mock.patch.object(
            self.codex_sessions,
            "app_server_threads",
            return_value=([None, "x", {"name": "没有 id"}], False),
        ):
            data = self.call_tool("sessions_list")
        self.assertEqual(data["threads"], [])

        with mock.patch.object(self.codex_sessions, "app_server_threads", return_value=None):
            fallback = self.call_tool("sessions_list")
        self.assertEqual(fallback["source"], "sqlite")
        self.assertEqual(fallback["threads"], [])


class SessionContextTests(BaseCase):
    def _snapshot_dir(self) -> Path:
        path = self.app / "data" / "musey-monitor" / "codex-context"
        path.mkdir(parents=True, exist_ok=True)
        return path

    def test_empty_and_bad_json(self):
        data = self.call_tool("session_context")
        self.assertEqual(data["sessions"], [])
        self.assertEqual(data["total"], 0)
        directory = self._snapshot_dir()
        (directory / "bad.json").write_text("{bad", encoding="utf-8")
        data = self.call_tool("session_context")
        self.assertEqual(data["sessions"], [])

    def test_official_snapshot_and_projection(self):
        directory = self._snapshot_dir()
        (directory / "t1.json").write_text(
            json.dumps(
                {
                    "threadId": "t1",
                    "title": "修复登录",
                    "cwd": "/secret/path",
                    "model": "deepseek",
                    "usedTokens": 1000,
                    "contextWindow": 10000,
                    "usedPercent": 12,
                    "state": "working",
                    "usageAt": 222,
                    "seenAt": 333,
                    "history": [{"at": 1, "used": 900}],
                }
            ),
            encoding="utf-8",
        )
        (directory / "bad.json").write_text("nope", encoding="utf-8")
        data = self.call_tool("session_context")
        self.assertEqual(data["source"], "official")
        self.assertEqual(len(data["sessions"]), 1)
        row = data["sessions"][0]
        self.assertEqual(
            set(row.keys()),
            {"threadId", "title", "model", "usedTokens", "contextWindow", "usedPercent", "state", "updatedAt"},
        )
        self.assertEqual(row["threadId"], "t1")
        self.assertEqual(row["usedPercent"], 12)
        self.assertEqual(row["updatedAt"], 222)
        self.assertNotIn("history", json.dumps(data))
        self.assertNotIn("/secret/path", json.dumps(data))

    def test_thread_filter_and_missing(self):
        directory = self._snapshot_dir()
        (directory / "t1.json").write_text(
            json.dumps({"threadId": "t1", "title": "A", "usedTokens": 1, "contextWindow": 2}),
            encoding="utf-8",
        )
        hit = self.call_tool("session_context", {"thread_id": "t1"})
        self.assertEqual([row["threadId"] for row in hit["sessions"]], ["t1"])
        miss = self.call_tool("session_context", {"thread_id": "missing"})
        self.assertEqual(miss["sessions"], [])

    def test_rollout_fallback(self):
        rollout = self.codex / "rollout.jsonl"
        rollout.write_text("", encoding="utf-8")
        thread = {
            "threadId": "t2",
            "title": "日志会话",
            "rolloutPath": str(rollout),
            "model": "m2",
            "updatedAt": 1234,
        }
        summary = {
            "usedTokens": 1000,
            "contextWindow": 10000,
            "usedPercent": 10,
            "usageAt": 9999,
            "model": "m2",
        }
        with mock.patch.object(self.codex_context, "load_threads", return_value=[thread]), mock.patch.object(
            self.codex_context, "summarize_rollout", return_value=summary
        ):
            data = self.call_tool("session_context", {"thread_id": "t2"})
        self.assertEqual(data["source"], "logs")
        row = data["sessions"][0]
        self.assertEqual(row["threadId"], "t2")
        self.assertEqual(row["usedTokens"], 1000)
        self.assertEqual(row["updatedAt"], 9999)


class TodoListTests(BaseCase):
    def _write_tasks(self, raw) -> None:
        directory = self.app / "data" / "musey-todo"
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "tasks.json").write_text(
            raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False),
            encoding="utf-8",
        )

    def _samples(self) -> dict:
        now = datetime.now()
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        today = int(start.timestamp() * 1000) + 10 * 3600 * 1000
        return {
            "version": 1,
            "tasks": [
                {
                    "id": "a",
                    "title": "逾期",
                    "due": today - 86_400_000,
                    "allDay": True,
                    "priority": 0,
                    "tags": ["工作"],
                    "project": "客户",
                    "done": False,
                    "archived": False,
                    "createdAt": 1,
                    "updatedAt": 1,
                },
                {
                    "id": "b",
                    "title": "今天 交报告",
                    "notes": "带合同",
                    "due": today,
                    "allDay": False,
                    "priority": 2,
                    "tags": ["工作"],
                    "project": "客户",
                    "done": False,
                    "archived": False,
                    "createdAt": 2,
                    "updatedAt": 2,
                },
                {
                    "id": "c",
                    "title": "明天 开会",
                    "due": today + 86_400_000,
                    "priority": 3,
                    "tags": [],
                    "project": "",
                    "done": False,
                    "archived": False,
                    "createdAt": 3,
                    "updatedAt": 3,
                },
                {
                    "id": "d",
                    "title": "无日期",
                    "due": None,
                    "priority": 1,
                    "tags": [],
                    "project": "",
                    "done": False,
                    "archived": False,
                    "createdAt": 4,
                    "updatedAt": 4,
                },
                {
                    "id": "e",
                    "title": "已完成",
                    "due": None,
                    "done": True,
                    "doneAt": 50,
                    "archived": False,
                    "createdAt": 5,
                    "updatedAt": 5,
                },
                {
                    "id": "f",
                    "title": "已归档",
                    "done": True,
                    "archived": True,
                    "createdAt": 6,
                    "updatedAt": 60,
                },
                {"title": 5},
                None,
            ],
        }

    def test_empty_and_bad_json(self):
        data = self.call_tool("todo_list")
        self.assertEqual(data["tasks"], [])
        self.assertEqual(data["total"], 0)
        self._write_tasks("{bad")
        data = self.call_tool("todo_list")
        self.assertEqual(data["tasks"], [])
        self.assertIn("error", data)
        (self.app / "data" / "musey-todo" / "tasks.json").write_bytes(b"\xff\xfe")
        data = self.call_tool("todo_list")
        self.assertEqual(data["tasks"], [])
        self.assertIn("error", data)

    def test_views_filters_and_projection(self):
        self._write_tasks(self._samples())
        all_view = self.call_tool("todo_list")
        self.assertEqual([task["id"] for task in all_view["tasks"]], ["c", "b", "d", "a"])
        self.assertEqual(
            set(all_view["tasks"][0].keys()),
            {"id", "title", "due", "allDay", "priority", "tags", "project", "done", "archived"},
        )
        self.assertTrue(all_view["tasks"][1]["allDay"] is False)
        self.assertTrue(all_view["tasks"][2]["allDay"])
        self.assertEqual(
            [task["id"] for task in self.call_tool("todo_list", {"view": "today"})["tasks"]],
            ["b", "a"],
        )
        self.assertEqual(
            [task["id"] for task in self.call_tool("todo_list", {"view": "upcoming"})["tasks"]],
            ["c"],
        )
        self.assertEqual(
            [task["id"] for task in self.call_tool("todo_list", {"view": "done"})["tasks"]],
            ["e"],
        )
        self.assertEqual(
            [task["id"] for task in self.call_tool("todo_list", {"view": "archived"})["tasks"]],
            ["f"],
        )
        self.assertEqual(
            [task["id"] for task in self.call_tool("todo_list", {"query": "带合同"})["tasks"]],
            ["b"],
        )
        self.assertEqual(
            [task["id"] for task in self.call_tool("todo_list", {"tag": "工作"})["tasks"]],
            ["b", "a"],
        )
        self.assertEqual(
            [task["id"] for task in self.call_tool("todo_list", {"project": "客户"})["tasks"]],
            ["b", "a"],
        )
        limited = self.call_tool("todo_list", {"limit": 2})
        self.assertEqual(len(limited["tasks"]), 2)
        self.assertEqual(limited["total"], 4)
        self.assertTrue(limited["hasMore"])
        self.assertEqual(self.call_tool("todo_list", {"view": "bogus"})["view"], "all")


class ArchiveListTests(BaseCase):
    def _write_shared(self, raw) -> None:
        (self.app / "shared.json").write_text(
            raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False),
            encoding="utf-8",
        )

    def test_empty_and_bad_json(self):
        self.assertEqual(self.call_tool("archive_list")["archives"], [])
        self._write_shared("{bad")
        data = self.call_tool("archive_list")
        self.assertEqual(data["archives"], [])
        self.assertIn("error", data)
        (self.app / "shared.json").write_bytes(b"\xff\xfe")
        data = self.call_tool("archive_list")
        self.assertEqual(data["archives"], [])
        self.assertIn("error", data)

    def test_projection_limit_and_no_resume_leak(self):
        self._write_shared(
            {
                "musey.archive": [
                    {
                        "id": "a1",
                        "at": 100,
                        "title": "旧",
                        "spaceName": "S",
                        "tabName": "T",
                        "machine": "vps",
                        "cwd": "/secret/cwd",
                        "panes": [
                            {
                                "cwd": "/work",
                                "app": "codex",
                                "resume": ["codex", "resume", "secret-session-id"],
                            }
                        ],
                    },
                    {
                        "id": "a2",
                        "at": 200,
                        "title": "新",
                        "panes": [{"cwd": "/work2", "app": "claude"}],
                    },
                    None,
                    {"title": "没有 id"},
                ]
            }
        )
        data = self.call_tool("archive_list")
        self.assertEqual([item["id"] for item in data["archives"]], ["a2", "a1"])
        self.assertEqual(
            set(data["archives"][0].keys()),
            {"id", "title", "at", "spaceName", "tabName", "machine", "panes"},
        )
        self.assertEqual(set(data["archives"][1]["panes"][0].keys()), {"cwd", "app"})
        text = json.dumps(data, ensure_ascii=False)
        self.assertNotIn("secret-session-id", text)
        self.assertNotIn("/secret/cwd", text)
        self.assertNotIn("resume", text)
        limited = self.call_tool("archive_list", {"limit": 1})
        self.assertEqual(len(limited["archives"]), 1)
        self.assertEqual(limited["total"], 2)
        self.assertTrue(limited["hasMore"])


class SchedulerListTests(BaseCase):
    def _jobs_dir(self) -> Path:
        path = self.app / "mods" / "herdr-scheduler" / "jobs"
        path.mkdir(parents=True, exist_ok=True)
        return path

    def _write_shared(self, raw) -> None:
        (self.app / "shared.json").write_text(
            raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False),
            encoding="utf-8",
        )

    def test_empty(self):
        data = self.call_tool("scheduler_list")
        self.assertEqual(data["jobs"], [])
        self.assertEqual(data["total"], 0)

    def test_jobs_paused_and_latest_history(self):
        jobs = self._jobs_dir()
        (jobs / "a.js").write_text('throw new Error("must not run");\n', encoding="utf-8")
        (jobs / "b.js").write_text("export default {};\n", encoding="utf-8")
        (jobs / "notes.txt").write_text("ignore", encoding="utf-8")
        self._write_shared(
            {
                "scheduler.paused": {"a": True},
                "scheduler.history": [
                    {"id": "1", "bot": "a", "at": 100, "status": "done"},
                    {"id": "2", "bot": "a", "at": 200, "status": "failed", "note": "x"},
                    {"id": "3", "bot": "c", "at": 300, "status": "done"},
                ],
            }
        )
        data = self.call_tool("scheduler_list")
        self.assertEqual([job["name"] for job in data["jobs"]], ["a", "b"])
        by_name = {job["name"]: job for job in data["jobs"]}
        self.assertEqual(
            set(by_name["a"].keys()),
            {"name", "file", "paused", "lastStatus", "lastAt"},
        )
        self.assertTrue(by_name["a"]["paused"])
        self.assertEqual(by_name["a"]["lastStatus"], "failed")
        self.assertEqual(by_name["a"]["lastAt"], 200)
        self.assertFalse(by_name["b"]["paused"])
        self.assertIsNone(by_name["b"]["lastStatus"])
        self.assertIsNone(by_name["b"]["lastAt"])
        self.assertNotIn("next", json.dumps(data))

    def test_bad_shared_still_lists_jobs(self):
        jobs = self._jobs_dir()
        (jobs / "a.js").write_text("export default {};\n", encoding="utf-8")
        self._write_shared("not json")
        data = self.call_tool("scheduler_list")
        self.assertEqual([job["name"] for job in data["jobs"]], ["a"])
        self.assertFalse(data["jobs"][0]["paused"])
        self.assertIn("error", data)


if __name__ == "__main__":
    unittest.main()
