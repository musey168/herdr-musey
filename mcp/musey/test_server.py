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
                "archive_list",
                "codex_queue",
                "codex_archive",
                "codex_unarchive",
            ],
        )
        read_only = {"archive_list"}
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
        self.assertEqual(by_name["codex_queue"]["inputSchema"]["required"], ["threadId", "message"])
        self.assertEqual(by_name["codex_archive"]["inputSchema"]["required"], ["threadId"])
        self.assertEqual(by_name["codex_unarchive"]["inputSchema"]["required"], ["threadId"])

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
            b'"params":{"name":"archive_list","arguments":{}}}\n'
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
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "archive_list", "arguments": {}}},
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
        self.assertEqual(len(lines), 4)
        replies = [json.loads(line) for line in lines]
        self.assertEqual([reply.get("id") for reply in replies[:3]], [1, 2, 3])
        self.assertEqual(replies[3]["error"]["code"], -32700)
        self.assertNotIn("musey-mcp:", proc.stdout.decode("utf-8"))
        after = sorted(path.relative_to(self.tmp.name) for path in Path(self.tmp.name).rglob("*"))
        self.assertEqual(before, after)

    def test_subprocess_stdio_tools(self):
        requests = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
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
        self.assertEqual(len(replies), 2)
        tool_names = [tool["name"] for tool in replies[1]["result"]["tools"]]
        self.assertIn("codex_queue", tool_names)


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


if __name__ == "__main__":
    unittest.main()
