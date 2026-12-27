#!/usr/bin/env python3
"""codex_snapshot.py 的单元测试。"""

from __future__ import annotations

import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import codex_sessions as cs  # noqa: E402
import codex_snapshot as snap  # noqa: E402


def thread(thread_id: str, updated: int, name: str | None = None) -> dict:
    return {
        "id": thread_id,
        "name": name or thread_id,
        "preview": None,
        "cwd": "/a",
        "model": "m",
        "reasoning": "high",
        "updatedAt": updated,
        "createdAt": 0,
        "branch": None,
        "status": None,
        "open": None,
        "context": None,
    }


class _DummyTransport:
    def __init__(self):
        self.closed = False

    def close(self):
        self.closed = True


class HelperTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.app_home = Path(self.tmp.name)
        self.helper = snap.Helper(self.app_home, Path("/tmp/codex-home"), 5.0, True)
        self.helper.data_dir.mkdir(parents=True, exist_ok=True)
        self.helper.server.kind = "daemon"
        self.helper.fetched = {
            False: ([thread("t-1", 1000), thread("t-2", 900)], True),
            True: ([thread("a-1", 50)], False),
        }
        self.helper.fetched_ids = {False: {"t-1", "t-2"}, True: {"a-1"}}

    def tearDown(self):
        self.tmp.cleanup()

    def test_atomic_write_replaces_file(self):
        path = self.app_home / "nested" / "x.json"
        snap.atomic_write_text(path, '{"a":1}')
        snap.atomic_write_text(path, '{"a":2}')
        self.assertEqual(path.read_text(encoding="utf-8"), '{"a":2}')
        self.assertEqual([item.name for item in path.parent.iterdir()], ["x.json"])

    def test_snapshot_written_once_when_content_is_stable(self):
        session = [{"threadId": "t-1", "terminal": "t1", "focused": True, "usedPercent": 12, "seenAt": 1, "source": "logs"}]
        targets = [{"terminal": "t1", "status": "working", "pane": "p1"}]
        self.helper.targets = targets
        with mock.patch.object(cs.codex_context, "collect_context", return_value={"sessions": session}):
            with mock.patch.object(snap, "atomic_write_text", wraps=snap.atomic_write_text) as writer:
                self.assertTrue(self.helper._rebuild_snapshot())
                self.assertFalse(self.helper._rebuild_snapshot())
        self.assertEqual(writer.call_count, 1)
        payload = json.loads(self.helper.snapshot_path.read_text(encoding="utf-8"))
        by_id = {item["id"]: item for item in payload["views"]["recent"]["threads"]}
        self.assertEqual(by_id["t-1"]["open"]["state"], "working")
        self.assertEqual(by_id["t-1"]["context"]["usedPercent"], 12)
        self.assertTrue(payload["views"]["recent"]["hasMore"])
        self.assertFalse(payload["views"]["archived"]["hasMore"])

    def test_snapshot_rewrites_when_targets_change(self):
        with mock.patch.object(cs.codex_context, "collect_context", return_value={"sessions": []}):
            self.assertTrue(self.helper._rebuild_snapshot())
            self.helper.targets = [{"terminal": "t1", "status": "blocked", "pane": "p1"}]
            session = [{"threadId": "t-1", "terminal": "t1", "focused": True, "usedPercent": 7, "seenAt": 1, "source": "logs"}]
            with mock.patch.object(cs.codex_context, "collect_context", return_value={"sessions": session}):
                self.assertTrue(self.helper._rebuild_snapshot())
        payload = json.loads(self.helper.snapshot_path.read_text(encoding="utf-8"))
        by_id = {item["id"]: item for item in payload["views"]["recent"]["threads"]}
        self.assertEqual(by_id["t-1"]["open"]["state"], "blocked")

    def test_reads_targets_and_wake(self):
        self.helper.targets_path.write_text(json.dumps({"targets": [{"terminal": "t1"}]}), encoding="utf-8")
        self.assertTrue(self.helper._read_targets())
        self.assertFalse(self.helper._read_targets())
        self.assertEqual(self.helper.targets, [{"terminal": "t1"}])
        self.helper.wake_path.write_text('{"at":1}', encoding="utf-8")
        self.helper.last_refresh = time.monotonic()
        self.assertTrue(self.helper._read_wake())
        self.assertEqual(self.helper.last_refresh, 0.0)

    def test_refresh_records_error_and_closes_on_failure(self):
        transport = _DummyTransport()
        self.helper.server.transport = transport
        with mock.patch.object(cs, "thread_list_pages", side_effect=cs.ServerConnectionError("boom")), mock.patch.object(
            cs.codex_context, "collect_context", return_value={"sessions": []}
        ), mock.patch.object(cs, "sqlite_threads", return_value=([], False)):
            self.helper._refresh()
        self.assertIn("boom", self.helper.last_error)
        self.assertTrue(transport.closed)
        self.assertIsNone(self.helper.server.transport)
        payload = json.loads(self.helper.snapshot_path.read_text(encoding="utf-8"))
        self.assertEqual(payload["views"]["recent"]["source"], "sqlite")


if __name__ == "__main__":
    unittest.main()
