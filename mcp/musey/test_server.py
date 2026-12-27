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
THREAD_ID = "019a2c1e-7b3d-7f10-8a5c-0123456789ab"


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
        self.assertIn("受控动作", result["instructions"])

    def test_tools_list(self):
        response = server.handle_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        tools = response["result"]["tools"]
        names = [tool["name"] for tool in tools]
        self.assertEqual(
            names,
            [
                "sessions_list",
                "session_context",
                "todo_list",
                "archive_list",
                "scheduler_list",
                "codex_queue",
                "codex_archive",
                "codex_unarchive",
                "todo_add",
            ],
        )
        read_only = {"sessions_list", "session_context", "todo_list", "archive_list", "scheduler_list"}
        by_name = {tool["name"]: tool for tool in tools}
        for tool in tools:
            self.assertEqual(tool["inputSchema"]["type"], "object")
            self.assertFalse(tool["annotations"]["openWorldHint"])
            if tool["name"] in read_only:
                self.assertTrue(tool["annotations"]["readOnlyHint"])
                self.assertFalse(tool["annotations"]["destructiveHint"])
            else:
                self.assertFalse(tool["annotations"]["readOnlyHint"])
                self.assertIn("destructiveHint", tool["annotations"])
        self.assertFalse(by_name["codex_queue"]["annotations"]["destructiveHint"])
        self.assertTrue(by_name["codex_archive"]["annotations"]["destructiveHint"])
        self.assertFalse(by_name["codex_unarchive"]["annotations"]["destructiveHint"])
        self.assertFalse(by_name["todo_add"]["annotations"]["destructiveHint"])
        self.assertEqual(by_name["codex_queue"]["inputSchema"]["required"], ["threadId", "message"])
        self.assertEqual(by_name["codex_archive"]["inputSchema"]["required"], ["threadId"])
        self.assertEqual(by_name["codex_unarchive"]["inputSchema"]["required"], ["threadId"])
        self.assertEqual(by_name["todo_add"]["inputSchema"]["required"], ["title"])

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

    def test_subprocess_stdio_todo_add(self):
        requests = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": "todo_add", "arguments": {"title": "来自 stdio", "priority": 1}},
            },
            {"jsonrpc": "2.0", "id": 3, "method": "tools/list"},
        ]
        payload = "\n".join(json.dumps(item, ensure_ascii=False) for item in requests) + "\n"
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
        replies = [json.loads(line) for line in proc.stdout.decode("utf-8").splitlines() if line.strip()]
        self.assertEqual(len(replies), 3)
        add_result = json.loads(replies[1]["result"]["content"][0]["text"])
        self.assertTrue(add_result["ok"])
        self.assertEqual(add_result["task"]["title"], "来自 stdio")
        tool_names = [tool["name"] for tool in replies[2]["result"]["tools"]]
        self.assertIn("codex_queue", tool_names)
        stored = json.loads((self.app / "data" / "musey-todo" / "tasks.json").read_text(encoding="utf-8"))
        self.assertEqual(stored["tasks"][0]["title"], "来自 stdio")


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


