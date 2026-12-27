import json
import getpass
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

import codex_context
import codex_provider
import install_statusline


def sample_state(used=24_000, window=100_000, now=None):
    return {
        "app": {"cli_version": "0.180.0", "ui_extensions_version": 1, "display_mode": "standard"},
        "config": {
            "statusline_items": [
                "model-with-reasoning",
                "thread-name",
                "run-state",
                "context-used",
            ]
        },
        "thread": {
            "id": "thread-test",
            "name": "测试会话",
            "agent": {"state": "working"},
            "model": {
                "display_name": "DeepSeek",
                "id": "deepseek-test",
                "provider": "gateway",
                "reasoning_level": "high",
            },
            "workspace": {"cwd": "/tmp"},
            "usage": {
                "context": {
                    "context_window_size": window,
                    "used_tokens": used,
                    "used_percentage": codex_provider._context_percent(used, window),
                }
            },
        },
        "_test_now": now,
    }


def json_text(value):
    return json.dumps(value, ensure_ascii=False)


class ProviderTests(unittest.TestCase):
    def test_extract_snapshot_uses_current_window_not_session_total(self):
        state = sample_state()
        state["thread"]["usage"]["total"] = {
            "total_input_tokens": 90_000_000,
            "cache_read_input_tokens": 80_000_000,
        }
        snapshot = codex_provider.extract_snapshot(state, now_ms=1234)
        self.assertEqual(snapshot["usedTokens"], 24_000)
        self.assertEqual(snapshot["contextWindow"], 100_000)
        self.assertEqual(snapshot["remainingTokens"], 76_000)
        self.assertEqual(snapshot["usageAt"], 1234)
        self.assertEqual(snapshot["title"], "测试会话")

    def test_history_appends_and_resets_after_a_real_drop(self):
        first = codex_provider.extract_snapshot(sample_state(24_000), now_ms=1000)
        second = codex_provider.extract_snapshot(sample_state(28_000), now_ms=2000)
        merged = codex_provider.merge_snapshot(first, second)
        self.assertEqual([point["used"] for point in merged["history"]], [24_000, 28_000])
        self.assertEqual(merged["usageAt"], 2000)

        compacted = codex_provider.extract_snapshot(sample_state(5_000), now_ms=3000)
        merged = codex_provider.merge_snapshot(merged, compacted)
        self.assertEqual([point["used"] for point in merged["history"]], [5_000])
        self.assertEqual(merged["resetAt"], 3000)

    def test_publish_snapshot_and_render_footer(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp) / "snapshots"
            snapshot = codex_provider.publish_snapshot(sample_state(), directory, now_ms=1234)
            self.assertIsNotNone(snapshot)
            path = directory / "thread-test.json"
            self.assertTrue(path.exists())
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            stored = json.loads(path.read_text())
            self.assertEqual(stored["history"], [{"at": 1234, "used": 24_000}])

            tree_text = json_text(codex_provider.render_footer(sample_state()))
            self.assertIn("DeepSeek (high)", tree_text)
            self.assertIn("上下文 14%", tree_text)
            self.assertIn("正在工作", tree_text)

    def test_json_rpc_statusline_request_writes_snapshot(self):
        with tempfile.TemporaryDirectory() as temp:
            env = dict(os.environ, HERDR_APP_HOME=temp)
            state = sample_state()
            messages = [
                {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
                {
                    "jsonrpc": "2.0",
                    "id": 3,
                    "method": "resources/read",
                    "params": {
                        "uri": codex_provider.URI,
                        "_meta": {"com.openai/codex-statusline-state": state},
                    },
                },
            ]
            process = subprocess.run(
                [sys.executable, str(Path(__file__).with_name("codex_provider.py"))],
                input="".join(json_text(message) + "\n" for message in messages),
                text=True,
                capture_output=True,
                env=env,
                check=True,
            )
            replies = [json.loads(line) for line in process.stdout.splitlines()]
            self.assertEqual([reply["id"] for reply in replies], [1, 2, 3])
            payload = json.loads(replies[2]["result"]["contents"][0]["text"])
            self.assertEqual(payload["type"], "row")
            self.assertTrue(
                (Path(temp) / "data" / "musey-monitor" / "codex-context" / "thread-test.json").exists()
            )


class CollectorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.app_home = self.root / "herdr-app"
        self.codex_home = self.root / "codex"
        self.codex_home.mkdir()
        self.rollout = self.codex_home / "rollout-test.jsonl"
        records = [
            {
                "timestamp": "2026-12-27T10:00:00Z",
                "type": "event_msg",
                "payload": {
                    "type": "token_count",
                    "info": {
                        "last_token_usage": {"total_tokens": 90_000},
                        "model_context_window": 100_000,
                    },
                },
            },
            {"timestamp": "2026-12-27T10:01:00Z", "type": "compacted"},
            {
                "timestamp": "2026-12-27T10:02:00Z",
                "type": "turn_context",
                "payload": {"model": "deepseek-test", "effort": "high", "model_context_window": 100_000},
            },
            {
                "timestamp": "2026-12-27T10:02:01Z",
                "type": "event_msg",
                "payload": {
                    "type": "token_count",
                    "info": {
                        "last_token_usage": {"total_tokens": 12_000},
                        "model_context_window": 100_000,
                    },
                },
            },
            {
                "timestamp": "2026-12-27T10:03:00Z",
                "type": "event_msg",
                "payload": {
                    "type": "token_count",
                    "info": {
                        "last_token_usage": {"total_tokens": 18_000},
                        "model_context_window": 100_000,
                    },
                },
            },
        ]
        self.rollout.write_text("".join(json_text(record) + "\n" for record in records))

        db = self.codex_home / "state_5.sqlite"
        connection = sqlite3.connect(db)
        connection.execute(
            """
            CREATE TABLE threads (
                id TEXT, rollout_path TEXT, cwd TEXT, title TEXT, name TEXT,
                model TEXT, reasoning_effort TEXT, updated_at INTEGER,
                archived INTEGER, attached_thread_parent_id TEXT
            )
            """
        )
        connection.execute(
            "INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)",
            (
                "thread-test",
                str(self.rollout),
                "/tmp/work",
                "这是一个很长的测试会话标题",
                None,
                "deepseek-test",
                "high",
                int(time.time()),
            ),
        )
        connection.commit()
        connection.close()

    def tearDown(self):
        self.temp.cleanup()

    def test_log_fallback_reads_only_after_latest_compaction(self):
        result = codex_context.collect_context(
            self.app_home,
            self.codex_home,
            [
                {
                    "terminal": "t1",
                    "focused": True,
                    "title": f"⠋ 这是一个很长的测试会话标... | {getpass.getuser()}",
                    "cwd": "/tmp/work",
                    "status": "working",
                }
            ],
            None,
        )
        selected = result["selected"]
        self.assertEqual(selected["threadId"], "thread-test")
        self.assertEqual(selected["source"], "logs")
        self.assertEqual(selected["usedTokens"], 18_000)
        self.assertEqual([point["used"] for point in selected["history"]], [12_000, 18_000])
        self.assertIsNotNone(selected["resetAt"])

    def test_fresh_official_snapshot_wins_over_logs(self):
        now = int(time.time() * 1000)
        snapshot = codex_provider.extract_snapshot(sample_state(24_000), now_ms=now)
        snapshot["threadId"] = "thread-test"
        snapshot["title"] = "这是一个很长的测试会话标题"
        directory = self.app_home / "data" / "musey-monitor" / "codex-context"
        directory.mkdir(parents=True)
        (directory / "thread-test.json").write_text(json_text(snapshot))

        result = codex_context.collect_context(
            self.app_home,
            self.codex_home,
            [
                {
                    "terminal": "t1",
                    "focused": True,
                    "title": "这是一个很长的测试会话标题",
                    "cwd": "/tmp/work",
                    "status": "working",
                }
            ],
            None,
        )
        selected = result["selected"]
        self.assertEqual(selected["source"], "official")
        self.assertEqual(selected["usedTokens"], 24_000)
        self.assertEqual(selected["contextWindow"], 100_000)

    def test_hook_sessions_disambiguate_same_workspace_tabs(self):
        now = int(time.time() * 1000)
        self.app_home.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.codex_home / "state_5.sqlite")
        connection.execute(
            "INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)",
            (
                "thread-two",
                str(self.rollout),
                "/tmp/work",
                "这是一个很长的测试会话标题",
                None,
                "deepseek-test",
                "high",
                int(time.time()),
            ),
        )
        connection.commit()
        connection.close()

        shared = {
            "hooks.sessions": [
                {"terminal": "t1", "session_id": "thread-test", "updated_at": now, "ended_at": None},
                {"terminal": "t1", "session_id": "thread-ended", "updated_at": now + 1, "ended_at": now + 1},
                {"terminal": "t2", "session_id": "thread-two", "updated_at": now - 1, "ended_at": None},
            ]
        }
        (self.app_home / "shared.json").write_text(json_text(shared))
        target = {"title": "这是一个很长的测试会话标题", "cwd": "/tmp/work", "status": "working"}
        result = codex_context.collect_context(
            self.app_home,
            self.codex_home,
            [
                {**target, "terminal": "t1", "focused": True},
                {**target, "terminal": "t2", "focused": False},
            ],
            None,
        )
        by_terminal = {session["terminal"]: session["threadId"] for session in result["sessions"]}
        self.assertEqual(by_terminal, {"t1": "thread-test", "t2": "thread-two"})
        self.assertEqual(result["selected"]["threadId"], "thread-test")

    def test_compaction_without_new_usage_is_not_reported_as_fresh_data(self):
        self.rollout.write_text(
            self.rollout.read_text()
            + json_text({"timestamp": "2026-12-27T10:04:00Z", "type": "compacted"})
            + "\n"
        )
        summary = codex_context.summarize_rollout(self.rollout, int(time.time() * 1000))
        self.assertIsNone(summary["usedTokens"])
        self.assertIsNotNone(summary["resetAt"])


class InstallStatuslineTests(unittest.TestCase):
    def test_inserts_into_existing_tui_section(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "config.toml"
            path.write_text('[tui]\nstatus_line = ["model"]\n')
            status, code = install_statusline.configure(path)
            self.assertEqual((status, code), ("changed", 0))
            self.assertEqual(install_statusline._read_provider(path.read_text()), install_statusline.EXPECTED)
            self.assertIn('status_line = ["model"]', path.read_text())

    def test_replaces_default_but_does_not_replace_another_provider(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "config.toml"
            path.write_text('[tui]\nstatus_line_provider = "default"\n')
            self.assertEqual(install_statusline.configure(path), ("changed", 0))

            path.write_text(
                '[tui]\nstatus_line_provider = { server = "someone-else", tool = "statusline" }\n'
            )
            before = path.read_text()
            self.assertEqual(install_statusline.configure(path), ("conflict", 4))
            self.assertEqual(path.read_text(), before)


if __name__ == "__main__":
    unittest.main()
