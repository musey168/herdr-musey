#!/usr/bin/env python3
"""归集当前 Herdr Codex 标签对应的上下文用量。

优先使用 Codex 官方 statusline 提供方写下的快照；没有实时快照时，
只读当前会话的 rollout 尾部作为历史记录，绝不按“最新文件”猜会话。
"""

from __future__ import annotations

import argparse
import glob
import getpass
import json
import os
import re
import socket
import sqlite3
import sys
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

CONTEXT_BASELINE = 12_000
OFFICIAL_FRESH_MS = 30_000
HISTORY_LIMIT = 24
TAIL_LIMIT_BYTES = 4 * 1024 * 1024
CHUNK_BYTES = 256 * 1024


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


def _normalize_title(value: str | None) -> tuple[str, bool]:
    text = value or ""
    text = re.sub(r"^\d+\s*[·.]\s*", "", text.strip())
    while text:
        first = text[0]
        category = unicodedata.category(first)
        if category.startswith(("L", "N")) or first in "/~._[(":
            break
        text = text[1:].lstrip()
    host = socket.gethostname().split(".", 1)[0]
    user = getpass.getuser()
    for suffix in (f" | {user}", f" - {user}", f" | {host}", f" - {host}"):
        if text.endswith(suffix):
            text = text[: -len(suffix)].rstrip()
    truncated = text.endswith("...") or text.endswith("…")
    text = re.sub(r"(?:\.\.\.|…)$", "", text).strip()
    return text.casefold(), truncated


def _parse_timestamp_ms(value) -> int | None:
    if isinstance(value, (int, float)):
        number = int(value)
        return number if number > 1_000_000_000_000 else number * 1000
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return int(parsed.timestamp() * 1000)
    except ValueError:
        return None


def find_state_db(codex_home: Path) -> Path | None:
    candidates = []
    for name in glob.glob(str(codex_home / "state_*.sqlite")):
        match = re.search(r"state_(\d+)\.sqlite$", name)
        if match:
            candidates.append((int(match.group(1)), Path(name)))
    return max(candidates, default=(0, None))[1]


def load_threads(codex_home: Path) -> list[dict]:
    db_path = find_state_db(codex_home)
    if db_path is None:
        return []
    try:
        connection = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=0.5)
        connection.row_factory = sqlite3.Row
        columns = {row[1] for row in connection.execute("PRAGMA table_info(threads)")}
        if "id" not in columns:
            connection.close()
            return []

        selected = [
            name
            for name in (
                "id",
                "rollout_path",
                "cwd",
                "title",
                "name",
                "model",
                "reasoning_effort",
                "updated_at",
                "updated_at_ms",
                "archived",
                "attached_thread_parent_id",
                "recency_at_ms",
            )
            if name in columns
        ]
        where = []
        if "archived" in columns:
            where.append("COALESCE(archived, 0) = 0")
        if "attached_thread_parent_id" in columns:
            where.append("attached_thread_parent_id IS NULL")
        order = []
        if "recency_at_ms" in columns:
            order.append("COALESCE(recency_at_ms, 0) DESC")
        if "updated_at_ms" in columns:
            order.append("COALESCE(updated_at_ms, 0) DESC")
        elif "updated_at" in columns:
            order.append("COALESCE(updated_at, 0) DESC")
        query = f"SELECT {', '.join(selected)} FROM threads"
        if where:
            query += " WHERE " + " AND ".join(where)
        if order:
            query += " ORDER BY " + ", ".join(order)
        query += " LIMIT 80"

        threads = []
        for row in connection.execute(query):
            record = dict(row)
            updated_ms = _as_int(record.get("updated_at_ms"))
            if updated_ms is None:
                updated = _as_int(record.get("updated_at"))
                updated_ms = updated * 1000 if updated is not None else 0
            threads.append(
                {
                    "threadId": _as_text(record.get("id")),
                    "title": _as_text(record.get("name")) or _as_text(record.get("title")),
                    "cwd": _as_text(record.get("cwd")),
                    "rolloutPath": _as_text(record.get("rollout_path")),
                    "model": _as_text(record.get("model")),
                    "reasoning": _as_text(record.get("reasoning_effort")),
                    "updatedAt": updated_ms,
                }
            )
        connection.close()
        return [thread for thread in threads if thread["threadId"]]
    except sqlite3.Error:
        return []


