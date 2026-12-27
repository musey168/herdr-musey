#!/usr/bin/env python3
"""musey-codex 常驻 helper：维持一条 app-server 连接，变化时原子写快照。

- `--ensure`：mod 定期调用；用 flock 判断 helper 是否在跑，不在就 detached 拉起 `--run`。
- `--run`：常驻循环；定期（默认 5s）或收到 thread 相关通知时刷新 recent/archived 的
  `thread/list`（useStateDbOnly），把结果（含 Herdr 打开标签）写到
  `<app-home>/data/musey-codex/threads.json`；内容没变就不写。
- `--once`：跑一轮后退出（测试/排查用）。
"""

from __future__ import annotations

import argparse
import fcntl
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import codex_sessions as cs  # noqa: E402

DEFAULT_INTERVAL = 5.0
HEARTBEAT_INTERVAL = 5.0
NOTIFY_DEBOUNCE = 0.3
PUMP_TIMEOUT = 0.2
REFRESH_METHODS = {
    "thread/started",
    "thread/status/changed",
    "thread/readState/changed",
    "thread/archived",
    "thread/deleted",
    "thread/unarchived",
    "thread/closed",
    "thread/reverted",
    "thread/name/updated",
    "thread/section/changed",
    "thread/settings/updated",
    "thread/project/updated",
    "thread/goal/updated",
    "thread/queue/changed",
    "thread/tokenUsage/updated",
    "thread/compacted",
    "project/changed",
    "turn/started",
    "turn/completed",
}


def now_ms() -> int:
    return int(time.time() * 1000)


def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    with open(tmp, "w", encoding="utf-8") as handle:
        handle.write(text)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, path)