class CodexQueueTests(BaseCase):
    def _proc(self, code=0, stdout="", stderr=""):
        return subprocess.CompletedProcess(["codex"], code, stdout, stderr)

    def test_rejects_invalid_uuid_and_message(self):
        for bad in ["", "not-a-uuid", THREAD_ID[:-1], f" {THREAD_ID}", THREAD_ID + "\n", None, 42]:
            with mock.patch.object(server.subprocess, "run") as run:
                data = self.call_tool("codex_queue", {"threadId": bad, "message": "hi"})
            self.assertFalse(data["ok"])
            self.assertEqual(data["kind"], "invalid")
            run.assert_not_called()
        for bad in [None, 42, "", "  \n\t "]:
            with mock.patch.object(server.subprocess, "run") as run:
                data = self.call_tool("codex_queue", {"threadId": THREAD_ID, "message": bad})
            self.assertFalse(data["ok"])
            self.assertEqual(data["kind"], "invalid")
            run.assert_not_called()
        with mock.patch.object(server.subprocess, "run") as run:
            data = self.call_tool(
                "codex_queue",
                {"threadId": THREAD_ID, "message": "x" * (server.MAX_MESSAGE_CHARS + 1)},
            )
        self.assertFalse(data["ok"])
        self.assertIn("太长", data["error"])
        run.assert_not_called()

        response = server.handle_message(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "codex_queue", "arguments": {"threadId": "bad", "message": "hi"}},
            }
        )
        self.assertTrue(response["result"]["isError"])

    def test_success_passes_fixed_argv_without_shell(self):
        proc = self._proc(0, f"Queued message q-1 for thread {THREAD_ID}.\n", "")
        with mock.patch.object(server, "_find_codex", return_value="/fake/codex"), mock.patch.object(
            server.subprocess, "run", return_value=proc
        ) as run:
            data = self.call_tool(
                "codex_queue",
                {"threadId": THREAD_ID, "message": "  处理 -这条\n待办  "},
            )
        self.assertTrue(data["ok"])
        self.assertEqual(data["kind"], "queued")
        self.assertEqual(data["threadId"], THREAD_ID)
        self.assertEqual(data["queuedId"], "q-1")
        run.assert_called_once_with(
            ["/fake/codex", "queue", "--thread", THREAD_ID, "--message=处理 -这条\n待办"],
            capture_output=True,
            text=True,
            timeout=server.CODEX_TIMEOUT_SEC,
            check=False,
            shell=False,
        )

    def test_error_classification_and_no_stderr_leak(self):
        cases = [
            ("session is archived", "archived"),
            ("queue cannot contain more than 100 submissions", "full"),
            ("direct app-server input is not allowed", "refused"),
            ("thread/queue/add requires experimentalApi", "unsupported"),
            ("thread already has an active writer", "busy"),
            ("thread not found", "missing"),
        ]
        for stderr, kind in cases:
            proc = self._proc(1, "", f"secret sk-123 {stderr}")
            with mock.patch.object(server, "_find_codex", return_value="/fake/codex"), mock.patch.object(
                server.subprocess, "run", return_value=proc
            ):
                data = self.call_tool("codex_queue", {"threadId": THREAD_ID, "message": "hi"})
            self.assertFalse(data["ok"])
            self.assertEqual(data["kind"], kind, stderr)
            self.assertNotIn("sk-123", json.dumps(data, ensure_ascii=False))

        proc = self._proc(2, "", "secret sk-123 random failure")
        with mock.patch.object(server, "_find_codex", return_value="/fake/codex"), mock.patch.object(
            server.subprocess, "run", return_value=proc
        ):
            data = self.call_tool("codex_queue", {"threadId": THREAD_ID, "message": "hi"})
        self.assertEqual(data["kind"], "failed")
        self.assertIn("退出码 2", data["error"])
        self.assertNotIn("sk-123", json.dumps(data, ensure_ascii=False))

        proc = self._proc(0, "done?\n", "")
        with mock.patch.object(server, "_find_codex", return_value="/fake/codex"), mock.patch.object(
            server.subprocess, "run", return_value=proc
        ):
            data = self.call_tool("codex_queue", {"threadId": THREAD_ID, "message": "hi"})
        self.assertEqual(data["kind"], "unrecognized")

    def test_timeout_and_launch_failures(self):
        with mock.patch.object(server, "_find_codex", return_value="/fake/codex"), mock.patch.object(
            server.subprocess, "run", side_effect=subprocess.TimeoutExpired(["codex"], 12)
        ):
            data = self.call_tool("codex_queue", {"threadId": THREAD_ID, "message": "hi"})
        self.assertFalse(data["ok"])
        self.assertEqual(data["kind"], "timeout")
        self.assertIn("不要重复发送", data["error"])

        with mock.patch.object(server, "_find_codex", return_value=None):
            data = self.call_tool("codex_queue", {"threadId": THREAD_ID, "message": "hi"})
        self.assertEqual(data["kind"], "launch")

        with mock.patch.object(server, "_find_codex", return_value="/fake/codex"), mock.patch.object(
            server.subprocess, "run", side_effect=FileNotFoundError("no codex")
        ):
            data = self.call_tool("codex_queue", {"threadId": THREAD_ID, "message": "hi"})
        self.assertEqual(data["kind"], "launch")

    def test_runs_fake_codex_without_shell(self):
        args_file = Path(self.tmp.name) / "args.json"
        danger = Path(self.tmp.name) / "pwned"
        script = self.empty_bin / "codex"
        script.write_text(
            f"#!{sys.executable}\n"
            "import json, os, sys\n"
            "with open(os.environ['CODEX_ARGS_FILE'], 'w', encoding='utf-8') as handle:\n"
            "    json.dump(sys.argv[1:], handle)\n"
            f"print('Queued message q-9 for thread {THREAD_ID}.')\n",
            encoding="utf-8",
        )
        script.chmod(0o755)
        message = f"hi; touch {danger} $(echo x)"
        with mock.patch.dict(os.environ, {"CODEX_ARGS_FILE": str(args_file)}):
            data = self.call_tool("codex_queue", {"threadId": THREAD_ID, "message": message})
        self.assertTrue(data["ok"], data)
        self.assertEqual(
            json.loads(args_file.read_text(encoding="utf-8")),
            ["queue", "--thread", THREAD_ID, f"--message={message}"],
        )
        self.assertFalse(danger.exists())