def load_official_snapshots(directory: Path) -> dict[str, dict]:
    snapshots = {}
    if not directory.is_dir():
        return snapshots
    try:
        paths = sorted(directory.glob("*.json"), key=lambda path: path.stat().st_mtime, reverse=True)[:80]
    except OSError:
        return snapshots
    for path in paths:
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(raw, dict):
            continue
        thread_id = _as_text(raw.get("threadId"))
        if thread_id:
            snapshots[thread_id] = raw
    return snapshots


def load_hook_sessions(app_home: Path) -> dict[str, str]:
    """Herdr 标签 -> 当前正在跑的 Codex 会话 id（来自 hooks.sessions）。"""
    path = app_home / "shared.json"
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    sessions = raw.get("hooks.sessions")
    if isinstance(sessions, str):
        try:
            sessions = json.loads(sessions)
        except ValueError:
            return {}
    if not isinstance(sessions, list):
        return {}

    latest = {}
    for item in sessions:
        if not isinstance(item, dict) or item.get("ended_at"):
            continue
        terminal = _as_text(item.get("terminal"))
        session_id = _as_text(item.get("session_id"))
        if not terminal or not session_id:
            continue
        updated = _as_int(item.get("updated_at")) or 0
        current = latest.get(terminal)
        if current is None or updated > current[0]:
            latest[terminal] = (updated, session_id)
    return {terminal: session_id for terminal, (_updated, session_id) in latest.items()}


def _candidate_score(target: dict, candidate: dict) -> int | None:
    target_text, target_truncated = _normalize_title(target.get("title"))
    candidate_text, candidate_truncated = _normalize_title(candidate.get("title"))
    if not target_text or not candidate_text:
        return None
    if target_text == candidate_text:
        return 1000
    if target_truncated and candidate_text.startswith(target_text):
        return 930
    if candidate_truncated and target_text.startswith(candidate_text):
        return 900
    if len(target_text) >= 8 and candidate_text.startswith(target_text):
        return 820
    if len(candidate_text) >= 8 and target_text.startswith(candidate_text):
        return 800
    return None


def _candidate_for(thread: dict, snapshot: dict | None) -> dict:
    candidate = dict(thread)
    if snapshot:
        candidate.update(
            {
                "threadId": snapshot.get("threadId") or thread.get("threadId"),
                "title": _as_text(snapshot.get("title")) or thread.get("title"),
                "cwd": _as_text(snapshot.get("cwd")) or thread.get("cwd"),
                "official": snapshot,
                "seenAt": _as_int(snapshot.get("seenAt")),
            }
        )
    return candidate


def _hook_match(target: dict, candidates: list[dict], hook_sessions: dict[str, str]) -> dict | None:
    terminal = _as_text(target.get("terminal"))
    thread_id = hook_sessions.get(terminal) if terminal else None
    if not thread_id:
        return None
    return next((candidate for candidate in candidates if candidate.get("threadId") == thread_id), None)


def _best_match(target: dict, candidates: list[dict]) -> dict | None:
    scored = []
    for candidate in candidates:
        score = _candidate_score(target, candidate)
        if score is not None:
            official = candidate.get("official")
            seen_at = candidate.get("seenAt") or 0
            fresh = bool(official and seen_at >= int(time.time() * 1000) - OFFICIAL_FRESH_MS)
            scored.append((score + (60 if fresh else 0), int(candidate.get("updatedAt") or 0), candidate))
    if not scored:
        return None
    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    best_score, best_updated, best = scored[0]
    ties = [item for item in scored if item[0] == best_score and abs(item[1] - best_updated) < 1000]
    if len(ties) > 1:
        fresh = [item[2] for item in ties if item[2].get("official")]
        if len(fresh) == 1:
            return fresh[0]
        return None
    return best


def _fallback_by_workspace(target: dict, targets: list[dict], candidates: list[dict], now_ms: int) -> dict | None:
    cwd = target.get("cwd")
    if not cwd:
        return None
    same_cwd_targets = [item for item in targets if item.get("cwd") == cwd]
    if len(same_cwd_targets) != 1:
        return None
    fresh = [
        candidate
        for candidate in candidates
        if candidate.get("cwd") == cwd
        and candidate.get("official")
        and int(candidate.get("seenAt") or 0) >= now_ms - OFFICIAL_FRESH_MS
    ]
    return fresh[0] if len(fresh) == 1 else None