class Helper:
    def __init__(self, app_home: Path, codex_home: Path, interval: float, allow_daemon: bool):
        self.app_home = app_home
        self.codex_home = codex_home
        self.interval = interval
        self.data_dir = app_home / "data" / "musey-codex"
        self.snapshot_path = self.data_dir / "threads.json"
        self.status_path = self.data_dir / "helper.json"
        self.targets_path = self.data_dir / "targets.json"
        self.wake_path = self.data_dir / "wake.json"
        self.server = cs.PersistentAppServer(
            socket_path=None if allow_daemon else Path("/nonexistent"),
            on_notification=self._on_notification,
        )
        self.stop = False
        self.started_at = now_ms()
        self.last_refresh = 0.0
        self.pending_refresh_at: float | None = None
        self.last_heartbeat = 0.0
        self.last_success = 0
        self.last_change = 0
        self.last_error: str | None = None
        self.last_signature: str | None = None
        self.last_status_text: str | None = None
        self.fetched: dict[bool, tuple[list[dict], bool] | None] = {}
        self.fetched_ids: dict[bool, set[str]] = {False: set(), True: set()}
        self.targets: list[dict] = []
        self.targets_raw: str | None = None
        self.targets_stamp: tuple[int, int] | None = None
        self.wake_stamp: tuple[int, int] | None = None

    def _on_notification(self, message: dict) -> None:
        if message.get("method") in REFRESH_METHODS:
            self.pending_refresh_at = time.monotonic() + NOTIFY_DEBOUNCE

    def _read_targets(self) -> bool:
        try:
            stat = self.targets_path.stat()
            stamp = (stat.st_mtime_ns, stat.st_size)
        except OSError:
            if self.targets_raw is not None:
                self.targets_raw = None
                self.targets = []
                self.targets_stamp = None
                return True
            return False
        if stamp == self.targets_stamp:
            return False
        self.targets_stamp = stamp
        try:
            text = self.targets_path.read_text(encoding="utf-8")
            raw = json.loads(text)
        except (OSError, ValueError):
            return False
        targets = raw.get("targets") if isinstance(raw, dict) else raw
        if not isinstance(targets, list):
            targets = []
        self.targets = [item for item in targets if isinstance(item, dict)]
        changed = text != self.targets_raw
        self.targets_raw = text
        return changed

    def _read_wake(self) -> bool:
        try:
            stat = self.wake_path.stat()
        except OSError:
            return False
        stamp = (stat.st_mtime_ns, stat.st_size)
        if stamp == self.wake_stamp:
            return False
        self.wake_stamp = stamp
        self.last_refresh = 0.0
        return True

    def _write_status(self, force: bool = False) -> None:
        now = time.monotonic()
        if not force and self.last_heartbeat and now - self.last_heartbeat < HEARTBEAT_INTERVAL:
            return
        self.last_heartbeat = now
        status = {
            "pid": os.getpid(),
            "startedAt": self.started_at,
            "heartbeatAt": now_ms(),
            "connection": self.server.kind,
            "lastSuccessAt": self.last_success,
            "lastChangeAt": self.last_change,
            "lastError": self.last_error,
        }
        text = json.dumps(status, ensure_ascii=False, separators=(",", ":"))
        if text == self.last_status_text:
            return
        atomic_write_text(self.status_path, text)
        self.last_status_text = text

    def _signature(self, views: dict) -> str:
        """用于判断快照是否真的变了：忽略采集时间等易变字段。"""
        stable: dict = {}
        for key, view in views.items():
            copied = dict(view)
            copied.pop("updatedAt", None)
            fetched_ids = self.fetched_ids.get(key == "archived", set())
            threads = []
            for thread in copied.get("threads") or []:
                item = dict(thread)
                context = item.get("context")
                if isinstance(context, dict):
                    context = dict(context)
                    context.pop("seenAt", None)
                    item["context"] = context
                if item.get("id") not in fetched_ids:
                    item.pop("updatedAt", None)
                threads.append(item)
            copied["threads"] = threads
            stable[key] = copied
        return json.dumps(stable, ensure_ascii=False, sort_keys=True, separators=(",", ":"))

    def _rebuild_snapshot(self) -> bool:
        context = cs.codex_context.collect_context(self.app_home, self.codex_home, self.targets, None)
        sessions = context.get("sessions") if isinstance(context, dict) else None
        views = {}
        for archived in (False, True):
            views["archived" if archived else "recent"] = cs.collect(
                self.app_home,
                self.codex_home,
                self.targets,
                None,
                archived,
                fetch=lambda flag: self.fetched.get(flag),
                sessions=sessions,
            )
        signature = self._signature(views)
        if self.last_signature is not None and signature == self.last_signature:
            return False
        payload = {
            "version": 1,
            "updatedAt": now_ms(),
            "connection": self.server.kind,
            "helperPid": os.getpid(),
            "views": views,
        }
        atomic_write_text(
            self.snapshot_path,
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        )
        self.last_signature = signature
        self.last_change = payload["updatedAt"]
        return True

    def _refresh(self) -> None:
        failed = False
        for archived in (False, True):
            try:
                threads, has_more = cs.thread_list_pages(self.server, archived)
                self.fetched[archived] = (threads, has_more)
                self.fetched_ids[archived] = {item["id"] for item in threads}
            except Exception as error:
                self.fetched[archived] = None
                self.fetched_ids[archived] = set()
                self.last_error = str(error) or error.__class__.__name__
                failed = True
        self.last_refresh = time.monotonic()
        self.pending_refresh_at = None
        if failed:
            self.server.close()
        else:
            self.last_success = now_ms()
            self.last_error = None
        self._rebuild_snapshot()
        self._write_status(force=failed)

    def step(self) -> None:
        self._ensure_connection()
        self.server.pump(PUMP_TIMEOUT)
        targets_changed = self._read_targets()
        self._read_wake()
        now = time.monotonic()
        due = (
            self.last_refresh == 0.0
            or now - self.last_refresh >= self.interval
            or (self.pending_refresh_at is not None and now >= self.pending_refresh_at)
        )
        if due:
            self._refresh()
        elif targets_changed and self.fetched:
            if self._rebuild_snapshot():
                self._write_status(force=True)
        self._write_status()

    def _ensure_connection(self) -> None:
        if self.server.transport is None:
            self.server.connect()
            self.last_refresh = 0.0

    def run(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        while not self.stop:
            try:
                self.step()
            except cs.ServerConnectionError as error:
                self.last_error = str(error) or error.__class__.__name__
                self.server.close()
                self._write_status(force=True)
                time.sleep(1.0)
            except Exception as error:  # helper 不因偶发错误退出
                self.last_error = str(error) or error.__class__.__name__
                self._write_status(force=True)
                time.sleep(0.5)
        self.server.close()


def helper_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--app-home", required=True)
    parser.add_argument("--ensure", action="store_true")
    parser.add_argument("--run", action="store_true")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--interval", type=float, default=DEFAULT_INTERVAL)
    parser.add_argument("--no-daemon", action="store_true", help="跳过 daemon socket，只用 --stdio")


def ensure_helper(app_home: Path, codex_home: Path, interval: float, allow_daemon: bool) -> int:
    data_dir = app_home / "data" / "musey-codex"
    data_dir.mkdir(parents=True, exist_ok=True)
    lock_path = data_dir / "helper.lock"
    with open(lock_path, "a+") as lock:
        try:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return 0
        fcntl.flock(lock.fileno(), fcntl.LOCK_UN)
    args = [sys.executable, "-u", str(Path(__file__).resolve()), "--run", "--app-home", str(app_home)]
    if not allow_daemon:
        args.append("--no-daemon")
    if interval != DEFAULT_INTERVAL:
        args += ["--interval", str(interval)]
    subprocess.Popen(
        args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
        close_fds=True,
    )
    return 0


def run_helper(app_home: Path, codex_home: Path, interval: float, allow_daemon: bool) -> int:
    data_dir = app_home / "data" / "musey-codex"
    data_dir.mkdir(parents=True, exist_ok=True)
    lock_path = data_dir / "helper.lock"
    pid_path = data_dir / "helper.pid"
    with open(lock_path, "a+") as lock:
        try:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return 0
        pid_path.write_text(f"{os.getpid()}\n", encoding="utf-8")
        helper = Helper(app_home, codex_home, interval, allow_daemon)

        def stop_handler(_signum, _frame):
            helper.stop = True

        signal.signal(signal.SIGTERM, stop_handler)
        signal.signal(signal.SIGINT, stop_handler)
        try:
            helper.run()
        finally:
            helper.server.close()
            try:
                if pid_path.read_text(encoding="utf-8").strip() == str(os.getpid()):
                    pid_path.unlink()
            except OSError:
                pass
    return 0


def run_once(app_home: Path, codex_home: Path, allow_daemon: bool) -> int:
    helper = Helper(app_home, codex_home, DEFAULT_INTERVAL, allow_daemon)
    helper.data_dir.mkdir(parents=True, exist_ok=True)
    helper._read_targets()
    try:
        helper.server.connect()
    except Exception as error:
        helper.last_error = str(error) or error.__class__.__name__
        helper._write_status(force=True)
        return 1
    helper._refresh()
    helper._write_status(force=True)
    helper.server.close()
    return 0


def main() -> None:
    parser = argparse.ArgumentParser()
    helper_args(parser)
    args = parser.parse_args()
    app_home = Path(args.app_home).expanduser()
    codex_home = cs.codex_home_dir()
    allow_daemon = not args.no_daemon
    if args.ensure:
        code = ensure_helper(app_home, codex_home, args.interval, allow_daemon)
    elif args.run:
        code = run_helper(app_home, codex_home, args.interval, allow_daemon)
    elif args.once:
        code = run_once(app_home, codex_home, allow_daemon)
    else:
        parser.error("需要 --ensure / --run / --once 之一")
    sys.exit(code)


if __name__ == "__main__":
    main()