class CodexArchiveTests(BaseCase):
    def test_archive_and_unarchive_run_fixed_commands(self):
        cases = [
            ("codex_archive", "archive", True, "archived"),
            ("codex_unarchive", "unarchive", False, "unarchived"),
        ]
        for tool, command, archived, kind in cases:
            proc = subprocess.CompletedProcess(["codex"], 0, "", "")
            with mock.patch.object(server, "_find_codex", return_value="/fake/codex"), mock.patch.object(
                server.subprocess, "run", return_value=proc
            ) as run:
                data = self.call_tool(tool, {"threadId": THREAD_ID})
            self.assertTrue(data["ok"], data)
            self.assertEqual(data["kind"], kind)
            self.assertEqual(data["threadId"], THREAD_ID)
            self.assertIs(data["archived"], archived)
            run.assert_called_once_with(
                ["/fake/codex", command, THREAD_ID],
                capture_output=True,
                text=True,
                timeout=server.CODEX_TIMEOUT_SEC,
                check=False,
                shell=False,
            )

    def test_rejects_invalid_uuid(self):
        for bad in [None, "", "not-a-uuid", f" {THREAD_ID}", THREAD_ID + "0", 42]:
            with mock.patch.object(server.subprocess, "run") as run:
                data = self.call_tool("codex_archive", {"threadId": bad})
            self.assertFalse(data["ok"])
            self.assertEqual(data["kind"], "invalid")
            run.assert_not_called()

    def test_failures_do_not_echo_stderr(self):
        proc = subprocess.CompletedProcess(["codex"], 1, "", "secret sk-123 thread not found")
        with mock.patch.object(server, "_find_codex", return_value="/fake/codex"), mock.patch.object(
            server.subprocess, "run", return_value=proc
        ):
            data = self.call_tool("codex_archive", {"threadId": THREAD_ID})
        self.assertFalse(data["ok"])
        self.assertEqual(data["kind"], "missing")
        self.assertNotIn("sk-123", json.dumps(data, ensure_ascii=False))

        proc = subprocess.CompletedProcess(["codex"], 3, "", "secret sk-123 boom")
        with mock.patch.object(server, "_find_codex", return_value="/fake/codex"), mock.patch.object(
            server.subprocess, "run", return_value=proc
        ):
            data = self.call_tool("codex_unarchive", {"threadId": THREAD_ID})
        self.assertFalse(data["ok"])
        self.assertEqual(data["kind"], "failed")
        self.assertIn("恢复归档失败（退出码 3）", data["error"])
        self.assertNotIn("sk-123", json.dumps(data, ensure_ascii=False))

        with mock.patch.object(server, "_find_codex", return_value="/fake/codex"), mock.patch.object(
            server.subprocess, "run", side_effect=subprocess.TimeoutExpired(["codex"], 12)
        ):
            data = self.call_tool("codex_archive", {"threadId": THREAD_ID})
        self.assertEqual(data["kind"], "timeout")

        with mock.patch.object(server, "_find_codex", return_value=None):
            data = self.call_tool("codex_unarchive", {"threadId": THREAD_ID})
        self.assertEqual(data["kind"], "launch")