def _json_objects_backwards(path: Path):
    try:
        handle = path.open("rb")
    except OSError:
        return
    with handle:
        handle.seek(0, os.SEEK_END)
        position = handle.tell()
        tail = b""
        read_bytes = 0
        while position > 0 and read_bytes < TAIL_LIMIT_BYTES:
            size = min(CHUNK_BYTES, position, TAIL_LIMIT_BYTES - read_bytes)
            position -= size
            read_bytes += size
            handle.seek(position)
            data = handle.read(size) + tail
            parts = data.split(b"\n")
            tail = parts[0] if position > 0 else b""
            for raw_line in reversed(parts[1:]):
                raw_line = raw_line.strip()
                if not raw_line:
                    continue
                try:
                    value = json.loads(raw_line)
                except (json.JSONDecodeError, UnicodeDecodeError):
                    continue
                if isinstance(value, dict):
                    yield value


def summarize_rollout(path: Path, now_ms: int) -> dict | None:
    if not path.is_file():
        return None
    points = []
    latest_used = None
    model_window = None
    model = None
    reasoning = None
    usage_at = None
    reset_at = None
    stopped_at_compaction = False

    for record in _json_objects_backwards(path):
        kind = record.get("type")
        payload = record.get("payload")
        payload = payload if isinstance(payload, dict) else {}
        if kind == "compacted":
            stopped_at_compaction = True
            reset_at = _parse_timestamp_ms(record.get("timestamp"))
            break
        if kind == "turn_context":
            if model is None:
                model = _as_text(payload.get("model"))
            if reasoning is None:
                reasoning = _as_text(payload.get("effort")) or _as_text(payload.get("reasoning_effort"))
            if model_window is None:
                model_window = _as_int(payload.get("model_context_window"))
            continue
        if kind != "event_msg" or payload.get("type") != "token_count":
            continue
        info = payload.get("info")
        if not isinstance(info, dict):
            continue
        usage = info.get("last_token_usage")
        if not isinstance(usage, dict):
            continue
        used = _as_int(usage.get("total_tokens"))
        if used is None:
            continue
        at = _parse_timestamp_ms(record.get("timestamp")) or now_ms
        if latest_used is None:
            latest_used = used
            usage_at = at
            model_window = _as_int(info.get("model_context_window")) or model_window
        points.append({"at": at, "used": used})

    if not points:
        if not stopped_at_compaction:
            return None
        try:
            mtime_ms = int(path.stat().st_mtime * 1000)
        except OSError:
            mtime_ms = now_ms
        return {
            "usedTokens": None,
            "contextWindow": model_window,
            "usedPercent": None,
            "remainingTokens": None,
            "history": [],
            "usageAt": reset_at or mtime_ms,
            "resetAt": reset_at,
            "model": model,
            "reasoning": reasoning,
        }
    points.reverse()
    compact_points = []
    for point in points:
        if not compact_points or compact_points[-1]["used"] != point["used"]:
            compact_points.append(point)
    if latest_used is None:
        latest_used = compact_points[-1]["used"]
    try:
        mtime_ms = int(path.stat().st_mtime * 1000)
    except OSError:
        mtime_ms = now_ms
    return {
        "usedTokens": latest_used,
        "contextWindow": model_window,
        "usedPercent": _context_percent(latest_used, model_window),
        "remainingTokens": max(model_window - latest_used, 0)
        if model_window is not None and latest_used is not None
        else None,
        "history": compact_points[-HISTORY_LIMIT:],
        "usageAt": usage_at or mtime_ms,
        "resetAt": reset_at if stopped_at_compaction else None,
        "model": model,
        "reasoning": reasoning,
    }