class TodoAddTests(BaseCase):
    def _tasks_path(self) -> Path:
        return self.app / "data" / "musey-todo" / "tasks.json"

    def _write_raw(self, raw) -> None:
        path = self._tasks_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(
            raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False),
            encoding="utf-8",
        )

    def _tmp_files(self) -> list[Path]:
        return [path for path in self._tasks_path().parent.iterdir() if path.name.endswith(".tmp")]

    def test_creates_store_with_todo_js_schema(self):
        data = self.call_tool("todo_add", {"title": "  写测试  "})
        self.assertTrue(data["ok"], data)
        task = data["task"]
        self.assertEqual(
            list(task.keys()),
            [
                "id",
                "title",
                "notes",
                "due",
                "allDay",
                "priority",
                "tags",
                "project",
                "done",
                "doneAt",
                "archived",
                "createdAt",
                "updatedAt",
                "repeat",
                "subtasks",
                "agent",
                "thread",
            ],
        )
        self.assertRegex(task["id"], r"^t[0-9a-z]+$")
        self.assertEqual(task["title"], "写测试")
        self.assertEqual(task["notes"], "")
        self.assertIsNone(task["due"])
        self.assertIs(task["allDay"], True)
        self.assertEqual(task["priority"], 0)
        self.assertEqual(task["tags"], [])
        self.assertEqual(task["project"], "")
        self.assertIs(task["done"], False)
        self.assertIsNone(task["doneAt"])
        self.assertIs(task["archived"], False)
        self.assertEqual(task["createdAt"], task["updatedAt"])
        self.assertEqual(task["repeat"], "")
        self.assertEqual(task["subtasks"], [])
        self.assertIsNone(task["agent"])
        self.assertIsNone(task["thread"])

        stored_text = self._tasks_path().read_text(encoding="utf-8")
        self.assertTrue(stored_text.endswith("\n"))
        stored = json.loads(stored_text)
        self.assertEqual(stored["version"], 1)
        self.assertEqual(stored["tasks"], [task])
        self.assertEqual(self.call_tool("todo_list")["tasks"][0]["title"], "写测试")

    def test_all_fields_and_due_parsing(self):
        data = self.call_tool(
            "todo_add",
            {
                "title": "交报告",
                "due": "2026-12-29",
                "priority": 2,
                "tags": ["#工作", " 工作 ", "紧急"],
                "project": " 客户 ",
                "notes": " 带合同 ",
            },
        )
        self.assertTrue(data["ok"], data)
        task = data["task"]
        self.assertEqual(task["due"], int(datetime(2026, 12, 29, 0, 0).timestamp() * 1000))
        self.assertIs(task["allDay"], True)
        self.assertEqual(task["priority"], 2)
        self.assertEqual(task["tags"], ["工作", "紧急"])
        self.assertEqual(task["project"], "客户")
        self.assertEqual(task["notes"], "带合同")

        data = self.call_tool("todo_add", {"title": "开会", "due": "2026-12-29 15:30"})
        self.assertEqual(
            data["task"]["due"],
            int(datetime(2026, 12, 29, 15, 30).timestamp() * 1000),
        )
        self.assertIs(data["task"]["allDay"], False)

        ms = int(datetime(2026, 12, 29, 15, 30).timestamp() * 1000)
        data = self.call_tool("todo_add", {"title": "时间戳", "due": ms})
        self.assertEqual(data["task"]["due"], ms)
        self.assertIs(data["task"]["allDay"], False)

    def test_preserves_existing_tasks_and_unknown_fields(self):
        existing = {
            "id": "old-1",
            "title": "旧任务",
            "notes": "原样",
            "due": 123,
            "allDay": False,
            "priority": 3,
            "tags": ["x"],
            "project": "p",
            "done": False,
            "doneAt": None,
            "archived": False,
            "createdAt": 1,
            "updatedAt": 2,
            "repeat": "week",
            "subtasks": [{"id": "s1", "title": "子", "done": True}],
            "agent": {"at": 9, "confirmed": False},
            "thread": {"id": "tid", "name": "会话"},
            "customField": {"keep": True},
        }
        self._write_raw({"version": 2, "uiState": {"view": "today"}, "tasks": [existing, None, "bad"]})
        data = self.call_tool("todo_add", {"title": "新任务"})
        self.assertTrue(data["ok"], data)
        stored = json.loads(self._tasks_path().read_text(encoding="utf-8"))
        self.assertEqual(stored["version"], 2)
        self.assertEqual(stored["uiState"], {"view": "today"})
        self.assertEqual(stored["tasks"][0]["title"], "新任务")
        self.assertEqual(stored["tasks"][1], existing)
        self.assertIsNone(stored["tasks"][2])
        self.assertEqual(stored["tasks"][3], "bad")
        self.assertEqual(self._tmp_files(), [])

        self._write_raw({"version": 1, "extra": "keep"})
        data = self.call_tool("todo_add", {"title": "缺 tasks"})
        self.assertTrue(data["ok"], data)
        stored = json.loads(self._tasks_path().read_text(encoding="utf-8"))
        self.assertEqual(stored["extra"], "keep")
        self.assertEqual(len(stored["tasks"]), 1)

    def test_refuses_corrupt_store_without_overwriting(self):
        for raw in ["{bad", "[]", json.dumps({"version": 1, "tasks": {}})]:
            self._write_raw(raw)
            before = self._tasks_path().read_bytes()
            data = self.call_tool("todo_add", {"title": "x"})
            self.assertFalse(data["ok"])
            self.assertEqual(self._tasks_path().read_bytes(), before)
        self._tasks_path().write_bytes(b"\xff\xfe")
        before = self._tasks_path().read_bytes()
        data = self.call_tool("todo_add", {"title": "x"})
        self.assertFalse(data["ok"])
        self.assertEqual(self._tasks_path().read_bytes(), before)

    def test_validates_arguments_and_limits(self):
        cases = [
            ({}, "标题"),
            ({"title": "   "}, "标题"),
            ({"title": "x" * (server.MAX_TODO_TITLE + 1)}, "太长"),
            ({"title": "x", "priority": 4}, "priority"),
            ({"title": "x", "priority": -1}, "priority"),
            ({"title": "x", "priority": True}, "priority"),
            ({"title": "x", "priority": "2"}, "priority"),
            ({"title": "x", "tags": "工作"}, "tags"),
            ({"title": "x", "tags": [1]}, "tags"),
            ({"title": "x", "tags": ["t"] * (server.MAX_TODO_TAGS + 1)}, "标签太多"),
            ({"title": "x", "tags": ["x" * (server.MAX_TODO_TAG_CHARS + 1)]}, "标签太长"),
            ({"title": "x", "project": "p" * (server.MAX_TODO_PROJECT + 1)}, "project"),
            ({"title": "x", "notes": "n" * (server.MAX_TODO_NOTES + 1)}, "备注"),
            ({"title": "x", "notes": 5}, "notes"),
            ({"title": "x", "due": "明天"}, "due"),
            ({"title": "x", "due": "2026-02-30"}, "due"),
            ({"title": "x", "due": 1798500000}, "due"),
            ({"title": "x", "due": True}, "due"),
        ]
        for args, needle in cases:
            data = self.call_tool("todo_add", args)
            self.assertFalse(data["ok"], args)
            self.assertIn(needle, data["error"], args)
        self.assertFalse(self._tasks_path().exists())

    def test_regenerates_duplicate_id(self):
        self._write_raw({"version": 1, "tasks": [{"id": "dup", "title": "旧"}]})
        with mock.patch.object(server, "_new_todo_id", side_effect=["dup", "fresh"]):
            data = self.call_tool("todo_add", {"title": "新"})
        self.assertTrue(data["ok"], data)
        self.assertEqual(data["task"]["id"], "fresh")
        data = self.call_tool("todo_add", {"title": "另一个"})
        self.assertTrue(data["ok"], data)
        stored = json.loads(self._tasks_path().read_text(encoding="utf-8"))
        ids = [task["id"] for task in stored["tasks"] if isinstance(task, dict)]
        self.assertEqual(len(ids), len(set(ids)))

    def test_write_failure_keeps_original_and_cleans_temp(self):
        self._write_raw({"version": 1, "tasks": [{"id": "a", "title": "旧"}]})
        before = self._tasks_path().read_bytes()
        with mock.patch.object(server.os, "replace", side_effect=OSError("disk full")):
            data = self.call_tool("todo_add", {"title": "新"})
        self.assertFalse(data["ok"])
        self.assertEqual(self._tasks_path().read_bytes(), before)
        self.assertEqual(self._tmp_files(), [])


if __name__ == "__main__":
    unittest.main()