def collect_context(app_home: Path, codex_home: Path, targets: list[dict], selected_terminal: str | None) -> dict:
    now_ms = int(time.time() * 1000)
    threads = load_threads(codex_home)
    snapshots = load_official_snapshots(app_home / "data" / "musey-monitor" / "codex-context")
    threads_by_id = {thread["threadId"]: thread for thread in threads}
    hook_sessions = load_hook_sessions(app_home)

    candidates = []
    all_ids = set(threads_by_id) | set(snapshots)
    for thread_id in all_ids:
        snapshot = snapshots.get(thread_id)
        thread = threads_by_id.get(thread_id) or {"threadId": thread_id}
        candidates.append(_candidate_for(thread, snapshot))

    sessions = []
    for target in targets:
        candidate = _hook_match(target, candidates, hook_sessions)
        if candidate is None:
            candidate = _best_match(target, candidates)
        if candidate is None:
            candidate = _fallback_by_workspace(target, targets, candidates, now_ms)
        if candidate is None:
            continue
        thread_id = _as_text(candidate.get("threadId"))
        official = candidate.get("official")
        official_fresh = bool(
            official and int(_as_int(official.get("seenAt")) or 0) >= now_ms - OFFICIAL_FRESH_MS
        )

        session = {
            "threadId": thread_id,
            "terminal": _as_text(target.get("terminal")),
            "focused": bool(target.get("focused")),
            "title": _as_text(candidate.get("title")) or _as_text(target.get("title")),
            "cwd": _as_text(candidate.get("cwd")) or _as_text(target.get("cwd")),
            "model": _as_text(candidate.get("model")),
            "reasoning": _as_text(candidate.get("reasoning")),
            "state": _as_text(candidate.get("state")) or _as_text(target.get("status")),
            "usedTokens": None,
            "contextWindow": None,
            "usedPercent": None,
            "remainingTokens": None,
            "history": [],
            "usageAt": None,
            "seenAt": now_ms,
            "resetAt": None,
            "source": "logs",
        }

        if official_fresh:
            session.update(
                {
                    "model": _as_text(official.get("model")) or session["model"],
                    "reasoning": _as_text(official.get("reasoning")) or session["reasoning"],
                    "state": _as_text(official.get("state")) or session["state"],
                    "usedTokens": _as_int(official.get("usedTokens")),
                    "contextWindow": _as_int(official.get("contextWindow")),
                    "usedPercent": _as_int(official.get("usedPercent")),
                    "remainingTokens": _as_int(official.get("remainingTokens")),
                    "history": official.get("history") if isinstance(official.get("history"), list) else [],
                    "usageAt": _as_int(official.get("usageAt")),
                    "seenAt": _as_int(official.get("seenAt")),
                    "resetAt": _as_int(official.get("resetAt")),
                    "source": "official",
                }
            )
        else:
            rollout_path = _as_text(candidate.get("rolloutPath"))
            summary = summarize_rollout(Path(rollout_path), now_ms) if rollout_path else None
            if summary:
                session.update(summary)
                session["model"] = session["model"] or _as_text(candidate.get("model"))
                session["reasoning"] = session["reasoning"] or _as_text(candidate.get("reasoning"))
                session["source"] = "logs"

        if session["usedTokens"] is None and session["resetAt"] is None:
            continue
        if session["contextWindow"] is None:
            session["contextWindow"] = _as_int(candidate.get("contextWindow"))
        if session["usedTokens"] is not None and session["usedPercent"] is None:
            session["usedPercent"] = _context_percent(session["usedTokens"], session["contextWindow"])
        if (
            session["remainingTokens"] is None
            and session["contextWindow"] is not None
            and session["usedTokens"] is not None
        ):
            session["remainingTokens"] = max(session["contextWindow"] - session["usedTokens"], 0)
        sessions.append(session)

    seen = set()
    deduped = []
    for session in sessions:
        key = session.get("threadId") or session.get("terminal")
        if key in seen:
            continue
        seen.add(key)
        deduped.append(session)
    sessions = deduped

    focused_terminal = next((target.get("terminal") for target in targets if target.get("focused")), None)
    if focused_terminal:
        selected = next((session for session in sessions if session.get("terminal") == focused_terminal), None)
        selected_terminal = focused_terminal
    elif selected_terminal:
        selected = next((session for session in sessions if session.get("terminal") == selected_terminal), None)
    else:
        selected = sessions[0] if sessions else None
        selected_terminal = selected.get("terminal") if selected else None

    return {
        "updatedAt": now_ms,
        "error": None,
        "activeTargets": len(targets),
        "focusedTerminal": focused_terminal,
        "selectedTerminal": selected_terminal,
        "sessions": sessions,
        "selected": selected,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--app-home", required=True)
    parser.add_argument("--targets-json", required=True)
    parser.add_argument("--selected-terminal", default="")
    args = parser.parse_args()
    try:
        targets = json.loads(args.targets_json)
        if not isinstance(targets, list):
            raise ValueError("targets must be a list")
        targets = [target for target in targets if isinstance(target, dict)]
        codex_home_value = os.environ.get("CODEX_HOME")
        codex_home = Path(codex_home_value).expanduser() if codex_home_value else Path.home() / ".codex"
        result = collect_context(
            Path(args.app_home).expanduser(),
            codex_home,
            targets,
            args.selected_terminal or None,
        )
    except Exception as error:
        result = {
            "updatedAt": int(time.time() * 1000),
            "error": str(error) or error.__class__.__name__,
            "activeTargets": 0,
            "focusedTerminal": None,
            "selectedTerminal": None,
            "sessions": [],
            "selected": None,
        }
    sys.stdout.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
